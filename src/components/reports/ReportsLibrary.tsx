import { useState } from 'react'
import { REPORT_PILL } from '#/lib/statusColours'
import { Link } from '@tanstack/react-router'
import { useMutation, useQuery } from '@tanstack/react-query'
import { convexQuery, useConvexMutation } from '@convex-dev/react-query'
import { ChevronRight, Clock, Lock, RotateCcw, Trash2 } from 'lucide-react'
import { api } from '../../../convex/_generated/api'
import {
  EmptyState,
  EmptyStateButton,
  LoadFailed,
  NoMatches,
} from '#/components/primitives/EmptyState'
import { SearchBox } from '#/components/primitives/SearchBox'
import { CardCells, ListPending } from '#/components/shell/Pending'
import { LoadMore } from '#/components/primitives/LoadMore'
import {
  REPORTS_PAGE,
  reportsFirstPage,
  reportsListArgs,
  rq,
} from '#/lib/routeQueries'
import type { ReportNarrowing } from '#/lib/routeQueries'
import { mergeNamed } from '#/lib/mergeNamed'
import { Segmented } from '#/components/primitives/Segmented'
import { ConfirmDialog } from '#/components/settings/ConfirmDialog'
import { FormAlert } from '#/components/forms/FormAlert'
import { describeError } from '#/components/forms/describeError'
import { isOffline } from '#/lib/online'
import { useLineDown } from '#/lib/offline/useLineDown'
import { useHydrated } from '#/lib/useHydrated'
import { useAccess, useCan, useViewMode } from '#/lib/access'
import { usePagedList } from '#/lib/usePagedList'
import { NeedsSignal, VIEW_NEEDS_SIGNAL, useSetView } from '#/lib/useSetView'
import { cardDate, libraryCaption, startedSince } from '#/lib/reportsView'
import type { ReportSort, ReportWhen } from '#/lib/reportsView'
import type { FunctionReturnType } from 'convex/server'
import type { Id } from '../../../convex/_generated/dataModel'
import { SECONDARY_BUTTON_COMPACT } from '#/components/primitives/buttons'
import { ReportFilterButton } from './ReportFilterButton'
import { purgeWords, restoreFailed } from './deleteWords'

/**
 * Every report this business has made, a page at a time, read like the
 * Clients page: the count over the title, the search with the filter icon
 * beside it, the status switch, one line saying what the list is, then the
 * cards. Recently deleted is a row at the foot, as it is on an iPhone, and a
 * page of its own once opened.
 *
 * The server does the paging, the matching, the order and the filters
 * (`reports.list`, `reports.search`), and this draws rows.
 */

const SEGMENTS = [
  { value: 'all' as const, label: 'All' },
  { value: 'draft' as const, label: 'Draft' },
  { value: 'finalised' as const, label: 'Finalised' },
  { value: 'sent' as const, label: 'Sent' },
]

export type Segment = (typeof SEGMENTS)[number]['value'] | 'trash'

/** The filters and order behind the icon, as the address holds them. */
export type ReportFilters = {
  form?: string
  staffId?: string
  when?: ReportWhen
  sort: ReportSort
}

export type ReportCounts = FunctionReturnType<typeof api.reports.counts>

type Row = FunctionReturnType<typeof api.reports.list>['page'][number]

/** What the server is asked for: the filters with "Started" as an instant
 * in the business's time zone, and whether the list is only the reader's
 * own (`access.me`'s `listsOwnOnly`). The route's loader asks the same, so
 * the page it warmed is the one drawn. */
export function reportNarrowing(
  filters: ReportFilters,
  today: string,
  timezone: string,
  mine: boolean,
): ReportNarrowing {
  return {
    form: filters.form,
    staffId: filters.staffId,
    since: startedSince(filters.when, today, timezone),
    sort: filters.sort,
    mine,
  }
}

export function ReportsLibrary({
  businessId,
  businessSlug,
  timezone,
  today,
  segment,
  query,
  filters,
  counts,
  onSegment,
  onQuery,
  onFilters,
  onOpenTrash,
  onNewReport,
}: {
  businessId: Id<'businesses'>
  businessSlug: string
  timezone: string
  /** Today in the business's zone (`useToday`): the cards' dates and the
   * "Started" filter's first day. */
  today: string
  segment: Segment
  query: string
  filters: ReportFilters
  counts: ReportCounts
  onSegment: (segment: Segment) => void
  onQuery: (term: string) => void
  onFilters: (next: ReportFilters) => void
  onOpenTrash: () => void
  /** Opens New report over the list (`NewReportSheet`). */
  onNewReport: () => void
}) {
  // The list is server-rendered; a tab tapped before hydration would do
  // nothing, so the tabs wait until they work.
  const hydrated = useHydrated()
  const searching = query.trim() !== ''
  const inTrash = segment === 'trash'
  const filtered =
    filters.form !== undefined ||
    filters.staffId !== undefined ||
    filters.when !== undefined
  const mine = useAccess().listsOwnOnly === true
  const narrow = reportNarrowing(filters, today, timezone, mine)

  const paged = usePagedList({
    query: api.reports.list,
    args: searching ? 'skip' : reportsListArgs(businessId, segment, narrow),
    first: searching
      ? convexQuery(api.reports.list, 'skip')
      : reportsFirstPage(businessId, segment, narrow),
    pageSize: REPORTS_PAGE,
  })

  const {
    data: found,
    error: searchError,
    refetch,
  } = useQuery({
    // 'skip' rather than `enabled`: a disabled query still holds its Convex
    // subscription open, and this one is per typed term.
    ...(searching
      ? convexQuery(api.reports.search, {
          // Searching inside a segment means searching that segment: a search
          // that quietly changed which tab you were on would be a worse search.
          // The filters and the order likewise.
          ...reportsListArgs(businessId, segment, narrow),
          term: query,
        })
      : convexQuery(api.reports.search, 'skip')),
    // Every term typed would otherwise keep a live subscription for the
    // cache's lifetime; a search is worth re-running.
    gcTime: 60_000,
  })

  // Reports someone else wrote that name this list's person (R5), placed
  // among their own pages. Nothing for the business's whole list.
  const { data: named } = useQuery({
    ...(searching || inTrash
      ? convexQuery(api.reports.listNamed, 'skip')
      : convexQuery(
          api.reports.listNamed,
          reportsListArgs(businessId, segment, narrow),
        )),
  })

  const rows: Array<Row> = searching
    ? (found ?? [])
    : mergeNamed(paged.rows, named ?? [], filters.sort, paged.canLoadMore)
  const failed = searching
    ? found === undefined && searchError != null
    : paged.error != null
  const loading = searching ? found === undefined && !failed : paged.loading
  const empty = searching
    ? found !== undefined && found.length === 0
    : paged.empty && rows.length === 0

  const count = segment === 'all' || inTrash ? undefined : counts[segment]

  return (
    <>
      <ReportsScopeNote businessId={businessId} scope={counts.scope} />

      <div className="flex items-center gap-3 px-4 pt-3">
        <div className="flex min-w-0 flex-1">
          <SearchBox
            value={query}
            onChange={onQuery}
            label={inTrash ? 'Search recently deleted' : 'Search reports'}
            placeholder="Client, street, form or #number"
          />
        </div>
        {/* The order, the days, the form and the person, behind one icon
            that is one size whatever is chosen: the list never moves for it. */}
        <ReportFilterButton
          businessId={businessId}
          filters={filters}
          onFilters={onFilters}
          disabled={!hydrated}
        />
      </div>

      {!inTrash && (
        <div className="px-4 pt-3">
          <Segmented
            label="Report status"
            disabled={!hydrated}
            value={segment}
            options={SEGMENTS}
            onChange={onSegment}
          />
        </div>
      )}

      {/* One line, whatever it says, so the cards never move under it. */}
      <p className="truncate px-4 pt-3 text-caption text-muted">
        {inTrash
          ? 'Kept for 30 days, then deleted for good.'
          : libraryCaption({
              segment,
              sort: filters.sort,
              when: filters.when,
              count,
              capped: counts.capped,
              narrowed: searching || filtered,
            })}
      </p>

      {/* The nudge only where drafts are listed: All and Draft. */}
      {(segment === 'all' || segment === 'draft') && !searching && (
        <StaleDrafts
          businessId={businessId}
          businessSlug={businessSlug}
          onShowDrafts={() => onSegment('draft')}
        />
      )}

      <section className="px-4 pb-6 pt-3">
        {failed ? (
          <LoadFailed
            what={searching ? 'the search' : 'the reports'}
            onRetry={searching ? () => void refetch() : paged.retry}
          />
        ) : loading ? (
          <ListPending label="Loading reports" count={3} columns={2} />
        ) : empty && searching ? (
          <NoMatches
            term={query}
            hint="Try a client, a street, a form name or a report number."
            clearLabel="Clear search"
            onClear={() => onQuery('')}
          />
        ) : empty && filtered ? (
          <NoMatches
            hint="No reports match these filters."
            clearLabel="Clear filters"
            onClear={() => onFilters({ sort: filters.sort })}
          />
        ) : empty ? (
          <EmptyState
            title={emptyTitle(segment)}
            body={emptyBody(segment)}
            action={
              // Only the true empty — every report — has nothing to do but
              // start one.
              segment === 'all' && (
                <EmptyStateButton onClick={onNewReport} disabled={!hydrated}>
                  Start a report
                </EmptyStateButton>
              )
            }
          />
        ) : (
          rows.length > 0 && (
            <div className="flex flex-col gap-2.5 md:grid md:grid-cols-2 md:items-stretch">
              {rows.map((row) => (
                <ReportCard
                  key={row._id}
                  businessId={businessId}
                  businessSlug={businessSlug}
                  row={row}
                  inTrash={inTrash}
                  date={cardDate(row, {
                    sort: filters.sort,
                    inTrash,
                    timezone,
                    today,
                  })}
                />
              ))}
              {/* The next page on its way, in the cards' own grid. */}
              {!searching && paged.loadingMore && <CardCells count={2} />}
            </div>
          )
        )}

        {/* Only while paging: a search returns everything it found at once. */}
        {!searching && !failed && !loading && (
          <LoadMore
            noun="reports"
            shown={rows.length}
            canLoadMore={paged.canLoadMore}
            loading={paged.loadingMore}
            onLoadMore={paged.loadMore}
            resetKey={`${segment}:${narrow.form ?? ''}:${narrow.staffId ?? ''}:${narrow.since ?? ''}:${filters.sort}`}
          />
        )}

        {/* Recently deleted, at the foot of the list as on an iPhone: there
            only when something is in it, and not under a list still coming,
            which would push it down as it landed. */}
        {!inTrash && !searching && !loading && !failed && counts.trash > 0 && (
          <button
            type="button"
            disabled={!hydrated}
            onClick={onOpenTrash}
            className="mt-4 flex min-h-14 w-full items-center gap-3 rounded-2xl border border-hairline bg-surface px-4 py-3 text-left shadow-elevation outline-none transition focus-visible:ring-2 focus-visible:ring-blue active:scale-[.99] disabled:opacity-60 md:w-[calc(50%-5px)]"
          >
            <Trash2
              size={18}
              strokeWidth={2}
              aria-hidden
              className="shrink-0 text-muted"
            />
            <span className="min-w-0 flex-1">
              <span className="block text-row-title text-ink">
                Recently deleted
              </span>
              <span className="block text-caption text-muted">
                Kept for 30 days
              </span>
            </span>
            <span className="shrink-0 text-caption tabular-nums text-muted">
              {counts.trash}
            </span>
            <ChevronRight
              size={16}
              strokeWidth={2}
              aria-hidden
              className="shrink-0 text-muted"
            />
          </button>
        )}
      </section>
    </>
  )
}

/**
 * Says whose reports these are, where they are not the whole business's.
 *
 * Everyone opens in My jobs, where the library is the reports the person
 * wrote: without a word, an owner reads "0 reports" while a client's sheet
 * lists two. In My jobs it carries the way out, as `FiguresScopeNote` does
 * on Analytics. `scope` is the server's (`reports.counts`), so it is never
 * ahead of or behind the view.
 */
function ReportsScopeNote({
  businessId,
  scope,
}: {
  businessId: Id<'businesses'>
  scope: ReportCounts['scope']
}) {
  const mode = useViewMode()
  const hydrated = useHydrated()
  const setView = useSetView(businessId)
  const down = useLineDown()
  // Refused with the line down, as on Analytics (`FiguresScopeNote`).
  const refused = setView.error instanceof NeedsSignal && down !== null

  if (scope === 'business') return null

  return (
    <p className="px-4 pt-3 text-caption text-muted">
      {scope === 'team'
        ? 'These are your team’s reports.'
        : mode === 'account'
          ? 'These are the reports this account wrote.'
          : 'These are the reports you wrote.'}
      {mode === 'mine' && (
        <>
          {' '}
          <button
            type="button"
            disabled={!hydrated || setView.isPending}
            onClick={() => setView.mutate({ kind: 'everyone' })}
            className="relative tap-target font-semibold text-blue disabled:opacity-50"
          >
            Switch to Overview
          </button>
          {refused && (
            <span role="alert" className="block text-amber-ink">
              {VIEW_NEEDS_SIGNAL}
            </span>
          )}
        </>
      )}
    </p>
  )
}

/**
 * Says when reports have been left unfinished.
 *
 * WA's Pesticides Regulations give an operator two business days to make the
 * record, and a half-filled report from last week is one nobody remembers the
 * detail of. There is no notification channel in this app to nudge through, so
 * the nudge is the library saying so where somebody is already looking — once,
 * quietly, with a way straight to them.
 */
function StaleDrafts({
  businessId,
  businessSlug,
  onShowDrafts,
}: {
  businessId: Id<'businesses'>
  businessSlug: string
  onShowDrafts: () => void
}) {
  const { data } = useQuery(rq.staleDrafts(businessId))
  if (!data || data.count === 0) return null

  return (
    <div className="mx-4 mt-3 flex items-center gap-2.5 rounded-2xl border border-amber-line bg-amber-bg px-3.5 py-3">
      <Clock size={16} strokeWidth={2} className="shrink-0 text-amber-ink" />
      <p className="min-w-0 flex-1 text-caption text-amber-ink">
        {data.count === 1
          ? 'A report has been left unfinished for over four days.'
          : `${data.count} reports have been left unfinished for over four days.`}
      </p>
      {data.oldest && data.count === 1 ? (
        <Link
          to="/$businessSlug/reports/$reportId"
          params={{ businessSlug, reportId: data.oldest }}
          className="shrink-0 text-caption font-semibold text-amber-ink underline"
        >
          Open
        </Link>
      ) : (
        <button
          type="button"
          onClick={onShowDrafts}
          className="shrink-0 text-caption font-semibold text-amber-ink underline"
        >
          Show
        </button>
      )}
    </div>
  )
}

function emptyTitle(segment: Segment): string {
  if (segment === 'trash') return 'Nothing deleted'
  if (segment === 'draft') return 'No drafts'
  return 'No reports yet'
}

function emptyBody(segment: Segment): string {
  if (segment === 'trash') {
    return 'Deleted reports wait here for 30 days, then they’re gone.'
  }
  if (segment === 'sent')
    return 'Reports you have emailed to a client show up here.'
  if (segment === 'finalised') return 'Reports you have locked show up here.'
  if (segment === 'draft')
    return 'Reports you are still filling in show up here.'
  return 'Start one here, or from a job.'
}

const CARD_SHELL =
  'flex h-full w-full flex-col gap-3 rounded-2xl border border-hairline bg-surface p-4 text-left shadow-elevation'

/**
 * A report as the list shows it, read like a client's card: where it stands
 * and its number, then whose it is, the form, and at the foot the suburb and
 * the date that matters for where it is (`cardDate`).
 *
 * No bin: deleting is inside the report, a step away from a slip of the
 * thumb while scrolling.
 */
function ReportCard({
  businessId,
  businessSlug,
  row,
  inTrash,
  date,
}: {
  businessId: Id<'businesses'>
  businessSlug: string
  row: Row
  inTrash: boolean
  date: string
}) {
  const bucket =
    row.status === 'draft' ? 'draft' : row.emailedAt ? 'sent' : 'finalised'
  const version = row.version ?? 1

  const body = (
    <>
      <span className="flex items-center justify-between gap-2">
        <span className="flex min-w-0 items-center gap-1.5">
          <span
            className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[12px] font-semibold ${REPORT_PILL[bucket]}`}
          >
            {bucket !== 'draft' && <Lock size={11} strokeWidth={2.4} />}
            {bucket === 'sent'
              ? 'Sent'
              : bucket === 'finalised'
                ? 'Finalised'
                : 'Draft'}
          </span>
          {row.replaced && (
            <span className="inline-flex items-center rounded-full bg-surface-2 px-2.5 py-1 text-[12px] font-semibold text-ink-2">
              Replaced
            </span>
          )}
        </span>
        {row.reportNumber !== undefined && (
          <span className="shrink-0 text-caption font-semibold tabular-nums text-muted">
            #{row.reportNumber}
            {version > 1 ? ` v${version}` : ''}
          </span>
        )}
      </span>

      <span className="block min-w-0">
        <span className="block truncate text-sheet-title text-ink">
          {row.clientName}
        </span>
        <span className="mt-0.5 block truncate text-caption text-muted">
          {row.templateName}
        </span>
      </span>

      <span className="mt-auto flex items-end justify-between gap-2 border-t border-hairline-2 pt-3">
        <span className="min-w-0 truncate text-caption text-muted">
          {row.suburb}
        </span>
        <span className="shrink-0 text-caption font-semibold text-ink-2">
          {date}
        </span>
      </span>
    </>
  )

  if (inTrash) {
    // Not a link: a deleted draft opens nowhere, and a card that navigates to
    // a dead end is worse than one that does not move.
    return (
      <div className={CARD_SHELL}>
        {body}
        <TrashActions businessId={businessId} row={row} />
      </div>
    )
  }

  return (
    <Link
      to="/$businessSlug/reports/$reportId"
      params={{ businessSlug, reportId: row._id }}
      className={`${CARD_SHELL} transition active:scale-[.99]`}
    >
      {body}
    </Link>
  )
}

function TrashActions({
  businessId,
  row,
}: {
  businessId: Id<'businesses'>
  row: Row
}) {
  // A finalised report is a signed record, and only the owner working as
  // himself may restore one or throw it away (`reports.softDelete`). A
  // draft is whoever may edit it — which the server decides, as it always
  // has.
  const ownsRecords = useCan('business.manage')
  const hydrated = useHydrated()
  const [confirming, setConfirming] = useState(false)
  const purge = purgeWords(row)
  const convexRestore = useConvexMutation(api.reports.restore)
  const convexRemove = useConvexMutation(api.reports.remove)
  const restore = useMutation({
    mutationFn: (args: {
      businessId: Id<'businesses'>
      reportId: Id<'reports'>
    }) => convexRestore(args),
  })
  const forever = useMutation({
    mutationFn: async (args: {
      businessId: Id<'businesses'>
      reportId: Id<'reports'>
    }) => {
      // For good, so never later: held for signal, it would go through
      // whenever the signal came back, after "Deleting…" had been given up
      // on. So it says so now instead.
      if (isOffline()) throw new Error('offline')
      return convexRemove(args)
    },
    onSuccess: () => setConfirming(false),
  })

  if (row.status !== 'draft' && !ownsRecords) {
    return (
      <p className="text-caption text-muted">
        Only the business owner can restore a finalised report, or delete it for
        good.
      </p>
    )
  }

  return (
    <>
      <div className="flex gap-2">
        <button
          type="button"
          disabled={!hydrated || restore.isPending}
          onClick={() => restore.mutate({ businessId, reportId: row._id })}
          className={`${SECONDARY_BUTTON_COMPACT} flex flex-1 items-center justify-center gap-1.5`}
        >
          <RotateCcw size={15} strokeWidth={2} />
          {restore.isPending ? 'Restoring…' : 'Restore'}
        </button>
        <button
          type="button"
          disabled={!hydrated}
          onClick={() => {
            forever.reset()
            setConfirming(true)
          }}
          // A grey button with its word in red: SECONDARY_BUTTON_COMPACT's
          // shape, which cannot take a second text colour.
          className="flex h-11 flex-1 items-center justify-center gap-1.5 rounded-xl bg-fill-secondary text-body font-semibold text-red outline-none transition focus-visible:ring-2 focus-visible:ring-blue active:scale-[.975] disabled:opacity-50"
        >
          <Trash2 size={15} strokeWidth={2} />
          Delete now
        </button>
      </div>
      <FormAlert
        error={restore.isError ? restore.error : null}
        copy={restoreFailed(row)}
      />

      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={purge.title}
        body={purge.body}
        confirm={purge.confirm}
        cancel={purge.cancel}
        closeOnConfirm={false}
        pending={forever.isPending}
        pendingLabel="Deleting…"
        error={
          forever.isError ? describeError(forever.error, purge.failed) : null
        }
        onConfirm={() => forever.mutate({ businessId, reportId: row._id })}
      />
    </>
  )
}
