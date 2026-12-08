import { createContext, useContext, useEffect } from 'react'
import { useSuspenseQuery } from '@tanstack/react-query'
import { convexQuery } from '@convex-dev/react-query'
import { api } from '../../convex/_generated/api'
import { authClient } from '#/lib/auth-client'
import type { ReactNode } from 'react'
import type { Id } from '../../convex/_generated/dataModel'
import type { Capability } from '../../convex/lib/capabilities'
import { listOfIn } from '#/lib/jobPeople'
import type { ListOf } from '#/lib/jobPeople'

/**
 * What the caller may do, live.
 *
 * Every gate in the app reads this, and it must not be read from route
 * context. `$businessSlug/route.tsx` resolves the membership once in
 * `beforeLoad`, and that snapshot cannot follow a switch: `ensureQueryData`
 * returns the cache rather than refetching (`convexQuery` sets
 * `staleTime: Infinity`), and `businesses.getBySlug` resolves through the
 * legacy `requireMembership`, which never reads `accountSwitches` — so Convex
 * has no reason to re-push it either. `router.invalidate()` does re-run
 * `beforeLoad`, and would hand back a byte-identical snapshot.
 *
 * `api.access.me` resolves through `requireActor`, which does read that row.
 * So the socket re-pushes this the instant a switch starts or stops, and every
 * gate follows without anyone remembering to refresh anything. That is why an
 * owner's administration UI disappears the moment they step into someone
 * else's account — the server stopped honouring it at the same instant.
 */
export type Access = {
  membershipId: Id<'memberships'>
  role: 'owner' | 'contractor' | 'subcontractor'
  caps: Record<Capability, boolean>
  actingAs: { membershipId: Id<'memberships'>; name: string } | null
  expiresAt: number | null
  degraded: string | null
  /**
   * The view menu: which view is showing, or null for anyone who does not
   * get one (they see only their own work, or work in someone's account). Optional because this build can meet a
   * backend from before the field existed (CLAUDE.md: the two deploy
   * separately) — and absent must read exactly like null, so nothing renders.
   */
  view?: { mode: ViewMode } | null
  /**
   * Whether this person's lists show the whole business (`listsEverything`
   * in convex/lib/actor.ts): the Job tab pages through one list when they
   * do, and reads one person's or one team's work whole when they don't.
   * Optional for the same reason as `view`: absent means a backend from
   * before paging, and the Job tab reads its old list.
   */
  listsEverything?: boolean
  /**
   * Whether this person's lists are only their own work (`listsOwnOnly` in
   * convex/lib/actor.ts): the Reports library then asks for its pages as
   * theirs (`reports.list`'s `mine`). Absent from an older backend, which
   * reads every list the business's way.
   */
  listsOwnOnly?: boolean
  /**
   * When this person was last removed from the business, if they ever were
   * (and have since been invited back, or this would not answer): a rejoin
   * makes the same membership active again, so this is all that tells a
   * booking the phone kept in their earlier stint from one of this
   * (lib/outbox/sender.ts). Optional for the same reason as `view`: absent
   * reads as never removed, and nothing is told apart.
   */
  lastRemovedAt?: number | null
}

/** Overview, My jobs, or working in someone else's account. */
export type ViewMode = 'everyone' | 'mine' | 'account'

const AccessContext = createContext<Access | null>(null)

export function AccessProvider({
  businessId,
  children,
}: {
  businessId: Id<'businesses'>
  children: ReactNode
}) {
  const { data, error } = useSuspenseQuery(
    convexQuery(api.access.me, { businessId }),
  )

  // This query resolves through the Better Auth session, so it is the first
  // thing in the browser to learn that the session has gone — an offboarding
  // deletes it, an expiry lapses it — and it learns by failing. Nothing else
  // would: the sign-in the browser caches (src/lib/rootState.ts) is not asked
  // again, and Better Auth re-checks only when the tab regains focus. So a
  // failure here asks Better Auth now, and if the answer is "signed out",
  // SessionWatch (__root.tsx) sends the person to sign in. Any other failure
  // (no longer a member, but still signed in) costs one session check.
  const { refetch } = authClient.useSession()
  useEffect(() => {
    if (error) void refetch()
  }, [error, refetch])

  return <AccessContext value={data}>{children}</AccessContext>
}

export function useAccess(): Access {
  const value = useContext(AccessContext)
  if (!value) throw new Error('useAccess outside AccessProvider')
  return value
}

/**
 * The only way the UI should ask whether something is allowed.
 *
 * A `role === 'owner'` comparison cannot express "an owner, but currently
 * working inside someone else's account" — and that is exactly the state where
 * showing the button would be wrong, because the server has already stopped
 * accepting it. Twenty-one of those comparisons were the reason the report
 * templates screen rendered an "Owners only" wall over data the server handed
 * to any member.
 */
export function useCan(capability: Capability): boolean {
  return useAccess().caps[capability]
}

/**
 * The account being worked in — whose jobs these are, and whose name goes on
 * what is written. The same as the real person unless a switch is open.
 */
export function useActing(): {
  membershipId: Id<'memberships'>
  name: string | null
  isSwitched: boolean
} {
  const access = useAccess()
  return {
    membershipId: access.actingAs?.membershipId ?? access.membershipId,
    name: access.actingAs?.name ?? null,
    isSwitched: access.actingAs !== null,
  }
}

/**
 * Which of the owner's views is showing — null for everyone who has no
 * dropdown. Screens that simplify in My jobs read this and nothing
 * else, so there is one answer to "is he in his own view" across the app.
 */
export function useViewMode(): ViewMode | null {
  return useAccess().view?.mode ?? null
}

/**
 * Whether a list's filters offer a person: not in My jobs, where every job
 * is the viewer's, nor in someone else's account, whose lists are that
 * person's own work (`listScope` in convex/lib/actor.ts). A person chosen
 * there could only narrow the list to nothing, so one left in the address
 * from Overview is ignored instead.
 */
export function offersPersonIn(
  access: Pick<Access, 'view' | 'actingAs'>,
): boolean {
  return access.view?.mode !== 'mine' && access.actingAs === null
}

export function useOffersPerson(): boolean {
  return offersPersonIn(useAccess())
}

/** Whose work the list on screen is, where it is one person's: yours in My
 * jobs, the account's inside someone else's, else the person `chosen` in
 * the list's filter (`listOfIn`). */
export function useListOf(
  chosen?: { membershipId: string; name: string } | null,
): ListOf | null {
  return listOfIn(useAccess(), chosen)
}
