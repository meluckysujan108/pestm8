import { useCallback, useEffect, useRef, useState } from 'react'
import {
  createFileRoute,
  useNavigate,
  useRouter,
  useRouterState,
} from '@tanstack/react-router'
import { useSuspenseQuery } from '@tanstack/react-query'
import { Plus } from 'lucide-react'
import { z } from 'zod'
import { PageHeader } from '#/components/shell/PageHeader'
import { BackLink } from '#/components/settings/ui'
import {
  ReportsLibrary,
  reportNarrowing,
} from '#/components/reports/ReportsLibrary'
import type {
  ReportFilters,
  Segment,
} from '#/components/reports/ReportsLibrary'
import { NewReportSheet } from '#/components/reports/NewReport'
import { useHydrated } from '#/lib/useHydrated'
import { useAccess } from '#/lib/access'
import { listsEverythingOf } from '#/lib/jobListView'
import { todayKey } from '#/lib/format'
import { useToday } from '#/lib/useToday'
import { REPORT_WHENS } from '#/lib/reportsView'
import { reportsFirstPage, rq, searchParam, warm } from '#/lib/routeQueries'
import { HEADER_ADD_BUTTON } from '#/components/primitives/buttons'
import type { HistoryState } from '@tanstack/react-router'
import type { MouseEvent } from 'react'

const SEGMENTS = ['all', 'draft', 'finalised', 'sent', 'trash'] as const
/** Last updated is the default, and never in the address. */
const SORTS_IN_ADDRESS = ['newest', 'oldest'] as const

export const Route = createFileRoute('/$businessSlug/reports/')({
  validateSearch: z.object({
    q: z.string().optional(),
    // `trash` is Recently deleted, a page of its own opened from the foot
    // of the list.
    seg: z.enum(SEGMENTS).optional().catch(undefined),
    // The filters and order behind the icon beside the search: a built-in
    // form's key or a custom form's id, whoever wrote it, the "Started"
    // days, and Newest or Oldest. The server reads a form or a person it
    // cannot place as matching nothing; a sort or days it doesn't know are
    // dropped here.
    form: z.string().optional(),
    staff: z.string().optional(),
    when: z.enum(REPORT_WHENS).optional().catch(undefined),
    sort: z.enum(SORTS_IN_ADDRESS).optional().catch(undefined),
  }),
  // The count the header reads and the first page of the list, together. No
  // `loaderDeps`: that would make every segment tap a new match, and a new
  // match gets the route's placeholder instead of the list it is filtering.
  //
  // It also says what today is, which the "Started" filter's first day and
  // the cards' dates are drawn from: the server's, so a page the service
  // worker kept from yesterday still hydrates as it was rendered.
  loader: async ({ context: { queryClient, business }, location }) => {
    const today = todayKey(business.timezone)
    const segment = (searchParam(location, 'seg') ?? 'all') as Segment
    const searching = (searchParam(location, 'q') ?? '') !== ''
    const staff = searchParam(location, 'staff') || undefined
    // The banner above the list, asked for in the same round but not waited
    // on: it renders nothing at all when there is nothing to say.
    void warm(queryClient, rq.staleDrafts(business._id))
    // The view decides whether a person in the address applies, and whether
    // the list is the reader's own: the layout has asked for it already, so
    // this is read back from the cache.
    const access = await queryClient
      .ensureQueryData(rq.access(business._id))
      .catch(() => undefined)
    const filters = filtersFrom({
      form: searchParam(location, 'form'),
      staff: appliedPerson(listsEverythingOf(access), staff),
      when: searchParam(location, 'when'),
      sort: searchParam(location, 'sort'),
    })
    await warm(
      queryClient,
      rq.reportCounts(business._id),
      ...(searching
        ? []
        : [
            reportsFirstPage(
              business._id,
              SEGMENTS.includes(segment) ? segment : 'all',
              reportNarrowing(
                filters,
                today,
                business.timezone,
                access?.listsOwnOnly === true,
              ),
            ),
          ]),
    )
    return { today }
  },
  component: ReportsPage,
})

/** The address's filters as the library reads them; what it can't place,
 * left out. */
function filtersFrom(raw: {
  form?: string
  staff?: string
  when?: string
  sort?: string
}): ReportFilters {
  return {
    form: raw.form || undefined,
    staffId: raw.staff || undefined,
    when: REPORT_WHENS.find((when) => when === raw.when),
    sort: SORTS_IN_ADDRESS.find((sort) => sort === raw.sort) ?? 'updated',
  }
}

const TRASH_PUSHED = 'reportsTrashPushed'
const trashPushedState = () => ({ [TRASH_PUSHED]: true }) as HistoryState

function ReportsPage() {
  const { business } = Route.useRouteContext()
  const loaded = Route.useLoaderData()
  const { q, seg, form, staff, when, sort } = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  const segment: Segment = seg ?? 'all'
  const inTrash = segment === 'trash'
  // The loader's today until the page has hydrated, then the phone's.
  const today = useToday(business.timezone, loaded.today)
  const filters = filtersFrom({
    form,
    staff: appliedPerson(listsEverythingOf(useAccess()), staff),
    when,
    sort,
  })
  const { openTrash, leaveTrash } = useTrashEntry()
  // New report opens over the list, as New client does over Clients: ✕ or
  // a swipe comes back to the list as it was.
  const hydrated = useHydrated()
  const [newOpen, setNewOpen] = useState(false)
  const addButton = useRef<HTMLButtonElement>(null)

  // Counted rather than paginated: a count that says twelve has to have
  // looked at all twelve. Suspense-loaded because the header reads it.
  const { data: counts } = useSuspenseQuery(rq.reportCounts(business._id))

  return (
    <>
      <PageHeader
        businessId={business._id}
        businessSlug={business.slug}
        kicker={`${counts.all}${counts.capped ? '+' : ''} ${counts.all === 1 ? 'report' : 'reports'}`}
        back={
          inTrash ? (
            <BackLink
              to="/$businessSlug/reports"
              params={{ businessSlug: business.slug }}
              // The filters kept, as the list had them.
              search={{ form, staff, when, sort }}
              replace
              onClick={leaveTrash}
            >
              Reports
            </BackLink>
          ) : undefined
        }
        title={inTrash ? 'Recently deleted' : 'Reports'}
        action={
          // Nothing to start from Recently deleted. The templates are
          // reached from Settings → Reports, and from the picker.
          !inTrash && (
            <button
              ref={addButton}
              type="button"
              aria-label="New report"
              disabled={!hydrated}
              onClick={() => setNewOpen(true)}
              className={HEADER_ADD_BUTTON}
            >
              <Plus size={20} strokeWidth={2} />
            </button>
          )
        }
      />

      <ReportsLibrary
        businessId={business._id}
        businessSlug={business.slug}
        timezone={business.timezone}
        today={today}
        segment={segment}
        query={q ?? ''}
        filters={filters}
        counts={counts}
        onSegment={(value) =>
          navigate({
            search: (prev) => ({
              ...prev,
              seg: value === 'all' ? undefined : value,
            }),
            replace: true,
            // This entry's state as it was: in Recently deleted, the mark
            // that this page opened it (`useTrashEntry`), which a bare
            // replace would drop, and "‹ Reports" would then stack a second
            // list on the first instead of going back to it.
            state: true,
          })
        }
        onQuery={(term) =>
          navigate({
            search: (prev) => ({ ...prev, q: term || undefined }),
            replace: true,
            state: true,
          })
        }
        onFilters={(next) =>
          navigate({
            search: (prev) => ({
              ...prev,
              form: next.form,
              staff: next.staffId,
              when: next.when,
              sort: next.sort === 'updated' ? undefined : next.sort,
            }),
            replace: true,
            state: true,
          })
        }
        onOpenTrash={openTrash}
        onNewReport={() => setNewOpen(true)}
      />

      <NewReportSheet
        open={newOpen}
        onClose={() => setNewOpen(false)}
        returnFocusRef={addButton}
        businessId={business._id}
        businessSlug={business.slug}
        timezone={business.timezone}
        // Nobody to write a report about yet: New report's own page has
        // New client on it.
        onAddClient={() =>
          void navigate({
            to: '/$businessSlug/reports/new',
            params: { businessSlug: business.slug },
          })
        }
      />
    </>
  )
}

/**
 * Recently deleted is a page of its own: opened, it is a new entry in the
 * history, so the phone's Back (a swipe, the browser's button) comes back
 * to the list. Its "‹ Reports" goes back the same way when this page opened
 * it, and otherwise (a link straight to it) replaces it with the list.
 */
function useTrashEntry() {
  const navigate = useNavigate({ from: Route.fullPath })
  const router = useRouter()

  // A second tap before the first has landed must not open it twice, or
  // Back would only come back to it again; nor go back twice, out of the
  // page altogether. Keyed by the history entry, and forgotten once the
  // history moves.
  const moving = useRef<string | null>(null)
  const current = useRouterState({ select: (s) => entryOf(s.location) })
  useEffect(() => {
    moving.current = null
  }, [current])

  const openTrash = useCallback(() => {
    const entry = entryOf(router.history.location)
    if (moving.current === entry) return
    moving.current = entry
    // Opened as it is, not through the list's filters: its row counts every
    // deleted report, and a page showing fewer, with nothing on it saying
    // why, would look like reports had gone missing. The list keeps its
    // filters in its own entry, which Back returns to.
    void navigate({
      search: { seg: 'trash' },
      state: trashPushedState,
    })
  }, [navigate, router])

  const leaveTrash = useCallback(
    (event: MouseEvent) => {
      const location = router.history.location
      const state = location.state as { [TRASH_PUSHED]?: unknown }
      // Opened straight from a link: the link's own navigation, to the list
      // in this entry's place.
      if (state[TRASH_PUSHED] !== true) return
      event.preventDefault()
      const entry = entryOf(location)
      if (moving.current === entry) return
      moving.current = entry
      router.history.back()
    },
    [router],
  )

  return { openTrash, leaveTrash }
}

function entryOf(location: {
  state: { __TSR_key?: string; key?: string }
  href: string
}): string {
  return location.state.__TSR_key ?? location.state.key ?? location.href
}

/**
 * A person from the address, where the library is everyone's: a narrower
 * one (a subcontractor's, the owner's My jobs) is one person's
 * already, and its filter offers no one.
 */
function appliedPerson(
  listsEverything: boolean | undefined,
  staff: string | undefined,
): string | undefined {
  return listsEverything === true && staff ? staff : undefined
}
