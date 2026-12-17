import { ConvexError, v } from 'convex/values'
import { paginationOptsValidator } from 'convex/server'
import { mutation, query } from './_generated/server'
import { authComponent } from './auth'
import {
  addDaysToKey,
  dayKeyOf,
  endOfDayInZone,
  startOfDayInZone,
  todayKeyInZone,
} from './lib/dates'
import {
  activateLeadAt,
  checkPropertyTarget,
  moveSiteToNewClient,
  newClientFields,
  newPropertyFields,
  resolvePropertyId,
  withClient,
} from './properties'
import { jobFormDue } from './lib/jobForms'
import { canonicalLabelFor, loadJobTypes } from './lib/jobTypeList'
import { bookedJobStatus, settableJobStatus } from './schema'
import type { Doc, Id } from './_generated/dataModel'
import { canDispatchTo, isInScope, writeAttribution } from './lib/capabilities'
import { factsFromMembership } from './lib/membershipFacts'
import {
  jobsInScope,
  jobsNewestFirst,
  narrowToPerson,
  projectionsInScope,
} from './lib/jobScope'
import { isBinned, unbinned } from './lib/bin'
import {
  insertJobNote,
  insertJobNoteOnce,
  jobNotePreview,
  relinkJobNotes,
} from './notes'
import { heldAnywhere } from './lib/fileClaims'
import { CLAIM_WINDOW_MS } from './lib/products'
import {
  assertStatusChange,
  entersDone,
  initialJobStatus,
  detailsLocked,
  detailsLockedError,
  finishedStatus,
  followMoney,
  invoiceStamp,
  isCountedJob,
  orderForDay,
  setJobStatus,
} from './lib/jobStatus'
import { moneyOnJob, paymentOnCard } from './lib/payments'
import { hidePrices, redactJob } from './lib/prices'
import { startedWithOf } from './lib/seriesStart'
import { HORIZON_DAYS, intervalOf } from './lib/recurrence'
import { contactPersonOf } from './lib/contactPerson'
import type { RowScope } from './lib/capabilities'
import type { ActorEnvelope, WriteEnvelope } from './lib/actor'
import type { JobActivityAction, JobActivityExtra } from './lib/jobActivity'
import type { MutationCtx, QueryCtx } from './_generated/server'
import { listsEverything, requireActor, requireWriteActor } from './lib/actor'
import { recordAudit, recordOnBehalf } from './lib/audit'
import { recordJobActivity } from './lib/jobActivity'
import {
  isTheirWork,
  mayEditJob,
  mayEditThisJob,
  requireBookable,
  requireEditableJob,
} from './lib/jobAccess'
import { UNASSIGNED_COLOUR } from './lib/colours'
import {
  alsoGoingFor,
  alsoGoingInWindow,
  alsoGoingOf,
  everyoneOn,
  inScope,
  jobInScope,
  setAlsoGoing,
  sharedJobIdsInRange,
  syncAlsoGoingDate,
  tidyAlsoGoing,
} from './lib/jobPeople'
import { normaliseWorkOrder } from './lib/workOrder'
import {
  OPEN_WORK_LIMIT,
  isDayKey,
  isOpenStatus,
  openWorkCovers,
  openWorkSpan,
  slotOf,
  slotShown,
} from './lib/siteWork'
import { normaliseJobNotes } from './lib/jobNotes'
import { requireMembership } from './lib/access'
import {
  checkClientRequestId,
  clientRequestIdArg,
  jobMadeBy,
  noteRepeat,
} from './lib/clientRequest'
import { asMembershipArg, requireOutboxSender } from './lib/outboxGuards'
import {
  automaticMoveOf,
  automaticSeriesMoveOf,
  backstop,
  matchCheckArg,
  matchedOn,
  proposedOf,
  siteCheckArg,
} from './lib/findSame'
import { siteKey } from './lib/contactKeys'
import { markClientForXero } from './lib/xeroHooks'
import type { AutomaticMove } from './lib/findSame'
import type { Infer } from 'convex/values'
import { noteMatchHints } from './clientMatchHints'

/**
 * Hands out the next human-sayable job number for a business and advances
 * the counter in the same mutation — safe under Convex's transactional
 * guarantees even when called more than once in one execution (recurrence
 * materialisation books several jobs per run).
 */
export async function allocateJobNumber(
  ctx: MutationCtx,
  businessId: Id<'businesses'>,
): Promise<number> {
  const business = await ctx.db.get(businessId)
  const current = business?.nextJobNumber ?? 1
  await ctx.db.patch(businessId, { nextJobNumber: current + 1 })
  return current
}

/**
 * Reads in a window, filtered to what this member may see. A subcontractor
 * without "Other people's jobs" (`otherSchedules`) never has another person's job loaded at all, rather
 * than having it loaded and hidden in the UI (§6.5).
 */
export async function jobsInRange(
  ctx: QueryCtx,
  scope: RowScope,
  businessId: Id<'businesses'>,
  from: number,
  to: number,
): Promise<Array<Doc<'jobs'>>> {
  const jobs = await jobsInScope(ctx, scope, { businessId, from, to })
  // Neither a cancellation nor a projection is work that has been BOOKED.
  //
  // This is the counting read: the week strip's dots, the month grid's
  // counts, the desktop team legend, analytics. A projected visit is the
  // engine's guess about a date nobody has confirmed, and folding it into
  // those totals tells an owner they have a fortnight's work booked when they
  // have one job and a standing arrangement.
  //
  // `listDay` deliberately does NOT read through here — it shows a projection
  // whose day has arrived, because a due visit nobody can see is a service
  // silently missed. Shown there, counted nowhere. The distinction is
  // future-vs-due, and it lives in `listDay` because this function has no day
  // to compare against.
  return jobs.filter(isCountedJob)
}

async function decorate(
  ctx: QueryCtx,
  env: ActorEnvelope,
  jobs: Array<Doc<'jobs'>>,
  // Series the caller has already read, so they are not read again.
  knownSeries: Array<Doc<'recurrences'>> = [],
  opts: {
    /**
     * Keep the caller's order rather than sorting by `scheduledAt`. A list
     * read newest-BOOKED first (the Job tab) is in index order already, and
     * a page sorted by date would no longer join onto the next one.
     */
    keepOrder?: boolean
    /**
     * How the people also going are read. 'window' is one range read over
     * the jobs' dates — right for a day, a week or a month. 'perJob' is one
     * small indexed read a job — right for a list ordered by when jobs were
     * booked, whose dates can span years, where the window read would
     * collect every shared row of the business in between.
     */
    alsoGoing?: 'window' | 'perJob'
  } = {},
) {
  // Resolving a name means a call into the auth component, so each assignee is
  // looked up once per query rather than once per job — the same memoisation
  // `listWeek` already does for colours. The map holds the in-flight promise,
  // not the resolved string: `Promise.all` below starts every job at once, so
  // caching only settled values would let a day's worth of jobs all miss for
  // the same assignee before any of them had written an answer back.
  const names = new Map<Id<'memberships'>, Promise<string>>()
  const nameOf = (membershipId: Id<'memberships'>, userId?: string) => {
    const inFlight = names.get(membershipId)
    if (inFlight) return inFlight

    const pending = (async () => {
      const user = userId
        ? await authComponent.getAnyUserById(ctx, userId)
        : null
      return user?.name ?? ''
    })()
    names.set(membershipId, pending)
    return pending
  }

  // The series behind a recurring visit, for the card's "Every 2 weeks". Read
  // once per series per query, not once per visit — a day holds a few visits
  // of one series, the Job tab up to 200 — and memoised the same way, on the
  // in-flight promise.
  const series = new Map<Id<'recurrences'>, Promise<Doc<'recurrences'> | null>>(
    knownSeries.map((r) => [r._id, Promise.resolve(r)]),
  )
  const seriesOf = (recurrenceId: Id<'recurrences'>) => {
    const inFlight = series.get(recurrenceId)
    if (inFlight) return inFlight
    const pending = ctx.db.get(recurrenceId)
    series.set(recurrenceId, pending)
    return pending
  }

  // Each business client's contact person (lib/contactPerson.ts), for the
  // card's Contact line. Once per client per query, not once per visit — a
  // shop on a weekly service fills the Job tab — memoised on the in-flight
  // promise like the two above.
  const contactPeople = new Map<
    Id<'clients'>,
    Promise<{ name: string; phone: string | undefined } | null>
  >()
  const contactPersonOfClient = (client: Doc<'clients'> | null) => {
    if (!client) return Promise.resolve(null)
    const inFlight = contactPeople.get(client._id)
    if (inFlight) return inFlight
    const pending = contactPersonOf(ctx, client)
    contactPeople.set(client._id, pending)
    return pending
  }

  // Everyone also going on these jobs (lib/jobPeople.ts), in one range read
  // over their dates rather than one read per job: a list of a thousand
  // projected visits must not spend a thousand of its reads finding nobody.
  const dates = jobs.map((job) => job.scheduledAt)
  const people =
    jobs.length === 0
      ? new Map<Id<'jobs'>, Array<Id<'memberships'>>>()
      : opts.alsoGoing === 'perJob'
        ? await alsoGoingFor(ctx, jobs)
        : await alsoGoingInWindow(
            ctx,
            jobs[0].businessId,
            Math.min(...dates),
            Math.max(...dates) + 1,
          )

  return Promise.all(
    jobs
      // A stable sort that keeps the caller's order when asked to.
      .sort((a, b) => (opts.keepOrder ? 0 : a.scheduledAt - b.scheduledAt))
      .map(async (job) => {
        const property = await ctx.db.get(job.propertyId)
        const client = property ? await ctx.db.get(property.clientId) : null
        const assignee = await ctx.db.get(job.assignedMembershipId)
        const recurrence = job.recurrenceId
          ? await seriesOf(job.recurrenceId)
          : null
        const contactPerson = await contactPersonOfClient(client)
        return {
          ...redactJob(env.caps, job),
          // The card shows "street, suburb" on one line, the street giving
          // way first when it is long (Lists and cards in the design guide);
          // its Map takes both.
          addressLine: property?.addressLine ?? '',
          suburb: property?.suburb ?? '',
          postcode: property?.postcode ?? '',
          // For the forecast: a suburb is found in its own state, which is
          // not always the business's (a Perth business's Darwin job).
          propertyState: property?.state ?? '',
          clientName: client?.name ?? '',
          // With the site contact below, for who the card's Call dials
          // (convex/lib/siteContact.ts: a business site's own contact wins).
          // Added beside `clientPhone`, never folded into it: an older
          // frontend still live while this backend ships reads `clientPhone`
          // as the client's line, and would dial the site under its name.
          clientKind: client?.kind,
          siteContactName: property?.siteContactName ?? '',
          siteContactPhone: property?.siteContactPhone ?? '',
          // For the card's Call. The same number the job detail sheet dials
          // (`get` embeds the whole client), read off a document this row
          // loads anyway — and the client book is open to everyone who can
          // see the job (`clients.directory` is 'always' for every role).
          clientPhone: client?.phone ?? '',
          // For the card's Email: the address the job sheet's Email uses,
          // off the same document, with the same exposure as the phone.
          clientEmail: client?.email ?? '',
          // A business client's contact person, for the card's Contact line:
          // who to ask for on the business's line, and who Call rings when
          // they have a number of their own (lib/siteContact.ts). Beside
          // `clientPhone`, never folded into it, for the same reason as the
          // site contact. The same exposure as the client's own number: the
          // job sheet shows them too, and `clientContacts.list` is open to
          // whoever has the client book.
          contactPersonName: contactPerson?.name ?? '',
          contactPersonPhone: contactPerson?.phone ?? '',
          // How often the visit's series repeats, for the card's indicator —
          // only while the series is running, as the job sheet shows it, so
          // a visit left over from a stopped series does not read as one
          // that will come round again.
          repeats: recurrence?.active ? intervalOf(recurrence) : undefined,
          assigneeColour: assignee?.colour ?? UNASSIGNED_COLOUR,
          assigneeName: assignee
            ? await nameOf(job.assignedMembershipId, assignee.userId)
            : '',
          // Everyone also going beside the lead (lib/jobPeople.ts), each with
          // their own colour and name for the card's Technicians row. Beside
          // `assignee*`, never folded into it: an older build reads those as
          // the job's one person.
          alsoGoing: await Promise.all(
            (people.get(job._id) ?? []).map(async (membershipId) => {
              const member = await ctx.db.get(membershipId)
              return {
                _id: membershipId,
                colour: member?.colour ?? UNASSIGNED_COLOUR,
                name: member ? await nameOf(membershipId, member.userId) : '',
              }
            }),
          ),
          // The card's Note row: the job's newest note in Notes.
          notePreview: await jobNotePreview(ctx, job._id),
          // The line by the card's price: how a finished job was paid, or
          // what is owing. Absent until the work is done.
          payment: await paymentOnCard(ctx, env.caps, job),
        }
      }),
  )
}

/**
 * How far BACK a projection that nobody actioned is carried forward.
 *
 * Symmetric with the forward horizon, and bounded for the same reason: this
 * is a date-range scan, and "every projection ever" has no ceiling. Anything
 * older than this is still listed in the Recurring Job view, which reads the
 * same window — so nothing becomes permanently invisible, it just stops
 * chasing you on today's schedule after six months of being ignored.
 */
const OVERDUE_LOOKBACK_DAYS = HORIZON_DAYS

const DAY_MS = 24 * 60 * 60 * 1000

/**
 * Projected visits whose day has passed and which nobody has acted on.
 *
 * The failure this exists to catch: a recurring visit comes due, nobody opens
 * that day, and the service never happens. There is no empty slot to notice —
 * the job was never `pending`, so nothing looks wrong anywhere. Carried
 * forward onto today, the way an unpaid invoice does not vanish tomorrow.
 */
async function overdueRecurring(
  ctx: QueryCtx,
  scope: RowScope,
  businessId: Id<'businesses'>,
  startOfToday: number,
): Promise<Array<Doc<'jobs'>>> {
  // Projections alone, by their own index: this is read on every page (the
  // nav badge), and reading every booked job of the last six months only to
  // drop it made each booking anywhere in that window re-run it.
  return projectionsInScope(ctx, scope, {
    businessId,
    from: startOfToday - OVERDUE_LOOKBACK_DAYS * DAY_MS,
    to: startOfToday,
  })
}

/**
 * How many of them there are, for the badge in the nav.
 *
 * Its own query, deliberately without `decorate`: this is read on every page
 * — that is the point of it, since a badge nobody has to navigate to is what
 * actually prevents the miss — and `decorate` resolves an assignee name per
 * job through the auth component. A count needs none of that.
 */
export const overdueRecurringCount = query({
  args: { businessId: v.id('businesses') },
  handler: async (ctx, { businessId }) => {
    const env = await requireActor(ctx, businessId)
    const business = await ctx.db.get(businessId)
    if (!business) return 0

    const startOfToday = startOfDayInZone(
      todayKeyInZone(business.timezone),
      business.timezone,
    )
    return (
      await overdueRecurring(ctx, env.listScope, businessId, startOfToday)
    ).length
  },
})

// Kept on phones: a renamed or removed field means bumping KEPT_SHAPE.
export const listDay = query({
  args: {
    businessId: v.id('businesses'),
    dayKey: v.string(), // "YYYY-MM-DD" in the tenant's timezone
  },
  handler: async (ctx, { businessId, dayKey }) => {
    const env = await requireActor(ctx, businessId)
    const business = await ctx.db.get(businessId)
    if (!business) return []

    const from = startOfDayInZone(dayKey, business.timezone)
    const to = endOfDayInZone(dayKey, business.timezone)

    /**
     * The one place a projected visit IS shown on the schedule: its own day,
     * once that day has arrived.
     *
     * Hiding `recurring` is about not burying the calendar under six months
     * of machine-generated work — a visit ninety days out is noise. A visit
     * due TODAY is the opposite: for a pest business, recurring treatments
     * happening on time IS the product, and a due visit that appears on no
     * schedule is a service silently missed. There is no empty slot to notice
     * and no card to chase, just a customer who did not get treated.
     *
     * So the rule is future-vs-due, not recurring-vs-not. It stays out of
     * every COUNT either way (`jobsInRange` above, which is what the week
     * strip, the month grid, the team legend and the dashboard read): a
     * projection is not work anybody has committed to until it is actioned,
     * and the count is of real bookings. Shown, not counted.
     */
    const todayKey = todayKeyInZone(business.timezone)
    const dayHasArrived = dayKey <= todayKey
    const jobs = (
      await jobsInScope(ctx, env.listScope, { businessId, from, to })
    ).filter(
      (j) =>
        j.status !== 'cancelled' && (j.status !== 'recurring' || dayHasArrived),
    )

    /**
     * ...and today also carries forward everything that came due and was
     * never acted on.
     *
     * Showing a due visit on its own day only helps the person who opens that
     * day. Miss it and the window shuts: tomorrow it is behind a back
     * button, and the service quietly never happens. The day it fails is
     * precisely the day nobody was looking, so the fix cannot be "look on the
     * right day". These are still counted nowhere.
     */
    if (dayKey === todayKey) {
      jobs.push(
        ...(await overdueRecurring(ctx, env.listScope, businessId, from)),
      )
    }

    // Completed work sinks to the bottom of the day (lib/jobStatus.ts), so
    // the card that moves when a job is finished moves for every viewer at
    // once — the day's cards and the Week View render this order as given.
    return orderForDay(await decorate(ctx, env, jobs))
  },
})

/**
 * How many jobs the Job tab holds. Bounded because jobs are the fastest-growing
 * table in the app — one recurring series projects six months of them — and a
 * list nobody scrolls to the end of does not need to be complete. The page says
 * so when it is showing a capped list.
 */
const JOB_LIST_LIMIT = 200

/** Every status but `recurring`: every job somebody booked (schema.ts
 * `bookedJobStatus`). */
const BOOKED_STATUSES = bookedJobStatus.members.map((m) => m.value)

/**
 * The Job tab's order: when each job was booked (the default, and what an
 * older app always gets), or the day of the visit — both newest first.
 */
const jobListSort = v.union(v.literal('booked'), v.literal('visit'))

/**
 * The Job tab's list: every job in scope that somebody booked, most recently
 * booked first, whatever its status and whatever day it is on. Cancelled jobs
 * are included — the status filter is the reader's to set, and a list that
 * silently omits them would make "Cancelled" an empty filter.
 *
 * Projected `recurring` visits are NOT (Phase 4, from the Phase 3 carry-
 * forward). They are the engine's projections of a series, read on purpose in
 * the Recurring Job view one tab across and counted there as series; here
 * they buried the booked work under six months of them and put projections
 * into the tab's "N jobs". They are left out by the read itself — one indexed
 * scan per status that a person can set (`jobsNewestFirst`) — because they
 * are the newest rows, and dropping them after a fixed-size read would empty
 * the page.
 */
export const list = query({
  args: {
    businessId: v.id('businesses'),
    // One status, filtered here rather than on the phone, so "Completed"
    // means the newest `limit` completed jobs and not the completed ones
    // among the newest `limit`. Optional: an older app asks without it and
    // filters what it gets, as it always has.
    status: v.optional(bookedJobStatus),
    /**
     * One person's jobs: the ones they lead and the ones they are also going
     * on, within what this list already shows (`narrowToPerson`). The
     * whole business's list comes here for it too: one person's work is
     * short enough to read whole, and a page's cursor could not follow the
     * people also going (see `listPage`).
     *
     * A string, not an id: it comes from the page's address, and a link
     * someone mistyped is a list with nobody's jobs in it, not a refusal.
     */
    staffId: v.optional(v.string()),
    sort: v.optional(jobListSort),
  },
  handler: async (ctx, { businessId, status, staffId, sort }) => {
    const env = await requireActor(ctx, businessId)
    const empty = { jobs: [], capped: false, limit: JOB_LIST_LIMIT }

    let scope = env.listScope
    if (staffId !== undefined) {
      const membershipId = ctx.db.normalizeId('memberships', staffId)
      const narrowed = membershipId && narrowToPerson(scope, membershipId)
      if (!narrowed) return empty
      scope = narrowed
    }

    // One more than the limit, so "there are more" needs no second query.
    const found = await jobsNewestFirst(ctx, scope, {
      businessId,
      limit: JOB_LIST_LIMIT + 1,
      statuses: status ? [status] : BOOKED_STATUSES,
    })
    const jobs = await decorate(ctx, env, found.slice(0, JOB_LIST_LIMIT), [], {
      // Newest booked first spans any number of months: one small read a
      // job, not every shared row of the business between the dates.
      alsoGoing: 'perJob',
    })

    return {
      // `decorate` orders a day's work by start time; this list is read the
      // other way round — newest first, so a job just booked is at the top.
      // By visit, the newest booked are listed latest visit first: the
      // list says when it holds only the newest of them.
      jobs: jobs.sort((a, b) =>
        sort === 'visit'
          ? b.scheduledAt - a.scheduledAt
          : b._creationTime - a._creationTime,
      ),
      capped: found.length > JOB_LIST_LIMIT,
      limit: JOB_LIST_LIMIT,
    }
  },
})

/** The Job tab's page, as the app asks for it: 24 fills one, two and three
 * columns evenly. Past this a page is cut down, whatever is asked: each row
 * costs a dozen reads to decorate. */
const JOB_PAGE_MAX = 60

/**
 * How far one page may scan, past rows the filter drops, before it comes back
 * short. Projections are the newest rows (the cron books six months of them
 * at once), so the unfiltered list reads past them to reach booked work; this
 * leaves the rest of the query's 32,000 reads for decorating the page, so a
 * long run of them shortens a page instead of failing it.
 */
const JOB_PAGE_ROWS_READ = 4000
const JOB_PAGE_BYTES_READ = 6 * 1024 * 1024

/**
 * The Job tab, a page at a time — for whoever sees the whole business.
 *
 * Newest booked first (`_creationTime`, appended to every index), like
 * `list`. With a status, one exact range of `by_business_status`; without
 * one, `by_business` with the projections stepped over — they are not
 * booked work (see `list`), and the paginator reads past them to fill the
 * page rather than returning it empty.
 *
 * By visit (`sort: 'visit'`), latest visit first, the same two ways over
 * the date: `by_businessId_and_status_and_scheduledAt` for one status,
 * `by_business_date` past the projections for all of them — which, being
 * the six months ahead, are the first rows that reads.
 *
 * ONLY FOR THE WHOLE BUSINESS, and the reason is the cursor. Convex ties a
 * page's place to the exact query that made it, filters included, and keeps
 * each page's end so a re-run covers the same rows. A filter naming who
 * the caller is ("these members, plus the jobs they are also going on")
 * changes whenever they are added to a job, a team changes, or the owner
 * picks My jobs — and every page loaded under the old one fails and
 * starts again from the top. Here the filter is the same for everyone
 * (`deletedAt`, `status`), so a page's place never goes stale. One person's
 * or one team's work is short enough to read whole, and `list` does.
 *
 * So when the caller's lists are narrower (`listsEverything`, as `access.me`
 * reports it) this answers an empty, finished page without reading: the app
 * reads `list` for them instead, and drops this subscription.
 */
export const listPage = query({
  args: {
    businessId: v.id('businesses'),
    status: v.optional(bookedJobStatus),
    sort: v.optional(jobListSort),
    paginationOpts: paginationOptsValidator,
  },
  handler: async (ctx, { businessId, status, sort, paginationOpts }) => {
    const env = await requireActor(ctx, businessId)
    if (!listsEverything(env)) {
      return { page: [], isDone: true, continueCursor: '' }
    }

    const jobs = bookedJobsDescending(ctx, businessId, status, sort)

    const result = await jobs.paginate({
      ...paginationOpts,
      numItems: Math.max(1, Math.min(paginationOpts.numItems, JOB_PAGE_MAX)),
      maximumRowsRead: paginationOpts.maximumRowsRead ?? JOB_PAGE_ROWS_READ,
      maximumBytesRead: paginationOpts.maximumBytesRead ?? JOB_PAGE_BYTES_READ,
    })

    return {
      ...result,
      page: await decorate(ctx, env, result.page, [], {
        keepOrder: true,
        alsoGoing: 'perJob',
      }),
    }
  },
})

/**
 * The booked jobs `listPage` pages through, newest first by `sort`: one
 * exact index range for a status, and past the projections for all of them.
 */
function bookedJobsDescending(
  ctx: QueryCtx,
  businessId: Id<'businesses'>,
  status: Doc<'jobs'>['status'] | undefined,
  sort: 'booked' | 'visit' | undefined,
) {
  const live = ctx.db.query('jobs')
  if (status) {
    return (
      sort === 'visit'
        ? live.withIndex('by_businessId_and_status_and_scheduledAt', (q) =>
            q.eq('businessId', businessId).eq('status', status),
          )
        : live.withIndex('by_business_status', (q) =>
            q.eq('businessId', businessId).eq('status', status),
          )
    )
      .order('desc')
      .filter((q) => q.eq(q.field('deletedAt'), undefined))
  }
  return (
    sort === 'visit'
      ? live.withIndex('by_business_date', (q) =>
          q.eq('businessId', businessId),
        )
      : live.withIndex('by_business', (q) => q.eq('businessId', businessId))
  )
    .order('desc')
    .filter((q) =>
      q.and(
        q.eq(q.field('deletedAt'), undefined),
        q.neq(q.field('status'), 'recurring'),
      ),
    )
}

/** Past this many of one status, its count is shown as "1000+". */
const JOB_COUNT_LIMIT = 1000

/**
 * How many booked jobs the paged Job tab holds — its caption: "148 jobs",
 * or of the chosen status, "1000+ jobs" past the limit.
 *
 * Each status counted on its own range, each capped on its own: counting
 * the newest thousand of all statuses together would undercount whichever
 * status is older. No decoration, and no projections read. Null for a
 * narrower list (`listsEverything`): `list` is short enough to count itself,
 * and says when it holds only the newest of them.
 */
export const listCounts = query({
  args: {
    businessId: v.id('businesses'),
    status: v.optional(bookedJobStatus),
  },
  handler: async (ctx, { businessId, status }) => {
    const env = await requireActor(ctx, businessId)
    if (!listsEverything(env)) return null

    const counts = await Promise.all(
      (status ? [status] : BOOKED_STATUSES).map(async (s) => {
        const rows = await ctx.db
          .query('jobs')
          .withIndex('by_business_status', (q) =>
            q.eq('businessId', businessId).eq('status', s),
          )
          .filter((q) => q.eq(q.field('deletedAt'), undefined))
          .take(JOB_COUNT_LIMIT + 1)
        return {
          count: Math.min(rows.length, JOB_COUNT_LIMIT),
          capped: rows.length > JOB_COUNT_LIMIT,
        }
      }),
    )
    return {
      count: counts.reduce((sum, c) => sum + c.count, 0),
      // Any one past its limit makes the total a floor: "1000+".
      capped: counts.some((c) => c.capped),
    }
  },
})

/**
 * The Recurring Job view: the projected visits in scope, and how many
 * Recurring Jobs they belong to.
 *
 * THE COUNT IS OF SERIES, NOT OF VISITS, and that distinction is the whole
 * reason this returns two things. The engine only materialises visits inside
 * HORIZON_DAYS, so counting `recurring` job records answers "how many
 * projected visits fall in the next six months" — a number that says 26 for a
 * fortnightly contract, 0 for a job set to repeat every 15 years, and changes
 * every night as the cron runs. Neither is what an owner means by "how many
 * recurring jobs do I have". `seriesCount` is the arrangements; the UI labels
 * it as such.
 *
 * No row limit on the visits: the horizon bounds the scan already, and a
 * limit would silently truncate a busy schedule's projections rather than
 * capping anything unbounded.
 */
export const listRecurring = query({
  args: { businessId: v.id('businesses') },
  handler: async (ctx, { businessId }) => {
    const env = await requireActor(ctx, businessId)
    const business = await ctx.db.get(businessId)
    if (!business)
      return { jobs: [], seriesCount: 0, horizonDays: HORIZON_DAYS }

    const now = Date.now()
    const startOfToday = startOfDayInZone(
      todayKeyInZone(business.timezone),
      business.timezone,
    )
    const visits = await projectionsInScope(ctx, env.listScope, {
      businessId,
      // Reaches BACKWARDS as well, so a projection nobody actioned is
      // listed here for as long as today's schedule carries it forward.
      // This view is the backstop: nothing should ever be invisible in
      // both places at once. From the start of today, exactly as
      // `overdueRecurring` reads: measured from `now`, a visit at 09:00 on
      // the last day of the lookback was still counted by the nav badge and
      // the Job tab's link all afternoon, but gone from the view they open.
      from: startOfToday - OVERDUE_LOOKBACK_DAYS * DAY_MS,
      // One day's slack past the horizon: the cron projects from its own
      // "now", which is up to a day ahead of this query's.
      to: now + (HORIZON_DAYS + 1) * DAY_MS,
    })

    // `listScope`, exactly as the visits above — NOT `scope`.
    //
    // The two differ whenever the owner is in My jobs: `scope` is
    // everything they may read, `listScope` is what the view they chose is
    // showing (lib/actor.ts). Counting series by `scope` while listing visits
    // by `listScope` puts a bar reading "12 Recurring Jobs" over a handful of
    // the owner's own cards, which is not a summary of anything on screen. It
    // is also the stricter of the two, so a subcontractor still cannot learn
    // the size of the owner's book from it.
    const series = await ctx.db
      .query('recurrences')
      .withIndex('by_business_active', (q) =>
        q.eq('businessId', businessId).eq('active', true),
      )
      .filter((q) => q.eq(q.field('deletedAt'), undefined))
      .collect()

    return {
      jobs: await decorate(ctx, env, visits, series),
      seriesCount: series.filter((r) =>
        isInScope(env.listScope, {
          assignedMembershipId: r.assignedMembershipId,
        }),
      ).length,
      horizonDays: HORIZON_DAYS,
    }
  },
})

/**
 * The Recurring Job view's header, without its cards: how many Recurring
 * Jobs there are and how many projected visits they have booked.
 *
 * The "By service" view shows only these two numbers from `listRecurring`,
 * which decorates every visit to answer them. This reads the same visits
 * undecorated, and the same series — `listScope` for both, as there.
 *
 * Its window is the client's day, not the clock (a query does not read it):
 * from the same six months back to the horizon plus two days' slack —
 * `listRecurring`'s one day past "now", rounded up to whole days.
 */
export const recurringSummary = query({
  args: { businessId: v.id('businesses'), startOfToday: v.number() },
  handler: async (ctx, { businessId, startOfToday }) => {
    const env = await requireActor(ctx, businessId)

    const [visits, series] = await Promise.all([
      projectionsInScope(ctx, env.listScope, {
        businessId,
        from: startOfToday - OVERDUE_LOOKBACK_DAYS * DAY_MS,
        to: startOfToday + (HORIZON_DAYS + 2) * DAY_MS,
      }),
      ctx.db
        .query('recurrences')
        .withIndex('by_business_active', (q) =>
          q.eq('businessId', businessId).eq('active', true),
        )
        .filter((q) => q.eq(q.field('deletedAt'), undefined))
        .collect(),
    ])

    return {
      seriesCount: series.filter((r) =>
        isInScope(env.listScope, {
          assignedMembershipId: r.assignedMembershipId,
        }),
      ).length,
      visitCount: visits.length,
      horizonDays: HORIZON_DAYS,
    }
  },
})

/**
 * Seven days from `startKey`, grouped by the tenant's own calendar day — the
 * week strip's per-person dots and job count, and the Week View's headers.
 *
 * TWO NUMBERS PER DAY, NEVER ONE (Phase 4.4):
 * - `count` is booked work, exactly as `jobsInRange` counts it: no
 *   projection and no cancellation. It is the same number the month grid,
 *   the team legend and the dashboard show.
 * - `recurringCount` is that day's projected visits — status `recurring`,
 *   counted on their OWN day, past, today or future alike. Not carried onto
 *   today the way `listDay` carries an overdue one (that and the nav badge
 *   are the escalation), not series (the Recurring Job view counts those),
 *   and never added to `count` here or anywhere a caller might.
 *
 * Its own read rather than `jobsInRange`'s, because that one throws the
 * projections away before the days are built — the rows are the same, and
 * so is the cost. No wall clock: which days have arrived is the caller's
 * question, asked against its own "today".
 *
 * Kept on phones: a renamed or removed field means bumping KEPT_SHAPE.
 */
export const listWeek = query({
  args: { businessId: v.id('businesses'), startKey: v.string() },
  handler: async (ctx, { businessId, startKey }) => {
    const { listScope } = await requireActor(ctx, businessId)
    const business = await ctx.db.get(businessId)
    if (!business) return []
    const tz = business.timezone

    // Day boundaries by the calendar, not in 24-hour steps: a week holding a
    // daylight-saving change has one 23- or 25-hour day in it.
    const dayKeys = Array.from({ length: 7 }, (_, i) =>
      addDaysToKey(startKey, i),
    )
    const from = startOfDayInZone(startKey, tz)
    const to = startOfDayInZone(addDaysToKey(startKey, 7), tz)

    const rows = await jobsInScope(ctx, listScope, { businessId, from, to })
    // Each person on a job gets their dot, the people also going too.
    const people = await alsoGoingInWindow(ctx, businessId, from, to)
    const byDay = new Map<string, Array<Doc<'jobs'>>>()
    for (const job of rows) {
      const key = dayKeyOf(job.scheduledAt, tz)
      byDay.set(key, [...(byDay.get(key) ?? []), job])
    }

    const colours = new Map<Id<'memberships'>, string>()
    const colourOf = async (membershipId: Id<'memberships'>) => {
      if (!colours.has(membershipId)) {
        const m = await ctx.db.get(membershipId)
        colours.set(membershipId, m?.colour ?? UNASSIGNED_COLOUR)
      }
      return colours.get(membershipId) ?? UNASSIGNED_COLOUR
    }

    const days = []
    for (const [offset, dayKey] of dayKeys.entries()) {
      const inDay = (byDay.get(dayKey) ?? []).sort(
        (a, b) => a.scheduledAt - b.scheduledAt,
      )
      const counted = inDay.filter(isCountedJob)

      // The first booked job's suburb stands for the day's weather. A day
      // spanning several suburbs has no single forecast, so the UI labels
      // which one.
      const property = counted[0]
        ? await ctx.db.get(counted[0].propertyId)
        : null

      const dayColours: Array<string> = []
      for (const job of counted) {
        for (const membershipId of everyoneOn(job, people)) {
          const colour = await colourOf(membershipId)
          if (!dayColours.includes(colour)) dayColours.push(colour)
        }
      }

      days.push({
        offset,
        dayKey,
        count: counted.length,
        recurringCount: inDay.filter((j) => j.status === 'recurring').length,
        suburb: property?.suburb ?? '',
        postcode: property?.postcode ?? '',
        colours: dayColours,
      })
    }
    return days
  },
})

/**
 * What is booked at each site, for the check New Job makes before Book that
 * the address isn't already booked within a week (lib/siteWork.ts), and the
 * picker's "Booked Thu 30 Oct": the business's open jobs and Recurring Job
 * visits from four weeks before the week of `startKey` (a Monday, as
 * `listWeek` takes it) to sixteen weeks after, the visits done in that time
 * that the viewer may see, and every running Recurring Job. Kept on phones
 * (KEPT_FNS), so the check can be made with no signal; the server checks
 * again when a booking saves (lib/findSame.ts), the caller's own work at any
 * date and anyone else's within these same twenty weeks from this week.
 *
 * ONLY FOR THIS WEEK: `startKey` must be the Monday of the week the
 * business is in now, as its zone's row in `zoneWeeks` says (moved on by a
 * cron within two minutes of the zone's Monday beginning), or it is
 * INVALID_WEEK, as it is for a business with no zone kept yet
 * (`businessZones`, zoneWeeks.ts). And someone else's work is sent only
 * within the business's own twenty weeks, by that zone, though more is
 * read either side. Otherwise anyone could
 * ask for any twenty weeks, and learn every other member's open work at any
 * date (the owner's answer to C5, 1 Nov 2026: twenty weeks, as the phone
 * holds, and never more). A phone whose clock turns the week before the row
 * does is refused for those minutes and keeps last week's answer, which
 * covers this week (RK3). Reading the zone's week, which changes once a
 * week, runs this again then.
 *
 * WHAT EACH ROW SAYS depends on whose it is (the owner's answer, 27 Oct
 * 2026). A job the viewer may see (`scope`, as a job's own sheet asks: one
 * they lead or are also going on, or any job for those who see the whole
 * schedule) comes with its number, its services, its status and its lead.
 * Anyone else's comes as a site and a date, with an opaque Recurring Job id
 * for a visit, and nothing more: a subcontractor's phone can warn that an
 * address is booked without learning by whom, for what or for how much.
 * Someone else's visit already done isn't sent at all. Prices never are.
 * `scope`, not `listScope`: My jobs chooses what a list shows, and
 * this is about the house.
 *
 * Each row's `at` is its slot (`slotOf`), which a booking names as seen, so
 * a visit moved or projected again is still the one the person booked past;
 * for someone else's, only when that slot is within the twenty weeks too,
 * otherwise when it is booked (`slotShown`), so a visit moved in from past
 * them never says when it was first due.
 * A Recurring Job comes with its next visit still open from the week's
 * start (`nextAt`, from these rows only, so a series repeating less often
 * than sixteen weeks may have none; the week's start as early as it comes
 * in any zone, so a visit late the Sunday before can be the one), and, when
 * it is the viewer's, its interval and services.
 *
 * Read in one range, by date, earliest first: past OPEN_WORK_LIMIT jobs the
 * furthest weeks go first, the rows are whole up to the last one sent, and
 * `capped` says so (as it does for that many running Recurring Jobs); it
 * never throws on volume. No clock but the zone's week: the window read is
 * wide enough for any zone (`openWorkSpan`), and the phone goes by each
 * row's date. So it reads jobs, Recurring Jobs, who is also going, the
 * business's zone and that zone's week, and not the business's row, which
 * every booking, visit and numbered report patches.
 *
 * Kept on phones: a renamed or removed field means bumping KEPT_SHAPE. Its
 * own, never joined into the directory, so a job's status changing doesn't
 * send the whole client book again.
 */
export const openWork = query({
  args: { businessId: v.id('businesses'), startKey: v.string() },
  handler: async (ctx, { businessId, startKey }) => {
    const { scope } = await requireActor(ctx, businessId)
    if (!isDayKey(startKey)) throw new ConvexError('INVALID_DAY')
    const zone = await ctx.db
      .query('businessZones')
      .withIndex('by_business', (q) => q.eq('businessId', businessId))
      .unique()
    const week =
      zone &&
      (await ctx.db
        .query('zoneWeeks')
        .withIndex('by_timezone', (q) => q.eq('timezone', zone.timezone))
        .unique())
    if (!zone || !week || startKey !== week.monday) {
      throw new ConvexError('INVALID_WEEK')
    }
    // Someone else's work only within the business's own twenty weeks.
    const within = (job: Doc<'jobs'>) =>
      openWorkCovers(startKey, dayKeyOf(job.scheduledAt, zone.timezone))
    const { from, weekFrom, to } = openWorkSpan(startKey)

    const [read, running, shared] = await Promise.all([
      // Every status, one range: cancelled and binned jobs are dropped
      // below rather than by a filter here, so what is read is bounded by
      // the limit whatever the window holds.
      ctx.db
        .query('jobs')
        .withIndex('by_business_date', (q) =>
          q
            .eq('businessId', businessId)
            .gte('scheduledAt', from)
            .lt('scheduledAt', to),
        )
        .take(OPEN_WORK_LIMIT + 1),
      ctx.db
        .query('recurrences')
        .withIndex('by_business_active', (q) =>
          q.eq('businessId', businessId).eq('active', true),
        )
        .filter((q) => q.eq(q.field('deletedAt'), undefined))
        .take(OPEN_WORK_LIMIT + 1),
      sharedJobIdsInRange(ctx, scope, { from, to }),
    ])

    // Past the limit, what was read is whole only before the first job
    // left unread, so the rows stop before its time, leaving out any others
    // read at that same time.
    const cut =
      read.length > OPEN_WORK_LIMIT
        ? read[OPEN_WORK_LIMIT].scheduledAt
        : Number.POSITIVE_INFINITY

    const rows: Array<
      ReturnType<typeof theirRow> | ReturnType<typeof otherRow>
    > = []
    // Each series' first visit still open from the week's start: the jobs
    // are in date order, so the first found is the one.
    const nextAt = new Map<Id<'recurrences'>, number>()
    for (const job of read) {
      if (job.scheduledAt >= cut) break
      if (isBinned(job) || job.status === 'cancelled') continue
      const open = isOpenStatus(job.status)
      const mine = inScope(scope, job, shared)
      if (
        open &&
        job.recurrenceId !== undefined &&
        job.scheduledAt >= weekFrom &&
        (mine || within(job)) &&
        !nextAt.has(job.recurrenceId)
      ) {
        nextAt.set(job.recurrenceId, job.scheduledAt)
      }
      if (mine) rows.push(theirRow(job))
      else if (open && within(job)) {
        rows.push(otherRow(job, startKey, zone.timezone))
      }
    }

    const series = running.slice(0, OPEN_WORK_LIMIT).map((recurrence) => {
      const next = nextAt.get(recurrence._id)
      const interval = isInScope(scope, recurrence)
        ? intervalOf(recurrence)
        : null
      return {
        _id: recurrence._id,
        propertyId: recurrence.propertyId,
        ...(next !== undefined ? { nextAt: next } : {}),
        ...(interval
          ? {
              intervalCount: interval.count,
              intervalUnit: interval.unit,
              jobType: recurrence.jobType,
            }
          : {}),
      }
    })

    return {
      rows,
      series,
      ...(read.length > OPEN_WORK_LIMIT || running.length > OPEN_WORK_LIMIT
        ? { capped: true as const }
        : {}),
    }
  },
})

/** A job or visit the viewer may see, as `openWork` sends it. */
function theirRow(job: Doc<'jobs'>) {
  return {
    propertyId: job.propertyId,
    at: slotOf(job),
    scheduledAt: job.scheduledAt,
    status: job.status,
    jobId: job._id,
    ...(job.jobNumber !== undefined ? { jobNumber: job.jobNumber } : {}),
    jobType: job.jobType,
    assignedMembershipId: job.assignedMembershipId,
    ...(job.recurrenceId !== undefined
      ? { recurrenceId: job.recurrenceId }
      : {}),
  }
}

/** Someone else's open job or visit: where and when, and nothing more. */
function otherRow(
  job: Doc<'jobs'>,
  startKey: string,
  timezone: string,
): {
  propertyId: Id<'properties'>
  at: number
  scheduledAt: number
  series?: Id<'recurrences'>
} {
  return {
    propertyId: job.propertyId,
    at: slotShown(job, startKey, timezone),
    scheduledAt: job.scheduledAt,
    ...(job.recurrenceId !== undefined ? { series: job.recurrenceId } : {}),
  }
}

/**
 * Per-day job counts for the month grid (§2.2), plus the suburb each day's
 * first job sits in so the calendar can show weather where it is known.
 */
export const listMonth = query({
  args: {
    businessId: v.id('businesses'),
    monthKey: v.string(), // "YYYY-MM"
  },
  handler: async (ctx, { businessId, monthKey }) => {
    const env = await requireActor(ctx, businessId)
    const business = await ctx.db.get(businessId)
    if (!business) return []

    const from = startOfDayInZone(`${monthKey}-01`, business.timezone)
    const [year, month] = monthKey.split('-').map(Number)
    const nextMonth =
      month === 12
        ? `${year + 1}-01-01`
        : `${year}-${String(month + 1).padStart(2, '0')}-01`
    const to = startOfDayInZone(nextMonth, business.timezone)

    const jobs = await jobsInRange(ctx, env.listScope, businessId, from, to)
    const people = await alsoGoingInWindow(ctx, businessId, from, to)

    const byDay = new Map<
      string,
      { count: number; colours: Set<string>; suburb: string; postcode: string }
    >()

    for (const job of jobs.sort((a, b) => a.scheduledAt - b.scheduledAt)) {
      const dayKey = dayKeyOf(job.scheduledAt, business.timezone)
      const property = await ctx.db.get(job.propertyId)

      const entry = byDay.get(dayKey) ?? {
        count: 0,
        colours: new Set<string>(),
        suburb: property?.suburb ?? '',
        postcode: property?.postcode ?? '',
      }
      entry.count += 1
      for (const membershipId of everyoneOn(job, people)) {
        const member = await ctx.db.get(membershipId)
        entry.colours.add(member?.colour ?? UNASSIGNED_COLOUR)
      }
      byDay.set(dayKey, entry)
    }

    return [...byDay.entries()].map(([dayKey, e]) => ({
      dayKey,
      count: e.count,
      colours: [...e.colours],
      suburb: e.suburb,
      postcode: e.postcode,
    }))
  },
})

/**
 * Per-subcontractor job counts for the month, for the desktop calendar's
 * team legend — the dots are colour-coded by assignee (§2.3), so the legend
 * reads the same colours back as names rather than inventing job-type colours.
 */
export const monthTeamLoad = query({
  args: {
    businessId: v.id('businesses'),
    monthKey: v.string(), // "YYYY-MM"
  },
  handler: async (ctx, { businessId, monthKey }) => {
    const env = await requireActor(ctx, businessId)
    const business = await ctx.db.get(businessId)
    if (!business) return []

    const from = startOfDayInZone(`${monthKey}-01`, business.timezone)
    const [year, month] = monthKey.split('-').map(Number)
    const nextMonth =
      month === 12
        ? `${year + 1}-01-01`
        : `${year}-${String(month + 1).padStart(2, '0')}-01`
    const to = startOfDayInZone(nextMonth, business.timezone)

    const jobs = await jobsInRange(ctx, env.listScope, businessId, from, to)
    const people = await alsoGoingInWindow(ctx, businessId, from, to)

    // A shared job counts for each person on it: Kevin's month shows the
    // school job he worked. So the rows can add up to more than the month's
    // jobs, which are counted once, elsewhere.
    const counts = new Map<Id<'memberships'>, number>()
    for (const job of jobs) {
      for (const membershipId of everyoneOn(job, people)) {
        counts.set(membershipId, (counts.get(membershipId) ?? 0) + 1)
      }
    }

    const rows = await Promise.all(
      [...counts.entries()].map(async ([membershipId, count]) => {
        const assignee = await ctx.db.get(membershipId)
        const user = assignee
          ? await authComponent.getAnyUserById(ctx, assignee.userId)
          : null
        return {
          membershipId,
          name: user?.name ?? 'Unassigned',
          colour: assignee?.colour ?? UNASSIGNED_COLOUR,
          count,
        }
      }),
    )

    return rows.sort((a, b) => b.count - a.count)
  },
})

export const get = query({
  args: { businessId: v.id('businesses'), jobId: v.id('jobs') },
  handler: async (ctx, { businessId, jobId }) => {
    // Visibility (can this job be seen at all) follows "view as" when active;
    // canEdit below is asked of the ACTOR — the account being worked in when
    // switched, and never the viewed-as person: read access granted by view-as
    // never implies write access.
    const env = await requireActor(ctx, businessId)

    // In the Recycle bin reads as gone (lib/bin.ts): the bin page is where
    // a deleted job is seen, not a deep link to it.
    const job = unbinned(await ctx.db.get(jobId))
    if (!job || job.businessId !== businessId) return null

    // Its lead, or one of the people also going on it (lib/jobPeople.ts).
    if (!(await jobInScope(ctx, env.scope, job))) {
      // Null rather than an error: a subcontractor must not be able to tell a
      // colleague's job apart from one that does not exist.
      return null
    }

    const rawProperty = await ctx.db.get(job.propertyId)
    const property = rawProperty && (await withClient(ctx, rawProperty))
    const assignee = await ctx.db.get(job.assignedMembershipId)
    const alsoGoing = await alsoGoingOf(ctx, job._id)
    const people = await Promise.all(
      alsoGoing.map(async (membershipId) => {
        const member = await ctx.db.get(membershipId)
        return (
          member && {
            _id: member._id,
            colour: member.colour,
            role: member.role,
          }
        )
      }),
    )
    const recurrence = job.recurrenceId
      ? await ctx.db.get(job.recurrenceId)
      : null
    // Granted read access never implies write access (§4.4) — only the
    // owner's "View and edit" does. The same question `requireEditableJob`
    // asks, so the button is never an invitation to a refusal — everyone
    // on the job may edit it.
    const canEdit = await mayEditJob(ctx, env, { ...job, alsoGoing })

    return {
      ...redactJob(env.caps, job),
      property,
      // A business client's contact person (lib/contactPerson.ts), for the
      // sheet's Property section: who to ask for, with their own Call and
      // Text when they have a number. Null for a person client.
      contactPerson: await contactPersonOf(ctx, property?.client ?? null),
      recurrence: recurrence && {
        _id: recurrence._id,
        // The shape the UI renders, resolved here so no client has to know
        // that rows written before the custom-interval migration carry a
        // `frequency` enum instead.
        interval: intervalOf(recurrence),
        active: recurrence.active,
        // What its visits are for now, which this one may not be (the
        // termite barrier its warranty inspections follow), and the visit
        // it started from when that was for something else, for "Follows
        // Termite Barrier, 15 Jan 2026". Absent from a backend before them.
        jobType: recurrence.jobType,
        startedWith: await startedWithOf(ctx, recurrence),
        // Who leads it: the sheet names them where it can't offer the stop.
        leadMembershipId: recurrence.assignedMembershipId,
        // Stopping it ends the whole Recurring Job, so it asks what
        // `recurrences.stopFromJob` asks of the series (`requireEditableSeries`)
        // as well as of this visit. Pest M8's staff member, also going on
        // visits of the owner's Recurring Jobs, was offered Stop repeating on
        // `canEdit` alone, and refused (Dec 2026). Absent from a backend
        // before it; the sheet then reads `canEdit`, as it did.
        canStop: canEdit && (await mayEditJob(ctx, env, recurrence)),
      },
      // No licence number: nothing renders it, and it is exactly the detail
      // the roster withholds from people who do not manage the team.
      assignee: assignee && {
        _id: assignee._id,
        colour: assignee.colour,
        role: assignee.role,
      },
      // The people also going, beside the lead, in the order added.
      alsoGoing: people.filter((p) => p !== null),
      canEdit,
      // Deleting asks whose work it is, never "View and edit"
      // (bin.deleteJob). Absent from a backend before it; the sheet then
      // reads `canEdit`, which then meant the same.
      canDelete:
        env.caps['clients.manage'] &&
        (await isTheirWork(ctx, env.actor, { ...job, alsoGoing })),
      // Making it recurring books its lead on every visit, so it asks what
      // `recurrences.convertJobToRecurring` does: may this person book them
      // (`requireBookable`). "View and edit" changes someone else's job; it
      // doesn't keep booking them. Absent from a backend before it, like
      // `canDelete`.
      canRepeat:
        canEdit &&
        assignee?.status === 'active' &&
        canDispatchTo(env.actor, factsFromMembership(assignee)),
    }
  },
})

export const create = mutation({
  args: {
    businessId: v.id('businesses'),
    // Either an existing property, or the fields to create a brand-new
    // client + property in the same transaction — lets booking a job for a
    // client that doesn't exist yet happen in one submit instead of a trip
    // to the Clients page first.
    propertyId: v.optional(v.id('properties')),
    newClient: v.optional(newClientFields),
    // Or a new site for a client that already exists (Prompt 6.3).
    newProperty: v.optional(newPropertyFields),
    assignedMembershipId: v.id('memberships'),
    jobType: v.string(),
    price: v.number(),
    scheduledAt: v.number(),
    durationMinutes: v.number(),
    workOrder: v.optional(v.string()),
    // A note typed while booking: it becomes a note in Notes, on this job
    // (`insertJobNote`). Sent only when one was typed.
    notes: v.optional(v.string()),
    // Everyone going beside the lead (lib/jobPeople.ts). Sent only when
    // someone was added: an older backend refuses an argument it does not
    // know.
    alsoGoing: v.optional(v.array(v.id('memberships'))),
    // The phone's id for this booking (lib/clientRequest.ts). It covers a
    // new client or site made with the job too: the site carries the same
    // id (properties.ts `resolvePropertyId`), the client never does.
    clientRequestId: clientRequestIdArg,
    // Whose booking it is, from one the phone kept and sent by itself
    // (lib/outboxGuards.ts): refused unless that is who is writing, in their
    // own account. Never stored.
    asMembership: asMembershipArg,
    // The server's backstop (lib/findSame.ts): the matching clients the
    // person booked past, and the work at the site they were shown. Sent
    // only by a screen that checks; without them nothing more is checked.
    // Never stored.
    matchCheck: matchCheckArg,
    siteCheck: siteCheckArg,
  },
  handler: async (
    ctx,
    {
      propertyId: existingPropertyId,
      newClient,
      newProperty,
      workOrder: rawWorkOrder,
      notes: rawNotes,
      alsoGoing: rawAlsoGoing,
      clientRequestId: rawRequestId,
      asMembership,
      matchCheck,
      siteCheck,
      ...args
    },
  ) => {
    const requestId = checkClientRequestId(rawRequestId)
    if (requestId !== undefined) {
      await requireMembership(ctx, args.businessId)
      // Before every other check here (Convex's argument validation still
      // comes first; lib/clientRequest.ts): a send repeated because its
      // answer was lost gets its job back, even if (say) the assignee was
      // removed since, or it was wiped from the Recycle bin.
      const made = await jobMadeBy(ctx, args.businessId, requestId)
      if (made) {
        if (made.row) {
          noteRepeat(
            'jobs',
            made.row,
            { ...args, propertyId: existingPropertyId },
            [
              'scheduledAt',
              'assignedMembershipId',
              'jobType',
              'durationMinutes',
              'propertyId',
            ],
          )
        }
        return made.id
      }
    }

    const env = await requireWriteActor(ctx, args.businessId)
    // After the lookup, so a repeat is answered whoever is writing now.
    requireOutboxSender(env, asMembership)
    // Refused before any other work: a throw rolls the whole booking back,
    // new client included, so nothing is left half-made either way.
    const workOrder = normaliseWorkOrder(rawWorkOrder)
    const notes = normaliseJobNotes(rawNotes)

    // Who the ACTING account may put work onto (`canDispatchTo`): the owner
    // anyone, a contractor their team, anyone else themselves. The roster's
    // `bookable` flag is the same function, so a picker cannot offer a
    // refused option.
    await requireBookable(ctx, env, args.businessId, args.assignedMembershipId)
    // Everyone else on it by the same rule: whoever may be booked onto work
    // by this writer may be put on it beside the lead, and nobody else.
    const alsoGoing = tidyAlsoGoing(
      args.assignedMembershipId,
      rawAlsoGoing ?? [],
    )
    for (const membershipId of alsoGoing) {
      await requireBookable(ctx, env, args.businessId, membershipId)
    }

    // A price from someone who cannot see prices is a placeholder, not a
    // figure. Stored as nothing rather than as whatever the form defaulted to.
    const price = hidePrices(env.caps) ? 0 : args.price

    const target = { propertyId: existingPropertyId, newProperty, newClient }
    // Everything the target itself would be refused for (a client in the
    // Recycle bin, a number that can't be dialled), before the backstop:
    // whatever it lets through is then booked, so its answer is never had
    // for nothing (properties.ts).
    await checkPropertyTarget(ctx, args.businessId, target)
    // Last before anything is written, and only when asked: a client
    // already in the book, or work already at the address (MATCHED_CLIENT,
    // SITE_BOOKED). A refusal writes nothing.
    const checked = await backstop(
      ctx,
      env,
      args.businessId,
      proposedOf(target),
      {
        matchCheck,
        siteCheck,
        at: args.scheduledAt,
        now: Date.now(),
      },
    )

    // A site this booking adds carries its id, for a booking kept behind it
    // on the phone to find (properties.ts `resolvePropertyId`).
    const propertyId = await resolvePropertyId(
      ctx,
      args.businessId,
      target,
      requestId,
    )
    // A booking the outbox moved onto an existing client, as the audit row
    // below records it, with the site it landed on: read before the lead is
    // made active, so it says whether this booking did that, for "Book as a
    // new client instead" to put back (`update`).
    const matched = await matchedOn(ctx, checked.applied, propertyId, {
      madeSite: existingPropertyId === undefined,
    })
    // Booked work makes a lead a client (lib/clientRecord.ts).
    await activateLeadAt(ctx, propertyId)

    const jobNumber = await allocateJobNumber(ctx, args.businessId)
    const jobId = await ctx.db.insert('jobs', {
      ...args,
      // In the business's own words (lib/jobTypeList.ts): a renamed service
      // sent under its old name is saved under its new one.
      jobType: await canonicalLabelFor(ctx, args.businessId, args.jobType),
      price,
      propertyId,
      status: initialJobStatus('manual'),
      createdAt: Date.now(),
      jobNumber,
      ...(workOrder !== undefined && { workOrder }),
      ...(requestId !== undefined && { clientRequestId: requestId }),
    })
    if (alsoGoing.length > 0) {
      const job = await ctx.db.get(jobId)
      if (job) await setAlsoGoing(ctx, job, alsoGoing, env.actor.real._id)
    }
    if (notes !== undefined) {
      const job = await ctx.db.get(jobId)
      // By the person booking, as themselves: switched into someone else's
      // account, a note is still the real person's own (notes.create).
      if (job) {
        await insertJobNote(ctx, {
          job,
          authorMembershipId: env.actor.real._id,
          text: notes,
        })
      }
    }

    // A new client that may be someone already in the book, for the
    // office to look at (clientMatchHints.ts). Only a new client has any.
    if (checked.hints.length > 0) {
      const site = await ctx.db.get(propertyId)
      if (site) {
        await noteMatchHints(
          ctx,
          {
            businessId: args.businessId,
            clientId: site.clientId,
            madeBy: env.actor.real._id,
          },
          checked.hints,
        )
      }
    }

    // A booking the outbox moved onto an existing client after MATCHED_CLIENT
    // is on the record whoever sent it, switched or not: nobody tapped it,
    // the job carries no author, and the record is the phone's account of
    // the move (`matchCheck.applied`, `by: 'outbox'` only), as it landed. It
    // is also what "Book as a new client instead" reads (`automaticMoveOf`).
    const entry = {
      businessId: args.businessId,
      action: 'job.create',
      entityType: 'jobs',
      entityId: jobId,
      meta: {
        jobNumber,
        assignedMembershipId: args.assignedMembershipId,
        ...(alsoGoing.length > 0 && { alsoGoing }),
        ...(matched && { matched }),
      },
    }
    if (matched) await recordAudit(ctx, writeAttribution(env.actor), entry)
    else await recordOnBehalf(ctx, writeAttribution(env.actor), entry)
    // The first line of its history: who booked it, and when.
    const booked = await ctx.db.get(jobId)
    if (booked) {
      await recordJobActivity(
        ctx,
        writeAttribution(env.actor),
        booked,
        'job.create',
      )
    }
    return jobId
  },
})

/**
 * A job write, on the job's history (`recordJobActivity`) — and, when it was
 * made inside someone else's account, on that account's record too
 * (`recordOnBehalf`; nothing there when the writer worked as themselves).
 *
 * Called AFTER the write, with `job` as it was read BEFORE it: the history
 * says what the write changed by comparing the two.
 */
export async function recordJobWrite(
  ctx: MutationCtx,
  env: WriteEnvelope,
  job: Doc<'jobs'>,
  action: JobActivityAction,
  meta?: unknown,
  activity: JobActivityExtra = {},
) {
  const by = writeAttribution(env.actor)
  await recordJobActivity(ctx, by, job, action, activity)
  await recordOnBehalf(ctx, by, {
    businessId: job.businessId,
    action,
    entityType: 'jobs',
    entityId: job._id,
    meta,
  })
}

/** Jobs read at a site to tell whether every one there is one move's. */
const SITE_JOBS_MAX = 20

/** Notes read at a site to tell whether any are not those jobs' own. */
const SITE_NOTES_MAX = 50

/** A client's sites read to tell whether a booking was all their work. */
const CLIENT_SITES_MAX = 100

type TypedClient = Infer<typeof newClientFields>

/**
 * A Recurring Job's visit, or a one-off made one since, even when it was
 * stopped from that job after: `stopFromJob` takes `recurrenceId` off the
 * job but leaves `occurrenceAt`, which only a series sets, and the stopped
 * series stays at the site with its visits. Put back alone, the caller's
 * series would stay on the client it was moved onto (`JOB_IN_SERIES`).
 */
function inASeries(job: Doc<'jobs'>): boolean {
  return job.recurrenceId !== undefined || job.occurrenceAt !== undefined
}

/**
 * The site a job is at, to go to the new client with everything at it, when
 * the outbox's moves made it: it is the client's that the move went onto,
 * at the address typed, and everything there came of moves onto that client
 * at this site, one of which made it (`madeSite`). A follow-up the phone
 * booked at the same new site (2c-I's dependant, sent with its parent's
 * `applied`) is one of those, and so is a second phone's booking of the same
 * caller moved there; each goes with the site, and is recorded as put back
 * with this one. Nothing else may be there, binned or not: no other job, no
 * Recurring Job, no report, no note but those jobs' own. Each job that goes
 * is one this person may edit (View and edit included, `mayEditThisJob`),
 * not invoiced or paid (`detailsLocked`), with no report of its own
 * wherever that report was written, and no Recurring Job's, nor one made
 * one and stopped since (`inASeries`). The site contact is still the one
 * the booking left (`madeWith`): one the office has set since is its work
 * there, as a note is. And no booking was put back from there alone before
 * (`PUT_BACK_FROM_SITE`): it is on a client of its own already, so this
 * site's going to another would make the caller a second.
 *
 * Null otherwise: the job alone goes to a new site for the new client, and
 * this one stays where it is, unless that would split the caller
 * (`followUpsAt`).
 */
async function siteToHandOver(
  ctx: QueryCtx,
  env: WriteEnvelope,
  job: Doc<'jobs'>,
  move: AutomaticMove,
  typed: TypedClient,
): Promise<{
  site: Doc<'properties'>
  carried: Array<{ job: Doc<'jobs'>; move: AutomaticMove }>
} | null> {
  const site = unbinned(await ctx.db.get('properties', job.propertyId))
  if (!site || site.clientId !== move.clientId) return null
  if (siteKey(site) !== siteKey(typed)) return null
  const [jobs, series, report, notes, putBack] = await Promise.all([
    ctx.db
      .query('jobs')
      .withIndex('by_property', (q) => q.eq('propertyId', site._id))
      .take(SITE_JOBS_MAX + 1),
    ctx.db
      .query('recurrences')
      .withIndex('by_property', (q) => q.eq('propertyId', site._id))
      .first(),
    ctx.db
      .query('reports')
      .withIndex('by_property', (q) => q.eq('propertyId', site._id))
      .first(),
    ctx.db
      .query('notes')
      .withIndex('by_property', (q) => q.eq('propertyId', site._id))
      .take(SITE_NOTES_MAX + 1),
    putBackFrom(ctx, site._id),
  ])
  if (jobs.length > SITE_JOBS_MAX || notes.length > SITE_NOTES_MAX) {
    return null
  }
  if (putBack !== null) return null
  // A report was written there, maybe sent: under that client's name.
  if (series !== null || report !== null) return null
  const carried: Array<{ job: Doc<'jobs'>; move: AutomaticMove }> = []
  for (const other of jobs) {
    if (other._id === job._id) continue
    // Billed or settled, or a Recurring Job's: tapped, it would be refused
    // (JOB_INVOICED, JOB_PAID, JOB_IN_SERIES), so it doesn't go with the
    // site either.
    if (detailsLocked(other.status) || inASeries(other)) return null
    const otherMove = await automaticMoveOf(ctx, other._id)
    if (
      !otherMove ||
      otherMove.undoneTo !== undefined ||
      otherMove.clientId !== move.clientId ||
      otherMove.propertyId !== site._id
    ) {
      return null
    }
    // Asked as the tapped job is (`requireEditableJob`): theirs, or anyone's
    // with View and edit for other people's jobs.
    if (!(await mayEditThisJob(ctx, env, other))) return null
    // A report of its own was written, maybe sent, to that client, wherever
    // the report says it was written: `reports.propertyId` is set when the
    // report is made and not kept in step with its job, so `by_property`
    // above can miss it. Tapped, it would be refused JOB_HAS_REPORT, so it
    // doesn't go with the site either (U1).
    const ownReport = await ctx.db
      .query('reports')
      .withIndex('by_job', (q) => q.eq('jobId', other._id))
      .first()
    if (ownReport !== null) return null
    carried.push({ job: other, move: otherMove })
  }
  // A site of theirs that moves were only booked at stays theirs.
  const maker = move.madeSite
    ? move
    : carried.find((c) => c.move.madeSite)?.move
  if (!maker) return null
  // A site contact the office has set there since is its work at the site,
  // as a note of its own is: the site stays, with what they wrote on it.
  const asMade = maker.madeWith ?? {}
  if (
    site.siteContactName !== asMade.siteContactName ||
    site.siteContactPhone !== asMade.siteContactPhone
  ) {
    return null
  }
  const going = new Set<Id<'jobs'>>([job._id, ...carried.map((c) => c.job._id)])
  if (
    notes.some((note) => note.jobId === undefined || !going.has(note.jobId))
  ) {
    return null
  }
  return { site, carried }
}

/** Jobs, and Recurring Jobs, read at a site to tell whether any other there
 * came of a move onto the same client (`followUpsAt`). More than this is
 * refused, untold. */
const SITE_MATES_MAX = 100

/** The site's record that a booking moved onto its client there was put
 * back alone, onto a client made for it, and the site stayed theirs. */
const PUT_BACK_FROM_SITE = 'property.unmatch'

/** The site's `PUT_BACK_FROM_SITE` row, or null when none was. */
function putBackFrom(ctx: QueryCtx, propertyId: Id<'properties'>) {
  return ctx.db
    .query('auditLog')
    .withIndex('by_entity', (q) =>
      q.eq('entityType', 'properties').eq('entityId', propertyId),
    )
    .filter((q) => q.eq(q.field('action'), PUT_BACK_FROM_SITE))
    .first()
}

/**
 * Whether this job, put back alone, would leave the caller on two clients
 * or make them a second: the site isn't handed over (`siteToHandOver`), and
 * another job there came of the outbox moving a booking onto the same
 * client, undone or not (2c-I's dependant, sent with its parent's
 * `applied`, or a second phone's booking of the same caller), or a
 * Recurring Job there did (`automaticSeriesMoveOf`: a series parent or
 * dependant, which is never put back); or one moved here was already put
 * back alone (`PUT_BACK_FROM_SITE`), so a follow-up sent after its parent's
 * undo isn't given a client of its own. The server can't tell which booking
 * is whose, so any of those is enough: nothing is changed
 * (JOB_HAS_FOLLOW_UPS), and the jobs are sorted from the client's sheet. A
 * site with more jobs or Recurring Jobs than are read is refused too.
 */
async function followUpsAt(
  ctx: QueryCtx,
  job: Doc<'jobs'>,
  move: AutomaticMove,
): Promise<boolean> {
  const [jobs, series, putBack] = await Promise.all([
    ctx.db
      .query('jobs')
      .withIndex('by_property', (q) => q.eq('propertyId', job.propertyId))
      .take(SITE_MATES_MAX + 1),
    ctx.db
      .query('recurrences')
      .withIndex('by_property', (q) => q.eq('propertyId', job.propertyId))
      .take(SITE_MATES_MAX + 1),
    putBackFrom(ctx, job.propertyId),
  ])
  if (
    putBack !== null ||
    jobs.length > SITE_MATES_MAX ||
    series.length > SITE_MATES_MAX
  ) {
    return true
  }
  for (const other of jobs) {
    if (other._id === job._id) continue
    const otherMove = await automaticMoveOf(ctx, other._id)
    if (otherMove?.clientId === move.clientId) return true
  }
  for (const other of series) {
    const otherMove = await automaticSeriesMoveOf(ctx, other._id)
    if (otherMove?.clientId === move.clientId) return true
  }
  return false
}

/**
 * A lead again: the client the outbox's move made active (`wasLead`), once
 * the jobs it put back are off them and they have no other job or Recurring
 * Job at any of their sites. Only while they are still active, as the move
 * left them: someone who made them inactive since decided that. Xero sends
 * a client as it is when the send goes, so a lead not yet sent is held back
 * again (a lead in no organisation isn't queued at all); one already sent
 * stays in Xero, where PestM8 never deletes, and is sent again as it is now.
 * Whether it did, for the record.
 */
async function restoreLead(
  ctx: MutationCtx,
  clientId: Id<'clients'>,
): Promise<boolean> {
  const client = await ctx.db.get('clients', clientId)
  if (!client || client.status !== 'active') return false
  const sites = await ctx.db
    .query('properties')
    .withIndex('by_client', (q) => q.eq('clientId', clientId))
    .take(CLIENT_SITES_MAX + 1)
  if (sites.length > CLIENT_SITES_MAX) return false
  for (const site of sites) {
    const [job, series] = await Promise.all([
      ctx.db
        .query('jobs')
        .withIndex('by_property', (q) => q.eq('propertyId', site._id))
        .filter((q) => q.eq(q.field('deletedAt'), undefined))
        .first(),
      ctx.db
        .query('recurrences')
        .withIndex('by_property', (q) => q.eq('propertyId', site._id))
        .filter((q) =>
          q.and(
            q.eq(q.field('deletedAt'), undefined),
            q.eq(q.field('active'), true),
          ),
        )
        .first(),
    ])
    if (job !== null || series !== null) return false
  }
  await ctx.db.patch('clients', clientId, {
    status: 'lead',
    updatedAt: Date.now(),
  })
  await markClientForXero(ctx, clientId)
  return true
}

/**
 * "Book as a new client instead" (`update` with `newClient`): the outbox's
 * move of this booking onto an existing client (lib/findSame.ts), put back
 * in one transaction. A client is made from what was typed, refused like
 * `create` refuses one (INVALID_EMAIL and the rest), and the job goes to
 * it: with the site, when the move made it and nothing else is there
 * (`siteToHandOver`), else at a new site of the new client's. A lead the
 * move made active is a lead again when that was all their work.
 *
 * Only for a booking the outbox moved (NOT_ALLOWED), only while the job is
 * where the booking put it, on that client (JOB_MOVED): the office moving it
 * since, even to another of their sites, or merging that client into
 * another, decided where it goes. Not for a Recurring Job's visit, a job
 * made one since included (JOB_IN_SERIES: open the Recurring Job), an
 * invoiced or paid one (JOB_INVOICED, JOB_PAID: `detailsLockedError`), or
 * one with a report (JOB_HAS_REPORT), which was written, maybe sent, to that
 * client. A deposit taken on it goes with it: a payment is the job's, not
 * the client's. Never to leave the caller on two clients, or make them a
 * second: when the site isn't handed over and other bookings there, jobs or
 * Recurring Jobs, came of moves onto that client, or one was put back from
 * there already, nothing is changed (JOB_HAS_FOLLOW_UPS, `followUpsAt`).
 *
 * Only what has been sent counts: a follow-up still on the phone isn't
 * here, so a parent tapped before it is sent goes alone. The follow-up then
 * goes where 2c-I sends it: to the site its parent made (that site's request
 * id), else to where the parent's job is when its site is asked for. At a
 * site the parent made that stayed theirs, it is a move onto them and theirs
 * for good (`PUT_BACK_FROM_SITE`). After a hand-over, or following the
 * parent's job to the new client, it is booked on the new client with no
 * move (`matchedOn`), and is NOT_ALLOWED here. So the phone offers this (J4)
 * only once every booking of the chain is sent.
 *
 * Done once, and always on the record (`job.unmatch`, whoever does it,
 * switched or not), with the client it was on, the one made, the site,
 * whether the site went with it and whether a lead was put back; and, when
 * the site stayed, on the site's record too (`PUT_BACK_FROM_SITE`). Each job
 * that goes has a `job.unmatch` line in its Activity too, naming both
 * clients, by whoever tapped (`recordJobActivity`). Sent again while the job
 * is still where it left it, on the client it made (a double tap, a tap made
 * again after its answer was lost), it is answered as done and writes
 * nothing, Activity included; moved or merged since, JOB_MOVED, and no
 * second client.
 */
async function bookAsNewClient(
  ctx: MutationCtx,
  env: WriteEnvelope,
  job: Doc<'jobs'>,
  typed: TypedClient,
): Promise<void> {
  const move = await automaticMoveOf(ctx, job._id)
  if (!move) throw new ConvexError('NOT_ALLOWED')
  if (move.undoneTo !== undefined) {
    const left = await ctx.db.get('properties', move.undoneTo)
    if (
      job.propertyId === move.undoneTo &&
      move.undoneToClient !== undefined &&
      left?.clientId === move.undoneToClient
    ) {
      return
    }
    throw new ConvexError('JOB_MOVED')
  }
  const at = await ctx.db.get('properties', job.propertyId)
  if (job.propertyId !== move.propertyId || at?.clientId !== move.clientId) {
    throw new ConvexError('JOB_MOVED')
  }
  if (inASeries(job)) throw new ConvexError('JOB_IN_SERIES')
  // What its invoice or receipt says was done for that client. `update`'s
  // own lock is never reached from here, so this is the only one.
  if (detailsLocked(job.status)) throw detailsLockedError(job.status)
  const report = await ctx.db
    .query('reports')
    .withIndex('by_job', (q) => q.eq('jobId', job._id))
    .first()
  if (report !== null) throw new ConvexError('JOB_HAS_REPORT')

  const handOver = await siteToHandOver(ctx, env, job, move, typed)
  if (!handOver && (await followUpsAt(ctx, job, move))) {
    throw new ConvexError('JOB_HAS_FOLLOW_UPS')
  }
  const carried = handOver?.carried ?? []
  // No request id for the site made here (`resolvePropertyId`): it is the
  // undo's, not a booking's, and nothing on the phone waits for it. The
  // button waits for the whole chain to be sent (rule 11), and a dependant
  // that asks later finds the parent's job here anyway (2c-I). A site
  // handed over keeps the id its booking stamped on it, which is what sends
  // a later dependant to the new client (rule 10).
  const to = handOver
    ? await moveSiteToNewClient(ctx, job.businessId, typed, handOver.site)
    : await resolvePropertyId(ctx, job.businessId, { newClient: typed })
  if (to !== job.propertyId) {
    await ctx.db.patch('jobs', job._id, { propertyId: to })
  }
  await activateLeadAt(ctx, to)
  const property = await ctx.db.get('properties', to)
  if (!property) throw new ConvexError('NOT_FOUND')
  // Their notes go with them, as `update` moves a job's: a note on a job is
  // linked to its site and client too (notes.resolveLinks).
  for (const jobId of [job._id, ...carried.map((c) => c.job._id)]) {
    await relinkJobNotes(ctx, jobId, property)
  }
  const wasLead =
    move.wasLead === true || carried.some((c) => c.move.wasLead === true)
  const leadRestored = wasLead && (await restoreLead(ctx, move.clientId))

  const by = writeAttribution(env.actor)
  const unmatched = {
    clientId: move.clientId,
    newClientId: property.clientId,
    propertyId: to,
    siteMoved: handOver !== null,
    leadRestored,
  }
  await recordAudit(ctx, by, {
    businessId: job.businessId,
    action: 'job.unmatch',
    entityType: 'jobs',
    entityId: job._id,
    meta: {
      unmatched: {
        ...unmatched,
        ...(carried.length > 0 && { carried: carried.map((c) => c.job._id) }),
      },
    },
  })
  for (const { job: other } of carried) {
    await recordAudit(ctx, by, {
      businessId: job.businessId,
      action: 'job.unmatch',
      entityType: 'jobs',
      entityId: other._id,
      meta: { unmatched: { ...unmatched, with: job._id } },
    })
  }
  // On each job's own history too (`jobActivity`): the tapped one and each
  // that went with it, each as it was read before any of this, by whoever
  // tapped. Not through `recordJobWrite`, whose `recordOnBehalf` would add a
  // second 'job.unmatch' audit row beside the one above for someone working
  // in another's account, and `automaticMoveOf` reads that row with
  // `.first()`.
  const clients = {
    fromClientId: move.clientId,
    toClientId: property.clientId,
  }
  await recordJobActivity(ctx, by, job, 'job.unmatch', { unmatched: clients })
  for (const { job: other } of carried) {
    await recordJobActivity(ctx, by, other, 'job.unmatch', {
      unmatched: clients,
    })
  }
  // The site stayed theirs: a follow-up sent there after this, as moved
  // onto them too, is the same caller, and is not given a client of its
  // own (`followUpsAt`).
  if (!handOver) {
    await recordAudit(ctx, by, {
      businessId: job.businessId,
      action: PUT_BACK_FROM_SITE,
      entityType: 'properties',
      entityId: job.propertyId,
      meta: { unmatched: { ...unmatched, jobId: job._id } },
    })
  }
}

export const update = mutation({
  args: {
    businessId: v.id('businesses'),
    jobId: v.id('jobs'),
    propertyId: v.optional(v.id('properties')),
    jobType: v.optional(v.string()),
    price: v.optional(v.number()),
    scheduledAt: v.optional(v.number()),
    durationMinutes: v.optional(v.number()),
    assignedMembershipId: v.optional(v.id('memberships')),
    // A blank string clears it; leaving it out leaves it alone.
    workOrder: v.optional(v.string()),
    // Sent only by an app from before a job's notes were Notes (30 Sept
    // 2026), whose job sheet kept the note as text on the job. That field is
    // gone; what it sends becomes a note in Notes on the job (below).
    notes: v.optional(v.string()),
    // Everyone going beside the lead, as it should be afterwards — the whole
    // list, not a change to it. Absent leaves them alone.
    alsoGoing: v.optional(v.array(v.id('memberships'))),
    // Deliberately not `jobStatus`: 'recurring' is system-only and 'paid'
    // follows payments (lib/jobStatus.ts), refused here at the door so a
    // client that sends either fails argument validation before any handler
    // code runs.
    // `assertStatusChange` below repeats the rule for the day this is widened
    // by mistake. 'invoiced' is an ordinary choice for whoever may edit the
    // job — the owner's decision, 2026-09-22.
    status: v.optional(settableJobStatus),
    // Or onto a client made now from these, in this same transaction: "Book
    // as a new client instead", for a booking the outbox moved onto an
    // existing client (lib/findSame.ts), and only for one. Sent alone, with
    // nothing else to change (`bookAsNewClient`).
    newClient: v.optional(newClientFields),
  },
  handler: async (
    ctx,
    { businessId, jobId, alsoGoing: rawAlsoGoing, newClient, ...patch },
  ) => {
    const { env, job } = await requireEditableJob(ctx, businessId, jobId)
    // "Book as a new client instead" is that and nothing else: one place for
    // the job to go, and no other change riding with it, so that sent again
    // it can be answered as done (`bookAsNewClient`). Whoever may edit the
    // job puts it back, View and edit for other people's jobs included
    // (above); each job carried with it is asked the same (`siteToHandOver`).
    if (newClient !== undefined) {
      if (
        rawAlsoGoing !== undefined ||
        Object.values(patch as Record<string, unknown>).some(
          (value) => value !== undefined,
        )
      ) {
        throw new ConvexError('NOT_ALLOWED')
      }
      await bookAsNewClient(ctx, env, job, newClient)
      return
    }

    // Who is going afterwards: the list as sent, or as it is — without the
    // lead either way, so someone made lead is no longer also going. And when
    // someone also going is made lead, the lead they replace takes their
    // place rather than leaving the job without a word.
    const lead = patch.assignedMembershipId ?? job.assignedMembershipId
    const currentAlsoGoing = await alsoGoingOf(ctx, job._id)
    const promoted =
      lead !== job.assignedMembershipId && currentAlsoGoing.includes(lead)
    const alsoGoing = tidyAlsoGoing(
      lead,
      rawAlsoGoing ??
        (promoted
          ? [...currentAlsoGoing, job.assignedMembershipId]
          : currentAlsoGoing),
    )
    const peopleChanged =
      alsoGoing.length !== currentAlsoGoing.length ||
      alsoGoing.some((id) => !currentAlsoGoing.includes(id))

    // Moving a job onto someone is booking it onto them, and asks the same
    // question `create` does. A subcontractor's only admissible target is
    // themselves — a no-op on their own job, which the `!==` filters out — and
    // a contractor's is their own team.
    if (
      patch.assignedMembershipId !== undefined &&
      patch.assignedMembershipId !== job.assignedMembershipId
    ) {
      await requireBookable(ctx, env, businessId, patch.assignedMembershipId)
    }

    if (patch.status !== undefined) assertStatusChange(job.status, patch.status)

    // An invoiced job is a billed job: re-pricing, rescheduling or moving it
    // silently contradicts an invoice that has already gone out. Its STATUS is
    // an ordinary choice like any other, so a status-only change still passes
    // — moving it back out of invoiced is how its details are reopened. So
    // does its note, which the invoice does not carry: "paid cash on the day"
    // is written after the invoice, not before it. A paid job is the same,
    // though its status is not a choice: taking the payment back reopens it.
    const touchesDetails = Object.entries(
      patch as Record<string, unknown>,
    ).some(
      ([field, value]) =>
        field !== 'status' && field !== 'notes' && value !== undefined,
    )
    // Who went is a detail of the invoice like who led it.
    if (detailsLocked(job.status) && (touchesDetails || peopleChanged)) {
      throw detailsLockedError(job.status)
    }
    // Only those added are asked about: whoever is already on it — the lead
    // stepping aside included — stays, whoever may book them or not.
    for (const membershipId of alsoGoing) {
      if (
        !currentAlsoGoing.includes(membershipId) &&
        membershipId !== job.assignedMembershipId
      ) {
        await requireBookable(ctx, env, businessId, membershipId)
      }
    }

    // Same tenant check `create` already performs — a job can be corrected
    // to a different address, never moved to another business's property.
    if (patch.propertyId !== undefined) {
      // Nor onto a property in the Recycle bin.
      const property = unbinned(await ctx.db.get(patch.propertyId))
      if (!property || property.businessId !== businessId) {
        throw new ConvexError('NOT_FOUND')
      }
      if (patch.propertyId !== job.propertyId) {
        // Work moved onto a lead's property is work booked for them.
        await activateLeadAt(ctx, patch.propertyId)
        // The job's notes go with it: a note on a job is linked to its site
        // and client too (notes.resolveLinks), which is what puts it on the
        // job's sheet, the client's, and in the Recycle bin with either.
        await relinkJobNotes(ctx, job._id, property)
      }
    }

    const fields: Record<string, unknown> = Object.fromEntries(
      Object.entries(patch as Record<string, unknown>).filter(
        ([, value]) => value !== undefined,
      ),
    )

    // Written only when it changes, and as `undefined` when cleared — which
    // is how a patch removes a field. Without this a blank would be stored as
    // an empty string, and a work order could never be taken off again.
    if (patch.workOrder !== undefined) {
      const workOrder = normaliseWorkOrder(patch.workOrder)
      if (workOrder === job.workOrder) delete fields.workOrder
      else fields.workOrder = workOrder
    }
    if (patch.jobType !== undefined) {
      fields.jobType = await canonicalLabelFor(ctx, businessId, patch.jobType)
    }
    // An older app's note is not a field of the job any more: it is kept as
    // a note in Notes on the job, once the job's own changes are in — never
    // refused, never lost on a phone still running that app. '' has nothing
    // to clear, and the same words twice are one note.
    const olderAppNote =
      patch.notes === undefined ? undefined : normaliseJobNotes(patch.notes)
    delete fields.notes

    /**
     * Someone who cannot see a price cannot change one — and this is the half
     * that protects the data rather than the secret.
     *
     * Their edit form has no price box, so whatever it sends is a placeholder
     * standing in for a figure they were never shown. Writing it back would
     * destroy the real one silently, and every total downstream of it with it.
     * Dropped rather than refused, so editing the date on a job still works.
     */
    if (hidePrices(env.caps)) delete fields.price

    // `update` can finish a job too — as Completed or straight to Invoiced —
    // so the business's "not done until its report is" policy has to be asked
    // here as well as in `complete`; otherwise the policy is a button the
    // status menu walks straight past.
    if (patch.status !== undefined && entersDone(job.status, patch.status)) {
      await assertReportIssued(ctx, job)
    }

    if (patch.status !== undefined) {
      Object.assign(fields, invoiceStamp(job, patch.status))
      // Moved back to work still to do, it is not finished any more.
      if (patch.status === 'pending' || patch.status === 'booked') {
        fields.completedAt = undefined
      }
    }

    // A job finished with its money already in, or a price corrected down to
    // what has been paid, has nothing left to bill (lib/jobStatus.ts).
    const finished = patch.status ?? job.status
    const settles =
      (patch.status !== undefined || fields.price !== undefined) &&
      (finished === 'completed' || finished === 'invoiced') &&
      finishedStatus(
        finished,
        typeof fields.price === 'number' ? fields.price : job.price,
        await moneyOnJob(ctx, jobId),
      ) === 'paid'
    if (settles) delete fields.status

    if (Object.keys(fields).length > 0) {
      await ctx.db.patch(jobId, fields)
    }
    if (settles) await followMoney(ctx, job, 'paid')
    // The people rows carry the job's date, for their schedules' index.
    if (fields.scheduledAt !== undefined) {
      await syncAlsoGoingDate(ctx, jobId, fields.scheduledAt as number)
    }
    if (peopleChanged) {
      const moved = await ctx.db.get(jobId)
      if (moved) await setAlsoGoing(ctx, moved, alsoGoing, env.actor.real._id)
    }
    if (Object.keys(fields).length > 0 || peopleChanged || settles) {
      await recordJobWrite(
        ctx,
        env,
        job,
        'job.update',
        {
          fields: [
            ...Object.keys(fields),
            ...(settles ? ['status'] : []),
            ...(peopleChanged ? ['alsoGoing'] : []),
          ],
        },
        peopleChanged
          ? { people: { from: currentAlsoGoing, to: alsoGoing } }
          : {},
      )
    }
    if (olderAppNote !== undefined) {
      const updated = await ctx.db.get(jobId)
      if (updated) {
        await insertJobNoteOnce(ctx, {
          job: updated,
          authorMembershipId: env.actor.real._id,
          text: olderAppNote,
        })
      }
    }
  },
})

export const complete = mutation({
  args: { businessId: v.id('businesses'), jobId: v.id('jobs') },
  handler: async (ctx, { businessId, jobId }) => {
    const { env, job } = await requireEditableJob(ctx, businessId, jobId)
    // Asked on the way into finished work only: an invoiced job moved back to
    // Completed already answered it.
    if (entersDone(job.status, 'completed')) await assertReportIssued(ctx, job)
    const money = await moneyOnJob(ctx, job._id)
    if (finishedStatus('completed', job.price, money) !== 'paid') {
      await setJobStatus(ctx, job, 'completed', { completedAt: Date.now() })
    } else if (job.status !== 'paid') {
      // A deposit that covers it: nothing to bill, so the job closes itself.
      await followMoney(ctx, job, 'paid', { completedAt: Date.now() })
    }
    await recordJobWrite(ctx, env, job, 'job.complete')
  },
})

/**
 * A business that issues a report on every treatment can say so.
 *
 * The record is the job — WA's Pesticides Regulations want it made within two
 * business days, and a report written next week from memory is a worse record
 * than one written in the driveway. Off unless an owner turns it on, and even
 * then only for job types that HAVE a form: blocking a quote visit would
 * teach the business to switch the policy off.
 *
 * A draft does not count. The point of finalising is that the document stops
 * changing, and "there is a half-filled draft somewhere" is the state this
 * exists to catch.
 */
export async function assertReportIssued(ctx: MutationCtx, job: Doc<'jobs'>) {
  const business = await ctx.db.get(job.businessId)
  if (business?.requireReportToComplete !== true) return
  // Any of the job's services with a form is enough: a general pest service
  // done alongside a quote visit still leaves a record behind. One finalised
  // report answers it, as it always has — not one per form.
  // Each service's form as the business's own list says (Settings → Job
  // types), so a service it added is held up like the built-in ones are,
  // and one on the business's own template too — while that template can
  // still be started: an archived one holds nothing up.
  const jobTypes = await loadJobTypes(ctx, job.businessId)
  if (!(await jobFormDue(ctx, job.businessId, job.jobType, jobTypes))) return

  const reports = await ctx.db
    .query('reports')
    .withIndex('by_job', (q) => q.eq('jobId', job._id))
    // Bounded, and generous: a job with this many reports has one finalised.
    .take(10)

  const issued = reports.some(
    (report) =>
      // Only this business's own: a report's job id is not proof on its own.
      report.businessId === job.businessId &&
      report.status === 'finalised' &&
      report.deletedAt === undefined,
  )
  if (!issued) throw new ConvexError('REPORT_REQUIRED')
}

export const cancel = mutation({
  args: { businessId: v.id('businesses'), jobId: v.id('jobs') },
  handler: async (ctx, { businessId, jobId }) => {
    const { env, job } = await requireEditableJob(ctx, businessId, jobId)
    await setJobStatus(ctx, job, 'cancelled')
    await recordJobWrite(ctx, env, job, 'job.cancel')
  },
})

/**
 * Short-lived upload URL for a job photo — mirrors `reports.generateUploadUrl`
 * exactly: generic and not job-specific, since the real gate is `addPhoto`
 * attaching the resulting storage id to a job the caller may actually edit.
 */
export const generateUploadUrl = mutation({
  args: { businessId: v.id('businesses') },
  handler: async (ctx, { businessId }) => {
    await requireWriteActor(ctx, businessId)
    return ctx.storage.generateUploadUrl()
  },
})

export const addPhoto = mutation({
  args: {
    businessId: v.id('businesses'),
    jobId: v.id('jobs'),
    storageId: v.id('_storage'),
    caption: v.optional(v.string()),
  },
  handler: async (ctx, { businessId, jobId, storageId, caption }) => {
    const { env, job } = await requireEditableJob(ctx, businessId, jobId)

    const existing = await ctx.db
      .query('jobPhotos')
      .withIndex('by_job', (q) => q.eq('jobId', jobId))
      .collect()

    await ctx.db.insert('jobPhotos', {
      jobId,
      storageId,
      caption,
      order: existing.length,
      createdAt: Date.now(),
      ...((await claimableForJob(ctx, storageId)) && { claimed: true }),
    })
    await recordJobWrite(ctx, env, job, 'job.photo.add')
  },
})

/**
 * Whether a file just added to a job is that job's alone: uploaded within
 * the claim window (as a product's or a licence's file must be), and held by
 * no other job photo and by none of the rows `heldAnywhere` can ask.
 *
 * It does not refuse the photo — the job sheet adds each upload straight
 * after it lands, so a real one always passes, and a photo is never lost to
 * a slow network. It decides only whether wiping the job may delete the file
 * too (`jobPhotos.claimed`, convex/bin.ts): an id that fails this could be
 * any file in the deployment, a signed report's included.
 */
async function claimableForJob(
  ctx: MutationCtx,
  storageId: Id<'_storage'>,
): Promise<boolean> {
  const file = await ctx.db.system.get('_storage', storageId)
  if (!file || Date.now() - file._creationTime > CLAIM_WINDOW_MS) return false
  const other = await ctx.db
    .query('jobPhotos')
    .withIndex('by_storageId', (q) => q.eq('storageId', storageId))
    .first()
  if (other) return false
  return !(await heldAnywhere(ctx, storageId))
}

export const removePhoto = mutation({
  args: {
    businessId: v.id('businesses'),
    jobId: v.id('jobs'),
    photoId: v.id('jobPhotos'),
  },
  handler: async (ctx, { businessId, jobId, photoId }) => {
    const { env, job } = await requireEditableJob(ctx, businessId, jobId)

    const photo = await ctx.db.get(photoId)
    if (!photo || photo.jobId !== jobId) throw new ConvexError('NOT_FOUND')
    await ctx.db.delete(photoId)
    await recordJobWrite(ctx, env, job, 'job.photo.remove')
  },
})

/** Every photo attached to a job, newest first — read access follows the
 * same visibility as the job itself, not the stricter edit gate. */
export const photos = query({
  args: { businessId: v.id('businesses'), jobId: v.id('jobs') },
  handler: async (ctx, { businessId, jobId }) => {
    const { scope } = await requireActor(ctx, businessId)

    const job = unbinned(await ctx.db.get(jobId))
    if (!job || job.businessId !== businessId) return []
    if (!(await jobInScope(ctx, scope, job))) return []

    const rows = await ctx.db
      .query('jobPhotos')
      .withIndex('by_job', (q) => q.eq('jobId', jobId))
      .collect()

    const withUrls = await Promise.all(
      rows.map(async (row) => ({
        _id: row._id,
        caption: row.caption,
        order: row.order,
        url: await ctx.storage.getUrl(row.storageId),
      })),
    )
    return withUrls
      .filter((row) => row.url !== null)
      .sort((a, b) => a.order - b.order)
  },
})
