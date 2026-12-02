/// <reference types="vite/client" />
import { convexTest } from 'convex-test'
import betterAuthTest from '@convex-dev/better-auth/test'
import prosemirrorSyncTest from '@convex-dev/prosemirror-sync/test'
import schema from '../convex/schema'
import { MEMBER_COLOURS } from '../convex/lib/colours'
import { addDaysToKey, dayKeyOf } from '../convex/lib/dates'
import { keepZone } from '../convex/zoneWeeks'
import { api, components } from '../convex/_generated/api'
import type { Id } from '../convex/_generated/dataModel'
import { DEFAULT_GRANTS } from '../convex/lib/capabilities'
import type { Grants, Role } from '../convex/lib/capabilities'

/**
 * A test deployment with the Better Auth and prosemirror-sync components
 * registered, plus the two seeding helpers every access test needs.
 *
 * Lives outside `convex/` on purpose: anything in that directory is analysed
 * and pushed as a Convex module, and `@convex-dev/better-auth/test` uses
 * `import.meta.glob`, which the Convex runtime rejects. Keeping it here means
 * `npx convex dev` never sees it.
 *
 * Why this exists: the Playwright suite asserts access control by signing up
 * real users over HTTP, which costs a running dev server, a live deployment
 * and about two seconds per actor. That is the right tool for a handful of
 * journeys and the wrong one for a permission matrix, so the matrix lives here
 * and runs in milliseconds.
 *
 * Identity is what `authComponent.getAuthUser` actually resolves: it looks the
 * session up by `identity.sessionId` (rejecting expired ones) and the user by
 * `identity.subject`, so a test actor needs both rows to exist.
 */

const modules = import.meta.glob('../convex/**/*.ts')

// Inferred from a call rather than written out: convexTest's generic is
// constrained to GenericSchema, which our concrete SchemaDefinition does not
// structurally satisfy, so naming the type by hand loses every table.
function makeTestApp() {
  const t = convexTest(schema, modules)
  betterAuthTest.register(t)
  // Note bodies live in this component, so creating or sharing a note can
  // only be tested with it registered.
  prosemirrorSyncTest.register(t)
  return t
}

export type TestApp = ReturnType<typeof makeTestApp>
/** The app scoped to one signed-in person. */
export type TestAs = ReturnType<TestApp['withIdentity']>

export function testApp(): TestApp {
  return makeTestApp()
}

export type TestActor = {
  userId: string
  sessionId: string
  email: string
  /** The app, acting as this person. */
  as: TestAs
}

/**
 * Creates a Better Auth user and a live session, and returns the app scoped to
 * that identity. `emailVerified` defaults to false because that is what a real
 * sign-up produces today — tests that care about verification should say so.
 *
 * `twoFactorEnabled` defaults to TRUE, so that the same tests hold where a
 * deployment makes two-step sign-in compulsory (`AUTH_MFA_REQUIRED=on`,
 * convex/lib/mfa.ts) and `requireAuthUser` refuses anyone without it. The
 * tests about the gate itself, and about optional two-step, pass `false`.
 */
export async function createActor(
  t: TestApp,
  opts: {
    email: string
    name?: string
    emailVerified?: boolean
    twoFactorEnabled?: boolean
  },
): Promise<TestActor> {
  const now = Date.now()

  const userId = await t
    .run(async (ctx) =>
      ctx.runMutation(components.betterAuth.adapter.create, {
        input: {
          model: 'user',
          data: {
            name: opts.name ?? opts.email,
            email: opts.email.toLowerCase(),
            emailVerified: opts.emailVerified ?? false,
            twoFactorEnabled: opts.twoFactorEnabled ?? true,
            createdAt: now,
            updatedAt: now,
          },
        },
      }),
    )
    .then((user: { _id: string }) => user._id)

  const sessionId = await t
    .run(async (ctx) =>
      ctx.runMutation(components.betterAuth.adapter.create, {
        input: {
          model: 'session',
          data: {
            userId,
            token: `test-session-${userId}`,
            // Well clear of the `expiresAt > now` check inside getAuthUser.
            expiresAt: now + 60 * 60 * 1000,
            createdAt: now,
            updatedAt: now,
          },
        },
      }),
    )
    .then((session: { _id: string }) => session._id)

  return {
    userId,
    sessionId,
    email: opts.email.toLowerCase(),
    as: t.withIdentity({ subject: userId, sessionId }),
  }
}

/**
 * A SECOND live session for someone who is already signed in — the office iPad
 * next to the phone in their pocket.
 *
 * Switching is keyed by session rather than by person precisely so these two
 * behave independently, and that is only testable with two of them.
 */
export async function addSession(
  t: TestApp,
  actor: TestActor,
): Promise<TestActor> {
  const now = Date.now()
  const sessionId = await t
    .run(async (ctx) =>
      ctx.runMutation(components.betterAuth.adapter.create, {
        input: {
          model: 'session',
          data: {
            userId: actor.userId,
            token: `test-session-${actor.userId}-${now}`,
            expiresAt: now + 60 * 60 * 1000,
            createdAt: now,
            updatedAt: now,
          },
        },
      }),
    )
    .then((session: { _id: string }) => session._id)

  return {
    ...actor,
    sessionId,
    as: t.withIdentity({ subject: actor.userId, sessionId }),
  }
}

/**
 * This actor's device in Overview for a business, as picking it from the
 * view menu leaves it (`views.set`). Every device opens in My jobs, which
 * narrows the lists of anyone with the menu to their own work; a test about
 * what a person may SEE, rather than what they chose to be shown, starts
 * here.
 *
 * Written directly rather than through `views.set`, which also clears a
 * leftover read-only "view as" and closes a switch: this changes the view
 * and nothing else. Call it once the person is a member.
 */
export async function inOverview(
  t: TestApp,
  actor: TestActor,
  businessId: Id<'businesses'>,
): Promise<void> {
  await t.run(async (ctx) => {
    const membership = await ctx.db
      .query('memberships')
      .withIndex('by_user_business', (q) =>
        q.eq('userId', actor.userId).eq('businessId', businessId),
      )
      .unique()
    if (!membership) throw new Error(`${actor.email} is not a member`)
    await ctx.db.insert('sessionViews', {
      sessionId: actor.sessionId,
      businessId,
      realMembershipId: membership._id,
      mode: 'everyone',
      updatedAt: Date.now(),
    })
  })
}

/**
 * A business owned by `owner`, matching what `businesses.create` produces —
 * including the owner's own grants on their membership.
 */
export async function createBusiness(
  t: TestApp,
  owner: TestActor,
  name = 'Coastal Pest',
): Promise<{
  businessId: Id<'businesses'>
  ownerMembershipId: Id<'memberships'>
}> {
  return t.run(async (ctx) => {
    const now = Date.now()
    const businessId = await ctx.db.insert('businesses', {
      name,
      slug: name.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
      state: 'WA',
      timezone: 'Australia/Perth',
      subscriptionStatus: 'trialing',
      createdAt: now,
    })
    // Its zone and week, as businesses.create keeps them (zoneWeeks.ts).
    await keepZone(ctx, { _id: businessId, timezone: 'Australia/Perth' }, now)
    const ownerMembershipId = await ctx.db.insert('memberships', {
      userId: owner.userId,
      businessId,
      role: 'owner',
      grants: DEFAULT_GRANTS.owner,
      // What businesses.create deals the owner, so tests stand on the same
      // colour a real business starts with.
      colour: MEMBER_COLOURS[0],
      status: 'active',
      createdAt: now,
    })
    return { businessId, ownerMembershipId }
  })
}

/**
 * Grants for a membership a test inserts by hand: what such a row resolved to
 * while `grants` was optional, so a test written then means what it meant.
 * The owner's defaults; anyone else the client book and prices, and other
 * people's jobs (view only) when `otherSchedules`, the old "Can view all jobs".
 */
export function handGrants(role: Role, otherSchedules = false): Grants {
  if (role === 'owner') return DEFAULT_GRANTS.owner
  return {
    switchInto: null,
    clientDirectory: true,
    prices: true,
    otherSchedules,
    editOthers: false,
  }
}

/**
 * `invitee` joins `businessId` the way a real person does: the owner makes an
 * invite link and the invitee redeems it. Returns their new membership.
 *
 * Through the real invite path rather than a row insert, so whatever joining
 * sets up (a colour, the team they land on, the audit line) is what the test
 * stands on. Promoted from the `join` in convex/teamAuthority.test.ts, which
 * keeps its own copy.
 */
export async function joinBusiness(
  t: TestApp,
  owner: TestActor,
  invitee: TestActor,
  businessId: Id<'businesses'>,
  role: 'subcontractor' | 'contractor',
): Promise<Id<'memberships'>> {
  const { url } = await owner.as.action(api.invitations.create, {
    businessId,
    email: invitee.email,
    role,
  })
  await invitee.as.action(api.invitations.redeem, {
    token: url.split('/join/')[1],
  })
  const membership = await t.run(async (ctx) =>
    ctx.db
      .query('memberships')
      .withIndex('by_user_business', (q) =>
        q.eq('userId', invitee.userId).eq('businessId', businessId),
      )
      .unique(),
  )
  if (!membership) throw new Error(`${invitee.email} did not join`)
  return membership._id
}

/**
 * The days either side of now, as `analytics.report` takes them: a range
 * that holds a job booked for "now", whichever side of the business's
 * midnight the test runs, with today's key beside it. A test that books
 * relative to the clock asks about a range relative to it too.
 */
export function daysAroundNow(
  back = 2,
  ahead = 2,
  timezone = 'Australia/Perth',
): { from: string; to: string; today: string } {
  const today = dayKeyOf(Date.now(), timezone)
  return {
    from: addDaysToKey(today, -back),
    to: addDaysToKey(today, ahead),
    today,
  }
}
