import { useMutation, useQuery } from '@tanstack/react-query'
import { convexQuery, useConvexMutation } from '@convex-dev/react-query'
import { api } from '../../../convex/_generated/api'
import { dayKeyOf } from '../../../convex/lib/dates'
import { ReportSwitchRow } from '#/components/settings/ReportSwitchRow'
import { useCan } from '#/lib/access'
import { formatRecentDay } from '#/lib/format'
import { useBusinessDay } from '#/lib/useBusinessDay'
import { useHydrated } from '#/lib/useHydrated'
import type { Id } from '../../../convex/_generated/dataModel'

/**
 * Whether a client may be texted asking for a Google review, on their
 * sheet's Details tab (`reviews.setReviewTexts`). A client who replies STOP
 * is switched off here by whoever got the reply, which anyone who can see
 * them may do; switching back on is for whoever manages clients, as it
 * undoes what the client asked for.
 *
 * Only where the business offers review texts (`reviews.offered`), or the
 * client has already said no: a business that never asks shows nothing.
 * The STOP is the client record's, not the number's: someone who is also
 * another client's contact is switched off on each.
 */
export function ClientReviewTexts({
  businessId,
  clientId,
  timezone,
  offAt,
  askedAt,
}: {
  businessId: Id<'businesses'>
  clientId: Id<'clients'>
  timezone: string
  /** When they asked for no more; absent while texts are allowed. */
  offAt: number | undefined
  /** When a review text to them was last opened. */
  askedAt: number | undefined
}) {
  const hydrated = useHydrated()
  const canManage = useCan('clients.manage')
  const offered = useQuery(
    convexQuery(api.reviews.offered, { businessId }),
  ).data
  const convexSet = useConvexMutation(api.reviews.setReviewTexts)
  const set = useMutation({
    mutationFn: (wanted: boolean) =>
      convexSet({ businessId, clientId, wanted }),
  })

  const today = useBusinessDay(timezone).key
  const day = (at: number) => formatRecentDay(dayKeyOf(at, timezone), today)
  const wanted = offAt === undefined
  const description = wanted
    ? askedAt !== undefined
      ? `Last asked ${day(askedAt)}. Turn off if they reply STOP.`
      : 'Turn off if they reply STOP.'
    : canManage
      ? `Off since ${day(offAt)}.`
      : `Off since ${day(offAt)}. Only someone who manages clients can turn them back on.`

  if (offered !== true && wanted) return null

  return (
    <section className="mt-6">
      <h3 className="section-label mb-2">Google review</h3>
      <div className="overflow-hidden rounded-2xl border border-hairline bg-surface shadow-elevation">
        <ReportSwitchRow
          title="Review texts"
          description={description}
          checked={wanted}
          disabled={!hydrated || set.isPending || (!wanted && !canManage)}
          failed={set.isError}
          onCheckedChange={(next) => set.mutate(next)}
        />
      </div>
    </section>
  )
}
