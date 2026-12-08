import { ConvexError, v } from 'convex/values'
import { query } from './_generated/server'
import { authComponent } from './auth'
import { addDaysToKey, dayKeyOf, startOfDayInZone } from './lib/dates'
import { splitJobTypes } from './lib/jobTypes'
import type { Doc, Id } from './_generated/dataModel'
import type { QueryCtx } from './_generated/server'
import type { RowScope } from './lib/capabilities'
import { requireActor } from './lib/actor'
import {
  jobsInScope,
  moneyInScope,
  paidInScope,
  wireScope,
} from './lib/jobScope'
import { DONE_STATUSES, isCountedJob } from './lib/jobStatus'
import {
  counts,
  countsFromOf,
  earnedOnWaivedJobs,
  leftToBill,
} from './lib/payments'
import { intervalOf } from './lib/recurrence'
import { loadJobTypes } from './lib/jobTypeList'
import { jobFormDue } from './lib/jobForms'
import {
  OLD_AFTER_DAYS,
  bucketIndex,
  bucketStarts,
  comparisonRange,
  daysBetween,
  grainFor,
  isRealDayKey,
  isValidRange,
  rangeDays,
} from './lib/analyticsRange'
import type { DayRange } from './lib/analyticsRange'
import { hidePrices, redactTotal } from './lib/prices'
import { UNASSIGNED_COLOUR } from './lib/colours'
import { alsoGoingInWindow, everyoneOn, jobInScope } from './lib/jobPeople'
import { unbinned } from './lib/bin'

/** How far ahead "Booked ahead" looks, in days: four weeks. */
const AHEAD_DAYS = 28

/** Most finished, uninvoiced jobs one question reads, oldest first. Past it
 * the answer says it stopped (`more`), so a total is never quietly short. */
const UNINVOICED_READ = 2000

/** Most services the filter offers, most jobs first. */
const SERVICES_OFFERED = 12

const compareArg = v.union(
  v.literal('previous'),
  v.literal('year'),
  v.literal('none'),
)

type People = ReadonlyMap<Id<'jobs'>, ReadonlyArray<Id<'memberships'>>>

/** The services a job is for, or its raw label where it names none
 * (lib/jobTypes.ts): what a job counts under, and what the filter matches. */
function servicesOf(job: Doc<'jobs'>): Array<string> {
  const services = splitJobTypes(job.jobType)
  return services.length > 0 ? services : [job.jobType]
}

function isForService(job: Doc<'jobs'>, service: string | undefined): boolean {
  if (service === undefined) return true
  const wanted = service.trim().toLowerCase()
  return servicesOf(job).some((name) => name.toLowerCase() === wanted)
}

function isForPerson(
  job: Doc<'jobs'>,
  staff: Id<'memberships'> | undefined,
  people: People,
): boolean {
  return staff === undefined || everyoneOn(job, people).includes(staff)
}

/** Every job in scope on these days that someone booked: cancelled ones
 * too (they are counted, as cancelled), and no projected visit. */
async function jobsOn(
  ctx: QueryCtx,
  scope: RowScope,
  businessId: Id<'businesses'>,
  range: DayRange,
  timezone: string,
): Promise<{ jobs: Array<Doc<'jobs'>>; from: number; to: number }> {
  const from = startOfDayInZone(range.from, timezone)
  const to = startOfDayInZone(addDaysToKey(range.to, 1), timezone)
  const jobs = await jobsInScope(ctx, scope, { businessId, from, to })
  return { jobs: jobs.filter((job) => job.status !== 'recurring'), from, to }
}

type Totals = {
  revenue: number
  completed: number
  /** The completed jobs whose money is in `revenue`: what an average job is
   * the average of. */
  earning: number
  booked: number
  cancelled: number
}

/**
 * The jobs counted, and the money of the ones `hasMoney` says are this
 * list's (`moneyInScope`): a job someone else leads is work done, and its
 * money is in its lead's figures.
 */
function totalsOf(
  jobs: ReadonlyArray<Doc<'jobs'>>,
  hasMoney: (job: Doc<'jobs'>) => boolean,
): Totals {
  const totals: Totals = {
    revenue: 0,
    completed: 0,
    earning: 0,
    booked: 0,
    cancelled: 0,
  }
  for (const job of jobs) {
    if (job.status === 'cancelled') {
      totals.cancelled += 1
      continue
    }
    totals.booked += 1
    // Earned money only, as the dashboard counts it: a booked job has not
    // happened yet.
    if (DONE_STATUSES.has(job.status)) {
      totals.completed += 1
      if (hasMoney(job)) {
        totals.earning += 1
        totals.revenue += job.price
      }
    }
  }
  return totals
}

/**
 * Finished work nobody has invoiced, in scope, oldest first.
 *
 * The whole business reads it by status, so a long history costs nothing; a
 * narrower scope is one person's or one team's jobs, read as every list
 * reads them.
 */
async function uninvoicedInScope(
  ctx: QueryCtx,
  scope: RowScope,
  businessId: Id<'businesses'>,
): Promise<{ jobs: Array<Doc<'jobs'>>; more: boolean }> {
  if (scope.kind !== 'business') {
    const all = await jobsInScope(ctx, scope, { businessId })
    return {
      jobs: all.filter((job) => job.status === 'completed'),
      more: false,
    }
  }
  const jobs = await ctx.db
    .query('jobs')
    .withIndex('by_businessId_and_status_and_scheduledAt', (q) =>
      q.eq('businessId', businessId).eq('status', 'completed'),
    )
    .filter((f) => f.eq(f.field('deletedAt'), undefined))
    .take(UNINVOICED_READ + 1)
  return {
    jobs: jobs.slice(0, UNINVOICED_READ),
    more: jobs.length > UNINVOICED_READ,
  }
}

/** Days a finished job has waited for its invoice, as of `today`. */
function waitedDays(job: Doc<'jobs'>, today: string, timezone: string): number {
  const done = dayKeyOf(job.completedAt ?? job.scheduledAt, timezone)
  return Math.max(0, daysBetween(done, today))
}

function assertDays(range: DayRange, today: string): void {
  if (!isValidRange(range) || !isRealDayKey(today))
    throw new ConvexError('INVALID_RANGE')
}

/**
 * The Analytics page's overview: the figures for a range of days, the same
 * figures for the range it is compared with, a chart's worth of points for
 * both, the work booked ahead and the finished work not yet invoiced.
 *
 * The page says which days (`from`, `to`, and `today` for the two figures
 * that look from now), so nothing here reads a clock. A person who may not
 * see prices gets every count and no money (`redactTotal`), whatever range
 * they ask for.
 */
export const report = query({
  args: {
    businessId: v.id('businesses'),
    /** The range, as day keys in the business's calendar, both counted. */
    from: v.string(),
    to: v.string(),
    /** Today's day key there. */
    today: v.string(),
    compare: v.optional(compareArg),
    /** Narrow to one person's jobs: the whole business's view only. */
    staff: v.optional(v.id('memberships')),
    /** Narrow to jobs that include this service. */
    service: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { businessId, today, service } = args
    const range: DayRange = { from: args.from, to: args.to }
    assertDays(range, today)
    const env = await requireActor(ctx, businessId)
    const business = await ctx.db.get(businessId)
    if (!business) return null
    const timezone = business.timezone
    const scope = env.listScope
    // One person out of a list that is already one person's is no choice.
    const staff = scope.kind === 'business' ? args.staff : undefined
    // A job counts for everyone on it, and its money for its lead only, as
    // Payments counts it (`moneyInScope`): with a person chosen, or in one
    // person's own list, a job someone else leads adds to the jobs and not
    // to the money.
    const hasMoney = (job: Doc<'jobs'>) => moneyInScope(scope, job, staff)

    const before = comparisonRange(range, args.compare ?? 'previous')
    const ahead: DayRange = {
      from: today,
      to: addDaysToKey(today, AHEAD_DAYS - 1),
    }
    const [now, then, coming, waiting] = await Promise.all([
      jobsOn(ctx, scope, businessId, range, timezone),
      before ? jobsOn(ctx, scope, businessId, before, timezone) : null,
      jobsOn(ctx, scope, businessId, ahead, timezone),
      uninvoicedInScope(ctx, scope, businessId),
    ])
    // Who was on each job beside its lead: a shared job is in each person's
    // job counts (lib/jobPeople.ts), and in the totals once.
    const [nowPeople, thenPeople, comingPeople] = await Promise.all([
      scope.kind === 'business'
        ? alsoGoingInWindow(ctx, businessId, now.from, now.to)
        : new Map<Id<'jobs'>, Array<Id<'memberships'>>>(),
      then && staff !== undefined
        ? alsoGoingInWindow(ctx, businessId, then.from, then.to)
        : new Map<Id<'jobs'>, Array<Id<'memberships'>>>(),
      staff !== undefined
        ? alsoGoingInWindow(ctx, businessId, coming.from, coming.to)
        : new Map<Id<'jobs'>, Array<Id<'memberships'>>>(),
    ])

    const keep = (people: People) => (job: Doc<'jobs'>) =>
      isForService(job, service) && isForPerson(job, staff, people)

    // What each filter offers is counted among the jobs the OTHER filter
    // lets through, as on the Schedule: a choice's number is what choosing
    // it would show.
    const serviceCounts = new Map<string, { name: string; count: number }>()
    const personCounts = new Map<Id<'memberships'>, number>()
    for (const job of now.jobs) {
      if (!isCountedJob(job)) continue
      if (isForPerson(job, staff, nowPeople)) {
        for (const name of servicesOf(job)) {
          const key = name.toLowerCase()
          const seen = serviceCounts.get(key)
          if (seen) seen.count += 1
          else serviceCounts.set(key, { name, count: 1 })
        }
      }
      if (isForService(job, service)) {
        for (const membershipId of everyoneOn(job, nowPeople)) {
          personCounts.set(
            membershipId,
            (personCounts.get(membershipId) ?? 0) + 1,
          )
        }
      }
    }

    // A job done for nothing earned what came in before it was waived, not
    // its price (lib/payments.ts), as the dashboard counts it.
    const waived = await earnedOnWaivedJobs(ctx, businessId)
    const earned = (jobs: ReadonlyArray<Doc<'jobs'>>) =>
      jobs.map((job) => {
        const kept = waived.get(job._id)
        return kept === undefined ? job : { ...job, price: kept }
      })
    const current = earned(now.jobs.filter(keep(nowPeople)))
    const earlier = then ? earned(then.jobs.filter(keep(thenPeople))) : null
    const totals = totalsOf(current, hasMoney)
    const beforeTotals = earlier ? totalsOf(earlier, hasMoney) : null

    const grain = grainFor(rangeDays(range))
    const starts = bucketStarts(range, grain)
    const points = starts.map((start) => ({
      start,
      revenue: 0,
      completed: 0,
      beforeRevenue: 0,
      beforeCompleted: 0,
    }))
    const plot = (
      jobs: ReadonlyArray<Doc<'jobs'>>,
      within: DayRange,
      which: 'now' | 'before',
    ) => {
      for (const job of jobs) {
        if (!DONE_STATUSES.has(job.status)) continue
        const dayKey = dayKeyOf(job.scheduledAt, timezone)
        // A range and the one before it are the same number of days, but a
        // month can be a day longer than the one before: past the last
        // point is the last point.
        const at = Math.min(
          Math.max(0, bucketIndex(within, grain, dayKey)),
          points.length - 1,
        )
        const price = hasMoney(job) ? job.price : 0
        if (which === 'now') {
          points[at].revenue += price
          points[at].completed += 1
        } else {
          points[at].beforeRevenue += price
          points[at].beforeCompleted += 1
        }
      }
    }
    plot(current, range, 'now')
    if (earlier && before) plot(earlier, before, 'before')

    const booked = coming.jobs
      .filter(keep(comingPeople))
      .filter((job) => job.status === 'pending' || job.status === 'booked')
    // To bill, as Payments counts it: work from the day the business counts
    // from, less any deposit, and the jobs whose money is this list's. With
    // no technician or service chosen, the card and the list it opens agree;
    // the list has neither filter, so with one it shows more.
    const countsFrom = countsFromOf(business)
    const unbilled = waiting.jobs.filter(
      (job) =>
        isForService(job, service) && hasMoney(job) && counts(job, countsFrom),
    )
    const left = await leftToBill(ctx, businessId, unbilled)
    const old = unbilled.filter(
      (job) => waitedDays(job, today, timezone) > OLD_AFTER_DAYS,
    )
    const sum = (jobs: ReadonlyArray<Doc<'jobs'>>) =>
      jobs.reduce((total, job) => total + job.price, 0)
    const toBill = (jobs: ReadonlyArray<Doc<'jobs'>>) =>
      jobs.reduce((total, job) => total + (left.get(job._id) ?? job.price), 0)

    const people =
      scope.kind === 'business'
        ? await Promise.all(
            [...personCounts.entries()].map(async ([membershipId, count]) => {
              const member = await ctx.db.get(membershipId)
              const user = member
                ? await authComponent.getAnyUserById(ctx, member.userId)
                : null
              return {
                membershipId,
                name: user?.name ?? 'Unassigned',
                colour: member?.colour ?? UNASSIGNED_COLOUR,
                count,
              }
            }),
          )
        : []
    people.sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))

    const money = (cents: number) => redactTotal(env.caps, cents)
    const wire = (t: Totals) => ({
      revenue: money(t.revenue),
      completed: t.completed,
      booked: t.booked,
      cancelled: t.cancelled,
      averageJob: money(
        // To the dollar: an average to the cent is a precision nobody has.
        t.earning > 0 ? Math.round(t.revenue / t.earning / 100) * 100 : 0,
      ),
    })

    return {
      scope: wireScope(scope),
      pricesHidden: hidePrices(env.caps),
      range,
      comparison: before,
      grain,
      totals: wire(totals),
      before: beforeTotals ? wire(beforeTotals) : null,
      series: points.map((point) => ({
        start: point.start,
        revenue: money(point.revenue),
        completed: point.completed,
        beforeRevenue: before ? money(point.beforeRevenue) : null,
        beforeCompleted: before ? point.beforeCompleted : null,
      })),
      // Every job booked, and the money of the ones that are this list's.
      bookedAhead: {
        days: AHEAD_DAYS,
        count: booked.length,
        value: money(sum(booked.filter(hasMoney))),
      },
      // The counts travel with the values, as on the dashboard: one job
      // waiting beside a hidden total would say its price.
      uninvoiced: {
        count: money(unbilled.length),
        value: money(toBill(unbilled)),
        oldCount: money(old.length),
        oldValue: money(toBill(old)),
        oldAfterDays: OLD_AFTER_DAYS,
        more: waiting.more,
      },
      services: [...serviceCounts.values()]
        .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
        .slice(0, SERVICES_OFFERED),
      people,
    }
  },
})

/** Most properties one breakdown looks up: each is a document read, its
 * client another, and its earliest jobs a third (is the client new?), so
 * three thousand of a query's 4,096 reads at most. Past it the
 * answer says it is part of the picture (`partial`). */
const PLACES_READ = 1000

/** Most rows a breakdown lists, most first. */
const ROWS_LISTED = 20

/** Most running services read to value what is booked to repeat. */
const RECURRENCES_READ = 1000

/** Most report emails of one outcome counted, newest first. */
const EMAILS_READ = 500

type Tally = { completed: number; revenue: number }

function add<TKey>(into: Map<TKey, Tally>, key: TKey, revenue: number): void {
  const tally = into.get(key) ?? { completed: 0, revenue: 0 }
  tally.completed += 1
  tally.revenue += revenue
  into.set(key, tally)
}

/** Whether a lead is someone this scope covers. */
function isInScopeOf(scope: RowScope, lead: Id<'memberships'>): boolean {
  if (scope.kind === 'business') return true
  if (scope.kind === 'own') return scope.membershipId === lead
  return scope.membershipIds.includes(lead)
}

/** Visits a year for a service that repeats this often. */
function visitsPerYear(recurrence: Doc<'recurrences'>): number {
  const { count, unit } = intervalOf(recurrence)
  const perYear = { day: 365, week: 52, month: 12, year: 1 }[unit]
  return perYear / Math.max(1, count)
}

/**
 * Where a range's finished work came from: by service, by who led it, by
 * client and by suburb, with what is booked to repeat and how the range's
 * report emails went. The cards under the Analytics overview.
 *
 * A query of its own, so the overview's figures never wait for the property
 * and client of every job. Finished jobs only (completed, invoiced or paid), dated
 * as `report` dates them, and narrowed by the same service and person.
 */
export const breakdowns = query({
  args: {
    businessId: v.id('businesses'),
    from: v.string(),
    to: v.string(),
    staff: v.optional(v.id('memberships')),
    service: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { businessId, service } = args
    const range: DayRange = { from: args.from, to: args.to }
    if (!isValidRange(range)) throw new ConvexError('INVALID_RANGE')
    const env = await requireActor(ctx, businessId)
    const business = await ctx.db.get(businessId)
    if (!business) return null
    const scope = env.listScope
    const whole = scope.kind === 'business'
    const staff = whole ? args.staff : undefined

    const now = await jobsOn(ctx, scope, businessId, range, business.timezone)
    const people: People =
      staff !== undefined
        ? await alsoGoingInWindow(ctx, businessId, now.from, now.to)
        : new Map()
    const waived = await earnedOnWaivedJobs(ctx, businessId)
    const done = now.jobs
      .filter(
        (job) =>
          DONE_STATUSES.has(job.status) &&
          isForService(job, service) &&
          isForPerson(job, staff, people),
      )
      // Earned, as `report` counts it: a job done for nothing earned what
      // came in before it was waived, and a job someone else leads earned
      // this list nothing (`moneyInScope`): it is work done, and its money
      // is in its lead's figures.
      .map((job) => {
        if (!moneyInScope(scope, job, staff)) return { ...job, price: 0 }
        const kept = waived.get(job._id)
        return kept === undefined ? job : { ...job, price: kept }
      })

    const byService = new Map<string, Tally & { name: string }>()
    const byLead = new Map<Id<'memberships'>, Tally>()
    const byProperty = new Map<Id<'properties'>, Tally>()
    let recurringDone = 0
    let recurringRevenue = 0
    for (const job of done) {
      // A job for several services is one job under each, with its price
      // shared between them, so the services add up to the range's revenue.
      const names = servicesOf(job)
      for (const name of names) {
        const key = name.toLowerCase()
        const tally = byService.get(key) ?? { name, completed: 0, revenue: 0 }
        tally.completed += 1
        tally.revenue += job.price / names.length
        byService.set(key, tally)
      }
      add(byLead, job.assignedMembershipId, job.price)
      add(byProperty, job.propertyId, job.price)
      if (job.recurrenceId) {
        recurringDone += 1
        recurringRevenue += job.price
      }
    }

    // The busiest properties first, so a cut-off loses the least.
    const places = [...byProperty.entries()].sort(
      (a, b) => b[1].completed - a[1].completed,
    )
    const read = places.slice(0, PLACES_READ)
    const properties = await Promise.all(
      read.map(([propertyId]) => ctx.db.get(propertyId)),
    )
    // Whether each property was worked at before the range: its earliest
    // jobs, by when they were booked. A client's record can be far older or
    // newer than their first job (an import makes every client "new" on the
    // day it ran), so new is decided by the work, not the record.
    const workedBefore = await Promise.all(
      read.map(async ([propertyId]) => {
        const earliest = await ctx.db
          .query('jobs')
          .withIndex('by_property', (q) => q.eq('propertyId', propertyId))
          .take(5)
        return earliest.some(
          (job) =>
            job.scheduledAt < now.from &&
            isCountedJob(job) &&
            job.deletedAt === undefined,
        )
      }),
    )
    const clientIds = [
      ...new Set(properties.flatMap((p) => (p ? [p.clientId] : []))),
    ]
    const clientDocs = await Promise.all(clientIds.map((id) => ctx.db.get(id)))
    const clientOf = new Map(
      clientDocs.flatMap((c) => (c ? [[c._id, c] as const] : [])),
    )

    const returning = new Set<Id<'clients'>>()
    const bySuburb = new Map<string, Tally & { suburb: string }>()
    const byClient = new Map<Id<'clients'>, Tally>()
    const byKind = {
      person: { completed: 0, revenue: 0 },
      business: { completed: 0, revenue: 0 },
    }
    read.forEach(([, tally], i) => {
      const property = properties[i]
      if (!property) return
      if (workedBefore[i]) returning.add(property.clientId)
      const suburb = property.suburb.trim()
      if (suburb) {
        const key = suburb.toLowerCase()
        const area = bySuburb.get(key) ?? { suburb, completed: 0, revenue: 0 }
        // Typed "BAYSWATER" at one address and "Bayswater" at another: one
        // suburb, named as it is written anywhere that isn't all capitals.
        if (area.suburb === area.suburb.toUpperCase()) area.suburb = suburb
        area.completed += tally.completed
        area.revenue += tally.revenue
        bySuburb.set(key, area)
      }
      const client = clientOf.get(property.clientId)
      if (!client) return
      const seen = byClient.get(client._id) ?? { completed: 0, revenue: 0 }
      seen.completed += tally.completed
      seen.revenue += tally.revenue
      byClient.set(client._id, seen)
      byKind[client.kind].completed += tally.completed
      byKind[client.kind].revenue += tally.revenue
    })
    // New is a client with no job before the range at any property worked
    // at within it.
    let newClients = 0
    let newClientJobs = 0
    for (const [clientId, tally] of byClient) {
      if (!returning.has(clientId)) {
        newClients += 1
        newClientJobs += tally.completed
      }
    }

    const running = (
      await ctx.db
        .query('recurrences')
        .withIndex('by_business_active', (q) =>
          q.eq('businessId', businessId).eq('active', true),
        )
        .take(RECURRENCES_READ)
    ).filter(
      (r) =>
        r.deletedAt === undefined &&
        isInScopeOf(scope, r.assignedMembershipId) &&
        (staff === undefined || r.assignedMembershipId === staff) &&
        (service === undefined ||
          splitJobTypes(r.jobType).some(
            (name) => name.toLowerCase() === service.trim().toLowerCase(),
          )),
    )

    // Every email of the business's reports is the owner's to see; a
    // narrower view has its own reports' emails in each report.
    const emails = whole
      ? Object.fromEntries(
          await Promise.all(
            (['sent', 'failed', 'bounced'] as const).map(async (status) => {
              const rows = await ctx.db
                .query('reportDeliveries')
                .withIndex('by_business_status', (q) =>
                  q.eq('businessId', businessId).eq('status', status),
                )
                .order('desc')
                .take(EMAILS_READ)
              return [
                status,
                rows.filter(
                  (row) => row.createdAt >= now.from && row.createdAt < now.to,
                ).length,
              ] as const
            }),
          ),
        )
      : null

    const team = whole
      ? await Promise.all(
          [...byLead.entries()].map(async ([membershipId, tally]) => {
            const member = await ctx.db.get(membershipId)
            const user = member
              ? await authComponent.getAnyUserById(ctx, member.userId)
              : null
            return {
              membershipId,
              name: user?.name ?? 'Unassigned',
              colour: member?.colour ?? UNASSIGNED_COLOUR,
              ...tally,
            }
          }),
        )
      : []

    const hidden = hidePrices(env.caps)
    const money = (cents: number) => redactTotal(env.caps, Math.round(cents))
    // By money for someone who sees it, by jobs for someone who doesn't:
    // an order by revenue would say who paid most without the figures.
    const ranked = <T extends Tally>(rows: Array<T>) =>
      rows
        .sort((a, b) =>
          hidden
            ? b.completed - a.completed
            : b.revenue - a.revenue || b.completed - a.completed,
        )
        .slice(0, ROWS_LISTED)
        .map((row): Omit<T, 'revenue'> & { revenue: number | null } => ({
          ...row,
          revenue: money(row.revenue),
        }))

    return {
      scope: wireScope(scope),
      pricesHidden: hidden,
      /** More properties had finished work than were looked up: the client
       * and suburb figures cover the busiest of them. */
      partial: places.length > read.length,
      completed: done.length,
      revenue: money(done.reduce((total, job) => total + job.price, 0)),
      services: ranked([...byService.values()]),
      team: ranked(team),
      clients: {
        served: byClient.size,
        new: newClients,
        newJobs: newClientJobs,
        person: { ...byKind.person, revenue: money(byKind.person.revenue) },
        business: {
          ...byKind.business,
          revenue: money(byKind.business.revenue),
        },
        top: ranked(
          [...byClient.entries()].map(([clientId, tally]) => ({
            clientId,
            name: clientOf.get(clientId)?.name ?? 'Client removed',
            ...tally,
          })),
        ),
      },
      areas: ranked([...bySuburb.values()]),
      recurring: {
        services: running.length,
        more: running.length >= RECURRENCES_READ,
        yearlyValue: money(
          running.reduce((total, r) => total + r.price * visitsPerYear(r), 0),
        ),
        completed: recurringDone,
        revenue: money(recurringRevenue),
      },
      emails: emails as {
        sent: number
        failed: number
        bounced: number
      } | null,
      emailsCapped: EMAILS_READ,
    }
  },
})

/** Most finished jobs checked for a report, newest first: each is a read of
 * its reports, which are the heaviest documents there are. Past it the
 * answer says so (`more`). */
const PAPERWORK_CHECKED = 150

/** Most jobs with no report listed, newest first. */
const PAPERWORK_LISTED = 25

/**
 * Finished jobs in a range that should have left a report behind and have
 * none finalised: the Paperwork card on Analytics.
 *
 * "Should" is the rule completing a job uses (`assertReportIssued` in
 * jobs.ts): any of its services has a form in the business's own list. A
 * draft does not count, nor a report in the Recycle bin. A query of its own,
 * because it reads reports and nothing else on the page does.
 */
export const paperwork = query({
  args: {
    businessId: v.id('businesses'),
    from: v.string(),
    to: v.string(),
    staff: v.optional(v.id('memberships')),
    service: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { businessId, service } = args
    const range: DayRange = { from: args.from, to: args.to }
    if (!isValidRange(range)) throw new ConvexError('INVALID_RANGE')
    const env = await requireActor(ctx, businessId)
    const business = await ctx.db.get(businessId)
    if (!business) return null
    const scope = env.listScope
    const staff = scope.kind === 'business' ? args.staff : undefined

    const now = await jobsOn(ctx, scope, businessId, range, business.timezone)
    const people: People =
      staff !== undefined
        ? await alsoGoingInWindow(ctx, businessId, now.from, now.to)
        : new Map()
    const jobTypes = await loadJobTypes(ctx, businessId)
    const done = now.jobs.filter(
      (job) =>
        DONE_STATUSES.has(job.status) &&
        isForService(job, service) &&
        isForPerson(job, staff, people),
    )
    // Each of the business's own templates is read once, however many jobs
    // name it.
    const startable = new Map<Id<'customReportTemplates'>, Promise<boolean>>()
    const should = await Promise.all(
      done.map((job) =>
        jobFormDue(ctx, businessId, job.jobType, jobTypes, startable),
      ),
    )
    const due = done
      .filter((_, i) => should[i])
      .sort((a, b) => b.scheduledAt - a.scheduledAt)
    const checked = due.slice(0, PAPERWORK_CHECKED)

    const issued = await Promise.all(
      checked.map(async (job) => {
        const reports = await ctx.db
          .query('reports')
          .withIndex('by_job', (q) => q.eq('jobId', job._id))
          .take(10)
        return reports.some(
          (written) =>
            written.businessId === businessId &&
            written.status === 'finalised' &&
            written.deletedAt === undefined,
        )
      }),
    )
    const missing = checked.filter((_, i) => !issued[i])

    const listed = await Promise.all(
      missing.slice(0, PAPERWORK_LISTED).map(async (job) => {
        const property = await ctx.db.get(job.propertyId)
        const client = property ? await ctx.db.get(property.clientId) : null
        return {
          jobId: job._id,
          jobNumber: job.jobNumber ?? null,
          client: client?.name ?? 'Client removed',
          suburb: property?.suburb ?? '',
          jobType: job.jobType,
          dayKey: dayKeyOf(job.scheduledAt, business.timezone),
        }
      }),
    )

    return {
      /** Finished jobs that should have a report, of those checked. */
      checked: checked.length,
      missing: missing.length,
      jobs: listed,
      /** More finished jobs were due a report than were checked. */
      more: due.length > checked.length,
    }
  },
})

/** Most payments in a range that are counted, newest first: as many as
 * Payments' own Paid in reads (`PAID_ROWS`). Each costs a read of its job,
 * against a query's 4,096. Past it the answer says so (`more`). */
const PAYMENTS_READ = 1000

/**
 * How the money that came in during a range was paid: a count and a total
 * for each method, most money first. The "How you were paid" card on
 * Analytics.
 *
 * Counted as Payments' own Paid in is (`payments.paidIn`): payments received
 * in the range on jobs in the list, whose money is the list's (`paidInScope`),
 * not removed. No charge moved no money and is left out. Dated by the day the money was received, which is
 * not the day the job was done: a range's payments and its revenue are two
 * different sums, and the card says so.
 */
export const payments = query({
  args: {
    businessId: v.id('businesses'),
    from: v.string(),
    to: v.string(),
    staff: v.optional(v.id('memberships')),
    service: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { businessId, service } = args
    const range: DayRange = { from: args.from, to: args.to }
    if (!isValidRange(range)) throw new ConvexError('INVALID_RANGE')
    const env = await requireActor(ctx, businessId)
    const business = await ctx.db.get(businessId)
    if (!business) return null
    const scope = env.listScope
    const staff = scope.kind === 'business' ? args.staff : undefined
    const from = startOfDayInZone(range.from, business.timezone)
    const to = startOfDayInZone(addDaysToKey(range.to, 1), business.timezone)

    const read = await ctx.db
      .query('payments')
      .withIndex('by_businessId_and_receivedAt', (q) =>
        q
          .eq('businessId', businessId)
          .gte('receivedAt', from)
          .lt('receivedAt', to),
      )
      .order('desc')
      .take(PAYMENTS_READ + 1)

    // Each job once, however many payments it took.
    const jobsById = new Map<Id<'jobs'>, Promise<Doc<'jobs'> | null>>()
    const visibleJob = (jobId: Id<'jobs'>) => {
      const asked = jobsById.get(jobId)
      if (asked) return asked
      const pending = (async () => {
        const job = unbinned(await ctx.db.get(jobId))
        if (!job || job.businessId !== businessId) return null
        return (await jobInScope(ctx, scope, job)) ? job : null
      })()
      jobsById.set(jobId, pending)
      return pending
    }

    const methods = new Map<
      Doc<'payments'>['method'],
      { count: number; value: number }
    >()
    let count = 0
    let value = 0
    for (const row of read.slice(0, PAYMENTS_READ)) {
      if (row.removedAt !== undefined || row.amount === 0) continue
      const job = await visibleJob(row.jobId)
      if (!job || !isForService(job, service)) continue
      // Whose money it is: whoever it was marked for, else the job's lead,
      // as Paid in counts it (`paidInScope`). A shared job's payment is one
      // person's, never each of theirs.
      if (!paidInScope(scope, row, job, staff)) continue
      const tally = methods.get(row.method) ?? { count: 0, value: 0 }
      tally.count += 1
      tally.value += row.amount
      methods.set(row.method, tally)
      count += 1
      value += row.amount
    }

    const hidden = hidePrices(env.caps)
    return {
      pricesHidden: hidden,
      count,
      value: redactTotal(env.caps, value),
      methods: [...methods.entries()]
        .sort((a, b) =>
          hidden ? b[1].count - a[1].count : b[1].value - a[1].value,
        )
        .map(([method, tally]) => ({
          method,
          count: tally.count,
          value: redactTotal(env.caps, tally.value),
        })),
      more: read.length > PAYMENTS_READ,
    }
  },
})
