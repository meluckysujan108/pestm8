import { Link } from '@tanstack/react-router'
import { useQuery } from '@tanstack/react-query'
import { ChevronRight } from 'lucide-react'
import { api } from '../../../convex/_generated/api'
import {
  EmptyState,
  LoadFailed,
  NoMatches,
} from '#/components/primitives/EmptyState'
import {
  FilterButton,
  FilterChips,
  FilterPeople,
  FilterSort,
} from '#/components/primitives/FilterSheet'
import { LoadMore } from '#/components/primitives/LoadMore'
import { Bone, RowPending } from '#/components/shell/Pending'
import { SettingsGroup } from '#/components/settings/ui'
import {
  ACTIVITY_SORT_OPTIONS,
  ACTIVITY_TOPIC_OPTIONS,
  ACTIVITY_WHEN_OPTIONS,
  activityAddress,
  activityBeganLine,
  activityCaption,
  activityEndLine,
  activityFiltersOn,
  activityNothing,
  activitySince,
} from '#/lib/activityView'
import type { ActivityFilters, ActivityWhen } from '#/lib/activityView'
import { formatTime } from '#/lib/format'
import { activityDayLabel, activityWords, feedJobLine } from '#/lib/jobActivity'
import {
  ACTIVITY_PAGE,
  activityFeedArgs,
  activityFeedStart,
  activityFirstPage,
  rq,
} from '#/lib/routeQueries'
import { usePagedList } from '#/lib/usePagedList'
import { useHydrated } from '#/lib/useHydrated'
import { dayKeyOf } from '../../../convex/lib/dates'
import type { FeedPerson } from '#/lib/jobActivity'
import type { FeedEntry } from '../../../convex/jobActivity'
import type { ActivityTopic } from '../../../convex/lib/jobActivityTopics'
import type { Id } from '../../../convex/_generated/dataModel'

type Day = { key: string; label: string; lines: Array<FeedEntry> }

/**
 * Settings → Activity: every change to every job in the business, newest
 * first unless asked otherwise, a day at a time (`jobActivity.feed`, owner
 * only).
 *
 * Each line is the job's own Activity line, word for word (`activityWords`),
 * under the job it is about, so this page and a job's sheet never tell the
 * same change two ways. A line opens its job's sheet over the list, on its
 * History tab; one whose job is in the Recycle bin, or gone for good, says
 * so instead.
 *
 * Read a page at a time as the end comes near (`LoadMore`), and sorted and
 * narrowed from the filter icon ("Filter and sort"): oldest first, the last
 * few days, one kind of change, one person's — whoever made the change, not
 * whose account it was made in. The sentence over the list says what it
 * shows (`activityCaption`).
 */
export function ActivityFeed({
  businessId,
  businessSlug,
  timezone,
  viewerId,
  today,
  filters,
  onFilters,
}: {
  businessId: Id<'businesses'>
  businessSlug: string
  timezone: string
  /** The reader's own membership: narrowed to it, the page says "you". */
  viewerId: string
  /** Today in the business's time zone (`useToday`), for the day headings,
   * each job's date, and the days "When" counts back from. */
  today: string
  /** The order and filters, from the page's address. */
  filters: ActivityFilters
  onFilters: (next: ActivityFilters) => void
}) {
  const { staffId } = filters
  const { data: members = [] } = useQuery(rq.roster(businessId))
  // Cheap, and wanted only at the foot, but asked for with the list so the
  // foot never arrives a beat after the last page does.
  const { data: start } = useQuery(activityFeedStart(businessId))

  const since = activitySince(filters.when, today, timezone)
  const query = { ...filters, since }
  const paged = usePagedList({
    query: api.jobActivity.feed,
    args: activityFeedArgs(businessId, query),
    first: activityFirstPage(businessId, query),
    pageSize: ACTIVITY_PAGE,
  })
  const filtered = activityFiltersOn(filters) > 0
  // Every filter back to Any, the order kept: it hides nothing.
  const clear = () => onFilters({ sort: filters.sort })
  const began =
    start === undefined
      ? null
      : activityBeganLine(start.recordedSince, since, timezone, today)

  // Whose changes, named as the lines name them: from a line once there is
  // one (a member since removed is still named there), else from the team,
  // and "you" for the reader.
  const person: FeedPerson | null =
    staffId === undefined
      ? null
      : (paged.rows.at(0)?.by ?? {
          name:
            members.find((member) => member._id === staffId)?.name || 'Someone',
          you: staffId === viewerId,
        })

  const days: Array<Day> = []
  for (const line of paged.rows) {
    const key = dayKeyOf(line.at, timezone)
    const last = days.at(-1)
    if (last?.key === key) last.lines.push(line)
    else days.push({ key, label: activityDayLabel(key, today), lines: [line] })
  }

  return (
    <>
      <div className="mb-4 flex min-h-9 items-center justify-between gap-3 px-1">
        <p className="min-w-0 text-caption text-muted">
          {activityCaption(filters, person)}
        </p>
        <ActivityFilterButton
          members={members}
          filters={filters}
          onFilters={onFilters}
          onClear={clear}
        />
      </div>

      {paged.error ? (
        <LoadFailed what="the activity" onRetry={paged.retry} />
      ) : paged.loading ? (
        <ActivityPending />
      ) : paged.empty ? (
        !filtered ? (
          <EmptyState
            title="No changes yet"
            body="Every change to a job shows here: who made it, when, and what it was before."
          />
        ) : (
          <NoMatches
            hint={activityNothing(filters, person)}
            clearLabel="Clear filters"
            onClear={clear}
          />
        )
      ) : (
        <>
          {/* Oldest first, the list starts where the history does, so it
              says so there rather than at its foot. */}
          {filters.sort === 'oldest' && began !== null && (
            <p className="mb-3 px-1 text-caption text-muted">{began}</p>
          )}
          {days.map((day) => (
            <SettingsGroup key={day.key} title={day.label}>
              <ul className="divide-y divide-hairline">
                {day.lines.map((line) => (
                  <FeedLine
                    key={line._id}
                    line={line}
                    businessSlug={businessSlug}
                    filters={filters}
                    timezone={timezone}
                    today={today}
                  />
                ))}
              </ul>
            </SettingsGroup>
          ))}
          {/* The next page may open a day of its own, so it is waited for
              after the days rather than inside one; LoadMore says it is
              coming. */}
          {paged.loadingMore && <PendingCard className="mt-6" />}
          <LoadMore
            canLoadMore={paged.canLoadMore}
            loading={paged.loadingMore}
            onLoadMore={paged.loadMore}
            noun="changes"
            shown={paged.rows.length}
            resetKey={[filters.sort, filters.when, filters.topic, staffId].join(
              '|',
            )}
          />
          {paged.done && start !== undefined && (
            <p className="mt-3 px-1 text-caption text-muted">
              {activityEndLine(filters, person, began)}
            </p>
          )}
        </>
      )}
    </>
  )
}

/** A line: who and when, the job it is about, then what they did to it. */
function FeedLine({
  line,
  businessSlug,
  filters,
  timezone,
  today,
}: {
  line: FeedEntry
  businessSlug: string
  filters: ActivityFilters
  timezone: string
  today: string
}) {
  const words = activityWords(line, timezone, today)
  const body = (
    <span className="min-w-0 flex-1">
      <span className="flex items-baseline justify-between gap-3">
        <span className="min-w-0 text-body font-semibold text-ink">
          {words.who}
        </span>
        <span className="shrink-0 text-caption text-muted">
          {formatTime(line.at, timezone)}
        </span>
      </span>
      <span className="mt-0.5 block text-caption text-grey-ink">
        {feedJobLine(line.job, timezone, today)}
        {line.job.state === 'binned' && ' · In the Recycle bin'}
      </span>
      {words.lines.map((text, index) => (
        <span key={index} className="mt-0.5 block text-body text-ink">
          {text}
        </span>
      ))}
    </span>
  )

  // Whose change it is at a glance, as a Week View block shows whose job:
  // a rail in their colour over a light tint of it (`--person-tint`). Their
  // name stays the line's first word, so the colour is never all there is.
  const tint =
    line.byColour === null
      ? undefined
      : {
          backgroundColor: `color-mix(in srgb, ${line.byColour} var(--person-tint), var(--surface))`,
        }
  const rail = line.byColour !== null && (
    <span
      aria-hidden
      className="absolute inset-y-0 left-0 w-1"
      style={{ backgroundColor: line.byColour }}
    />
  )

  if (line.job.state !== 'open') {
    return (
      <li className="relative flex px-3.5 py-3" style={tint}>
        {rail}
        {body}
      </li>
    )
  }
  return (
    <li className="relative" style={tint}>
      {rail}
      <Link
        to="/$businessSlug/settings/activity"
        params={{ businessSlug }}
        // The list's order and filters kept, so closing the job comes back
        // to the same list.
        search={{ ...activityAddress(filters), jobId: line.jobId }}
        // Opening a job and closing it change the address in place, without
        // dropping the reader back at the top of the list.
        replace
        resetScroll={false}
        className="flex w-full items-center gap-2 px-3.5 py-3 text-left outline-none transition focus-visible:bg-surface-2 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue active:bg-surface-2"
      >
        {body}
        <ChevronRight
          aria-hidden
          size={17}
          strokeWidth={2.2}
          className="shrink-0 text-muted-2"
        />
      </Link>
    </li>
  )
}

/**
 * The list's order and filters behind one icon (`FilterButton`), as every
 * list has them: Sort by newest or oldest first; When, by whole days; What
 * changed, one kind of change (`jobActivityTopics`); and Changed by, whose
 * changes. Only the team as it is now is offered; someone since removed is
 * still named on their lines.
 *
 * No counts beside the choices: the list is read a page at a time, so what
 * is loaded is no count of what a choice would show.
 */
function ActivityFilterButton({
  members,
  filters,
  onFilters,
  onClear,
}: {
  members: ReadonlyArray<{ _id: string; name: string; colour?: string }>
  filters: ActivityFilters
  onFilters: (next: ActivityFilters) => void
  onClear: () => void
}) {
  const hydrated = useHydrated()
  return (
    <FilterButton
      title="Filter and sort"
      on={activityFiltersOn(filters)}
      disabled={!hydrated}
      onClear={onClear}
    >
      <FilterSort
        value={filters.sort}
        options={ACTIVITY_SORT_OPTIONS}
        onChange={(sort) => onFilters({ ...filters, sort })}
      />
      <FilterChips<ActivityWhen | 'any'>
        label="When"
        value={filters.when ?? 'any'}
        options={ACTIVITY_WHEN_OPTIONS}
        onChange={(next) =>
          onFilters({ ...filters, when: next === 'any' ? undefined : next })
        }
      />
      <FilterChips<ActivityTopic | 'all'>
        label="What changed"
        value={filters.topic ?? 'all'}
        options={ACTIVITY_TOPIC_OPTIONS}
        onChange={(next) =>
          onFilters({ ...filters, topic: next === 'all' ? undefined : next })
        }
      />
      <FilterPeople
        label="Changed by"
        value={filters.staffId ?? 'all'}
        people={members.map((member) => ({
          membershipId: member._id,
          name: member.name,
          colour: member.colour,
        }))}
        onChange={(id) =>
          onFilters({ ...filters, staffId: id === 'all' ? undefined : id })
        }
      />
    </FilterButton>
  )
}

/** The first page loading: a day's heading and a card of lines. */
function ActivityPending() {
  return (
    <div role="status">
      <span className="sr-only">Loading activity</span>
      <div aria-hidden className="mb-2 flex h-[16.5px] items-center px-1">
        <Bone className="h-[11px] w-20" />
      </div>
      <PendingCard rows={4} />
    </div>
  )
}

/** A card of lines loading, silent: whoever asked is told elsewhere. */
function PendingCard({
  rows = 2,
  className = '',
}: {
  rows?: number
  className?: string
}) {
  return (
    <div
      aria-hidden
      className={`divide-y divide-hairline overflow-hidden rounded-2xl border border-hairline bg-surface shadow-elevation ${className}`}
    >
      {Array.from({ length: rows }, (_, i) => (
        <RowPending key={i} announce={false} />
      ))}
    </div>
  )
}
