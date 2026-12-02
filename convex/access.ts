import { v } from 'convex/values'
import { query } from './_generated/server'
import { authComponent } from './auth'
import { listsEverything, listsOwnOnly, requireActor } from './lib/actor'
import { ALL_CAPABILITIES, canChooseView } from './lib/capabilities'
import type { Capability } from './lib/capabilities'

/**
 * Who the caller is right now, for the UI.
 *
 * One subscription behind every gate in the client, and behind the banner, so
 * they cannot disagree with each other. It is a live query rather than
 * something read once at route load, and that is the whole point: a switch
 * changes the answer mid-session, and admin capabilities drop the moment it
 * happens. The route context in `$businessSlug/route.tsx` is a `beforeLoad`
 * snapshot — it does not re-run on a mutation, so anything gated on it would
 * keep an owner's full administration UI on screen while the server had
 * already stopped honouring it.
 *
 * Convex re-runs this by itself: `requireActor` reads the `accountSwitches`
 * row, so starting or stopping a switch invalidates every query that resolved
 * through it. Nothing has to remember to refresh.
 */
export const me = query({
  args: { businessId: v.id('businesses') },
  handler: async (ctx, { businessId }) => {
    const env = await requireActor(ctx, businessId)

    const nameOf = async (membershipId: (typeof env.readScope)['_id']) => {
      const row = await ctx.db.get(membershipId)
      if (!row) return ''
      const user = await authComponent.getAnyUserById(ctx, row.userId)
      return user?.name ?? ''
    }

    const switched = env.actor.session !== null

    return {
      /** Always the real person: their profile, their licence, their name on
       * an audit row. Never the account they are working in. */
      membershipId: env.actor.real._id,
      role: env.actor.real.role,

      /**
       * Already intersected across the switch, with the administration
       * capabilities forced to false while one is open. The client must gate on
       * these and never on `role` — a role comparison cannot express "an owner,
       * but currently working inside someone else's account".
       */
      caps: Object.fromEntries(
        ALL_CAPABILITIES.map((c) => [c, env.caps[c]]),
      ) as Record<Capability, boolean>,

      /** The account being worked in, when that is not their own. */
      actingAs: switched
        ? {
            membershipId: env.actor.acting._id,
            name: await nameOf(env.actor.acting._id),
          }
        : null,
      expiresAt: env.actor.session?.expiresAt ?? null,

      /**
       * Why a switch that was open is no longer in effect. Reads fail open, so
       * the page keeps working and shows them their own account; without a
       * reason they would simply find themselves somewhere else.
       */
      degraded: env.actor.degraded,

      /**
       * Which view is showing — Overview or My jobs — for the menu and for
       * the screens that simplify in My jobs. Null for anyone who does not
       * get the menu (`canChooseView`, on their own scope), so the client
       * renders it on this alone and never has to know the rule.
       *
       * 'account' while the owner is in someone's account, where the menu
       * is also how he moves between accounts: the chosen view is set aside,
       * not lost, and resumes when he switches back. Anyone else switches
       * from Settings and back from the banner, and inside someone's
       * account has nothing in the menu to pick, so no menu.
       */
      view:
        canChooseView(env.realScope) &&
        (!switched || env.actor.real.role === 'owner')
          ? { mode: switched ? ('account' as const) : env.view }
          : null,

      /**
       * Whether lists show the whole business (`listsEverything`). The Job
       * tab reads one list a page at a time when they do (`jobs.listPage`),
       * and the bounded `jobs.list` when they show one person's or one
       * team's work — so it has to know which, in the same answer as the
       * view that decides it.
       */
      listsEverything: listsEverything(env),

      /**
       * Whether lists are only this person's own work (`listsOwnOnly`). The
       * Reports library says so when it asks for a page (`reports.list`'s
       * `mine`), because it then reads their own index. Added field.
       */
      listsOwnOnly: listsOwnOnly(env),

      /**
       * When this person was last removed from the business, or null if
       * they never were. Someone removed and invited back gets the same
       * membership again (`invitations.redeem` makes the old row active),
       * so nothing else tells their earlier stint from this one: a phone
       * holding a booking it kept before then, which it never heard the
       * removal of, lets it go as the removal would have taken it
       * (src/lib/outbox/sender.ts). The row was read for the actor
       * already. Added field.
       */
      lastRemovedAt: (await ctx.db.get(env.actor.real._id))?.removedAt ?? null,

      /**
       * Always null: the old read-only "view as" is gone, column and all.
       * Kept for phones on a build from before #184 (24 Nov 2026), which
       * read anything but null as looking through someone else's eyes and
       * would then stop keeping the schedule offline, hide their own unsent
       * bookings and lose Everyone's notes (`lensOf`, `NotesRail`). Nothing
       * is behind it, so it costs nothing to keep.
       */
      viewingAs: null,
    }
  },
})
