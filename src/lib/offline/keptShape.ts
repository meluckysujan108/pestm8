/**
 * Which answers the phone keeps, and the shape they are kept in: the two
 * facts about the kept copy that the server's own tests hold the server to
 * (convex/keptShape.test.ts). In a module of their own that imports nothing,
 * so that test reads them without loading the app.
 *
 * keptSet.ts passes both on, and everything else reads them from there.
 */

/**
 * The Convex functions whose answers are kept: the schedule's days and
 * weeks, what New Job is made of, and what is booked at each site for its
 * double-booking check. Nothing `keptOutOfHtml` names, and nothing that is
 * already in every page's HTML.
 *
 * `jobs:openWork` is asked for with this week's Monday only, and pinned on
 * every page (`keptQueries`), so New Job's check at Book works with no
 * signal on a Monday after a Friday with it.
 */
export const KEPT_FNS = [
  'jobs:listDay',
  'jobs:listWeek',
  'clients:directory',
  'memberships:listForBusiness',
  'jobTypes:list',
  'jobs:openWork',
] as const

export type KeptFn = (typeof KEPT_FNS)[number]

/**
 * Bumped whenever a kept query's answer changes shape (a field renamed or
 * removed), so a copy written by an older build is never read as this one's.
 * convex/keptShape.test.ts lists the shape this number stands for, and fails
 * when the queries answer in another.
 *
 * Not bumped, on purpose, when `memberships:listForBusiness` lost
 * `canViewAllJobs` and `canViewOtherAccounts` (November 2026, the old view
 * settings retired). No build since copies began being kept (26 Oct 2026)
 * reads either from that answer, so an older copy only carries two keys
 * nobody reads, and an older build misses nothing in a newer one. A bump
 * would have cost every phone its kept copy once, for nothing — a technician
 * whose first launch of the new build has no signal would find the schedule
 * "Not on this phone".
 */
export const KEPT_SHAPE = 1
