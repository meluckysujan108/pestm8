import { useQuery } from '@tanstack/react-query'
import { convexQuery } from '@convex-dev/react-query'
import { api } from '../../../convex/_generated/api'
import { dayKeyOf } from '../../../convex/lib/dates'
import { LoadFailed } from '#/components/primitives/EmptyState'
import { formatRecentDay } from '#/lib/format'
import { useBusinessDay } from '#/lib/useBusinessDay'
import { SettingsGroup, SettingsRow } from './ui'
import type { Id } from '../../../convex/_generated/dataModel'

/**
 * Settings → Reviews' latest asks (`reviews.recentAsks`): who each text went
 * to, when, and how often its link was tapped. Which client left a review is
 * never guessed: the owner reads this beside the business's Google reviews.
 * Nothing until a text has carried a short link.
 */
export function ReviewAsksSection({
  businessId,
  timezone,
}: {
  businessId: Id<'businesses'>
  timezone: string
}) {
  const today = useBusinessDay(timezone).key
  const query = useQuery(convexQuery(api.reviews.recentAsks, { businessId }))
  const asks = query.data

  if (asks === undefined) {
    return query.isError ? (
      <SettingsGroup title="Recent asks">
        <LoadFailed what="recent asks" onRetry={() => void query.refetch()} />
      </SettingsGroup>
    ) : null
  }
  if (asks.length === 0) return null

  const tapped = asks.filter((ask) => ask.opens > 0).length
  return (
    <SettingsGroup
      title="Recent asks"
      footer={`${tapped} of ${asks.length} tapped the link. A tap isn’t a review: read these beside your Google reviews. Link previews and taps by your own team aren’t counted.`}
    >
      {asks.map((ask) => (
        <SettingsRow
          key={ask.jobId}
          title={ask.to === '' ? 'Client' : ask.to}
          subtitle={`Asked ${formatRecentDay(dayKeyOf(ask.askedAt, timezone), today)}`}
          value={tapWords(ask.opens)}
        />
      ))}
    </SettingsGroup>
  )
}

function tapWords(opens: number): string {
  if (opens === 0) return 'Not tapped'
  return opens === 1 ? 'Tapped once' : `Tapped ${opens} times`
}
