import { isBinned } from './bin'
import { isInScope } from './capabilities'
import { sharedJobsInRange, sharedJobsNewest } from './jobPeople'
import type { Doc, Id } from '../_generated/dataModel'
import type { QueryCtx } from '../_generated/server'
import type { RowScope } from './capabilities'

/**
 * Loading the jobs someone may see, from the scope that says which those are.
 *
 * `isInScope` in capabilities.ts answers the question for a row already in
 * hand. This answers it for rows still in the database, which is a different
 * problem: filtering after a full-tenant read is both slower and a leak waiting
 * for someone to forget the filter.
 *
 * No new index. A team is served by one indexed scan per member, run together —
 * exactly the query the 'own' scope already runs, times the size of a team.
 * That is deliberate: `by_assignee_date` is a single-equality index and cannot
 * match a list of ids, and the alternative (read the whole business and filter
 * in memory) is the thing `by_assignee_date` was added to avoid. For a business
 * with a handful of subcontractors per contractor, a handful of indexed scans
 * is the cheaper and more obviously correct answer.
 *
 * Jobs in the Recycle bin are left out here, before any limit, so every list
 * built on these two reads skips them (lib/bin.ts).
 */
export async function jobsInScope(
  ctx: QueryCtx,
  scope: RowScope,
  opts: {
    businessId: Id<'businesses'>
    /** Inclusive lower bound on `scheduledAt`. */
    from?: number
    /** Exclusive upper bound. */
    to?: number
    order?: 'asc' | 'desc'
    /** Newest or oldest `limit` within the range, by `scheduledAt`. */
    limit?: number
    /**
     * Leave out the jobs they are only also going on — for a caller that
     * wants projected visits alone, which nobody is ever also going on until
     * they are booked, so reading shared jobs would only cost it reads.
     */
    withShared?: boolean
  },
): Promise<Array<Doc<'jobs'>>> {
  const { businessId, from, to, order = 'asc', limit, withShared = true } = opts

  if (scope.kind === 'business') {
    const q = ctx.db
      .query('jobs')
      .withIndex('by_business_date', (b) => {
        const eq = b.eq('businessId', businessId)
        if (from !== undefined && to !== undefined)
          return eq.gte('scheduledAt', from).lt('scheduledAt', to)
        if (from !== undefined) return eq.gte('scheduledAt', from)
        if (to !== undefined) return eq.lt('scheduledAt', to)
        return eq
      })
      .filter((f) => f.eq(f.field('deletedAt'), undefined))
      .order(order)
    return limit === undefined ? q.collect() : q.take(limit)
  }

  const ids =
    scope.kind === 'own' ? [scope.membershipId] : [...scope.membershipIds]

  // The jobs they are also going on (lib/jobPeople.ts), read the same way —
  // by person and date — beside the ones they lead.
  const shared = withShared
    ? sharedJobsInRange(ctx, scope, { businessId, from, to, order, limit })
    : Promise.resolve([])

  const perMember = await Promise.all(
    ids.map((membershipId) => {
      const q = ctx.db
        .query('jobs')
        .withIndex('by_assignee_date', (a) => {
          const eq = a.eq('assignedMembershipId', membershipId)
          if (from !== undefined && to !== undefined)
            return eq.gte('scheduledAt', from).lt('scheduledAt', to)
          if (from !== undefined) return eq.gte('scheduledAt', from)
          if (to !== undefined) return eq.lt('scheduledAt', to)
          return eq
        })
        .filter((f) => f.eq(f.field('deletedAt'), undefined))
        .order(order)
      // Each member contributes up to `limit`, because the true top `limit`
      // across a team can all come from one person. Trimmed after merging.
      return limit === undefined ? q.collect() : q.take(limit)
    }),
  )

  const sharedJobs = await shared
  if (ids.length === 1 && sharedJobs.length === 0) return perMember[0] ?? []

  // Each scan comes back ordered; merging several does not, and the business
  // branch above is ordered. Callers rendering a day or a month would otherwise
  // get a different order depending on who is asking. Each job once: a job
  // two of a team are on, or one someone leads and another is also going on,
  // would otherwise be listed — and counted, and summed — twice.
  const sign = order === 'asc' ? 1 : -1
  const jobs = uniqueJobs([...perMember.flat(), ...sharedJobs]).sort(
    (a, b) => sign * (a.scheduledAt - b.scheduledAt),
  )
  return limit === undefined ? jobs : jobs.slice(0, limit)
}

/**
 * The projected (`recurring`) visits in scope between two dates, oldest
 * first.
 *
 * What `jobsInScope(...).filter(status === 'recurring')` answered, without
 * reading every booked job in the window only to drop it: the overdue badge
 * is read on every page, and a busy business books hundreds of jobs in the
 * six months it looks back over. Projections are never shared (nobody is
 * also going on one until it is booked), so there is no shared-job read.
 * The Recycle bin is left out, as in `jobsInScope`.
 */
export async function projectionsInScope(
  ctx: QueryCtx,
  scope: RowScope,
  opts: {
    businessId: Id<'businesses'>
    /** Inclusive lower bound on `scheduledAt`. */
    from: number
    /** Exclusive upper bound. */
    to: number
  },
): Promise<Array<Doc<'jobs'>>> {
  const { businessId, from, to } = opts

  if (scope.kind === 'business') {
    return ctx.db
      .query('jobs')
      .withIndex('by_businessId_and_status_and_scheduledAt', (q) =>
        q
          .eq('businessId', businessId)
          .eq('status', 'recurring')
          .gte('scheduledAt', from)
          .lt('scheduledAt', to),
      )
      .filter((q) => q.eq(q.field('deletedAt'), undefined))
      .collect()
  }

  const ids =
    scope.kind === 'own' ? [scope.membershipId] : [...scope.membershipIds]
  const perMember = await Promise.all(
    ids.map((membershipId) =>
      ctx.db
        .query('jobs')
        .withIndex('by_assignedMembershipId_and_status_and_scheduledAt', (q) =>
          q
            .eq('assignedMembershipId', membershipId)
            .eq('status', 'recurring')
            .gte('scheduledAt', from)
            .lt('scheduledAt', to),
        )
        .filter((q) => q.eq(q.field('deletedAt'), undefined))
        .collect(),
    ),
  )
  if (perMember.length === 1) return perMember[0]
  return uniqueJobs(perMember.flat()).sort(
    (a, b) => a.scheduledAt - b.scheduledAt,
  )
}

/**
 * The newest `limit` jobs in scope with one of `statuses`, most recently
 * created first — what the Job tab lists.
 *
 * One indexed scan per status (and, for a team, per member), each already
 * newest-first and bounded, merged by creation time. Status is part of the
 * index rather than a filter after it because of what is newest: a business
 * running a few recurring series has its most recently created rows almost
 * all projected `recurring` visits, inserted in bulk by the nightly cron. Read
 * the newest `limit` and drop those afterwards, and the page comes back mostly
 * — sometimes entirely — empty. Asking only for the statuses wanted never
 * reads them at all.
 */
export async function jobsNewestFirst(
  ctx: QueryCtx,
  scope: RowScope,
  opts: {
    businessId: Id<'businesses'>
    limit: number
    statuses: ReadonlyArray<Doc<'jobs'>['status']>
  },
): Promise<Array<Doc<'jobs'>>> {
  const { businessId, limit, statuses } = opts
  const newestFirst = (rows: Array<Doc<'jobs'>>) =>
    rows.sort((a, b) => b._creationTime - a._creationTime).slice(0, limit)

  if (scope.kind === 'business') {
    const perStatus = await Promise.all(
      statuses.map((status) =>
        ctx.db
          .query('jobs')
          .withIndex('by_business_status', (q) =>
            q.eq('businessId', businessId).eq('status', status),
          )
          .filter((q) => q.eq(q.field('deletedAt'), undefined))
          .order('desc')
          .take(limit),
      ),
    )
    return newestFirst(perStatus.flat())
  }

  const ids =
    scope.kind === 'own' ? [scope.membershipId] : [...scope.membershipIds]

  const perScan = await Promise.all(
    ids.flatMap((membershipId) =>
      statuses.map((status) =>
        ctx.db
          .query('jobs')
          .withIndex('by_assignee_status', (q) =>
            q.eq('assignedMembershipId', membershipId).eq('status', status),
          )
          .filter((q) => q.eq(q.field('deletedAt'), undefined))
          .order('desc')
          // The true newest `limit` can all be one person's, in one status.
          .take(limit),
      ),
    ),
  )

  // And the jobs they are also going on, newest added first: bounded, and a
  // handful beside the ones they lead.
  const shared = await sharedJobsNewest(ctx, scope, {
    businessId,
    limit,
    statuses,
  })

  // The index is per assignee, not per business: someone who works for two
  // businesses must not see the other one's jobs in this business's list.
  return newestFirst(
    uniqueJobs([
      ...perScan.flat().filter((job) => job.businessId === businessId),
      ...shared,
    ]),
  )
}

/**
 * One person's work within a list's scope: the Job tab's Technician filter.
 *
 * Their own scope (the jobs they lead and the ones they are also going on,
 * as the Schedule's filter counts them) where the list already reaches them;
 * null where it does not — someone outside a team, or a colleague of a
 * subcontractor who sees only their own — so a filter can never widen what
 * a list shows.
 */
export function narrowToPerson(
  scope: RowScope,
  membershipId: Id<'memberships'>,
): RowScope | null {
  if (scope.kind === 'business') return { kind: 'own', membershipId }
  if (scope.kind === 'own')
    return scope.membershipId === membershipId ? scope : null
  return scope.membershipIds.includes(membershipId)
    ? { kind: 'own', membershipId }
    : null
}

/**
 * Whether a job's money is in a list's figures: someone the list is the work
 * of leads it, and with a person chosen (`person`), that person does.
 *
 * A list of one person's or one team's work also holds the jobs they are only
 * going on (`jobsInScope`). They work those, so each counts as a job of
 * theirs. Its money is the lead's, as Payments splits money by person
 * (`moneyFigures`' `byPerson`), so it is counted once, in the lead's figures,
 * and two people's own figures add up to the business's rather than more.
 */
export function moneyInScope(
  scope: RowScope,
  job: { assignedMembershipId: Id<'memberships'> },
  person?: Id<'memberships'>,
): boolean {
  return (
    isInScope(scope, job) &&
    (person === undefined || job.assignedMembershipId === person)
  )
}

/**
 * Whose money a payment is, as Payments splits it by person: the person it
 * is marked for (`handOver.to`), else whoever leads the job.
 */
export function whoseMoney(
  payment: { handOver?: { to: Id<'memberships'> } },
  job: { assignedMembershipId: Id<'memberships'> },
): Id<'memberships'> {
  return payment.handOver?.to ?? job.assignedMembershipId
}

/**
 * Whether money received is in a list's figures: it is the money
 * (`whoseMoney`) of someone the list is the work of, and with a person
 * chosen (`person`), theirs.
 *
 * Asked of payments on the list's jobs, the shared ones included: money on a
 * job someone else leads that is marked for this person is theirs, as
 * Payments' `byPerson` counts it, and unmarked it is the lead's. A payment
 * marked for someone on a job outside their list stays out of it: their page
 * has no row for a job they cannot open.
 */
export function paidInScope(
  scope: RowScope,
  payment: { handOver?: { to: Id<'memberships'> } },
  job: { assignedMembershipId: Id<'memberships'> },
  person?: Id<'memberships'>,
): boolean {
  const whose = whoseMoney(payment, job)
  return (
    isInScope(scope, { assignedMembershipId: whose }) &&
    (person === undefined || whose === person)
  )
}

/** Each job once, whichever read found it first. */
function uniqueJobs(jobs: Array<Doc<'jobs'>>): Array<Doc<'jobs'>> {
  const seen = new Set<Id<'jobs'>>()
  return jobs.filter((job) => {
    if (seen.has(job._id)) return false
    seen.add(job._id)
    return true
  })
}

/**
 * The same decision for a job already loaded — a deep link, a note's job, a
 * property's history. Returns null rather than throwing at the call sites that
 * must not distinguish "not yours" from "does not exist": a subcontractor who
 * can tell a colleague's job apart from a missing one has learned something
 * about the colleague's round.
 */
export function visibleJob<
  T extends { assignedMembershipId: Id<'memberships'>; deletedAt?: number },
>(scope: RowScope, job: T | null): T | null {
  if (!job || isBinned(job)) return null
  return isInScope(scope, job) ? job : null
}

/**
 * The scope, in the two values the frontend already understands.
 *
 * The client is a separate Vercel build that may be hours behind the backend
 * (CLAUDE.md), and it branches on exactly `'business'` and `'assignee'` in two
 * places. Sending a third value would not error anywhere — the chart and the
 * "only your own jobs" notice would simply stop rendering, with nothing in any
 * log. That is the same silent function-signature drift that took prod down
 * once already.
 *
 * So a team reads as `'assignee'` for now: not the whole business, which is the
 * distinction both call sites actually make. The honest third case ships in the
 * same change as the contractor role, when the frontend can be taught it and
 * both builds go out together.
 */
export function wireScope(scope: RowScope): 'business' | 'assignee' {
  return scope.kind === 'business' ? 'business' : 'assignee'
}
