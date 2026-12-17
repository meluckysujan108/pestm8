import { createFileRoute } from '@tanstack/react-router'
import { PageHeader } from '#/components/shell/PageHeader'
import { LeaveSettings } from '#/components/settings/LeaveSettings'
import { BackLink, SettingsBody } from '#/components/settings/ui'
import { useCan } from '#/lib/access'
import { todayKey } from '#/lib/format'
import { useToday } from '#/lib/useToday'

export const Route = createFileRoute('/$businessSlug/settings/leave')({
  component: LeavePage,
})

/** Settings → Leave, or My leave (`LeaveSettings`). */
function LeavePage() {
  const { business } = Route.useRouteContext()
  const manager = useCan('business.manage')
  const today = useToday(business.timezone, todayKey(business.timezone))
  return (
    <>
      <PageHeader
        businessId={business._id}
        businessSlug={business.slug}
        title={manager ? 'Leave' : 'My leave'}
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
        <LeaveSettings businessId={business._id} today={today} />
      </SettingsBody>
    </>
  )
}
