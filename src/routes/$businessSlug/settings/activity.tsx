import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { z } from 'zod'
import { PageHeader } from '#/components/shell/PageHeader'
import { EmptyState } from '#/components/primitives/EmptyState'
import { ActivityFeed } from '#/components/settings/ActivityFeed'
import { BackLink, SettingsBody } from '#/components/settings/ui'
import { JobDetailSheet } from '#/components/schedule/JobDetailSheet'
import { useActing, useCan } from '#/lib/access'
import {
  ACTIVITY_SORTS,
  ACTIVITY_WHENS,
  activityAddress,
  activitySince,
} from '#/lib/activityView'
import type { ActivityFilters } from '#/lib/activityView'
import { todayKey } from '#/lib/format'
import {
  activityFeedStart,
  activityFirstPage,
  rq,
  searchParam,
  settleWithin,
  warm,
} from '#/lib/routeQueries'
import { useToday } from '#/lib/useToday'
import type { Access } from '#/lib/access'
import { ACTIVITY_TOPICS } from '../../../../convex/lib/jobActivityTopics'

/** How long the loader holds the navigation for its query, at most. */
const LOADER_WAIT_MS = 2000

export const Route = createFileRoute('/$businessSlug/settings/activity')({
  // In the address like every list's filters (§5): the order (newest first
  // left out), the days, what changed, whose changes, and the job open over
  // the list, as the Payments page has it. An order, days or a topic it
  // doesn't know are dropped here; a person the server cannot place matches
  // nothing.
  validateSearch: z.object({
    sort: z.enum(ACTIVITY_SORTS).optional().catch(undefined),
    when: z.enum(ACTIVITY_WHENS).optional().catch(undefined),
    what: z.enum(ACTIVITY_TOPICS).optional().catch(undefined),
    staff: z.string().optional().catch(undefined),
    jobId: z.string().optional().catch(undefined),
  }),
  // `jobActivity.feed` is business.manage only, and `access.me` is already in
  // the cache (the layout's beforeLoad warms it), so nobody warms a query the
  // server would refuse. Never waited on past LOADER_WAIT_MS: with no signal
  // a Convex query never answers, and the page has its own placeholder.
  //
  // It also says what today is, which "When" counts its days back from and
  // the day headings are named by: the server's, so a page the service
  // worker kept from yesterday still hydrates as it was rendered.
  loader: async ({ context: { queryClient, business }, location }) => {
    const today = todayKey(business.timezone)
    const access = queryClient.getQueryData<Access>(
      rq.access(business._id).queryKey,
    )
    const filters = filtersFrom({
      sort: searchParam(location, 'sort'),
      when: searchParam(location, 'when'),
      what: searchParam(location, 'what'),
      staff: searchParam(location, 'staff'),
    })
    await settleWithin(
      LOADER_WAIT_MS,
      warm(
        queryClient,
        ...(access?.caps['business.manage'] === true
          ? [
              activityFirstPage(business._id, {
                ...filters,
                since: activitySince(filters.when, today, business.timezone),
              }),
              activityFeedStart(business._id),
              // The filter's names, and the name a narrowed list says.
              rq.roster(business._id),
            ]
          : []),
      ),
    )
    return { today }
  },
  component: ActivityPage,
})

/** The address's filters as the page reads them; what it can't place, left
 * out. A person of "all", as the filter sheet calls everyone, is
 * everybody's. */
function filtersFrom(raw: {
  sort?: string
  when?: string
  what?: string
  staff?: string
}): ActivityFilters {
  return {
    sort: raw.sort === 'oldest' ? 'oldest' : 'newest',
    when: ACTIVITY_WHENS.find((when) => when === raw.when),
    topic: ACTIVITY_TOPICS.find((topic) => topic === raw.what),
    staffId: raw.staff === 'all' || raw.staff === '' ? undefined : raw.staff,
  }
}

/**
 * Settings → Activity: who changed which job, and how, across the whole
 * business (convex/jobActivity.ts `feed`). The owner's, like the Recycle
 * bin: an owner working inside someone else's account sees "Owners only"
 * until they switch back.
 */
function ActivityPage() {
  const { business, membership } = Route.useRouteContext()
  const loaded = Route.useLoaderData()
  const { sort, when, what, staff, jobId } = Route.useSearch()
  // The loader's today until the page has hydrated, then the phone's.
  const today = useToday(business.timezone, loaded.today)
  const navigate = useNavigate({ from: Route.fullPath })
  const canManageBusiness = useCan('business.manage')
  const canDispatch = useCan('jobs.dispatch')
  const canManageClients = useCan('clients.manage')
  const { isSwitched } = useActing()

  return (
    <>
      <PageHeader
        businessId={business._id}
        businessSlug={business.slug}
        title="Activity"
        back={
          <BackLink
            to="/$businessSlug/settings"
            params={{ businessSlug: business.slug }}
          >
            Settings
          </BackLink>
        }
      />

      <SettingsBody>
        {canManageBusiness ? (
          <ActivityFeed
            businessId={business._id}
            businessSlug={business.slug}
            timezone={business.timezone}
            viewerId={membership._id}
            today={today}
            filters={filtersFrom({ sort, when, what, staff })}
            onFilters={(next) =>
              navigate({
                search: (prev) => ({ ...prev, ...activityAddress(next) }),
                replace: true,
              })
            }
          />
        ) : (
          <EmptyState
            title="Owners only"
            body={
              isSwitched
                ? 'Only the business owner can see who changed which job. Switch back to your own account to see it.'
                : 'Only the business owner can see who changed which job.'
            }
          />
        )}
      </SettingsBody>

      {canManageBusiness && (
        <JobDetailSheet
          businessId={business._id}
          businessSlug={business.slug}
          timezone={business.timezone}
          jobId={jobId ?? null}
          canReassign={canDispatch}
          canDelete={canManageClients}
          // Each line is a change to the job, so it opens where its changes
          // are listed.
          opensOn="history"
          onClose={() =>
            navigate({
              search: (prev) => ({ ...prev, jobId: undefined }),
              replace: true,
              resetScroll: false,
            })
          }
        />
      )}
    </>
  )
}
