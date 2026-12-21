import { useQuery } from '@tanstack/react-query'
import { convexQuery } from '@convex-dev/react-query'
import { api } from '../../../convex/_generated/api'
import { dayKeyOf } from '../../../convex/lib/dates'
import { LoadFailed } from '#/components/primitives/EmptyState'
import { formatRecentDay } from '#/lib/format'
import { useBusinessDay } from '#/lib/useBusinessDay'
import { SettingsGroup, SettingsRow } from './ui'
import type { Id } from '../../../convex/_generated/dataModel'

type Ask = {
  opens: number
  rating: number | null
  sorry: boolean
  sorted: boolean
  googleAt: number | null
}

/**
 * Settings → Reviews' latest asks (`reviews.recentAsks`): who each text went
 * to, when, and what came of it — the stars they gave on the "How did we
 * go?" page and whether they went on to Google, or how often the link was
 * tapped. Which client left a Google review is never guessed: the owner
 * reads this beside the business's Google reviews. Nothing until a text has
 * carried a short link.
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
  const data = query.data

  if (data === undefined) {
    return query.isError ? (
      <SettingsGroup title="Recent asks">
        <LoadFailed what="recent asks" onRetry={() => void query.refetch()} />
      </SettingsGroup>
    ) : null
  }
  const { asks } = data
  if (asks.length === 0) return null

  return (
    <SettingsGroup title="Recent asks" footer={footerWords(asks)}>
      {asks.map((ask) => (
        <SettingsRow
          key={ask.jobId}
          title={ask.to === '' ? 'Client' : ask.to}
          subtitle={`Asked ${formatRecentDay(dayKeyOf(ask.askedAt, timezone), today)}`}
          value={askWords(ask)}
        />
      ))}
    </SettingsGroup>
  )
}

/** What came of one ask, in the row's value. */
export function askWords(ask: Ask): string {
  if (ask.rating !== null) {
    const stars = `${ask.rating} of 5`
    if (ask.sorry && !ask.sorted) return `${stars} · needs a reply`
    return ask.googleAt !== null ? `${stars} · Google` : stars
  }
  if (ask.opens === 0) return 'Not tapped'
  return ask.opens === 1 ? 'Tapped once' : `Tapped ${ask.opens} times`
}

/** The list summed up, under it. */
export function footerWords(asks: Array<Ask>): string {
  const rated = asks.filter((ask) => ask.rating !== null)
  const tapped = asks.filter((ask) => ask.opens > 0).length
  const after =
    'A tap isn’t a review: read these beside your Google reviews. Link previews and taps by your own team aren’t counted.'
  if (rated.length === 0) {
    return `${tapped} of ${asks.length} tapped the link. ${after}`
  }
  const sum = rated.reduce((total, ask) => total + (ask.rating ?? 0), 0)
  const average = (Math.round((sum / rated.length) * 10) / 10).toFixed(1)
  const google = rated.filter((ask) => ask.googleAt !== null).length
  return `Average ${average} from ${rated.length} ${rated.length === 1 ? 'rating' : 'ratings'}. ${google} went on to Google. ${after}`
}
