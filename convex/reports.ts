import { ConvexError, v } from 'convex/values'
import { paginationOptsValidator } from 'convex/server'
import type { FilterBuilder } from 'convex/server'
import {
  internalMutation,
  internalQuery,
  mutation,
  query,
} from './_generated/server'
import { internal } from './_generated/api'
import { clientNameOf, withClient } from './properties'
import { reportTemplate } from './schema'
import {
  RETIRED_TEMPLATES,
  getTemplate,
  sectionsOf,
  templateFor,
} from '../src/lib/reportTemplates'
import { unbinned } from './lib/bin'
import { freezeTemplate } from './lib/templateSnapshot'
import type { CustomSource } from './lib/templateSnapshot'
import { seedFromContext } from '../src/lib/reportTemplates/seed'
import type { PrefillMap } from '../src/lib/reportTemplates/seed'
import { usualForJobType } from '../src/lib/reportTemplates/usualTreatment'
import { loadJobTypes } from './lib/jobTypeList'
import { validateReport } from '../src/lib/reportTemplates/validate'
import { dayKeyOf, timeKeyOf, todayKeyInZone } from './lib/dates'
import { suburbKeyOf, withinForecastWindow } from './lib/forecastWindow'
import { resolveReportTemplate } from '../src/lib/reportTemplates/resolve'
import {
  blindCopy,
  deliveryRecipients,
} from '../src/lib/reportTemplates/delivery'
import { documentIdentity } from '../src/lib/reportTemplates/documentModel'
import { businessCopyAddress, knownRecipients } from './lib/recipients'
import { addressedTo } from './lib/reportEmail'
import { SEND_LIMIT_REACHED, withinSendLimit } from './lib/sendLimit'
import { isValidEmail } from './lib/email'
import { settingsFor } from './templateSettings'
import { reportSearchText } from './lib/reportSearch'
import {
  MAX_MEMBERS,
  buildReportContext,
  memberFieldKeys,
  namedMembers,
  technicianSignatureSlots,
  toPresentContext,
  withoutLogoFile,
} from './lib/reportContext'
import type { ReportContextSnapshot, RosterEntry } from './lib/reportContext'
import type { ActorEnvelope, WriteEnvelope } from './lib/actor'
import { printedMemberName } from '../src/lib/reportTemplates/memberName'
import { applyBusinessRenames, loadOverrides } from './lib/optionSets'
import {
  canCarryFrom,
  carryOverFrom,
} from '../src/lib/reportTemplates/lastVisit'
import { migrateServiceReportV1 } from '../src/lib/reportTemplates/legacy/serviceReport.migrate'
import type { DataModel, Doc, Id } from './_generated/dataModel'
import {
  canDispatchTo,
  canEditReport,
  canFinaliseReport,
  mergeDraft,
  reportReadable,
  writeAttribution,
} from './lib/capabilities'
import type { RowScope } from './lib/capabilities'
import { alsoGoingOf, reportReadableHere } from './lib/jobPeople'
import {
  dropReportPeople,
  everyoneOnJob,
  syncReportPeople,
  tidyAlso,
} from './lib/reportPeople'
import { reportFactsFrom } from './lib/reportFacts'
import { factsFromMembership } from './lib/membershipFacts'
import type { TemplateId } from '../src/lib/reportTemplates'
import type { MutationCtx, QueryCtx } from './_generated/server'
import { forSelf, recordAudit, recordOnBehalf, recordOnce } from './lib/audit'
import { heldAnywhere } from './lib/fileClaims'
import { CLAIM_WINDOW_MS } from './lib/products'
import { signatureFileRefusal, signedAtOf } from './lib/signatures'
import {
  hasCapability,
  listsOwnOnly,
  requireActor,
  requireWriteActor,
} from './lib/actor'

/**
 * The guard every report-mutating mutation repeats: resolve the writer, load
 * the report, confirm it belongs to this business, and refuse a write once the
 * report is finalised or the writer may not edit it (`canEditReport`).
 *
 * Centralised because this file was about to carry it a tenth time — photos,
 * signatures, drafts and finalise already had five independent copies, and the
 * gallery mutations below would have made it ten. A single source means the
 * next photo-like field kind gets this for free instead of getting it wrong.
 *
 * Through the WRITE actor, on the account being worked in. It used to demand
 * that the REAL person wrote the draft, which could not be squared with
 * working in someone else's account: an owner inside Kevin's account could not
 * touch Kevin's drafts, and a report he started there was his own, invisible
 * to Kevin. It also never read a switch at all, so one past its twelve hours
 * still wrote. `create` and this gate moved together — either alone makes a
 * report its own writer cannot edit.
 */
async function requireEditableReport(
  ctx: MutationCtx,
  businessId: Id<'businesses'>,
  reportId: Id<'reports'>,
): Promise<{ env: WriteEnvelope; report: Doc<'reports'> }> {
  const env = await requireWriteActor(ctx, businessId)

  const report = await ctx.db.get(reportId)
  if (!report || report.businessId !== businessId) {
    throw new ConvexError('NOT_FOUND')
  }
  if (report.deletedAt !== undefined) throw new ConvexError('NOT_FOUND')
  if (report.status === 'finalised') throw new ConvexError('REPORT_FINALISED')
  if (!canEditReport(env.actor, reportFactsFrom(report))) {
    throw new ConvexError('NO_ACCESS')
  }

  await recordEditByAnother(ctx, env, report)
  return { env, report }
}

/** How long one row stands for an owner's edits to someone else's draft: a
 * working day, the length of a switch. */
export const OWNER_EDIT_WINDOW_MS = 12 * 60 * 60 * 1000

/**
 * Who else was in this draft, on the draft's own history.
 *
 * `canEditReport` lets two people change a draft that is not theirs: someone
 * working inside the author's account, and the owner from his own. Either way
 * the author goes on to finalise answers they did not all write, and the
 * report is the only place that could say so — nothing on the row records who
 * typed what. Once per sitting rather than per autosave (`recordOnce`): per
 * switch while switched, per working day for the owner.
 *
 * Here, in the gate, so every edit path records it without remembering to. It
 * writes inside the caller's transaction, so an edit that is then refused
 * leaves no row claiming it happened.
 */
async function recordEditByAnother(
  ctx: MutationCtx,
  env: WriteEnvelope,
  report: Doc<'reports'>,
) {
  const by = writeAttribution(env.actor)
  const entry = {
    businessId: report.businessId,
    entityType: 'reports',
    entityId: report._id,
  }
  if (by.onBehalfOfMembershipId !== undefined && env.actor.session) {
    await recordOnce(ctx, by, {
      ...entry,
      action: 'report.edit',
      since: env.actor.session.startedAt,
    })
  } else if (report.authorMembershipId !== env.actor.real._id) {
    await recordOnce(ctx, by, {
      ...entry,
      action: 'report.edit.byOwner',
      since: Date.now() - OWNER_EDIT_WINDOW_MS,
    })
  }
}

/**
 * Refuses a write from a client holding a different revision of the form than
 * the report was written against.
 *
 * The case this exists for is a stale browser tab — a service worker keeps an
 * old bundle alive — rendering yesterday's form for a draft created against
 * today's, then autosaving answers keyed and worded for the wrong one. Absent
 * means 1: a client too old to send a revision is, by definition, one that
 * only knows v1, so it can keep editing a v1 draft and is stopped at a v2 one.
 */
function requireSameVersion(
  report: Doc<'reports'>,
  clientVersion: number | undefined,
) {
  if ((clientVersion ?? 1) !== report.templateVersion) {
    throw new ConvexError('TEMPLATE_VERSION_MISMATCH')
  }
}

export const listByProperty = query({
  args: { businessId: v.id('businesses'), propertyId: v.id('properties') },
  handler: async (ctx, { businessId, propertyId }) => {
    const { actor, scope } = await requireActor(ctx, businessId)

    const reports = await ctx.db
      .query('reports')
      .withIndex('by_property', (q) => q.eq('propertyId', propertyId))
      .order('desc')
      // Bounded: this is a section inside a sheet, not the library. A
      // property with years of history gets its newest, and the library is
      // one tap away for the rest.
      .take(INLINE_LIMIT)

    // Theirs to read, or on a job they were on — whoever wrote it: the job's
    // reports are the record of a visit its people all made (lib/jobPeople.ts).
    const live = reports.filter(
      (r) => r.businessId === businessId && r.deletedAt === undefined,
    )
    const readable = await Promise.all(
      live.map((r) => readableHere(ctx, scope, actor.real._id, r)),
    )
    return decorate(
      ctx,
      live.filter((_, i) => readable[i]),
    )
  },
})

/**
 * `reportReadable`, or a report on a job the reader is on — as its lead or
 * also going — whoever wrote it. For opening one: the Reports library still
 * lists by author.
 */
function readableHere(
  ctx: QueryCtx,
  scope: RowScope,
  readerId: Id<'memberships'>,
  report: Doc<'reports'>,
): Promise<boolean> {
  return reportReadableHere(ctx, scope, readerId, report)
}

/** As many as belong in a sheet section, and no more. */
export const INLINE_LIMIT = 20

export const listForBusiness = query({
  args: { businessId: v.id('businesses') },
  handler: async (ctx, { businessId }) => {
    const { actor, listScope } = await requireActor(ctx, businessId)

    const reports = await ctx.db
      .query('reports')
      .withIndex('by_business', (q) => q.eq('businessId', businessId))
      .order('desc')
      .collect()

    const visible = reports.filter(
      (r) =>
        r.deletedAt === undefined &&
        reportReadable(listScope, actor.real._id, r),
    )

    // Resolved BEFORE the fan-out, not lazily inside it. Snapshots dedupe by
    // content hash, so hundreds of finalised reports share a handful of rows —
    // but `Promise.all` starts every handler before any of them can populate a
    // shared cache, so a check-then-read inside the map would miss on almost
    // every row and reintroduce the read-per-report it was meant to avoid.
    const snapshotIds = [
      ...new Set(
        visible
          .filter((r) => r.status === 'finalised' && r.templateSnapshotId)
          .map((r) => r.templateSnapshotId!),
      ),
    ]
    const snapshotNames = new Map(
      (await Promise.all(snapshotIds.map((id) => ctx.db.get(id))))
        .filter((row) => row !== null)
        .map((row) => [row._id, row.name] as const),
    )

    return Promise.all(
      visible.map(async (r) => {
        const property = await ctx.db.get(r.propertyId)
        const { templateName } = await templateDisplay(ctx, r, snapshotNames)
        // A signed report is listed as it was signed, matching the document
        // it opens — not under a client's later name.
        const frozen = r.status === 'finalised' ? r.contextSnapshot : undefined
        return {
          ...summarise(r),
          clientName:
            frozen?.client?.name ?? (await clientNameOf(ctx, property)),
          suburb: frozen?.property?.suburb ?? property?.suburb ?? '',
          templateName,
        }
      }),
    )
  },
})

/**
 * Rewrites a report's denormalised search string from the records it points
 * at. Cheap — three reads — and called only where a report's identity can
 * actually change: when it is created, when it gains a job, and when it locks.
 */
export async function refreshSearchText(
  ctx: MutationCtx,
  reportId: Id<'reports'>,
) {
  const report = await ctx.db.get(reportId)
  if (!report) return
  const { templateName } = await templateDisplay(ctx, report)
  await ctx.db.patch(reportId, {
    searchText: await reportSearchText(ctx, report, templateName),
  })
}

/** How far one narrowed page of the library may read before it comes back
 * short: a report is a large row (its answers are on it). */
const NARROWED_PAGE_ROWS_READ = 500
const NARROWED_PAGE_BYTES_READ = 4 * 1024 * 1024

/**
 * The library's Form and Technician filters. Strings, not ids or the
 * template union: both come from the page's address, and a link someone
 * mistyped is a list with nothing in it, not a refusal.
 *
 * `form` is a built-in template's key or a custom template's id; `staffId`
 * is whoever wrote the report. Either narrows what `listScope` already lets
 * through — never widens it.
 */
const libraryFilterArgs = {
  form: v.optional(v.string()),
  staffId: v.optional(v.string()),
  /**
   * The "Started" filter: reports started at or after this instant. Worked
   * out on the phone, as the start of a day in the business's time zone, so
   * the query never reads the clock and a day's lists share one answer.
   */
  since: v.optional(v.number()),
  /** The library's order (`LibrarySort`). Absent is `updated`. */
  sort: v.optional(
    v.union(v.literal('updated'), v.literal('newest'), v.literal('oldest')),
  ),
  /**
   * The phone's word that this list is only the reader's own reports
   * (`access.me`'s `listsOwnOnly`): `list` then reads their own index.
   *
   * It is an argument, and not worked out here, because of the cursor.
   * Convex ties a page's place to the query that made it and keeps each
   * page's end, so a list whose index changed under it — the owner tapping
   * Switch to Overview — would fail every page it had loaded, and the warmed
   * first page would go on drawing the other view's rows. As an argument, a
   * change of view is a new list. Where it no longer holds, `list` answers an
   * empty, finished page until the phone asks again, as `jobs.listPage` does.
   *
   * A search reads no pages, so it goes by who is asking and ignores this.
   */
  mine: v.optional(v.boolean()),
}

/**
 * The library's three orders: the one last touched first (`updated`, what
 * the library has always been), and by when each was started, newest or
 * oldest first.
 */
type LibrarySort = 'updated' | 'newest' | 'oldest'

const BUILT_IN_TEMPLATES: ReadonlyArray<string> = reportTemplate.members
  .map((member) => member.value)
  .filter((value) => value !== 'custom')

type LibraryNarrowing = {
  /** Whether anything narrows the list at all. */
  any: boolean
  template?: Doc<'reports'>['template']
  customTemplateId?: Id<'customReportTemplates'>
  authorMembershipId?: Id<'memberships'>
  since?: number
}

/** The filters as the rows hold them, or null where one names nothing: no
 * report can match it. */
function narrowLibrary(
  ctx: QueryCtx,
  { form, staffId, since }: { form?: string; staffId?: string; since?: number },
): LibraryNarrowing | null {
  const narrowed: LibraryNarrowing = { any: false }
  // A number that is no instant (a hand-edited link) narrows nothing.
  if (since !== undefined && Number.isFinite(since)) {
    narrowed.any = true
    narrowed.since = since
  }
  if (form !== undefined) {
    narrowed.any = true
    if (BUILT_IN_TEMPLATES.includes(form)) {
      narrowed.template = form as Doc<'reports'>['template']
    } else {
      const id = ctx.db.normalizeId('customReportTemplates', form)
      if (!id) return null
      narrowed.customTemplateId = id
    }
  }
  if (staffId !== undefined) {
    narrowed.any = true
    const id = ctx.db.normalizeId('memberships', staffId)
    if (!id) return null
    narrowed.authorMembershipId = id
  }
  return narrowed
}

function libraryPredicate(
  q: FilterBuilder<DataModel['reports']>,
  narrowed: LibraryNarrowing,
) {
  return q.and(
    narrowed.template === undefined
      ? true
      : q.eq(q.field('template'), narrowed.template),
    narrowed.customTemplateId === undefined
      ? true
      : q.eq(q.field('customTemplateId'), narrowed.customTemplateId),
    narrowed.authorMembershipId === undefined
      ? true
      : q.eq(q.field('authorMembershipId'), narrowed.authorMembershipId),
    narrowed.since === undefined
      ? true
      : q.gte(q.field('createdAt'), narrowed.since),
  )
}

/**
 * The one person whose reports a list is, where it is one person's: My jobs,
 * and a subcontractor's (`listsOwnOnly`). `own` scope is that person's
 * reports plus any the reader wrote (`reportReadable`), which is one author
 * only while the two are the same person, not while looking through someone
 * else's account.
 */
function soleAuthor(
  env: Pick<ActorEnvelope, 'listScope' | 'actor'>,
): Id<'memberships'> | undefined {
  return listsOwnOnly(env) ? env.actor.real._id : undefined
}

/** Every author whose reports a scope lists, or null for everyone's. */
function scopeAuthors(
  scope: RowScope,
  readerId: Id<'memberships'>,
): Array<Id<'memberships'>> | null {
  if (scope.kind === 'business') return null
  const members =
    scope.kind === 'own' ? [scope.membershipId] : [...scope.membershipIds]
  return [...new Set([...members, readerId])]
}

/**
 * The library's rows in the order asked for, from the index that holds them
 * in that order: one person's (`author`) or the business's.
 *
 * `since` is the index's own range where the order allows it. Last updated
 * ranges over `updatedAt`, which is never before `createdAt`, so a report
 * started since then was touched since then too; the "Started" filter
 * (`libraryPredicate`) then keeps exactly the started ones.
 */
function libraryRows(
  ctx: QueryCtx,
  businessId: Id<'businesses'>,
  sort: LibrarySort,
  author: Id<'memberships'> | undefined,
  since: number | undefined,
) {
  const reports = ctx.db.query('reports')
  const order = sort === 'oldest' ? 'asc' : 'desc'
  if (sort === 'updated') {
    if (author) {
      return reports
        .withIndex('by_businessId_and_authorMembershipId_and_updatedAt', (q) =>
          since === undefined
            ? q.eq('businessId', businessId).eq('authorMembershipId', author)
            : q
                .eq('businessId', businessId)
                .eq('authorMembershipId', author)
                .gte('updatedAt', since),
        )
        .order(order)
    }
    return reports
      .withIndex('by_business_updated', (q) =>
        since === undefined
          ? q.eq('businessId', businessId)
          : q.eq('businessId', businessId).gte('updatedAt', since),
      )
      .order(order)
  }
  if (author) {
    return reports
      .withIndex('by_businessId_and_authorMembershipId_and_createdAt', (q) =>
        since === undefined
          ? q.eq('businessId', businessId).eq('authorMembershipId', author)
          : q
              .eq('businessId', businessId)
              .eq('authorMembershipId', author)
              .gte('createdAt', since),
      )
      .order(order)
  }
  return reports
    .withIndex('by_businessId_and_createdAt', (q) =>
      since === undefined
        ? q.eq('businessId', businessId)
        : q.eq('businessId', businessId).gte('createdAt', since),
    )
    .order(order)
}

/** A search's matches in the library's order: at most forty, so in memory. */
function inLibraryOrder(
  rows: Array<Doc<'reports'>>,
  sort: LibrarySort,
): Array<Doc<'reports'>> {
  const touched = (r: Doc<'reports'>) => r.updatedAt ?? r.createdAt
  return [...rows].sort((a, b) =>
    sort === 'oldest'
      ? a.createdAt - b.createdAt
      : sort === 'newest'
        ? b.createdAt - a.createdAt
        : touched(b) - touched(a),
  )
}

/**
 * The library, a page at a time.
 *
 * `listForBusiness` collects every report a business has ever made and does
 * two document reads per row — fine at thirty reports, not at three thousand,
 * and there is no point building a rail and a search box on top of a query
 * that has to read everything before it can show anything.
 *
 * Ordered by `updatedAt` unless asked otherwise, because "the one I was
 * filling in" means the one last touched rather than the one started first.
 * Newest and Oldest order by when each was started.
 *
 * A list that is one person's (My jobs or a subcontractor's, which the
 * phone says with `mine`, or the Technician filter's choice) reads that
 * person's index, so it no longer pages through everyone else's reports to
 * find theirs.
 */
export const list = query({
  args: {
    businessId: v.id('businesses'),
    filter: v.union(
      v.literal('all'),
      v.literal('draft'),
      v.literal('finalised'),
      v.literal('sent'),
      v.literal('trash'),
    ),
    ...libraryFilterArgs,
    paginationOpts: paginationOptsValidator,
  },
  handler: async (
    ctx,
    { businessId, filter, form, staffId, since, sort, mine, paginationOpts },
  ) => {
    const env = await requireActor(ctx, businessId)
    const { actor, listScope } = env
    const done = { page: [], isDone: true, continueCursor: '' }
    const narrowed = narrowLibrary(ctx, { form, staffId, since })
    if (narrowed === null) return done
    const own = soleAuthor(env)
    // Asked as the reader's own list by a phone that hasn't heard the view
    // change yet: nothing, rather than another index's rows under this
    // list's place. It asks again, as a new list, in the same moment.
    if (mine === true && own === undefined) return done
    // Someone else, asked of a list that is only the person's own: nobody's
    // reports are both, and a filter never widens a list.
    if (
      own !== undefined &&
      narrowed.authorMembershipId !== undefined &&
      narrowed.authorMembershipId !== own
    ) {
      return done
    }

    // The index follows the arguments only (see `mine`). A phone that
    // doesn't say `mine` reads the business's and keeps the reader's rows
    // below, as every list did before, which is right however slow.
    const page = await libraryRows(
      ctx,
      businessId,
      sort ?? 'updated',
      mine === true ? own : narrowed.authorMembershipId,
      narrowed.since,
    )
      .filter((q) =>
        filter === 'trash'
          ? q.and(
              q.neq(q.field('deletedAt'), undefined),
              // Deleted on its own. A draft in the Recycle bin with its
              // client, site or job waits there with it (convex/bin.ts).
              q.eq(q.field('binEntryId'), undefined),
              // One row per deleted document: the versions that went with a
              // finalised report are its row, not rows of their own.
              q.eq(q.field('deletedWith'), undefined),
            )
          : q.eq(q.field('deletedAt'), undefined),
      )
      .filter((q) => segmentPredicate(q, filter))
      .filter((q) => libraryPredicate(q, narrowed))
      // A form or a person can be rare among years of reports, and every row
      // a page steps over is read in full: past this a page comes back
      // short, and the library asks for the next (`ReportsLibrary`).
      .paginate(
        narrowed.any
          ? {
              ...paginationOpts,
              maximumRowsRead:
                paginationOpts.maximumRowsRead ?? NARROWED_PAGE_ROWS_READ,
              maximumBytesRead:
                paginationOpts.maximumBytesRead ?? NARROWED_PAGE_BYTES_READ,
            }
          : paginationOpts,
      )

    // Visibility is applied after the page is drawn, as it is for notes: a
    // subcontractor's page can come back short, which the paginator handles,
    // and the alternative is an index per membership.
    const visible = page.page.filter((r) =>
      reportReadable(listScope, actor.real._id, r),
    )

    return { ...page, page: await decorate(ctx, visible) }
  },
})

/** Most reports naming one person that their list adds: years of a crew's
 * shared work, newest first. */
const NAMED_LIMIT = 100

/**
 * The reports that name a person as having done the work but that someone
 * else wrote (`reportPeople`, six changes plan R5): what one person's list
 * adds to its own pages. Bounded and unpaged, so the phone merges them into
 * the pages in the list's order (`mergeNamed`).
 *
 * One person's list: the Technician filter's choice, or the reader's own
 * where that is all they list. The business's whole list already holds
 * every report, so it adds nothing. Not in the Recently deleted list, which
 * is the reader's own deletions.
 */
export const listNamed = query({
  args: {
    businessId: v.id('businesses'),
    filter: v.union(
      v.literal('all'),
      v.literal('draft'),
      v.literal('finalised'),
      v.literal('sent'),
      v.literal('trash'),
    ),
    ...libraryFilterArgs,
  },
  handler: async (
    ctx,
    { businessId, filter, form, staffId, since, sort, mine },
  ) => {
    if (filter === 'trash') return []
    const env = await requireActor(ctx, businessId)
    const { actor, listScope, scope } = env
    const narrowed = narrowLibrary(ctx, { form, staffId, since })
    if (narrowed === null) return []
    const own = soleAuthor(env)
    if (mine === true && own === undefined) return []
    if (
      own !== undefined &&
      narrowed.authorMembershipId !== undefined &&
      narrowed.authorMembershipId !== own
    ) {
      return []
    }
    const person =
      narrowed.authorMembershipId ??
      (listScope.kind === 'business' ? undefined : actor.real._id)
    if (person === undefined) return []

    const rows = await ctx.db
      .query('reportPeople')
      .withIndex('by_business_member', (q) =>
        q.eq('businessId', businessId).eq('membershipId', person),
      )
      .order('desc')
      .take(NAMED_LIMIT)
    const reports = (
      await Promise.all(rows.map((row) => ctx.db.get(row.reportId)))
    ).filter(
      (r): r is Doc<'reports'> =>
        r !== null &&
        r.businessId === businessId &&
        r.deletedAt === undefined &&
        // Theirs already: their own pages list it.
        r.authorMembershipId !== person &&
        inSegment(r, filter) &&
        (narrowed.template === undefined || r.template === narrowed.template) &&
        (narrowed.customTemplateId === undefined ||
          r.customTemplateId === narrowed.customTemplateId) &&
        (narrowed.since === undefined || r.createdAt >= narrowed.since),
    )
    const readable = await Promise.all(
      reports.map((r) => readableHere(ctx, scope, actor.real._id, r)),
    )
    return decorate(
      ctx,
      inLibraryOrder(
        reports.filter((_, i) => readable[i]),
        sort ?? 'updated',
      ),
    )
  },
})

/** `segmentPredicate`, of a row in hand. */
function inSegment(
  r: Doc<'reports'>,
  filter: 'all' | 'draft' | 'finalised' | 'sent' | 'trash',
): boolean {
  if (filter === 'draft') return r.status === 'draft'
  if (filter === 'finalised') {
    return r.status === 'finalised' && r.emailedAt === undefined
  }
  if (filter === 'sent') return r.emailedAt !== undefined
  return true
}

/**
 * Finding a report by the only things anyone remembers about it: the client,
 * the street, the form, or the number they were given on the phone.
 *
 * Matches `reports.searchText`, which is denormalised precisely because none
 * of those live on the report itself.
 */
export const search = query({
  args: {
    businessId: v.id('businesses'),
    term: v.string(),
    /** The same segments as `list`: searching inside Drafts means drafts. */
    filter: v.union(
      v.literal('all'),
      v.literal('draft'),
      v.literal('finalised'),
      v.literal('sent'),
      v.literal('trash'),
    ),
    // And the same filters: a search inside one form means that form. The
    // matches come back in the library's order.
    ...libraryFilterArgs,
  },
  handler: async (
    ctx,
    { businessId, term, filter, form, staffId, since, sort },
  ) => {
    if (term.trim() === '') return []
    const env = await requireActor(ctx, businessId)
    const { actor, listScope } = env
    const narrowed = narrowLibrary(ctx, { form, staffId, since })
    if (narrowed === null) return []
    const own = soleAuthor(env)
    if (
      own !== undefined &&
      narrowed.authorMembershipId !== undefined &&
      narrowed.authorMembershipId !== own
    ) {
      return []
    }
    // One person's list searches among that person's reports only, so the
    // forty can't fill with matches they could never see.
    const author = own ?? narrowed.authorMembershipId

    const rows = await ctx.db
      .query('reports')
      .withSearchIndex('search', (q) =>
        author === undefined
          ? q.search('searchText', term).eq('businessId', businessId)
          : q
              .search('searchText', term)
              .eq('businessId', businessId)
              .eq('authorMembershipId', author),
      )
      // Filtered before the take, so rows the segment excludes cannot crowd
      // real matches out of the results.
      .filter((q) =>
        filter === 'trash'
          ? q.and(
              q.neq(q.field('deletedAt'), undefined),
              // Deleted on its own. A draft in the Recycle bin with its
              // client, site or job waits there with it (convex/bin.ts).
              q.eq(q.field('binEntryId'), undefined),
              // One row per deleted document: the versions that went with a
              // finalised report are its row, not rows of their own.
              q.eq(q.field('deletedWith'), undefined),
            )
          : q.eq(q.field('deletedAt'), undefined),
      )
      .filter((q) => segmentPredicate(q, filter))
      .filter((q) => libraryPredicate(q, narrowed))
      .take(SEARCH_LIMIT)

    return decorate(
      ctx,
      inLibraryOrder(
        rows.filter((r) => reportReadable(listScope, actor.real._id, r)),
        sort ?? 'updated',
      ),
    )
  },
})

/** More than fits a phone screen, far less than a scan of the business. */
const SEARCH_LIMIT = 40

/**
 * What each segment means, in one place so the paginated list and the search
 * cannot disagree — searching inside Drafts has to mean drafts, or a search
 * silently changes which tab you are on.
 *
 * "Sent" is finalised-and-emailed and "Finalised" is finalised-and-not-yet:
 * mutually exclusive buckets rather than a third status value, because a
 * finalised report can be emailed zero, one or many times.
 */
function segmentPredicate(
  q: FilterBuilder<DataModel['reports']>,
  filter: 'all' | 'draft' | 'finalised' | 'sent' | 'trash',
) {
  if (filter === 'draft') return q.eq(q.field('status'), 'draft')
  if (filter === 'finalised') {
    return q.and(
      q.eq(q.field('status'), 'finalised'),
      q.eq(q.field('emailedAt'), undefined),
    )
  }
  if (filter === 'sent') return q.neq(q.field('emailedAt'), undefined)
  return true
}

/**
 * Turns report rows into list rows: the client, the suburb and the form's
 * name, each read from the freeze once the report is signed so the list says
 * what the document says.
 */
export async function decorate(ctx: QueryCtx, rows: Array<Doc<'reports'>>) {
  // Resolved BEFORE the fan-out, not lazily inside it. Snapshots dedupe by
  // content hash, so many finalised reports share a handful of rows — but
  // `Promise.all` starts every handler before any of them can populate a
  // shared cache, so a check-then-read inside the map would miss on almost
  // every row and reintroduce the read-per-report it was meant to avoid.
  const snapshotIds = [
    ...new Set(
      rows
        .filter((r) => r.status === 'finalised' && r.templateSnapshotId)
        .map((r) => r.templateSnapshotId!),
    ),
  ]
  const snapshotNames = new Map(
    (await Promise.all(snapshotIds.map((id) => ctx.db.get(id))))
      .filter((row) => row !== null)
      .map((row) => [row._id, row.name] as const),
  )

  return Promise.all(
    rows.map(async (r) => {
      const property = await ctx.db.get(r.propertyId)
      const { templateName } = await templateDisplay(ctx, r, snapshotNames)
      // A signed report is listed as it was signed, matching the document it
      // opens — not under a client's later name.
      const frozen = r.status === 'finalised' ? r.contextSnapshot : undefined
      return {
        ...summarise(r),
        clientName: frozen?.client?.name ?? (await clientNameOf(ctx, property)),
        suburb: frozen?.property?.suburb ?? property?.suburb ?? '',
        templateName,
        // A delete takes an open correction with it, and its confirm says so.
        correcting: await correctionGoesWith(ctx, r),
      }
    }),
  )
}

/**
 * Report rows as chips under their visits: what `summarise` keeps, the form's
 * name as `decorate` gives it, and whether a later amendment among `rows`
 * has replaced it.
 * Leaner than `decorate` — no property or client read per row — for a caller
 * that already knows whose reports these are (the client sheet).
 */
export async function reportChips(ctx: QueryCtx, rows: Array<Doc<'reports'>>) {
  const snapshotIds = [
    ...new Set(
      rows
        .filter((r) => r.status === 'finalised' && r.templateSnapshotId)
        .map((r) => r.templateSnapshotId!),
    ),
  ]
  const snapshotNames = new Map(
    (await Promise.all(snapshotIds.map((id) => ctx.db.get(id))))
      .filter((row) => row !== null)
      .map((row) => [row._id, row.name] as const),
  )
  // Replaced only by an amendment in the same list: one the caller may not
  // read, or one since deleted, leaves the original the report they have.
  const listed = new Set<Id<'reports'>>(rows.map((r) => r._id))
  return Promise.all(
    rows.map(async (r) => ({
      ...summarise(r),
      templateName: (await templateDisplay(ctx, r, snapshotNames)).templateName,
      superseded:
        r.supersededByReportId !== undefined &&
        listed.has(r.supersededByReportId),
    })),
  )
}

/**
 * How many of each there are: the count over the library's title, and
 * Recently deleted's.
 *
 * Counted rather than paginated, because a count that says "12" has to have
 * looked at all twelve. Bounded by `COUNT_LIMIT`: past that it says "200+"
 * rather than reading a business's whole history to draw a number.
 *
 * Read from the people whose reports the list is (`scopeAuthors`), each off
 * their own index: it used to be the business's newest 200 with everyone
 * else's dropped, so in My jobs, or for a subcontractor, a report of their
 * own older than the business's newest 200 was never counted.
 *
 * `scope` says whose they are, for the line that says so on the page.
 */
export const counts = query({
  args: { businessId: v.id('businesses') },
  handler: async (ctx, { businessId }) => {
    const { actor, listScope } = await requireActor(ctx, businessId)
    const authors = scopeAuthors(listScope, actor.real._id)
    const batches =
      authors === null
        ? [
            await ctx.db
              .query('reports')
              .withIndex('by_business_updated', (q) =>
                q.eq('businessId', businessId),
              )
              .order('desc')
              .take(COUNT_LIMIT),
          ]
        : await Promise.all(
            authors.map((author) =>
              ctx.db
                .query('reports')
                .withIndex(
                  'by_businessId_and_authorMembershipId_and_updatedAt',
                  (q) =>
                    q
                      .eq('businessId', businessId)
                      .eq('authorMembershipId', author),
                )
                .order('desc')
                .take(perAuthorLimit(authors.length)),
            ),
          )

    const counted = { all: 0, draft: 0, finalised: 0, sent: 0, trash: 0 }
    for (const rows of batches) {
      for (const r of rows) {
        if (!reportReadable(listScope, actor.real._id, r)) continue
        if (r.deletedAt !== undefined) {
          if (r.binEntryId === undefined && r.deletedWith === undefined) {
            counted.trash += 1
          }
          continue
        }
        counted.all += 1
        if (r.status === 'draft') counted.draft += 1
        else if (r.emailedAt !== undefined) counted.sent += 1
        else counted.finalised += 1
      }
    }
    const limit =
      authors === null ? COUNT_LIMIT : perAuthorLimit(authors.length)
    return {
      ...counted,
      capped: batches.some((rows) => rows.length === limit),
      scope: listScope.kind,
    }
  },
})

const COUNT_LIMIT = 200

/**
 * Each person's share of `COUNT_LIMIT`, where several people's reports are
 * counted (a contractor's team): a report is a large row, and a team of five
 * at 200 each would read a thousand of them for one number.
 */
function perAuthorLimit(authors: number): number {
  return Math.max(25, Math.ceil(COUNT_LIMIT / Math.max(1, authors)))
}

/**
 * Drafts old enough to be a compliance problem rather than a work in progress.
 *
 * WA's Pesticides Regulations give an operator two business days to make the
 * record; a report still sitting unfinished a week later is one nobody is
 * going to remember the detail of. There is no notification channel in this
 * app to nudge through — no push, no email to a member — so the nudge is
 * simply that the library says so, where somebody is already looking.
 */
export const staleDrafts = query({
  args: {
    businessId: v.id('businesses'),
    /**
     * How old counts as stale. Part of the contract rather than a constant,
     * so "drafts older than a day" is askable — and so the rule can be
     * exercised without waiting four days for it to be true.
     */
    olderThanMs: v.optional(v.number()),
  },
  handler: async (ctx, { businessId, olderThanMs }) => {
    const { actor, listScope } = await requireActor(ctx, businessId)
    const cutoff = Date.now() - (olderThanMs ?? STALE_AFTER_MS)
    const draftsLeft = (q: FilterBuilder<DataModel['reports']>) =>
      q.and(
        q.eq(q.field('status'), 'draft'),
        q.eq(q.field('deletedAt'), undefined),
      )

    // Whose, as the counts read them: one person's own off their index, not
    // the business's oldest with everyone else's dropped.
    const authors = scopeAuthors(listScope, actor.real._id)
    const rows =
      authors === null
        ? await ctx.db
            .query('reports')
            .withIndex('by_business_updated', (q) =>
              q.eq('businessId', businessId).lt('updatedAt', cutoff),
            )
            .filter(draftsLeft)
            .take(COUNT_LIMIT)
        : (
            await Promise.all(
              authors.map((author) =>
                ctx.db
                  .query('reports')
                  .withIndex(
                    'by_businessId_and_authorMembershipId_and_updatedAt',
                    (q) =>
                      q
                        .eq('businessId', businessId)
                        .eq('authorMembershipId', author)
                        .lt('updatedAt', cutoff),
                  )
                  .filter(draftsLeft)
                  .take(perAuthorLimit(authors.length)),
              ),
            )
          ).flat()

    const mine = rows.filter((r) =>
      reportReadable(listScope, actor.real._id, r),
    )
    return {
      count: mine.length,
      /** The one to open, which is the oldest — it is the most forgotten. */
      oldest: mine.sort(
        (a, b) => (a.updatedAt ?? a.createdAt) - (b.updatedAt ?? b.createdAt),
      )[0]?._id,
    }
  },
})

/** Two business days, rounded to the week's worth of slack a trade needs. */
const STALE_AFTER_MS = 4 * 24 * 60 * 60 * 1000

/**
 * Which settings row a report reads: the built-in's id, or the custom
 * template's. One function so the gate and the builder cannot look in
 * different places.
 */
export function templateRefOf(report: Doc<'reports'>): string {
  return report.template === 'custom'
    ? (report.customTemplateId ?? 'custom')
    : report.template
}

export function summarise(r: Doc<'reports'>) {
  return {
    _id: r._id,
    template: r.template,
    // Which of the business's own templates, for a custom one: the picker
    // offers the one last finished at an address ("Used here last visit").
    customTemplateId: r.customTemplateId,
    legalBasis: r.legalBasis,
    status: r.status,
    propertyId: r.propertyId,
    jobId: r.jobId,
    finalisedAt: r.finalisedAt,
    emailedAt: r.emailedAt,
    createdAt: r.createdAt,
    // For the list's card footer: when a draft was last edited, and when one
    // in Recently deleted went there.
    updatedAt: r.updatedAt,
    deletedAt: r.deletedAt,
    // Which document this is, for a confirm that has to name it, and whether
    // it is one of several versions of its number (a delete takes them all).
    reportNumber: r.reportNumber,
    version: r.version,
    replaced: r.supersededByReportId !== undefined,
  }
}

/**
 * Display name only — a list row needs a string to show and search against,
 * not a full renderable `ReportTemplate` (that needs `resolveReportTemplate`
 * on the client, since only there does the executable Zod schema get
 * attached). Built-ins resolve statically; a custom template reads its
 * frozen name once finalised, or the live doc while still a draft — the same
 * split `reports.get`'s own `customTemplate` field draws.
 *
 * A finalised report of ANY kind now reads its snapshot first. Without that,
 * renaming a built-in would retroactively relabel every historic row in the
 * list — the list saying one thing and the opened document another.
 */
async function templateDisplay(
  ctx: QueryCtx,
  r: Doc<'reports'>,
  names?: Map<Id<'reportTemplateSnapshots'>, string>,
): Promise<{ templateName: string }> {
  if (r.status === 'finalised' && r.templateSnapshotId) {
    const name =
      names?.get(r.templateSnapshotId) ??
      (await ctx.db.get(r.templateSnapshotId))?.name
    if (name) return { templateName: name }
  }

  // The revision the report was written against: a v1 draft is listed under
  // the name of the form it is actually filling in.
  if (r.template !== 'custom') {
    return { templateName: templateFor(r.template, r.templateVersion).name }
  }

  // A finalised custom report is named by its snapshot above; one without a
  // snapshot cannot be finalised any more, so this is a draft's live name.
  const live = r.customTemplateId ? await ctx.db.get(r.customTemplateId) : null
  return { templateName: live?.name ?? 'Custom template' }
}

/**
 * The draft's team picker, told only what this caller may know.
 *
 * Each roster entry carries the member's licence and phone, so that choosing a
 * technician resolves their details on the form at once. Those are the same
 * details `memberships.listForBusiness` keeps to the people who manage the
 * team — and every member opens drafts, so without this the owner's licence
 * and mobile reached every phone in the business through the report screen
 * instead of the roster.
 *
 * Kept whole for a manager, for the caller's own entry, and for anyone the
 * report already names: their details print on the document, so they are no
 * secret from the person writing it. Everyone else is a name. The frozen
 * snapshot `finalise` writes is built separately and is untouched by this.
 */
function rosterFor<
  T extends RosterEntry & { facts?: Record<string, string | undefined> },
>(
  env: ActorEnvelope,
  snapshot: ReportContextSnapshot,
  roster: Array<T>,
): Array<T> {
  if (hasCapability(env, 'team.manage')) return roster
  const named = new Set(Object.keys(snapshot.members ?? {}))
  return roster.map((m) =>
    m._id === env.actor.real._id || named.has(m._id)
      ? m
      : {
          ...m,
          printed: printedMemberName(m.name),
          licence: undefined,
          phone: undefined,
          facts: { name: m.facts?.name, address: m.facts?.address },
        },
  )
}

export const get = query({
  args: { businessId: v.id('businesses'), reportId: v.id('reports') },
  handler: async (ctx, { businessId, reportId }) => {
    const env = await requireActor(ctx, businessId)

    const report = await ctx.db.get(reportId)
    if (!report || report.businessId !== businessId) return null
    if (!(await readableHere(ctx, env.scope, env.actor.real._id, report))) {
      return null
    }
    // Soft-deleted: gone from every list, and not openable by a stale link.
    if (report.deletedAt !== undefined) return null

    // Correcting is offered on the current issue of a document, to the account
    // it was written in or the owner — the same rule `amend` enforces, so the
    // button is never an invitation to a refusal. A correction already under
    // way is linked instead of offered twice.
    const correctable =
      report.status === 'finalised' && report.supersededByReportId === undefined
    const openAmendment = correctable
      ? await openAmendmentOf(ctx, report)
      : null

    return {
      ...(await projectReport(ctx, report, env)),
      // A finalised report is immutable; a draft is editable by exactly whom
      // `requireEditableReport` admits — asked of the actor, so the legacy
      // view-as (which is not in `actor`) never makes a draft editable.
      canEdit: canEditReport(env.actor, reportFactsFrom(report)),
      canAmend:
        correctable &&
        openAmendment === null &&
        (report.authorMembershipId === env.actor.acting._id ||
          hasCapability(env, 'business.manage')),
      openAmendmentId: openAmendment?._id ?? null,
      // Deleting it takes a correction being drafted with it — of this
      // version or any other of its number — and the confirm says so.
      correcting: await correctionGoesWith(ctx, report),
      // The caller's own membership — `reportPdf`/`email` actions need this
      // to attribute an audit-log entry, and cannot resolve an actor
      // themselves (actions have no `ctx.db`).
      callerMembershipId: env.actor.real._id,
      // The services it was for, so a finished one can be made the usual
      // treatment of each (Settings → Job types).
      jobType: report.jobId
        ? ((await ctx.db.get(report.jobId))?.jobType ?? null)
        : null,
    }
  },
})

/**
 * A business-authored template as everyone filling it in sees it: the
 * published columns, and not the owner's unissued draft riding along beside
 * them. A report is filled against what the business issues, and a draft that
 * reached every technician through the report they opened would be the
 * unissued edit handed out after all, by the side door.
 */
function publishedOnly(
  template: Doc<'customReportTemplates'> | null,
): Omit<Doc<'customReportTemplates'>, 'draft'> | null {
  if (!template) return null
  const { draft: _unissued, ...published } = template
  return published
}

/**
 * Everything the document is built from, with no access check of its own.
 *
 * `reports.get` runs the checks and calls this; `getForRender` calls it with
 * none, because a scheduled render has no caller to check — a Convex action
 * runs without an identity. Keeping it one function is the point: two
 * projections of the same report would let the PDF a client is emailed differ
 * from the one on screen, and only in the fields someone forgot to copy.
 */
async function projectReport(
  ctx: QueryCtx,
  report: Doc<'reports'>,
  /** The person reading it, when there is one. The renderer has none, and
   * needs every detail the document can print. */
  viewer?: ActorEnvelope,
) {
  const businessId = report.businessId

  const rawProperty = await ctx.db.get(report.propertyId)
  const liveProperty = rawProperty && (await withClient(ctx, rawProperty))
  const author = await ctx.db.get(report.authorMembershipId)
  const business = await ctx.db.get(businessId)
  // Only a file the CURRENT painter drew.
  //
  // Every caller treats a non-null `pdfUrl` as "no render needed" and skips
  // the pipeline entirely, so returning a stale one here made
  // `RENDER_VERSION` dead on arrival: a report that already had a file could
  // never be redrawn, and a report finalised before the document was
  // rewritten would show the new document on screen while its PDF tab,
  // download and email attachment all served the old one — permanently.
  // Withholding the URL is what sends the caller through `claimPdf`.
  const pdfUrl =
    report.pdfStorageId !== undefined &&
    (report.pdfRenderVersion ?? 0) >= RENDER_VERSION
      ? await ctx.storage.getUrl(report.pdfStorageId)
      : null

  const finalised = report.status === 'finalised'

  // The wording this report was signed against — for EVERY kind, not just
  // custom. A missing snapshot falls back to the revision the report was
  // written against rather than failing: a row finalised before the backfill
  // ran must still open.
  const templateSnapshot =
    finalised && report.templateSnapshotId
      ? await ctx.db.get(report.templateSnapshotId)
      : null

  // `null` for a built-in template. For a custom one, the **live** published
  // doc while still a draft — nothing is legally binding yet, and picking up
  // a concurrent edit to the template is fine — and nothing once finalised,
  // because the frozen `templateSnapshot` above is what a signed document
  // prints. Finalise refuses a custom report it cannot freeze, so the live
  // fallback for a finalised one is only ever reached by a row finalised
  // before snapshots existed, which would otherwise not open at all.
  const customTemplate =
    report.template !== 'custom' || templateSnapshot
      ? null
      : report.customTemplateId
        ? publishedOnly(await ctx.db.get(report.customTemplateId))
        : null

  // What the document prints from records. Frozen once signed, when the
  // freeze exists; live otherwise — which is what a report finalised before
  // snapshots existed has always done.
  const frozen = finalised ? report.contextSnapshot : undefined
  const live = frozen
    ? null
    : await buildReportContext(
        ctx,
        report,
        (report.data ?? {}) as Record<string, unknown>,
      )
  const contextSnapshot = frozen ?? live!.snapshot
  // Everyone on the report's job: always addable beside its technician.
  const reportJob =
    !finalised && report.jobId ? await ctx.db.get(report.jobId) : null
  const onJob = new Set<string>(
    reportJob && reportJob.businessId === report.businessId
      ? await everyoneOnJob(ctx, reportJob)
      : [],
  )
  const roster = viewer
    ? rosterFor(viewer, contextSnapshot, live?.roster ?? [])
    : (live?.roster ?? [])

  // The painter-facing record fields are overlaid from the freeze too: the
  // document's property block, header and filename read these, and freezing
  // only `context` would still let a renamed client rewrite a signed PDF's
  // header.
  const property =
    liveProperty &&
    (frozen?.property
      ? {
          ...liveProperty,
          addressLine: frozen.property.addressLine,
          suburb: frozen.property.suburb,
          state: frozen.property.state,
          postcode: frozen.property.postcode,
          client: liveProperty.client && {
            ...liveProperty.client,
            name: frozen.client?.name ?? liveProperty.client.name,
          },
        }
      : liveProperty)
  const businessFacts = frozen?.business ?? contextSnapshot.business
  const logoStorageId = frozen
    ? frozen.business?.logoStorageId
    : business?.logoStorageId
  const logoUrl = logoStorageId ? await ctx.storage.getUrl(logoStorageId) : null

  return {
    ...report,
    // Without its logo's file id, which every reader would otherwise hold
    // (`withoutLogoFile`); the document has the logo as `logoUrl` below.
    ...(report.contextSnapshot
      ? {
          contextSnapshot: {
            ...report.contextSnapshot,
            business:
              report.contextSnapshot.business &&
              withoutLogoFile(report.contextSnapshot.business),
          },
        }
      : {}),
    signatureSlots: withoutImages(report.signatureSlots),
    property,
    customTemplate,
    templateSnapshot,
    /** The records this document prints from and never asks about. */
    context: {
      ...toPresentContext(contextSnapshot, finalised ? undefined : roster),
      // The images themselves, so the document draws the signature rather
      // than describing it. Resolved here rather than in a second query
      // because both painters read this one context.
      signatureUrls: await resolveSignatureUrls(ctx, report),
    },
    /**
     * The team a `member` field can name, for the picker. Active members
     * only; empty for a form that names nobody, and for a signed report.
     */
    roster: finalised
      ? []
      : roster
          .filter((m) => m.status === 'active')
          .map((m) => ({
            id: m._id,
            name: m.printed,
            // Whether this reader may add them beside the technician: the
            // rule `tidyAlso` keeps on save, so the picker offers no one
            // the save would leave off.
            addable:
              onJob.has(m._id) ||
              (viewer !== undefined && canDispatchTo(viewer.actor, m.access)),
          })),
    /**
     * The business's own option lists, for a report still being filled in.
     * `null` once signed: its lists were frozen with its wording.
     */
    optionSets: finalised ? null : await loadOverrides(ctx, businessId),
    /**
     * The business's own cover wording and signing rule. `null` once
     * signed: a finalised report's chrome was frozen with its wording, and
     * an owner renaming the form next year must not relabel a document
     * someone already received.
     */
    settings: finalised
      ? null
      : await settingsFor(ctx, businessId, templateRefOf(report)),
    /**
     * Whether this draft was written against a superseded form, and what the
     * technician can do about it: carry the answers across, or start again
     * where the questions no longer correspond.
     */
    upgrade: finalised ? null : upgradeFor(report),
    // Present only while the stored file is one the current painter drew;
    // null sends the caller to `reportPdf.generate`, which claims the work
    // and redraws it. See `RENDER_VERSION`.
    pdfUrl,
    author: author && {
      _id: author._id,
      // The name the document's footer prints, frozen at finalise.
      name: contextSnapshot.author.name,
      licenceNumber: frozen
        ? frozen.author.licenceNumber
        : author.licenceNumber,
      colour: author.colour,
    },
    businessName: businessFacts?.name ?? business?.name ?? '',
    /**
     * Who an email about this report comes from and where replies go —
     * always the business as it is NOW. The frozen block above is what the
     * document printed; a reply to a mailbox the business closed is not.
     */
    sender: business && { name: business.name, email: business.email },
    business: businessFacts && {
      name: businessFacts.name,
      // Frozen with the rest of the context: a business that rebrands next
      // year must not rewrite the header of a document it issued this one.
      tradingName: businessFacts.tradingName,
      brandName: businessFacts.brandName,
      website: businessFacts.website,
      logoUrl,
      addressLine: businessFacts.addressLine,
      suburb: businessFacts.suburb,
      postcode: businessFacts.postcode,
      phone: businessFacts.phone,
      email: businessFacts.email,
      licenceNumber: businessFacts.licenceNumber,
    },
  }
}

/**
 * The same projection, for work that runs with no caller: the PDF render
 * `finalise` schedules. Internal, so it is unreachable from a client.
 */
export const getForRender = internalQuery({
  args: { reportId: v.id('reports') },
  handler: async (ctx, { reportId }) => {
    const report = await ctx.db.get(reportId)
    if (!report || report.deletedAt !== undefined) return null
    return projectReport(ctx, report)
  },
})

/** Where a report's render is up to — small enough to poll while one runs. */
export const pdfPointer = internalQuery({
  args: { reportId: v.id('reports') },
  handler: async (ctx, { reportId }) => {
    const report = await ctx.db.get(reportId)
    if (!report) return null
    return {
      status: report.pdfStatus,
      storageId: report.pdfStorageId,
      renderVersion: report.pdfRenderVersion ?? 0,
    }
  },
})

/**
 * The report's evidence, for the same caller-less render.
 *
 * The public `galleryPhotos` and `photoUrls` both start with a membership
 * check, and a scheduled action has no identity to check — it would be
 * refused, and the document would print without its photos while looking
 * perfectly fine.
 */
export const photosForRender = internalQuery({
  args: { reportId: v.id('reports') },
  handler: async (ctx, { reportId }) => {
    const report = await ctx.db.get(reportId)
    if (!report) return { gallery: [], slots: {} }

    const rows = await ctx.db
      .query('reportPhotos')
      .withIndex('by_report_field', (q) => q.eq('reportId', reportId))
      .collect()

    const gallery = (
      await Promise.all(
        rows
          .sort((a, b) => a.order - b.order)
          .map(async (photo) => ({
            fieldKey: photo.fieldKey,
            caption: photo.caption,
            order: photo.order,
            isCover: photo.isCover,
            width: photo.width,
            height: photo.height,
            url: await ctx.storage.getUrl(photo.storageId),
          })),
      )
    ).filter((photo) => photo.url !== null)

    const slotEntries = await Promise.all(
      Object.entries(report.photoSlots ?? {}).map(async ([slot, storageId]) => {
        const url = await ctx.storage.getUrl(storageId)
        return [slot, url] as const
      }),
    )

    return {
      gallery,
      slots: Object.fromEntries(
        slotEntries.filter(
          (entry): entry is [string, string] => entry[1] !== null,
        ),
      ),
    }
  },
})

/**
 * Service Report answers carry across a wording change — the questions kept
 * their keys. The Timber and Certificate forms were rebuilt question by
 * question, so their old answers have nowhere to go.
 */
const SWITCHABLE: ReadonlySet<TemplateId> = new Set(['serviceReport'])

export function upgradeFor(
  report: Pick<
    Doc<'reports'>,
    'template' | 'templateVersion' | 'supersedesReportId'
  >,
): 'switch' | 'restart' | null {
  if (report.template === 'custom') return null
  // A correction stays on the form its original was signed on: it says the
  // same things in the same words, minus the mistake. Offering to move it to a
  // newer form — and "Start again" in particular, which makes a brand-new
  // report — would issue the correction as an unrelated document with its own
  // number, and leave the original current.
  if (report.supersedesReportId !== undefined) return null
  const current = getTemplate(report.template).version
  if (report.templateVersion >= current) return null
  return SWITCHABLE.has(report.template) ? 'switch' : 'restart'
}

/**
 * Short-lived upload URL. Photos go straight from the device to storage rather
 * than through a mutation — a subfloor photo from a phone is megabytes, and
 * the tech taking it is usually on mobile data under a house.
 */
export const generateUploadUrl = mutation({
  args: { businessId: v.id('businesses') },
  handler: async (ctx, { businessId }) => {
    await requireWriteActor(ctx, businessId)
    return ctx.storage.generateUploadUrl()
  },
})

export const attachPhoto = mutation({
  args: {
    businessId: v.id('businesses'),
    reportId: v.id('reports'),
    storageId: v.id('_storage'),
    slot: v.string(),
  },
  handler: async (ctx, { businessId, reportId, storageId, slot }) => {
    // Photos are evidence; a locked report must not gain new ones.
    const { report } = await requireEditableReport(ctx, businessId, reportId)

    await ctx.db.patch(reportId, {
      photoIds: [...report.photoIds, storageId],
      photoSlots: { ...(report.photoSlots ?? {}), [slot]: storageId },
    })
  },
})

/**
 * Mirrors `attachPhoto`, and deliberately so: a signature is an image the
 * client cannot afford to lose, and `data` is replaced wholesale on every save.
 * Only the `{ signedAt, signedBy }` metadata travels in the draft blob.
 *
 * A drawing is claimed as a product's or a licence's file is: a fresh upload
 * that nothing else holds (`claimSignatureFile`). Storage ids are not
 * secrets, and a signature's image is shown to everyone who reads the report,
 * so an old id — someone's licence card, a colleague's signature — must not
 * be able to become one.
 */
export const attachSignature = mutation({
  args: {
    businessId: v.id('businesses'),
    reportId: v.id('reports'),
    storageId: v.id('_storage'),
    slot: v.string(),
    /** Typed by whoever signed, where the form asks for their name. */
    signedBy: v.optional(v.string()),
    /** The words printed above the pad, frozen with the signature. */
    statement: v.optional(v.string()),
    /** Set when reusing this member's own saved signature. */
    method: v.optional(v.union(v.literal('drawn'), v.literal('saved'))),
    /** Also keep this drawing as the signer's own, for their next report. */
    saveForMember: v.optional(v.boolean()),
    /** The strokes the drawing was made from (`lib/signatures.ts`). */
    strokesStorageId: v.optional(v.id('_storage')),
    /**
     * When the phone says it was drawn: one drawn with no signal arrives
     * later, and is stamped with this where it could be true (`signedAtOf`).
     */
    drawnAt: v.optional(v.number()),
    /**
     * The form's version it was signed against. A drawing kept on the phone
     * can arrive after the report moved to a new version, which withdrew
     * every signature made against the old wording; it is refused then
     * (TEMPLATE_VERSION_MISMATCH), as a save of the old answers would be.
     */
    templateVersion: v.optional(v.number()),
  },
  handler: async (
    ctx,
    {
      businessId,
      reportId,
      storageId,
      slot,
      signedBy,
      statement,
      method,
      saveForMember,
      strokesStorageId,
      drawnAt,
      templateVersion,
    },
  ) => {
    // A signature attests to a document's contents at a moment in time. Once
    // locked, it must not be possible to attach a different one.
    const { env, report } = await requireEditableReport(
      ctx,
      businessId,
      reportId,
    )
    if (templateVersion !== undefined) {
      requireSameVersion(report, templateVersion)
    }
    // The HUMAN, not the account being worked in: a saved signature is the
    // hand of whoever holds the pen, and so is the record of who captured one.
    const membership = await ctx.db.get(env.actor.real._id)
    if (!membership) throw new ConvexError('NO_ACCESS')

    // A saved signature is applied by the person it belongs to, and by nobody
    // else — that is the whole of what `method: 'saved'` claims on the record.
    // Nor may a colleague's saved signature arrive dressed as a fresh drawing.
    const saved = storageId === membership.savedSignatureStorageId
    if (method === 'saved' && !saved) {
      throw new ConvexError('NOT_YOUR_SIGNATURE')
    }
    if (!saved) {
      const team = await ctx.db
        .query('memberships')
        .withIndex('by_business', (q) => q.eq('businessId', businessId))
        .take(MAX_MEMBERS)
      if (team.some((m) => m.savedSignatureStorageId === storageId)) {
        throw new ConvexError('NOT_YOUR_SIGNATURE')
      }
      await claimSignatureFile(ctx, storageId, 'image')
    }
    // Strokes belong to a drawing made here and now, never to a saved one.
    if (strokesStorageId !== undefined) {
      if (saved || strokesStorageId === storageId) {
        throw new ConvexError('FILE_NOT_FOUND')
      }
      await claimSignatureFile(ctx, strokesStorageId, 'strokes')
    }

    const { signedAt, receivedAt } = signedAtOf(drawnAt, {
      now: Date.now(),
      notBefore: report._creationTime,
    })
    await ctx.db.patch(reportId, {
      signatureSlots: {
        ...(report.signatureSlots ?? {}),
        [slot]: {
          storageId,
          signedAt,
          // What the file is, whatever the call said: the saved signature
          // sent as a drawing is still the saved signature.
          method: saved ? 'saved' : 'drawn',
          ...(signedBy ? { signedBy } : {}),
          // Frozen with the signature: what a business prints can be edited
          // afterwards, and what somebody agreed to cannot.
          ...(statement ? { statement } : {}),
          templateVersion: report.templateVersion,
          capturedByMembershipId: membership._id,
          ...(strokesStorageId ? { strokesStorageId } : {}),
          ...(receivedAt !== undefined ? { receivedAt } : {}),
        },
      },
    })

    // Their own signature, kept for their own next report — and only ever the
    // caller's own membership.
    if (saveForMember && !saved) {
      await ctx.db.patch(membership._id, { savedSignatureStorageId: storageId })
    }
    return { signedAt }
  },
})

/**
 * Takes an upload as a signature's image or its strokes, or refuses it:
 * uploaded within `CLAIM_WINDOW_MS` and held by nothing that can be asked
 * (`heldAnywhere`) — FILE_NOT_FOUND or ALREADY_ATTACHED otherwise, as for a
 * product's file — and the kind of file the pad makes
 * (`signatureFileRefusal`).
 */
async function claimSignatureFile(
  ctx: MutationCtx,
  storageId: Id<'_storage'>,
  as: 'image' | 'strokes',
) {
  const file = await ctx.db.system.get('_storage', storageId)
  if (!file || Date.now() - file._creationTime > CLAIM_WINDOW_MS) {
    throw new ConvexError('FILE_NOT_FOUND')
  }
  if (await heldAnywhere(ctx, storageId)) {
    throw new ConvexError('ALREADY_ATTACHED')
  }
  const refusal = signatureFileRefusal(file, as)
  if (refusal !== null) throw new ConvexError(refusal)
}

/**
 * The caller's saved signature, if they have one.
 *
 * Scoped to the real caller rather than to whoever they may be viewing as, and
 * returning a storage id the client hands straight back to `attachSignature`:
 * a member may only ever apply their own.
 */
export const mySavedSignature = query({
  args: { businessId: v.id('businesses') },
  handler: async (ctx, { businessId }) => {
    const env = await requireActor(ctx, businessId)
    const membership = await ctx.db.get(env.actor.real._id)
    if (!membership?.savedSignatureStorageId) return null
    const url = await ctx.storage.getUrl(membership.savedSignatureStorageId)
    return url ? { storageId: membership.savedSignatureStorageId, url } : null
  },
})

/**
 * Settings → My signature: a new saved signature, drawn there.
 *
 * Only ever the caller's own membership — the real person, not an account
 * they are working in — and only a fresh upload nothing else holds, as a
 * drawing on a report must be. The one it replaces is not deleted: every
 * report signed with it still prints that file.
 */
export const setMySavedSignature = mutation({
  args: { businessId: v.id('businesses'), storageId: v.id('_storage') },
  handler: async (ctx, { businessId, storageId }) => {
    const env = await requireWriteActor(ctx, businessId)
    const membership = await ctx.db.get(env.actor.real._id)
    if (!membership) throw new ConvexError('NO_ACCESS')
    if (storageId === membership.savedSignatureStorageId) return null

    const team = await ctx.db
      .query('memberships')
      .withIndex('by_business', (q) => q.eq('businessId', businessId))
      .take(MAX_MEMBERS)
    if (team.some((m) => m.savedSignatureStorageId === storageId)) {
      throw new ConvexError('NOT_YOUR_SIGNATURE')
    }
    await claimSignatureFile(ctx, storageId, 'image')

    await ctx.db.patch(membership._id, { savedSignatureStorageId: storageId })
    await recordAudit(ctx, forSelf(membership._id), {
      businessId,
      action: 'membership.setSignature',
      entityType: 'memberships',
      entityId: membership._id,
      meta: { replaced: membership.savedSignatureStorageId !== undefined },
    })
    return null
  },
})

/**
 * Settings → My signature → Remove: the caller has no saved signature, and is
 * asked to draw each time. The file stays — reports signed with it print it.
 */
export const clearMySavedSignature = mutation({
  args: { businessId: v.id('businesses') },
  handler: async (ctx, { businessId }) => {
    const env = await requireWriteActor(ctx, businessId)
    const membership = await ctx.db.get(env.actor.real._id)
    if (!membership) throw new ConvexError('NO_ACCESS')
    if (membership.savedSignatureStorageId === undefined) return null

    await ctx.db.patch(membership._id, { savedSignatureStorageId: undefined })
    await recordAudit(ctx, forSelf(membership._id), {
      businessId,
      action: 'membership.clearSignature',
      entityType: 'memberships',
      entityId: membership._id,
    })
    return null
  },
})

/**
 * What was signed, and how — without the stored files' ids.
 *
 * The image's id is a capability: `attachSignature` takes one, so handing out
 * the id under a colleague's signature handed out the means to put it on a
 * document of your own. The image is still drawn from
 * `context.signatureUrls`; nothing that reads a report needs the id itself.
 * The strokes are not shown to anyone: their timing is close to biometric.
 */
function withoutImages(slots: Doc<'reports'>['signatureSlots']) {
  if (!slots) return undefined
  return Object.fromEntries(
    Object.entries(slots).map(([slot, held]) => {
      const { storageId: _image, strokesStorageId: _strokes, ...record } = held
      return [slot, record]
    }),
  ) as Record<
    string,
    Omit<(typeof slots)[string], 'storageId' | 'strokesStorageId'>
  >
}

/** Signed URLs for display; storage ids are useless to the client on their own. */
export const signatureUrls = query({
  args: { businessId: v.id('businesses'), reportId: v.id('reports') },
  handler: async (ctx, { businessId, reportId }) => {
    const { actor, scope } = await requireActor(ctx, businessId)

    const report = await ctx.db.get(reportId)
    if (!report || report.businessId !== businessId) return {}
    if (report.deletedAt !== undefined) return {}
    if (!(await readableHere(ctx, scope, actor.real._id, report))) return {}

    return resolveSignatureUrls(ctx, report)
  },
})

/**
 * Slot → a URL for the image drawn there.
 *
 * Shared by the standalone query above and by `reports.get`, because the
 * document prints the signature and the builder only needs to know one exists
 * — and two readers of the same slots that resolve them differently is how a
 * PDF comes to show a signature the screen does not.
 */
async function resolveSignatureUrls(
  ctx: { storage: { getUrl: (id: Id<'_storage'>) => Promise<string | null> } },
  report: Doc<'reports'>,
): Promise<Record<string, string>> {
  const entries = await Promise.all(
    Object.entries(report.signatureSlots ?? {}).map(async ([slot, held]) => {
      const url = await ctx.storage.getUrl(held.storageId)
      return [slot, url] as const
    }),
  )
  return Object.fromEntries(
    entries.filter((entry): entry is [string, string] => entry[1] !== null),
  )
}

/**
 * Adds one photo to a `gallery` field. Unlike `attachPhoto`'s named slots, a
 * gallery has no fixed shape — `order` is simply "however many are already
 * there", so a newly taken photo lands at the end of the set.
 */
export const addGalleryPhoto = mutation({
  args: {
    businessId: v.id('businesses'),
    reportId: v.id('reports'),
    fieldKey: v.string(),
    storageId: v.id('_storage'),
    caption: v.optional(v.string()),
    /** What the image is, so the document can lay it out at its own aspect. */
    width: v.optional(v.number()),
    height: v.optional(v.number()),
    bytes: v.optional(v.number()),
  },
  handler: async (
    ctx,
    {
      businessId,
      reportId,
      fieldKey,
      storageId,
      caption,
      width,
      height,
      bytes,
    },
  ) => {
    await requireEditableReport(ctx, businessId, reportId)

    const existing = await ctx.db
      .query('reportPhotos')
      .withIndex('by_report_field', (q) =>
        q.eq('reportId', reportId).eq('fieldKey', fieldKey),
      )
      .collect()

    await ctx.db.insert('reportPhotos', {
      reportId,
      fieldKey,
      storageId,
      caption,
      // Absent when the browser could not decode the image well enough to say.
      ...(width && height ? { width, height } : {}),
      ...(bytes ? { bytes } : {}),
      order: existing.length,
      // Never automatic: "the cover photo" is a claim about which image
      // represents the report, and that is the technician's call to make, the
      // same reasoning that keeps GPS capture behind an explicit tap.
      isCover: false,
      createdAt: Date.now(),
    })
  },
})

/** Fetches and checks one gallery photo, or throws — every mutation below needs this. */
async function requireGalleryPhoto(
  ctx: MutationCtx,
  reportId: Id<'reports'>,
  photoId: Id<'reportPhotos'>,
) {
  const photo = await ctx.db.get(photoId)
  if (!photo || photo.reportId !== reportId) throw new ConvexError('NOT_FOUND')
  return photo
}

/**
 * A gallery's cover is exclusive — one photo represents the report, not a set
 * — so setting it here also clears any previous cover in the same field.
 */
export const setGalleryCover = mutation({
  args: {
    businessId: v.id('businesses'),
    reportId: v.id('reports'),
    photoId: v.id('reportPhotos'),
  },
  handler: async (ctx, { businessId, reportId, photoId }) => {
    await requireEditableReport(ctx, businessId, reportId)
    const photo = await requireGalleryPhoto(ctx, reportId, photoId)

    const siblings = await ctx.db
      .query('reportPhotos')
      .withIndex('by_report_field', (q) =>
        q.eq('reportId', reportId).eq('fieldKey', photo.fieldKey),
      )
      .collect()

    await Promise.all(
      siblings
        .filter((sibling) => sibling.isCover && sibling._id !== photoId)
        .map((sibling) => ctx.db.patch(sibling._id, { isCover: false })),
    )
    await ctx.db.patch(photoId, { isCover: true })
  },
})

export const updateGalleryCaption = mutation({
  args: {
    businessId: v.id('businesses'),
    reportId: v.id('reports'),
    photoId: v.id('reportPhotos'),
    caption: v.string(),
  },
  handler: async (ctx, { businessId, reportId, photoId, caption }) => {
    await requireEditableReport(ctx, businessId, reportId)
    await requireGalleryPhoto(ctx, reportId, photoId)
    await ctx.db.patch(photoId, { caption })
  },
})

/**
 * Replaces a photo's image with an annotated version — the technician marked
 * up the same evidence, so the row (order, caption, cover) stays put; only
 * the pixels change.
 */
export const annotateGalleryPhoto = mutation({
  args: {
    businessId: v.id('businesses'),
    reportId: v.id('reports'),
    photoId: v.id('reportPhotos'),
    storageId: v.id('_storage'),
  },
  handler: async (ctx, { businessId, reportId, photoId, storageId }) => {
    await requireEditableReport(ctx, businessId, reportId)
    await requireGalleryPhoto(ctx, reportId, photoId)
    await ctx.db.patch(photoId, { storageId })
  },
})

/**
 * Swaps this photo's position with its neighbour. A full reordered array from
 * the client would let a stale draft silently undo someone else's delete;
 * a single swap is small enough to reason about as its own edit.
 */
export const moveGalleryPhoto = mutation({
  args: {
    businessId: v.id('businesses'),
    reportId: v.id('reports'),
    photoId: v.id('reportPhotos'),
    direction: v.union(v.literal('up'), v.literal('down')),
  },
  handler: async (ctx, { businessId, reportId, photoId, direction }) => {
    await requireEditableReport(ctx, businessId, reportId)
    const photo = await requireGalleryPhoto(ctx, reportId, photoId)

    const siblings = await ctx.db
      .query('reportPhotos')
      .withIndex('by_report_field', (q) =>
        q.eq('reportId', reportId).eq('fieldKey', photo.fieldKey),
      )
      .collect()
    siblings.sort((a, b) => a.order - b.order)

    const index = siblings.findIndex((s) => s._id === photoId)
    const neighbourIndex = direction === 'up' ? index - 1 : index + 1
    // Already at the end of its row — nothing to swap with. Checked by bounds,
    // not by the result of indexing: without `noUncheckedIndexedAccess`, an
    // out-of-range `siblings[neighbourIndex]` still types as defined, so a
    // falsy-check here would be silently wrong rather than merely undesired.
    if (neighbourIndex < 0 || neighbourIndex >= siblings.length) return
    const neighbour = siblings[neighbourIndex]

    await ctx.db.patch(photo._id, { order: neighbour.order })
    await ctx.db.patch(neighbour._id, { order: photo.order })
  },
})

export const removeGalleryPhoto = mutation({
  args: {
    businessId: v.id('businesses'),
    reportId: v.id('reports'),
    photoId: v.id('reportPhotos'),
  },
  handler: async (ctx, { businessId, reportId, photoId }) => {
    await requireEditableReport(ctx, businessId, reportId)
    await requireGalleryPhoto(ctx, reportId, photoId)
    await ctx.db.delete(photoId)
  },
})

/**
 * Every gallery photo on the report, across every `gallery` field it has.
 * One query rather than one per field, matching `photoUrls`/`signatureUrls` —
 * the component for a given field filters to its own `fieldKey`.
 */
export const galleryPhotos = query({
  args: { businessId: v.id('businesses'), reportId: v.id('reports') },
  handler: async (ctx, { businessId, reportId }) => {
    const { actor, scope } = await requireActor(ctx, businessId)

    const report = await ctx.db.get(reportId)
    if (!report || report.businessId !== businessId) return []
    if (report.deletedAt !== undefined) return []
    if (!(await readableHere(ctx, scope, actor.real._id, report))) return []

    const photos = await ctx.db
      .query('reportPhotos')
      .withIndex('by_report_field', (q) => q.eq('reportId', reportId))
      .collect()

    const withUrls = await Promise.all(
      photos.map(async (photo) => ({
        _id: photo._id,
        fieldKey: photo.fieldKey,
        caption: photo.caption,
        order: photo.order,
        isCover: photo.isCover,
        // So a document can lay the photo out at its own aspect; absent for
        // rows written before this, which fall back to a fixed box.
        width: photo.width,
        height: photo.height,
        url: await ctx.storage.getUrl(photo.storageId),
      })),
    )

    return withUrls
      .filter((photo) => photo.url !== null)
      .sort((a, b) => a.order - b.order)
  },
})

/** Signed URLs for display; storage ids are useless to the client on their own. */
export const photoUrls = query({
  args: { businessId: v.id('businesses'), reportId: v.id('reports') },
  handler: async (ctx, { businessId, reportId }) => {
    const { actor, scope } = await requireActor(ctx, businessId)

    const report = await ctx.db.get(reportId)
    if (!report || report.businessId !== businessId) return {}
    if (report.deletedAt !== undefined) return {}
    if (!(await readableHere(ctx, scope, actor.real._id, report))) return {}

    const entries = await Promise.all(
      Object.entries(report.photoSlots ?? {}).map(async ([slot, storageId]) => {
        const url = await ctx.storage.getUrl(storageId)
        return [slot, url] as const
      }),
    )

    return Object.fromEntries(entries.filter(([, url]) => url !== null))
  },
})

/**
 * The answers a new report starts with, and which of them were guesses.
 *
 * Every fact here comes from a record the business already keeps: the job's
 * day and start, who it is assigned to, whether the client has an email. The
 * only guesses are the forecast and, when work has not been started, the
 * booked time — both recorded in `prefill` so the technician confirms them
 * before the report can be finalised.
 *
 * Fails soft by design. A missing job, an unresolvable suburb or a forecast
 * that has not been fetched yet must never stop someone starting a report, so
 * anything unavailable is simply left blank for them to fill.
 */
async function seedNewReport(
  ctx: MutationCtx,
  args: {
    businessId: Id<'businesses'>
    propertyId: Id<'properties'>
    jobId?: Id<'jobs'>
    template: TemplateId | 'custom'
    customTemplateId?: Id<'customReportTemplates'>
    authorMembershipId: Id<'memberships'>
    given: Record<string, unknown>
  },
): Promise<{
  data: Record<string, unknown>
  prefill: PrefillMap
  fetchWeather: {
    state: string
    suburb: string
    postcode: string
    dayKey: string
  } | null
}> {
  const business = await ctx.db.get(args.businessId)
  if (!business) return { data: args.given, prefill: {}, fetchWeather: null }
  const timezone = business.timezone

  // An id is only as trustworthy as the check behind it: a job from another
  // business, or at another address, seeds nothing.
  const job = args.jobId ? await ctx.db.get(args.jobId) : null
  const usableJob =
    job &&
    job.businessId === args.businessId &&
    job.propertyId === args.propertyId
      ? job
      : null

  const property = await ctx.db.get(args.propertyId)
  const client = property ? await ctx.db.get(property.clientId) : null

  const template = await templateForNewReport(ctx, args)
  if (!template) return { data: args.given, prefill: {}, fetchWeather: null }

  const dayKey = usableJob
    ? dayKeyOf(usableJob.scheduledAt, timezone)
    : undefined
  const forecast =
    property && dayKey
      ? await cachedForecast(ctx, property, dayKey, timezone)
      : null

  const jobTypes = usableJob
    ? await loadJobTypes(ctx, args.businessId)
    : undefined
  const { data, prefill } = seedFromContext(
    template,
    {
      today: todayKeyInZone(timezone),
      jobDate: dayKey,
      startedTime: usableJob?.startedAt
        ? timeKeyOf(usableJob.startedAt, timezone)
        : undefined,
      scheduledTime: usableJob
        ? timeKeyOf(usableJob.scheduledAt, timezone)
        : undefined,
      jobType: usableJob?.jobType,
      jobTypes,
      usual: usableJob
        ? usualForJobType(usableJob.jobType, jobTypes ?? [])
        : undefined,
      clientEmail: client?.email ?? null,
      // Whoever is writing it, when they are on the job — Kevin writing up a
      // visit he was also going on starts on his own name and licence, which
      // is what finalising asks for. Otherwise the job's lead, as always.
      jobAssigneeMembershipId: usableJob
        ? args.authorMembershipId !== usableJob.assignedMembershipId &&
          (await alsoGoingOf(ctx, usableJob._id)).includes(
            args.authorMembershipId,
          )
          ? args.authorMembershipId
          : usableJob.assignedMembershipId
        : undefined,
      authorMembershipId: args.authorMembershipId,
      // Everyone on the job, lead first: the people a report on it names
      // beside its technician (D2).
      jobPeople: usableJob ? await everyoneOnJob(ctx, usableJob) : undefined,
      forecast,
    },
    args.given,
  )

  // What the caller supplied wins: `restartDraft` and the e2e fixtures both
  // hand over answers that must not be second-guessed.
  return {
    data: { ...data, ...args.given },
    prefill,
    // Nothing cached for that day yet: fetch it in the background and patch it
    // in when it lands. A suggestion arriving a second late is fine — it is a
    // suggestion — and waiting on a third-party API to start a report is not.
    fetchWeather:
      property &&
      dayKey &&
      !forecast &&
      withinForecastWindow(dayKey, todayKeyInZone(timezone))
        ? {
            state: property.state,
            suburb: property.suburb,
            postcode: property.postcode,
            dayKey,
          }
        : null,
  }
}

/**
 * Creates a draft the one way a draft is created: seeded from what the job and
 * the property already know, stamped with the revision it is written against,
 * listed and findable from its first moment.
 *
 * `create` and `restartDraft` both come through here. They used to insert
 * separately, and the restart path fell behind every time the other one
 * learned something — a restarted form came up blank, sorted below everything
 * and could not be found by search.
 */
export async function insertNewDraft(
  ctx: MutationCtx,
  args: {
    businessId: Id<'businesses'>
    propertyId: Id<'properties'>
    jobId?: Id<'jobs'>
    authorMembershipId: Id<'memberships'>
    template: TemplateId | 'custom'
    customTemplateId?: Id<'customReportTemplates'>
    legalBasis: string
    given: Record<string, unknown>
    showsSuggestions: boolean
  },
): Promise<Id<'reports'>> {
  const seeded = forCaller(
    await seedNewReport(ctx, {
      businessId: args.businessId,
      propertyId: args.propertyId,
      jobId: args.jobId,
      template: args.template,
      customTemplateId: args.customTemplateId,
      authorMembershipId: args.authorMembershipId,
      given: args.given,
    }),
    args.given,
    args.showsSuggestions,
  )

  const now = Date.now()
  const reportId = await ctx.db.insert('reports', {
    businessId: args.businessId,
    propertyId: args.propertyId,
    jobId: args.jobId,
    authorMembershipId: args.authorMembershipId,
    template: args.template,
    customTemplateId: args.customTemplateId,
    legalBasis: args.legalBasis,
    status: 'draft',
    data: seeded.data,
    ...(Object.keys(seeded.prefill).length > 0
      ? { prefill: seeded.prefill }
      : {}),
    photoIds: [],
    // Stamped server-side, never accepted as an argument: which revision a
    // report was written against is a fact about the deployment, not a
    // claim a caller gets to make.
    templateVersion:
      args.template === 'custom' ? 1 : getTemplate(args.template).version,
    createdAt: now,
    updatedAt: now,
  })

  // Written after the insert, because it reads the row it describes. A
  // report is findable by client, address and form from the moment it
  // exists, not from the moment it is first saved.
  await refreshSearchText(ctx, reportId)
  // And by everyone it starts naming, in their own Reports.
  const made = await ctx.db.get(reportId)
  if (made) {
    await syncReportPeople(
      ctx,
      made,
      seeded.data,
      await memberFieldKeys(ctx, made),
    )
  }

  if (seeded.fetchWeather) {
    await ctx.scheduler.runAfter(0, internal.weather.fillForReport, {
      reportId,
      ...seeded.fetchWeather,
    })
  }
  return reportId
}

/**
 * What a new report may hold, given who is asking.
 *
 * A suggestion — a start time read off the schedule, a forecast, last visit's
 * answers — has to be shown as one and confirmed before the report can be
 * finalised, because a guess must never print under a signature. That only
 * works for a client that knows what a suggestion is. An installed app still
 * running an older build does not: it would show the guess as a plain answer,
 * never confirm it, and then be refused at finalise with no way to see why —
 * on every report started from a job. So such a caller gets the facts (the
 * date, the client, the technician) and none of the guesses, which is also
 * what that build expected of the server it was written against.
 */
function forCaller(
  seeded: Awaited<ReturnType<typeof seedNewReport>>,
  given: Record<string, unknown>,
  showsSuggestions: boolean,
): Awaited<ReturnType<typeof seedNewReport>> {
  if (showsSuggestions) return seeded
  const data = { ...seeded.data }
  for (const key of Object.keys(seeded.prefill)) {
    // An answer the caller supplied is theirs, not a guess.
    if (!(key in given)) delete data[key]
  }
  return { data, prefill: {}, fetchWeather: null }
}

/** The template a report about to be created will be filled against. */
async function templateForNewReport(
  ctx: MutationCtx,
  args: {
    businessId: Id<'businesses'>
    template: TemplateId | 'custom'
    customTemplateId?: Id<'customReportTemplates'>
  },
) {
  const optionSets = await loadOverrides(ctx, args.businessId)
  if (args.template !== 'custom') {
    return resolveReportTemplate({
      template: args.template,
      templateVersion: getTemplate(args.template).version,
      optionSets,
      settings: await settingsFor(ctx, args.businessId, args.template),
      // The form the new draft will show, so nothing is seeded into a part
      // of it that is left out.
      status: 'draft',
    })
  }
  const custom = args.customTemplateId
    ? await ctx.db.get(args.customTemplateId)
    : null
  if (!custom) return null
  return resolveReportTemplate({
    template: 'custom',
    customTemplate: custom,
    optionSets,
    status: 'draft',
  })
}

/**
 * The forecast already on file for this address and day.
 *
 * Read-only: a mutation cannot call the fetching action, and a report must not
 * wait on a third-party API. When nothing is cached the weather question is
 * simply left for the technician, who was standing in it.
 */
async function cachedForecast(
  ctx: MutationCtx,
  property: Doc<'properties'>,
  dayKey: string,
  timezone: string,
) {
  if (!withinForecastWindow(dayKey, todayKeyInZone(timezone))) return null
  const row = await ctx.db
    .query('weatherCache')
    .withIndex('by_suburb_day', (q) =>
      q
        .eq('suburbKey', suburbKeyOf(property.suburb, property.postcode))
        .eq('dayKey', dayKey),
    )
    .unique()
  // The rest of a day is not the day's weather: left to be fetched whole.
  if (!row || row.partial) return null
  return { rainMm: row.rainMm, windKmh: row.windKmh, code: row.code }
}

export const create = mutation({
  args: {
    businessId: v.id('businesses'),
    propertyId: v.id('properties'),
    jobId: v.optional(v.id('jobs')),
    template: reportTemplate,
    customTemplateId: v.optional(v.id('customReportTemplates')),
    legalBasis: v.string(),
    data: v.any(),
    /**
     * The caller can show a suggestion as one and let it be confirmed. See
     * `forCaller` — an older build that cannot is given the facts only.
     */
    suggestions: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const env = await requireWriteActor(ctx, args.businessId)
    /**
     * The account it is written in, not the human writing it. A report the
     * owner starts inside Kevin's account is Kevin's: it is in Kevin's list,
     * Kevin can finish it, and `requireEditableReport` lets the owner go on
     * editing it while he is still in there. It used to be the owner's — gone
     * from the account he made it in, and editable by nobody standing there.
     */
    const by = writeAttribution(env.actor)

    // No new report at a site, or against a job, in the Recycle bin
    // (lib/bin.ts) — both read as gone until restored.
    const property = unbinned(await ctx.db.get(args.propertyId))
    if (!property || property.businessId !== args.businessId) {
      throw new ConvexError('NOT_FOUND')
    }
    // The job a report is filed against is read back as "this job has its
    // report" — by the business's complete-only-when-reported policy among
    // others — so it has to be one of this business's jobs, not an id from
    // somewhere else.
    // And a visit to the property the report is for: a job moved to
    // another site since a picker listed it would otherwise be filed under
    // one address and seeded, dated and counted as a visit to another.
    if (args.jobId) {
      const job = unbinned(await ctx.db.get(args.jobId))
      if (
        !job ||
        job.businessId !== args.businessId ||
        job.propertyId !== args.propertyId
      ) {
        throw new ConvexError('NOT_FOUND')
      }
    }

    // A retired built-in still renders every report written against it, but a
    // stale bundle or a direct API call must not keep minting documents that
    // have no source form behind them.
    if (args.template !== 'custom' && RETIRED_TEMPLATES.has(args.template)) {
      throw new ConvexError('TEMPLATE_RETIRED')
    }

    if (args.template === 'custom') {
      if (!args.customTemplateId) throw new ConvexError('NOT_FOUND')
      const custom = await ctx.db.get(args.customTemplateId)
      if (!custom || custom.businessId !== args.businessId) {
        throw new ConvexError('NOT_FOUND')
      }
      if (custom.archivedAt) throw new ConvexError('TEMPLATE_ARCHIVED')
    }

    // A report started from a job knows the day, the time, who is on it and
    // what the weather was doing. Seeded here rather than in the browser so
    // the stored row matches what the technician sees from the first moment —
    // a draft abandoned before the first keystroke used to hold nothing at all.
    const reportId = await insertNewDraft(ctx, {
      businessId: args.businessId,
      propertyId: args.propertyId,
      jobId: args.jobId,
      authorMembershipId: by.authorMembershipId,
      template: args.template,
      customTemplateId:
        args.template === 'custom' ? args.customTemplateId : undefined,
      legalBasis: args.legalBasis,
      given: (args.data ?? {}) as Record<string, unknown>,
      showsSuggestions: args.suggestions === true,
    })
    // Kevin's report, started by the owner — and the report's own history is
    // the only place that can say the second half.
    await recordOnBehalf(ctx, by, {
      businessId: args.businessId,
      action: 'report.create',
      entityType: 'reports',
      entityId: reportId,
    })
    return reportId
  },
})

/**
 * Writes a forecast that arrived after the report was created.
 *
 * Only ever fills a blank: by the time this runs the technician may already
 * have answered, and the app overwriting their own observation with a guess
 * from an API would be exactly backwards. Internal, because the caller is a
 * scheduled action with no identity — `reports.create` did the checking.
 */
export const applyWeatherSuggestion = internalMutation({
  args: {
    reportId: v.id('reports'),
    forecast: v.object({
      rainMm: v.optional(v.number()),
      windKmh: v.optional(v.number()),
      code: v.optional(v.number()),
    }),
  },
  handler: async (ctx, { reportId, forecast }) => {
    const report = await ctx.db.get(reportId)
    if (!report || report.status !== 'draft' || report.deletedAt) return

    const optionSets = await loadOverrides(ctx, report.businessId)
    const template = resolveReportTemplate({
      template: report.template,
      templateVersion: report.templateVersion,
      customTemplate: report.customTemplateId
        ? ((await ctx.db.get(report.customTemplateId)) ?? undefined)
        : undefined,
      optionSets,
      status: report.status,
      signedSlots: Object.keys(report.signatureSlots ?? {}),
    })

    const data = (report.data ?? {}) as Record<string, unknown>
    const business = await ctx.db.get(report.businessId)
    const { data: seeded, prefill } = seedFromContext(
      template,
      {
        today: todayKeyInZone(business?.timezone ?? 'Australia/Perth'),
        forecast,
      },
      data,
    )
    if (Object.keys(seeded).length === 0) return

    await ctx.db.patch(reportId, {
      data: { ...data, ...seeded },
      prefill: { ...(report.prefill ?? {}), ...prefill },
    })
  },
})

/**
 * Marks answers the app suggested as seen and agreed to.
 *
 * Sent as the technician passes each section, so confirming costs no extra
 * taps — but until it happens, `finalise` refuses. The confirmation is kept
 * beside the answer rather than inside it, because `data` is replaced wholesale
 * on every autosave.
 */
export const confirmPrefill = mutation({
  args: {
    businessId: v.id('businesses'),
    reportId: v.id('reports'),
    keys: v.array(v.string()),
  },
  handler: async (ctx, { businessId, reportId, keys }) => {
    const { report } = await requireEditableReport(ctx, businessId, reportId)
    const prefill = report.prefill
    if (!prefill) return

    const now = Date.now()
    const next = { ...prefill }
    let changed = false
    for (const key of keys) {
      // A key the app never suggested, or one already confirmed, is a no-op:
      // a client is free to send the whole section's keys every time.
      if (!(key in next)) continue
      const entry = next[key]
      if (entry.confirmedAt !== undefined) continue
      next[key] = { ...entry, confirmedAt: now }
      changed = true
    }
    if (changed) await ctx.db.patch(reportId, { prefill: next })
  },
})

/**
 * How many reports back to look for the last visit to this site.
 *
 * A property with years of history is read newest-first, and the one being
 * looked for is almost always within the last handful. Bounded because this
 * runs while a technician waits on the overview, and an unbounded scan of a
 * long-standing client's history is exactly the wrong place to spend it.
 */
const LAST_VISIT_SCAN = 40

/** Adapts two report rows onto the pure rule in `lastVisit.ts`. */
function carryFrom(draft: Doc<'reports'>, candidate: Doc<'reports'>): boolean {
  return canCarryFrom(
    {
      id: draft._id,
      templateRef: templateRefOf(draft),
      templateVersion: draft.templateVersion,
    },
    {
      id: candidate._id,
      templateRef: templateRefOf(candidate),
      templateVersion: candidate.templateVersion,
      status: candidate.status,
      deleted: candidate.deletedAt !== undefined,
    },
  )
}

async function lastVisitSource(
  ctx: QueryCtx,
  scope: RowScope,
  readerId: Id<'memberships'>,
  draft: Doc<'reports'>,
) {
  const rows = await ctx.db
    .query('reports')
    .withIndex('by_property', (q) => q.eq('propertyId', draft.propertyId))
    .order('desc')
    .take(LAST_VISIT_SCAN)

  const candidates = rows.filter(
    (row) =>
      row.businessId === draft.businessId &&
      carryFrom(draft, row) &&
      reportReadable(scope, readerId, row),
  )

  // Ranked by when each was SIGNED, not when it was started. A draft left in
  // a van for a fortnight and finalised last week is the more recent visit,
  // however old its first keystroke.
  return candidates.reduce<Doc<'reports'> | null>(
    (best, row) => (best === null || visitAt(row) > visitAt(best) ? row : best),
    null,
  )
}

function visitAt(report: Doc<'reports'>): number {
  return report.finalisedAt ?? report._creationTime
}

async function carryOverFor(
  ctx: QueryCtx,
  draft: Doc<'reports'>,
  previous: Doc<'reports'>,
) {
  const optionSets = await loadOverrides(ctx, draft.businessId)
  const template = resolveReportTemplate({
    template: draft.template,
    templateVersion: draft.templateVersion,
    customTemplate: draft.customTemplateId
      ? ((await ctx.db.get(draft.customTemplateId)) ?? undefined)
      : undefined,
    optionSets,
    // The form this draft shows, so nothing from last visit is offered for a
    // part of it that is left out.
    status: draft.status,
    signedSlots: Object.keys(draft.signatureSlots ?? {}),
  })

  // A service's usual treatment not yet confirmed is a guess about the job
  // type; last visit's is about this house, so it replaces it (D5).
  const replaceable = new Set(
    Object.entries(draft.prefill ?? {})
      .filter(
        ([, entry]) =>
          entry.source === 'usual' && entry.confirmedAt === undefined,
      )
      .map(([key]) => key),
  )
  return carryOverFrom(
    template,
    (previous.data ?? {}) as Record<string, unknown>,
    (draft.data ?? {}) as Record<string, unknown>,
    replaceable,
  )
}

/**
 * The last time this business finished this form at this address, and what of
 * it is still worth offering.
 *
 * Returns nothing rather than an empty offer: an overview that says "copy 0
 * answers from 12 March" is a row to read and dismiss on every report at every
 * site that has one.
 */
export const lastAtProperty = query({
  args: { businessId: v.id('businesses'), reportId: v.id('reports') },
  handler: async (ctx, { businessId, reportId }) => {
    const { actor, scope } = await requireActor(ctx, businessId)

    const draft = await ctx.db.get(reportId)
    if (!draft || draft.businessId !== businessId) return null
    if (draft.status !== 'draft' || draft.deletedAt !== undefined) return null
    if (!reportReadable(scope, actor.real._id, draft)) return null

    const previous = await lastVisitSource(ctx, scope, actor.real._id, draft)
    if (!previous) return null

    const carried = await carryOverFor(ctx, draft, previous)
    if (carried.labels.length === 0) return null

    return {
      reportId: previous._id,
      finalisedAt: visitAt(previous),
      labels: carried.labels,
    }
  },
})

/**
 * Fills this report in from the last one at the same address.
 *
 * Everything copied lands as a suggestion, so the technician passes each
 * section and confirms it — which is what makes this safe to offer at all. A
 * quarterly service really is the same treatment as last quarter, right up
 * until the visit where it is not.
 */
export const copyFromLastVisit = mutation({
  args: {
    businessId: v.id('businesses'),
    reportId: v.id('reports'),
    fromReportId: v.id('reports'),
  },
  handler: async (ctx, { businessId, reportId, fromReportId }) => {
    const { env, report } = await requireEditableReport(
      ctx,
      businessId,
      reportId,
    )
    // Whether the caller may reach the report being copied FROM is a question
    // for the scope — the write actor's, because this is a write, and the read
    // scope carries the legacy view-as lens that must never reach one.
    // Who may write the draft copied TO is `requireEditableReport`'s.
    const { actor, scope } = env

    const previous = await ctx.db.get(fromReportId)
    // Re-checked rather than trusted: the id came from the client, and this
    // copies one report's answers into another.
    if (
      !previous ||
      previous.businessId !== businessId ||
      previous._id === report._id ||
      previous.propertyId !== report.propertyId ||
      !carryFrom(report, previous) ||
      !reportReadable(scope, actor.real._id, previous)
    ) {
      throw new ConvexError('NOT_FOUND')
    }

    const carried = await carryOverFor(ctx, report, previous)
    if (carried.labels.length === 0) return { copied: 0, data: {} }

    const data = (report.data ?? {}) as Record<string, unknown>
    await ctx.db.patch(reportId, {
      data: { ...data, ...carried.data },
      prefill: { ...(report.prefill ?? {}), ...carried.prefill },
      updatedAt: Date.now(),
    })
    // Handed back as well as written, because the builder holds the answers in
    // its own state and autosaves them wholesale — a patch it does not know
    // about is a patch its next save erases.
    return { copied: carried.labels.length, data: carried.data }
  },
})

export const saveDraft = mutation({
  args: {
    businessId: v.id('businesses'),
    reportId: v.id('reports'),
    data: v.any(),
    templateVersion: v.optional(v.number()),
    /**
     * The answers as they stood when this editor loaded them.
     *
     * Optional, and that is what keeps the currently-deployed client working:
     * without it this mutation behaves exactly as it always has, replacing the
     * stored answers with whatever arrived. A client that sends it gets a
     * three-way merge instead, which is the only way two people editing one
     * report can both keep their work.
     *
     * The alternative — a version number and a refusal — is worse here. An
     * autosave fires every couple of seconds while someone types, so a stale
     * version is the normal state of affairs rather than an exceptional one,
     * and refusing would throw away a field someone had just filled in.
     */
    base: v.optional(v.any()),
  },
  handler: async (
    ctx,
    { businessId, reportId, data, templateVersion, base },
  ) => {
    // The whole point of finalising is that the document stops changing. A
    // signed compliance record that can be edited afterwards is worthless.
    const { env, report } = await requireEditableReport(
      ctx,
      businessId,
      reportId,
    )
    requireSameVersion(report, templateVersion)
    const memberKeys = await memberFieldKeys(ctx, report)
    const stored = (report.data ?? {}) as Record<string, unknown>
    // The people beside the named technician, as this writer may name them.
    const tidy = (answers: Record<string, unknown>) =>
      tidyAlso(ctx, env.actor, report, answers, stored, memberKeys[0])

    /**
     * Two people on one draft stops being a freak event the day someone can
     * work inside another person's account: a helper fills in section 3 on the
     * office laptop while the licence holder answers section 5 on their phone,
     * and until now whichever autosave landed second silently erased the
     * other's answers. There is no error to notice, and no way back — the
     * overwritten text was never anywhere but that form.
     *
     * Merged per answer, so both survive. Only the same answer edited two
     * different ways is a conflict, and that one genuinely needs a person.
     *
     * `updatedAt` on both paths: the library orders by it, and "the one I was
     * filling in" means the one they last touched, not the one they started
     * first.
     */
    if (base === undefined) {
      const next =
        data !== null && typeof data === 'object'
          ? await tidy(data as Record<string, unknown>)
          : data
      await ctx.db.patch(reportId, { data: next, updatedAt: Date.now() })
      await syncReportPeople(
        ctx,
        report,
        (next ?? {}) as Record<string, unknown>,
        memberKeys,
      )
      return
    }

    const merge = mergeDraft(
      base as Record<string, unknown>,
      stored,
      data as Record<string, unknown>,
    )
    if (!merge.ok) throw new ConvexError('DRAFT_CONFLICT')

    const next = await tidy(merge.data)
    await ctx.db.patch(reportId, { data: next, updatedAt: Date.now() })
    await syncReportPeople(ctx, report, next, memberKeys)
  },
})

/**
 * Locks the report as a finalised, signed document.
 */
/**
 * Refuses a report that is not finished, naming what is missing.
 *
 * The issues travel with the error so the builder can mark the fields and jump
 * to them, rather than showing "something went wrong" about a document the
 * technician believes they completed.
 */
async function assertComplete(
  ctx: MutationCtx,
  report: Doc<'reports'>,
  data: Record<string, unknown>,
) {
  const optionSets = await loadOverrides(ctx, report.businessId)
  const template = resolveReportTemplate({
    template: report.template,
    // The revision this report was WRITTEN against: a v1 draft is judged by
    // the rules it was filled under, never by today's form.
    templateVersion: report.templateVersion,
    customTemplate: report.customTemplateId
      ? ((await ctx.db.get(report.customTemplateId)) ?? undefined)
      : undefined,
    optionSets,
    // Who must sign is the business's rule, so the gate that refuses an
    // unsigned report has to read the same settings the builder does.
    settings: await settingsFor(ctx, report.businessId, templateRefOf(report)),
    // And the same form: while client signatures are off a draft leaves out
    // the client's part, so a question in it the builder never showed cannot
    // hold the lock.
    status: report.status,
    signedSlots: Object.keys(report.signatureSlots ?? {}),
  })

  const photos = await ctx.db
    .query('reportPhotos')
    .withIndex('by_report_field', (q) => q.eq('reportId', report._id))
    .collect()
  const photoCounts: Record<string, number> = {}
  for (const photo of photos) {
    photoCounts[photo.fieldKey] = (photoCounts[photo.fieldKey] ?? 0) + 1
  }
  for (const slot of Object.keys(report.photoSlots ?? {})) {
    photoCounts[slot] = (photoCounts[slot] ?? 0) + 1
  }

  const result = validateReport({
    template,
    data,
    signedSlots: Object.keys(report.signatureSlots ?? {}),
    photoCounts,
    prefill: report.prefill,
  })

  if (!result.ok) {
    throw new ConvexError({ code: 'REPORT_INCOMPLETE', issues: result.issues })
  }
}

export const finalise = mutation({
  args: {
    businessId: v.id('businesses'),
    reportId: v.id('reports'),
    data: v.any(),
    templateVersion: v.optional(v.number()),
  },
  handler: async (ctx, { businessId, reportId, data, templateVersion }) => {
    const { env, report } = await requireEditableReport(
      ctx,
      businessId,
      reportId,
    )
    requireSameVersion(report, templateVersion)
    return finaliseReport(ctx, env, report, data)
  },
})

/**
 * Locks a draft as the signed document, as `finalise` does once it has
 * established who is asking. Shared with the demo seeder (convex/demo), which
 * finalises as the member each report says finalised it, and dates history
 * with `now`; the public mutation always passes the real clock.
 */
export async function finaliseReport(
  ctx: MutationCtx,
  env: WriteEnvelope,
  report: Doc<'reports'>,
  data: unknown,
  now: number = Date.now(),
): Promise<Id<'reports'>> {
  const businessId = report.businessId
  const reportId = report._id
  // The people beside the named technician as this writer may name them
  // (`tidyAlso`), before anything reads the answers being signed.
  const memberKeys = await memberFieldKeys(ctx, report)
  if (data !== null && typeof data === 'object') {
    data = await tidyAlso(
      ctx,
      env.actor,
      report,
      data as Record<string, unknown>,
      (report.data ?? {}) as Record<string, unknown>,
      memberKeys[0],
    )
  }
  {
    /**
     * Whether this document may be signed, as opposed to merely edited.
     *
     * `canFinaliseReport` has existed since the access model was written down
     * and has never been called, which meant the protection it describes did
     * not exist: a regulated certificate could be signed with no licence on
     * file at all, and — once switching is reachable — from inside the licence
     * holder's account by someone who is not them.
     *
     * It runs after `requireEditableReport`, which admits the same people
     * `canEditReport` does — the owner among them, for anyone's draft — so it
     * is this check that holds a regulated document for its holder. The
     * holder is the report's author: their name and licence are what the
     * certificate prints, whoever filled the form in.
     */
    const holder = await ctx.db.get(report.authorMembershipId)
    if (!holder) throw new ConvexError('NOT_FOUND')

    // From the answers being signed, not the stored draft: they are what the
    // certificate will print.
    const named = await namedMembers(
      ctx,
      report,
      (data ?? {}) as Record<string, unknown>,
      memberKeys,
    )

    // The WRITE actor from the gate. The read actor falls back to the real
    // person when a switch has lapsed — which reads as "not switched", and
    // would wave a certificate straight past SWITCHED_REGULATED.
    // Who drew each technician signature on it, where that was recorded.
    const signedBy = (await technicianSignatureSlots(ctx, report)).flatMap(
      (slot) => {
        const held = report.signatureSlots?.[slot]
        return held && typeof held !== 'string' && held.capturedByMembershipId
          ? [held.capturedByMembershipId]
          : []
      },
    )

    const decision = canFinaliseReport(
      env.actor,
      reportFactsFrom(report),
      {
        holder: factsFromMembership(holder),
        named: named.map(factsFromMembership),
        signedBy,
      },
      now,
    )
    if (!decision.ok) throw new ConvexError(decision.reason)

    // Then whether it is finished. Second, because a technician can do
    // something about this one — and there is no point walking them through
    // twelve missing answers on a certificate their account cannot sign.
    // The same rules the builder applies, applied again where they are true.
    // Until now they lived only in the browser, so a stale tab or a direct API
    // call could lock an unsigned, undated document — and a compliance record
    // whose rules are advisory is not a compliance record.
    await assertComplete(ctx, report, (data ?? {}) as Record<string, unknown>)

    // Frozen the instant this becomes a signed document — editing the live
    // custom template afterward must never change what was already finalised.
    // For a custom template this is the ONLY copy of the wording the report
    // was signed against: the inline `customTemplateSnapshot` it used to be
    // written alongside is gone. A built-in can fall back to its revision's
    // module if the freeze fails; a custom form has nothing to fall back to,
    // so its freeze failing refuses the finalise rather than locking a
    // document that could later print someone else's edit of the form.
    let custom: CustomSource | undefined
    if (report.template === 'custom' && report.customTemplateId) {
      const live = await ctx.db.get(report.customTemplateId)
      if (live) {
        custom = {
          name: live.name,
          shortName: live.shortName,
          legalBasis: live.legalBasis,
          blurb: live.blurb,
          sections: live.sections,
          boilerplate: live.boilerplate,
          // A clone of a verbatim form prints its warranty pages from here;
          // leaving them out froze a signed report without them.
          terms: live.terms,
          print: live.print,
        }
      }
    }

    // `atLock`: the form as this draft showed it, so a client's part it left
    // out is not printed blank under the technician's signature.
    const templateSnapshotId = await freezeTemplate(ctx, report, {
      custom,
      atLock: true,
    })
    if (report.template === 'custom' && templateSnapshotId === undefined) {
      throw new ConvexError('TEMPLATE_NOT_FROZEN')
    }

    // The client, site, business and technician exactly as this report prints
    // them, frozen with its wording. Built from the answers being signed, so
    // the technician a member field names is the one frozen. Protection, not
    // a precondition: a failure leaves the report reading live records, which
    // is what every report did before this existed.
    let contextSnapshot: ReportContextSnapshot | undefined
    try {
      contextSnapshot = (
        await buildReportContext(
          ctx,
          report,
          (data ?? {}) as Record<string, unknown>,
        )
      ).snapshot
    } catch (error) {
      console.error(`context snapshot failed for report ${reportId}`, error)
    }

    // Allocated here rather than at create: a draft that is never finished
    // should not consume a number from a sequence a client may later quote
    // back over the phone. Read-then-patch is race-safe inside a Convex
    // mutation, the same way `jobs.create` hands out job numbers.
    const business = await ctx.db.get(businessId)
    const reportNumber = report.reportNumber ?? business?.nextReportNumber ?? 1
    if (report.reportNumber === undefined) {
      await ctx.db.patch(businessId, { nextReportNumber: reportNumber + 1 })
    }

    await ctx.db.patch(reportId, {
      data,
      status: 'finalised',
      finalisedAt: now,
      updatedAt: now,
      pdfStatus: 'pending',
      reportNumber,
      // Which issue of that number this document is. 1 unless `amend` made
      // this report to correct an earlier one.
      version: report.version ?? 1,
      // Who pressed the button, which is not always whose licence prints.
      // Written on every finalise, so absent can only mean "before this
      // existed" and never "nobody knows".
      finalisedByMembershipId: env.actor.real._id,
      ...(templateSnapshotId ? { templateSnapshotId } : {}),
      ...(contextSnapshot ? { contextSnapshot } : {}),
    })
    await syncReportPeople(
      ctx,
      report,
      (data ?? {}) as Record<string, unknown>,
      memberKeys,
    )

    // A correction supersedes the document it corrects when it is ISSUED —
    // not when somebody starts a draft of it, which may be abandoned. Checked
    // again here rather than trusted from `amend`: in between, the original
    // could have been corrected by someone else.
    if (report.supersedesReportId) {
      const original = await ctx.db.get(report.supersedesReportId)
      // Deleted takes its open correction with it (`softDelete`), and a
      // correction deleted on its own cannot come back to one that is gone
      // (`restore`). Checked here too: issuing it would supersede a document
      // nobody can open.
      if (
        !original ||
        original.businessId !== businessId ||
        original.deletedAt !== undefined
      ) {
        throw new ConvexError('NOT_FOUND')
      }
      if (
        original.supersededByReportId !== undefined &&
        original.supersededByReportId !== reportId
      ) {
        throw new ConvexError('ALREADY_SUPERSEDED')
      }
      await ctx.db.patch(original._id, {
        supersededByReportId: reportId,
        updatedAt: now,
      })
    }

    await recordAudit(ctx, writeAttribution(env.actor), {
      businessId,
      action: 'report.finalise',
      entityType: 'reports',
      entityId: reportId,
      meta: { template: report.template, legalBasis: report.legalBasis },
      at: now,
    })

    if (report.previewStorageId) {
      // The draft's watermarked preview is a guess at a document that now
      // exists for real.
      await ctx.storage.delete(report.previewStorageId)
      await ctx.db.patch(reportId, { previewStorageId: undefined })
    }

    // The freeze changed what this report is called and gave it a number,
    // both of which someone will search for.
    await refreshSearchText(ctx, reportId)

    // What the form itself asked for. Opened as a delivery row here, in the
    // same transaction that locks the report, so "the form said send it" is
    // recorded even if the send never happens — and an address nobody has on
    // file goes, and is recorded as new, exactly as it would from the send
    // sheet.
    await queueFormDeliveries(ctx, report, data as Record<string, unknown>, env)

    // Render now, not when someone first asks for it. The technician who
    // locked this is standing in a driveway; the person who opens the PDF
    // should not be the one who pays for drawing it. The pipeline sends
    // whatever is queued once there is a file to attach.
    await ctx.scheduler.runAfter(0, internal.reportPipeline.afterFinalise, {
      reportId,
    })

    return reportId
  }
}

/**
 * Opens the delivery the form asked for, at the moment it is locked.
 *
 * A technician who ticked "Send copy of the report to the client email above"
 * has given an instruction, and it belongs to the record whether or not the
 * provider is configured, whether or not the send succeeds. Everyone the form
 * asked for is on the one email, whoever locked it: there is no approval step
 * (`deliveries.ts`). An address typed into `Email Report To` that is not on
 * the client's record goes too, and the row records that it was new.
 */
async function queueFormDeliveries(
  ctx: MutationCtx,
  report: Doc<'reports'>,
  data: Record<string, unknown>,
  env: WriteEnvelope,
) {
  const template = resolveReportTemplate({
    template: report.template,
    templateVersion: report.templateVersion,
    customTemplate: report.customTemplateId
      ? ((await ctx.db.get(report.customTemplateId)) ?? undefined)
      : undefined,
  })
  const property = await ctx.db.get(report.propertyId)
  const client = property ? await ctx.db.get(property.clientId) : null
  const business = await ctx.db.get(report.businessId)

  const asked = deliveryRecipients(template, data, {
    clientEmail: client?.email,
  })
  // Only the addresses that can be delivered to, the rule `deliveries.request`
  // refuses the rest by. An address typed into the form's email field was
  // checked a moment ago, by `assertComplete`; the client's own address was
  // not, and comes from a record saved before the app checked them
  // ("bob@gmail"), and a row for one would sit in the history as a send that
  // was never going to arrive. The report can still be sent from the send
  // sheet once the address is put right.
  const to = asked.to.filter(isValidEmail)
  if (to.length === 0) return

  const known = await knownRecipients(ctx, report)
  // The copy is already checked: a Business copy address that can never be
  // delivered to comes back null rather than as a copy nobody will receive.
  const copy = businessCopyAddress(business)
  const delivery = {
    businessId: report.businessId,
    reportId: report._id,
    to,
    cc: [],
    // The business's own copy, blind: the client sees only who it is for.
    bcc: blindCopy(copy, to),
    subject: documentIdentity({
      template,
      property,
      businessName: business?.name ?? '',
      finalisedAt: Date.now(),
    }).title,
    trigger: 'finalise' as const,
    // Recorded, not held — the lock sheet has already said so. Until 29 Sept
    // 2026 these waited for an owner's approval, in a row of their own so
    // the client's copy did not wait with them; nothing waits now, so it is
    // one email again.
    newAddresses: to.filter((address) => !known.includes(address)),
    // The human who locked it, like `finalisedByMembershipId`: it is their
    // send the rate limit counts and the history names, and the account it
    // was locked in when that was not their own.
    sentByMembershipId: env.actor.real._id,
    onBehalfOfMembershipId: writeAttribution(env.actor).onBehalfOfMembershipId,
    createdAt: Date.now(),
  }

  // The Send sheet's hourly limit holds here too — with no approval step, a
  // loop of locks would otherwise email whoever it likes. Over it, the report
  // still locks (the document is finished whatever becomes of its email),
  // and the email is written down as not sent, and why, instead of queued.
  if (await withinSendLimit(ctx, env.actor.real._id, to.length)) {
    await ctx.db.insert('reportDeliveries', { ...delivery, status: 'queued' })
    return
  }
  await ctx.db.insert('reportDeliveries', {
    ...delivery,
    status: 'failed',
    error: SEND_LIMIT_REACHED,
  })
  await recordAudit(ctx, writeAttribution(env.actor), {
    businessId: report.businessId,
    action: 'report.email.failed',
    entityType: 'reports',
    entityId: report._id,
    meta: { ...addressedTo(delivery), detail: SEND_LIMIT_REACHED },
  })
}

/**
 * The correction of `original` that has been started and not yet issued.
 *
 * By its own index. It used to be read from the property's forty newest
 * reports, on the grounds that missing one only cost a second open
 * correction, which finalise refuses. Deleting a finalised report changed the
 * cost: it takes its open correction with it (`familyOf`), and one missed at
 * a busy site would be left a correction of a report that is not there.
 */
async function openAmendmentOf(
  ctx: QueryCtx,
  original: Doc<'reports'>,
): Promise<Doc<'reports'> | null> {
  const corrections = await ctx.db
    .query('reports')
    .withIndex('by_supersedesReportId', (q) =>
      q.eq('supersedesReportId', original._id),
    )
    .take(MAX_FAMILY)
  return (
    corrections.find(
      (row) =>
        row.businessId === original.businessId &&
        row.status === 'draft' &&
        row.deletedAt === undefined,
    ) ?? null
  )
}

/**
 * Corrects a finalised report by issuing a new one that supersedes it.
 *
 * A finalised report is never edited — that is the whole point of finalising,
 * and a compliance record that can be changed afterwards is worth nothing. So
 * a correction is a new document: same report number, next version, carrying
 * the answers forward so the correction is the edit rather than the whole
 * form again.
 *
 * Three things are deliberately NOT carried:
 *
 * - **Signatures.** A signature was applied to a specific document. Moving it
 *   to a different one is forgery with extra steps, however convenient, so the
 *   amendment is signed again. This is the same rule that stops a saved
 *   signature being applied by anyone but its owner.
 * - **The lock.** The amendment starts as a draft, so the correction is read,
 *   signed and finalised like any other report.
 * - **The deliveries.** What the client was sent stays sent; re-sending is a
 *   decision somebody makes about the new document.
 *
 * Photographs ARE carried — the gallery and the single-photo fields alike:
 * they are evidence of what was on site that day, and the day has not changed.
 * They point at the same stored files — one reason `purgeReport` never
 * deletes a draft's stored files.
 *
 * The original is marked superseded when the correction is FINALISED, not
 * here. Until then it is still the document the client holds, and a draft
 * abandoned half-way must not leave it pointing at a replacement that was
 * never issued.
 */
export const amend = mutation({
  args: {
    businessId: v.id('businesses'),
    reportId: v.id('reports'),
    reason: v.string(),
  },
  handler: async (ctx, { businessId, reportId, reason }) => {
    const env = await requireWriteActor(ctx, businessId)

    const original = await ctx.db.get(reportId)
    if (!original || original.businessId !== businessId) {
      throw new ConvexError('NOT_FOUND')
    }
    return amendReport(ctx, env, original, reason)
  },
})

/**
 * Opens the correction of a finalised report, as `amend` does once it has
 * established who is asking and found the report in their business. Shared
 * with the demo seeder (convex/demo), which dates it with `now`.
 */
export async function amendReport(
  ctx: MutationCtx,
  env: WriteEnvelope,
  original: Doc<'reports'>,
  reason: string,
  now: number = Date.now(),
): Promise<Id<'reports'>> {
  const businessId = original.businessId
  const by = writeAttribution(env.actor)
  {
    if (original.deletedAt !== undefined) throw new ConvexError('NOT_FOUND')
    if (original.status !== 'finalised') {
      throw new ConvexError('REPORT_NOT_FINALISED')
    }
    // Who may correct a signed document is not who may READ it. Being able
    // to see a certificate — the whole team's, say, because the owner granted
    // "see everyone's schedule" — must not let you supersede it and reissue it
    // under your own name. So: the account it was written in, or the owner.
    // And through the write actor, which never carries the read-only view-as
    // lens and refuses a switch that has gone stale; a read scope inside a
    // mutation is the door main's model was built to keep shut.
    if (
      original.authorMembershipId !== env.actor.acting._id &&
      !hasCapability(env, 'business.manage')
    ) {
      throw new ConvexError('NO_ACCESS')
    }
    // Amending an amendment is fine; amending something already superseded
    // would fork the number into two live documents.
    if (original.supersededByReportId !== undefined) {
      throw new ConvexError('ALREADY_SUPERSEDED')
    }
    // Nor may two corrections of one document be open at once: the first to
    // be finalised would supersede the original, and the second would then be
    // a correction of a document that is no longer current.
    if (await openAmendmentOf(ctx, original)) {
      throw new ConvexError('AMENDMENT_IN_PROGRESS')
    }

    const explanation = reason.trim()
    if (explanation.length === 0 || explanation.length > 500) {
      throw new ConvexError('AMENDMENT_REASON_REQUIRED')
    }

    const amendmentId = await ctx.db.insert('reports', {
      businessId,
      propertyId: original.propertyId,
      ...(original.jobId ? { jobId: original.jobId } : {}),
      // Whose account the correction is written in, as `create` decides it.
      authorMembershipId: by.authorMembershipId,
      template: original.template,
      ...(original.customTemplateId
        ? { customTemplateId: original.customTemplateId }
        : {}),
      // The revision it was WRITTEN against, not today's: a correction to a
      // document says the same things in the same words, minus the mistake.
      templateVersion: original.templateVersion,
      legalBasis: original.legalBasis,
      status: 'draft',
      data: original.data,
      photoIds: [],
      // The single-photo fields (the cover, a notice photo) are evidence of
      // the day like the gallery below, and come with it for the same reason.
      ...(original.photoSlots ? { photoSlots: original.photoSlots } : {}),
      // Same number, next issue.
      ...(original.reportNumber !== undefined
        ? { reportNumber: original.reportNumber }
        : {}),
      version: (original.version ?? 1) + 1,
      supersedesReportId: original._id,
      amendmentReason: explanation,
      // Everything the app guessed was already confirmed on the document being
      // corrected, so the technician is not asked to agree to it twice.
      ...(original.prefill
        ? {
            prefill: Object.fromEntries(
              Object.entries(original.prefill).map(([key, entry]) => [
                key,
                { ...entry, confirmedAt: entry.confirmedAt ?? now },
              ]),
            ),
          }
        : {}),
      createdAt: now,
      updatedAt: now,
    })

    for (const photo of await ctx.db
      .query('reportPhotos')
      .withIndex('by_report_field', (q) => q.eq('reportId', original._id))
      // Bounded like every other photo read in this file.
      .take(200)) {
      const { _id, _creationTime, reportId: _was, ...rest } = photo
      await ctx.db.insert('reportPhotos', { ...rest, reportId: amendmentId })
    }

    // The correction names whoever the document it corrects names.
    const amendment = await ctx.db.get(amendmentId)
    if (amendment) {
      await syncReportPeople(
        ctx,
        amendment,
        (amendment.data ?? {}) as Record<string, unknown>,
        await memberFieldKeys(ctx, amendment),
      )
    }

    await recordAudit(ctx, by, {
      businessId,
      action: 'report.amend',
      entityType: 'reports',
      entityId: amendmentId,
      meta: {
        supersedes: original._id,
        reportNumber: original.reportNumber,
        reason: explanation,
      },
      at: now,
    })

    await refreshSearchText(ctx, amendmentId)
    return amendmentId
  }
}

/**
 * Deleting a report, into Recently Deleted.
 *
 * A draft is work in progress — a report started on the wrong property, a
 * duplicate, a test — and whoever may edit it may delete it.
 *
 * A finalised report is a signed record, and until 30 Sept 2026 nothing could
 * delete one: WA's pesticide regulations want treatment records kept, and the
 * app held that line for the business. Clients asked for a way out — the test
 * report, the duplicate, the one locked against the wrong client — and the
 * product owner agreed. So the owner may, working as himself
 * (`business.manage`), and nobody else: keeping records is the business's
 * duty, so throwing one away is its owner's decision, not a technician's. The
 * confirm says it may be a record to keep, and points a report that is only
 * wrong at a correction instead.
 *
 * A finalised report takes its whole number with it: every version, and a
 * correction still being drafted (`familyOf`). The client holds one document
 * under that number, and deleting half of it would leave the other half
 * saying it was replaced by a report that is not there. What was emailed
 * stays in the client's inbox; an email still waiting to go is stopped.
 *
 * Soft either way, because the photos attached to a report are evidence
 * somebody stood somewhere and took them. Thirty days, then the nightly purge.
 */
export const softDelete = mutation({
  args: { businessId: v.id('businesses'), reportId: v.id('reports') },
  handler: async (ctx, { businessId, reportId }) => {
    const { env, report } = await requireDeletable(ctx, businessId, reportId)
    if (report.deletedAt !== undefined) return
    const now = Date.now()
    await ctx.db.patch(report._id, { deletedAt: now, updatedAt: now })
    if (report.status !== 'finalised') {
      await recordRetirement(ctx, env, report, 'report.delete')
      return
    }

    const family = await familyOf(ctx, report)
    // Refused rather than half-taken: a family this big is a broken chain,
    // and deleting part of a number is the state this exists to avoid.
    if (family.length >= MAX_FAMILY) throw new ConvexError('TOO_MANY_VERSIONS')
    for (const member of family) {
      await ctx.db.patch(member._id, {
        deletedAt: now,
        deletedWith: report._id,
      })
    }
    for (const row of [report, ...family]) {
      await stopQueuedDeliveries(ctx, row)
    }
    await recordSignedRetirement(ctx, env, report, family, 'report.delete', now)
  },
})

export const restore = mutation({
  args: { businessId: v.id('businesses'), reportId: v.id('reports') },
  handler: async (ctx, { businessId, reportId }) => {
    const { env, report } = await requireDeletable(ctx, businessId, reportId)
    if (report.deletedAt === undefined) return

    // A correction deleted on its own comes back only to a document that is
    // still current, and only while nobody has started another correction of
    // it: otherwise one number would have two corrections, or a correction of
    // a report that is not there.
    if (report.status === 'draft' && report.supersedesReportId !== undefined) {
      const original = await ctx.db.get(report.supersedesReportId)
      if (!original || original.deletedAt !== undefined) {
        throw new ConvexError('ORIGINAL_DELETED')
      }
      if (original.supersededByReportId !== undefined) {
        throw new ConvexError('ALREADY_SUPERSEDED')
      }
      if (await openAmendmentOf(ctx, original)) {
        throw new ConvexError('AMENDMENT_IN_PROGRESS')
      }
    }

    const now = Date.now()
    await ctx.db.patch(report._id, { deletedAt: undefined, updatedAt: now })
    if (report.status !== 'finalised') {
      await recordRetirement(ctx, env, report, 'report.restore')
      return
    }

    const family = await takenWith(ctx, report)
    for (const member of family) {
      await ctx.db.patch(member._id, {
        deletedAt: undefined,
        deletedWith: undefined,
      })
    }
    await recordSignedRetirement(
      ctx,
      env,
      report,
      family,
      'report.restore',
      now,
    )
  },
})

/**
 * Gone for good, with its photos' rows and, for a finalised report, every
 * version of its number, their PDFs and the record of every email that
 * carried one. Only from Recently Deleted — the thirty-day safety net is not
 * optional.
 */
export const remove = mutation({
  args: { businessId: v.id('businesses'), reportId: v.id('reports') },
  handler: async (ctx, { businessId, reportId }) => {
    const { env, report } = await requireDeletable(ctx, businessId, reportId)
    if (report.deletedAt === undefined) throw new ConvexError('NOT_IN_TRASH')
    if (report.status !== 'finalised') {
      await purgeReport(ctx, report)
      // Kept after the report is gone: it is the only trace, for the account
      // it was in, that someone else emptied it from their bin.
      await recordRetirement(ctx, env, report, 'report.purge')
      return
    }

    const family = await takenWith(ctx, report)
    for (const member of family) await purgeReport(ctx, member)
    await purgeReport(ctx, report)
    // Kept after the report is gone: who threw a signed record away, and
    // when, is the one thing about it the business can still be asked.
    await recordSignedRetirement(
      ctx,
      env,
      report,
      family,
      'report.purge',
      Date.now(),
    )
  },
})

/**
 * Who may retire a report, and which report a tap on one really means.
 *
 * A draft: whoever may edit it (`canEditReport`) — the account it was
 * written in, or the owner working as himself, who has to be able to clear a
 * subcontractor's abandoned draft off the list.
 *
 * A finalised report: the owner working as himself, and nobody else
 * (`business.manage`, which a switch never carries). A signed record is the
 * business's to keep or to throw away, and its author signing it is not the
 * business deciding to lose it.
 *
 * A version that went with another (`deletedWith`) is acted on through the
 * report that took it, so restoring or deleting any of them does all of them.
 *
 * Not `requireEditableReport` itself, which refuses a draft already in the
 * bin — and restoring one from there is exactly this gate's job. Through the
 * write actor, so the view-as lens never reaches it (looking through someone's
 * eyes is a way to read, never a way to delete), and an owner working inside a
 * technician's account bins only what that account could: its own drafts.
 */
async function requireDeletable(
  ctx: MutationCtx,
  businessId: Id<'businesses'>,
  reportId: Id<'reports'>,
): Promise<{ env: WriteEnvelope; report: Doc<'reports'> }> {
  const env = await requireWriteActor(ctx, businessId)
  const found = await ctx.db.get(reportId)
  if (!found || found.businessId !== businessId)
    throw new ConvexError('NOT_FOUND')
  const report =
    found.deletedWith !== undefined
      ? await ctx.db.get(found.deletedWith)
      : found
  if (!report || report.businessId !== businessId)
    throw new ConvexError('NOT_FOUND')
  if (report.status === 'finalised') {
    if (!hasCapability(env, 'business.manage'))
      throw new ConvexError('NO_ACCESS')
  } else if (!canEditReport(env.actor, reportFactsFrom(report))) {
    throw new ConvexError('NO_ACCESS')
  }
  // In the Recycle bin with its client, site or job: restored or wiped with
  // them, from the bin, never on its own (convex/bin.ts).
  if (report.binEntryId !== undefined) throw new ConvexError('IN_RECYCLE_BIN')
  return { env, report }
}

/** More versions of one number than anyone reissues, so a broken chain of
 * links cannot walk forever. */
const MAX_FAMILY = 50

/**
 * Everything else under this finalised report's number, still in the list:
 * the versions it replaced, the versions that replaced it, and every
 * correction of any of them that is still a draft.
 *
 * Walked by the links rather than by the number, because a report finalised
 * before numbers existed has none and can still have been corrected. Every
 * version's corrections, not only the current one's: a correction binned with
 * its job and restored after a later one was issued is a draft correction of
 * a replaced version, and one left behind would outlive the document it
 * corrects.
 */
async function familyOf(
  ctx: QueryCtx,
  report: Doc<'reports'>,
): Promise<Array<Doc<'reports'>>> {
  const versions: Array<Doc<'reports'>> = [report]
  const seen = new Set<Id<'reports'>>([report._id])
  const take = async (id: Id<'reports'> | undefined) => {
    if (id === undefined || seen.has(id)) return null
    seen.add(id)
    const row = await ctx.db.get(id)
    if (!row || row.businessId !== report.businessId) return null
    versions.push(row)
    return row
  }
  for (let row = await take(report.supersedesReportId); row;) {
    row = await take(row.supersedesReportId)
  }
  for (let row = await take(report.supersededByReportId); row;) {
    row = await take(row.supersededByReportId)
  }

  const family = versions.filter(
    (row) => row._id !== report._id && row.deletedAt === undefined,
  )
  for (const version of versions) {
    const corrections = await ctx.db
      .query('reports')
      .withIndex('by_supersedesReportId', (q) =>
        q.eq('supersedesReportId', version._id),
      )
      .take(MAX_FAMILY)
    for (const row of corrections) {
      if (
        !seen.has(row._id) &&
        row.businessId === report.businessId &&
        row.status === 'draft' &&
        row.deletedAt === undefined
      ) {
        seen.add(row._id)
        family.push(row)
      }
    }
  }
  return family
}

/**
 * Whether deleting this finalised report takes a correction being drafted
 * with it — or, once deleted, took one. For the confirm, which says so.
 */
async function correctionGoesWith(ctx: QueryCtx, report: Doc<'reports'>) {
  if (report.status !== 'finalised') return false
  const members =
    report.deletedAt === undefined
      ? await familyOf(ctx, report)
      : await takenWith(ctx, report)
  return members.some((row) => row.status === 'draft')
}

/** The versions that went into Recently Deleted with this one. */
async function takenWith(ctx: QueryCtx, report: Doc<'reports'>) {
  return ctx.db
    .query('reports')
    .withIndex('by_deletedWith', (q) => q.eq('deletedWith', report._id))
    .take(MAX_FAMILY)
}

/**
 * A deleted report's email that has not gone yet does not go.
 *
 * `email.deliver` would find the report gone and leave the row queued for
 * good, and a restored report would then say it was still on its way.
 * Settled as not sent instead, with why, so its Email tab tells the truth if
 * it comes back. One already accepted is left alone: it went.
 */
async function stopQueuedDeliveries(ctx: MutationCtx, report: Doc<'reports'>) {
  const rows = await ctx.db
    .query('reportDeliveries')
    .withIndex('by_report', (q) => q.eq('reportId', report._id))
    .collect()
  for (const row of rows) {
    if (row.status !== 'queued') continue
    await ctx.db.patch(row._id, {
      status: 'failed',
      error:
        'Not sent: the report was deleted before it went. If it is restored, send it again from its Email tab.',
    })
  }
}

/** A draft binned, restored or purged inside someone else's account, on that
 * account's record — see `recordOnBehalf`. */
async function recordRetirement(
  ctx: MutationCtx,
  env: WriteEnvelope,
  report: Doc<'reports'>,
  action: 'report.delete' | 'report.restore' | 'report.purge',
) {
  await recordOnBehalf(ctx, writeAttribution(env.actor), {
    businessId: report.businessId,
    action,
    entityType: 'reports',
    entityId: report._id,
  })
}

/**
 * A signed record deleted, restored or deleted for good: always written down,
 * on every version it took with it, whoever did it. A draft's history only
 * records someone working in another's account (`recordRetirement`); a
 * finalised report's is the trace that it existed at all.
 */
async function recordSignedRetirement(
  ctx: MutationCtx,
  env: WriteEnvelope,
  report: Doc<'reports'>,
  family: Array<Doc<'reports'>>,
  action: 'report.delete' | 'report.restore' | 'report.purge',
  at: number,
) {
  const by = writeAttribution(env.actor)
  const meta = {
    reportNumber: report.reportNumber,
    versions: 1 + family.filter((row) => row.status === 'finalised').length,
  }
  await recordAudit(ctx, by, {
    businessId: report.businessId,
    action,
    entityType: 'reports',
    entityId: report._id,
    meta,
    at,
  })
  for (const member of family) {
    await recordAudit(ctx, by, {
      businessId: report.businessId,
      action,
      entityType: 'reports',
      entityId: member._id,
      meta: { ...meta, with: report._id },
      at,
    })
  }
}

/**
 * Removes a draft for good — its rows, and the one blob it provably owns.
 *
 * It deliberately does NOT delete the draft's photo or signature blobs, and
 * that is a correction, not an omission. Those storage ids arrive from the
 * client, and a blob can be referenced from places this function cannot see
 * cheaply: another report's photo slots, signature slots or rendered PDF are
 * not indexed by storage id. So "no other gallery row points at it" never
 * proved "nothing points at it", and the purge was destroying files that
 * other documents — finalised ones among them — still printed.
 *
 * The case that made this plain needed no attacker at all. The signing sheet
 * saves a drawn signature by default and reuses it, so one blob sits under a
 * technician's signature on many reports. Once they draw a new one, the old
 * blob is nobody's saved signature any more — and purging any abandoned draft
 * that still held it deleted the signature from every signed certificate that
 * used it. The same shape, done on purpose, let anyone who could read a
 * report attach its photo or signature id to a draft of their own, bin the
 * draft, and wipe the original's evidence.
 *
 * An orphaned image costs a few kilobytes. A signed compliance record missing
 * its signature is a destroyed legal document. Reclaiming draft storage
 * properly needs a sweep that checks every reference, and that is its own
 * piece of work; until then, nothing is deleted on a guess.
 *
 * The preview is the exception because the server made it, for this report
 * alone, and nothing else is ever pointed at it. So are a finalised report's
 * PDFs (`setPdf` stores each one the render drew of it, and
 * `emailCopies.record` the lighter copy of one too big to email), and with
 * them go the rows recording every email that attached one: their addresses
 * are the client's, and the report they describe is gone.
 */
export async function purgeReport(ctx: MutationCtx, report: Doc<'reports'>) {
  const photos = await ctx.db
    .query('reportPhotos')
    .withIndex('by_report_field', (q) => q.eq('reportId', report._id))
    .collect()
  for (const photo of photos) await ctx.db.delete(photo._id)

  // Marks drawn on the draft's preview go with it: left behind, they were
  // rows about a report that no longer exists, with nothing that could ever
  // read or remove them.
  const marks = await ctx.db
    .query('reportPdfAnnotations')
    .withIndex('by_report_page', (q) => q.eq('reportId', report._id))
    .collect()
  for (const mark of marks) await ctx.db.delete(mark._id)

  if (report.previewStorageId) await ctx.storage.delete(report.previewStorageId)

  const deliveries = await ctx.db
    .query('reportDeliveries')
    .withIndex('by_report', (q) => q.eq('reportId', report._id))
    .collect()
  for (const delivery of deliveries) await ctx.db.delete(delivery._id)

  const pdfs = await ctx.db
    .query('reportPdfs')
    .withIndex('by_report', (q) => q.eq('reportId', report._id))
    .collect()
  const files = new Set(pdfs.map((pdf) => pdf.storageId))
  // A report drawn before every file had a row still points at its one.
  if (report.pdfStorageId) files.add(report.pdfStorageId)
  for (const pdf of pdfs) await ctx.db.delete(pdf._id)
  for (const file of files) {
    if (await ctx.db.system.get('_storage', file))
      await ctx.storage.delete(file)
  }

  await dropReportPeople(ctx, report._id)
  await ctx.db.delete(report._id)
}

/** Long enough to notice a mistake, short enough not to be a second archive. */
const TRASH_RETENTION_MS = 30 * 24 * 60 * 60 * 1000

export const purgeExpired = internalMutation({
  args: {},
  handler: async (ctx) => {
    const cutoff = Date.now() - TRASH_RETENTION_MS
    const batch = await ctx.db
      .query('reports')
      .withIndex('by_deletedAt', (q) =>
        q.gt('deletedAt', 0).lt('deletedAt', cutoff),
      )
      // A draft in the Recycle bin with its client, site or job goes when
      // they do, not on its own clock (convex/bin.ts).
      .filter((q) => q.eq(q.field('binEntryId'), undefined))
      .take(PURGE_BATCH)
    for (const report of batch) {
      // A finalised report goes too, when the owner deleted it: `softDelete`
      // writes that down on every version it takes, and they share its
      // `deletedAt`, so they come due on the same night. One in the trash
      // with no such record got there some other way, and a record is never
      // purged on a guess — it goes back to the list, as it always did.
      if (
        report.status === 'finalised' &&
        !(await deletedOnPurpose(ctx, report))
      ) {
        await ctx.db.patch(report._id, {
          deletedAt: undefined,
          deletedWith: undefined,
        })
        continue
      }
      await purgeReport(ctx, report)
    }
    if (batch.length === PURGE_BATCH) {
      await ctx.scheduler.runAfter(0, internal.reports.purgeExpired, {})
    }
  },
})

const PURGE_BATCH = 25

/** Whether the last word on this report's history is the owner deleting it. */
async function deletedOnPurpose(ctx: QueryCtx, report: Doc<'reports'>) {
  const history = ctx.db
    .query('auditLog')
    .withIndex('by_entity', (q) =>
      q.eq('entityType', 'reports').eq('entityId', report._id),
    )
    .order('desc')
  for await (const row of history) {
    if (row.action === 'report.delete') return true
    if (row.action === 'report.restore') return false
  }
  return false
}

/**
 * Where a draft coming back from the Recycle bin goes when it is a correction
 * of a report the owner has deleted in the meantime: into Recently Deleted
 * with that report, so it comes back — or goes for good — with the document
 * it corrects, never into the list as a correction of one that is not there.
 * Null for every other draft, which simply comes back (convex/bin.ts).
 */
export async function restoredDraftPatch(
  ctx: QueryCtx,
  draft: Doc<'reports'>,
): Promise<Partial<Doc<'reports'>> | null> {
  if (draft.supersedesReportId === undefined) return null
  const original = await ctx.db.get(draft.supersedesReportId)
  if (original && original.deletedAt === undefined) return null
  const root =
    original && (await ctx.db.get(original.deletedWith ?? original._id))
  if (!root || root.deletedAt === undefined) {
    // Deleted for good: it waits in Recently Deleted on its own, where it
    // cannot be restored (ORIGINAL_DELETED), until its own time is up.
    return { binEntryId: undefined }
  }
  return {
    binEntryId: undefined,
    deletedAt: root.deletedAt,
    deletedWith: root._id,
  }
}

/**
 * The version of the painter. Bumping it makes every report re-render on its
 * next open, which is how a fix to the document reaches files already drawn.
 * A superseded file is kept, never deleted: it is what someone was sent. Only
 * deleting the report itself for good takes its files (`purgeReport`).
 *
 * Not bumped when the logo's boxes grew (Sept 2026, pdf/layout.tsx and
 * pdf/CoverPage.tsx): a redraw moves a page's content under the markup drawn
 * on it (`reportPdfAnnotations` are fractions of the page), and a report
 * finalised before `contextSnapshot` existed would redraw with the business's
 * details as they are now. Files drawn since print the new boxes.
 */
export const RENDER_VERSION = 2

/**
 * Take the job of rendering this report, or say who already has it.
 *
 * Every caller goes through here — the pipeline after finalise, the PDF tab,
 * a download, an email — because without a claim two tabs opening at the same
 * moment both render, both store, and the loser's file is orphaned in storage
 * with nothing pointing at it and nothing to clean it up.
 *
 * Returns the existing file when one is current, so the claim doubles as the
 * cache read the callers used to do for themselves.
 */
export const claimPdf = internalMutation({
  args: { reportId: v.id('reports') },
  handler: async (
    ctx,
    { reportId },
  ): Promise<
    | { claimed: true }
    | {
        claimed: false
        storageId?: Id<'_storage'>
        reason: 'ready' | 'busy' | 'gone'
      }
  > => {
    const report = await ctx.db.get(reportId)
    if (!report || report.status !== 'finalised') {
      return { claimed: false, reason: 'gone' }
    }

    const current =
      report.pdfStorageId !== undefined &&
      (report.pdfRenderVersion ?? 0) >= RENDER_VERSION
    if (current) {
      return { claimed: false, storageId: report.pdfStorageId, reason: 'ready' }
    }

    // A claim that never settled — the action died mid-render — must not lock
    // the report out of ever having a PDF. Five minutes is far longer than a
    // render and far shorter than a technician's patience.
    const stale =
      report.pdfStatus !== 'generating' ||
      (report.pdfGeneratedAt ?? 0) < Date.now() - 5 * 60_000
    if (!stale) return { claimed: false, reason: 'busy' }

    await ctx.db.patch(reportId, {
      pdfStatus: 'generating',
      pdfGeneratedAt: Date.now(),
    })
    return { claimed: true }
  },
})

/**
 * Records a rendered file: a new `reportPdfs` row, and the report's pointer
 * moved to it. The old row stays — it is the file someone was sent.
 */
export const setPdf = internalMutation({
  args: {
    reportId: v.id('reports'),
    storageId: v.id('_storage'),
    bytes: v.number(),
  },
  handler: async (ctx, { reportId, storageId, bytes }) => {
    const report = await ctx.db.get(reportId)
    // Gone while it rendered (purged from the bin, or its demo removed): the
    // file was stored for this report alone, and nothing will ever point at
    // it, so it goes too rather than sitting in storage unreferenced.
    if (!report) {
      await ctx.storage.delete(storageId)
      return
    }

    await ctx.db.insert('reportPdfs', {
      businessId: report.businessId,
      reportId,
      storageId,
      rendererVersion: RENDER_VERSION,
      templateVersion: report.templateVersion,
      version: report.version ?? 1,
      bytes,
      createdAt: Date.now(),
    })
    await ctx.db.patch(reportId, {
      pdfStorageId: storageId,
      pdfStatus: 'ready',
      pdfRenderVersion: RENDER_VERSION,
      pdfGeneratedAt: Date.now(),
    })
  },
})

/**
 * Points the report at a fresh preview and throws the last one away.
 *
 * Deleting here rather than on a schedule keeps it to one blob per draft: a
 * preview is only ever interesting until the next one is drawn.
 */
export const setPreview = internalMutation({
  args: { reportId: v.id('reports'), storageId: v.id('_storage') },
  handler: async (ctx, { reportId, storageId }) => {
    const report = await ctx.db.get(reportId)
    // As setPdf: a preview of a report that has gone is nobody's.
    if (!report) {
      await ctx.storage.delete(storageId)
      return
    }
    if (report.previewStorageId) {
      await ctx.storage.delete(report.previewStorageId)
    }
    await ctx.db.patch(reportId, { previewStorageId: storageId })
  },
})

/** Releases the claim so the next open tries again rather than waiting on it. */
export const failPdf = internalMutation({
  args: { reportId: v.id('reports') },
  handler: async (ctx, { reportId }) => {
    const report = await ctx.db.get(reportId)
    if (report?.pdfStatus !== 'generating') return
    await ctx.db.patch(reportId, { pdfStatus: 'failed' })
  },
})

/** Not exposed to clients — only `email.sendReportPdf` calls this, after a
 * real send actually succeeds. */
export const markEmailed = internalMutation({
  args: { reportId: v.id('reports') },
  handler: async (ctx, { reportId }) => {
    await ctx.db.patch(reportId, { emailedAt: Date.now() })
  },
})

/**
 * Carry a v1 Service Report draft across to the verbatim form.
 *
 * Server-side and atomic because three things must happen together or not at
 * all: the answers are re-worded, the drawn signatures (given against the old
 * wording) are cleared, and the revision flips — the last of which is what
 * makes a stale tab's next autosave bounce off `requireSameVersion` instead of
 * writing v1 answers back into a v2 draft.
 *
 * Idempotent: a draft already on the current revision is left alone.
 */
export const switchTemplateVersion = mutation({
  args: { businessId: v.id('businesses'), reportId: v.id('reports') },
  handler: async (ctx, { businessId, reportId }) => {
    const { env, report } = await requireEditableReport(
      ctx,
      businessId,
      reportId,
    )
    if (report.template === 'custom') throw new ConvexError('NOT_FOUND')
    const current = getTemplate(report.template).version
    const from = report.templateVersion
    if (from >= current) {
      return { switched: false, unmapped: [], clearedSignatures: false }
    }
    if (upgradeFor(report) !== 'switch') {
      throw new ConvexError('TEMPLATE_NOT_SWITCHABLE')
    }

    const photo = await ctx.db
      .query('reportPhotos')
      .withIndex('by_report_field', (q) =>
        q.eq('reportId', reportId).eq('fieldKey', 'photos'),
      )
      .first()

    const migrated = migrateServiceReportV1(
      (report.data ?? {}) as Record<string, unknown>,
      { hasReportPhotos: photo !== null },
    )
    const { unmapped } = migrated
    // The migration speaks the verbatim defaults. A business that has renamed
    // an option since must see its own word, not the default it replaced.
    const data = await applyBusinessRenames(
      ctx,
      businessId,
      sectionsOf(getTemplate(report.template)),
      migrated.data,
    )
    // Withdrawn whether the signature was recorded in the answers or only as a
    // drawn image, so the audit row says what actually happened.
    const clearedSignatures =
      migrated.clearedSignatures ||
      Object.keys(report.signatureSlots ?? {}).length > 0

    await ctx.db.patch(reportId, {
      data,
      templateVersion: current,
      legalBasis: getTemplate(report.template).legalBasis,
      // The drawn images stay in storage; only the report's claim that it was
      // signed is withdrawn.
      signatureSlots: undefined,
    })
    // The new revision may ask who did the work under another key.
    const upgraded = await ctx.db.get(reportId)
    if (upgraded) {
      await syncReportPeople(
        ctx,
        upgraded,
        data,
        await memberFieldKeys(ctx, upgraded),
      )
    }
    await recordAudit(ctx, writeAttribution(env.actor), {
      businessId,
      action: 'report.switchVersion',
      entityType: 'reports',
      entityId: reportId,
      meta: { from, to: current, unmapped, clearedSignatures },
      at: Date.now(),
    })
    return { switched: true, unmapped, clearedSignatures }
  },
})

/**
 * Start a superseded Timber or Certificate draft again on the verbatim form.
 *
 * Those forms were rebuilt question by question, so the old answers have
 * nowhere to go. The new draft keeps the property, job and author; the old one
 * is soft-deleted rather than destroyed, because its photos are evidence and
 * permanent removal is a decision for a purge, not a side effect of a button.
 */
export const restartDraft = mutation({
  args: {
    businessId: v.id('businesses'),
    reportId: v.id('reports'),
    /** As on `create`: the caller can show and confirm a suggestion. */
    suggestions: v.optional(v.boolean()),
  },
  handler: async (ctx, { businessId, reportId, suggestions }) => {
    const { env, report } = await requireEditableReport(
      ctx,
      businessId,
      reportId,
    )
    if (upgradeFor(report) !== 'restart' || report.template === 'custom') {
      throw new ConvexError('TEMPLATE_NOT_RESTARTABLE')
    }
    const template = getTemplate(report.template)
    const now = Date.now()

    // Started again means started the way `create` starts one — through the
    // same function, so the two cannot drift apart again.
    const newReportId = await insertNewDraft(ctx, {
      businessId,
      propertyId: report.propertyId,
      jobId: report.jobId,
      authorMembershipId: report.authorMembershipId,
      template: report.template,
      legalBasis: template.legalBasis,
      given: {},
      showsSuggestions: suggestions === true,
    })
    // Into Recently Deleted exactly as `softDelete` puts it there.
    await ctx.db.patch(reportId, { deletedAt: now, updatedAt: now })
    await recordAudit(ctx, writeAttribution(env.actor), {
      businessId,
      action: 'report.restart',
      entityType: 'reports',
      entityId: reportId,
      meta: {
        toReportId: newReportId,
        fromVersion: report.templateVersion,
        toVersion: template.version,
      },
      at: now,
    })
    return newReportId
  },
})
