import { createFileRoute } from '@tanstack/react-router'
import { PageHeader } from '#/components/shell/PageHeader'
import { BackLink, SettingsBody } from '#/components/settings/ui'
import { PhoneContactsSection } from '#/components/phoneContacts/PhoneContactsPage'
import { rq, settleWithin, warm } from '#/lib/routeQueries'
import type { Access } from '#/lib/access'

/** How long the loader holds the navigation for its query, at most. */
const LOADER_WAIT_MS = 2000

export const Route = createFileRoute('/$businessSlug/settings/phone-contacts')({
  // Warmed, never waited on past LOADER_WAIT_MS: with no signal a Convex
  // query never answers, and the page has its own placeholder for it.
  // The owner's alone: anyone else sees "Owners only" without asking.
  loader: ({ context: { queryClient, business } }) => {
    const access = queryClient.getQueryData<Access>(
      rq.access(business._id).queryKey,
    )
    if (access?.caps['business.manage'] !== true) return
    return settleWithin(
      LOADER_WAIT_MS,
      warm(queryClient, rq.phoneContacts(business._id)),
    )
  },
  component: PhoneContactsSettingsPage,
})

/**
 * Settings → Phone contacts: the business's clients on the owner's own
 * iPhone, iPad or Mac (docs/phone-contacts.md).
 */
function PhoneContactsSettingsPage() {
  const { business } = Route.useRouteContext()
  const { businessSlug } = Route.useParams()

  return (
    <>
      <PageHeader
        businessId={business._id}
        businessSlug={business.slug}
        title="Phone contacts"
        back={
          <BackLink to="/$businessSlug/settings" params={{ businessSlug }}>
            Settings
          </BackLink>
        }
      />
      <SettingsBody>
        <PhoneContactsSection business={business} />
      </SettingsBody>
    </>
  )
}
