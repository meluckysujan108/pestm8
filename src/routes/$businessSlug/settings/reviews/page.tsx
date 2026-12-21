import { createFileRoute } from '@tanstack/react-router'
import { PageHeader } from '#/components/shell/PageHeader'
import { EmptyState } from '#/components/primitives/EmptyState'
import { ReviewPageSection } from '#/components/settings/ReviewPageSection'
import { BackLink, SettingsBody } from '#/components/settings/ui'
import { useActing, useCan } from '#/lib/access'
import { rq, settleWithin, warm } from '#/lib/routeQueries'
import type { Access } from '#/lib/access'

/** How long the loader holds the navigation for its query, at most. */
const LOADER_WAIT_MS = 2000

export const Route = createFileRoute('/$businessSlug/settings/reviews/page')({
  // The same query as Settings → Reviews, owner only, so it is usually in
  // the cache already. Never waited on past LOADER_WAIT_MS.
  loader: ({ context: { queryClient, business } }) => {
    const access = queryClient.getQueryData<Access>(
      rq.access(business._id).queryKey,
    )
    return settleWithin(
      LOADER_WAIT_MS,
      warm(
        queryClient,
        ...(access?.caps['business.manage'] === true
          ? [rq.reviewSettings(business._id)]
          : []),
      ),
    )
  },
  component: ReviewPagePage,
})

/**
 * Settings → Reviews → Feedback page: the "How did we go?" page a review
 * text's link opens — its words, colours and look, which ratings get the
 * thank-you page or the sorry page and see the Google button, and which
 * ratings are emailed (convex/lib/reviewPage.ts).
 */
function ReviewPagePage() {
  const { business } = Route.useRouteContext()
  const canManageBusiness = useCan('business.manage')
  const { isSwitched } = useActing()

  return (
    <>
      <PageHeader
        businessId={business._id}
        businessSlug={business.slug}
        title="Feedback page"
        back={
          <BackLink
            to="/$businessSlug/settings/reviews"
            params={{ businessSlug: business.slug }}
          >
            Reviews
          </BackLink>
        }
      />

      <SettingsBody>
        {canManageBusiness ? (
          <ReviewPageSection businessId={business._id} />
        ) : (
          <EmptyState
            title="Owners only"
            body={
              isSwitched
                ? 'Only the business owner can change the feedback page. Switch back to your own account to change it.'
                : 'Only the business owner can change the feedback page.'
            }
          />
        )}
      </SettingsBody>
    </>
  )
}
