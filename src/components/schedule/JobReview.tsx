import { useEffect } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { convexQuery, useConvexMutation } from '@convex-dev/react-query'
import { Link } from '@tanstack/react-router'
import { Star, TriangleAlert } from 'lucide-react'
import { api } from '../../../convex/_generated/api'
import { dayKeyOf } from '../../../convex/lib/dates'
import { REVIEW_WARN_MS, smsHref } from '../../../convex/lib/reviews'
import { FormAlert } from '#/components/forms/FormAlert'
import { LoadFailed } from '#/components/primitives/EmptyState'
import { HoldButton } from '#/components/primitives/HoldButton'
import { LINK_BUTTON_COMPACT } from '#/components/primitives/buttons'
import { formatRecentDay } from '#/lib/format'
import { useBusinessDay } from '#/lib/useBusinessDay'
import { useHydrated } from '#/lib/useHydrated'
import type { ReviewWarnWithin } from '../../../convex/lib/reviews'
import type { ErrorCopy } from '#/components/forms/describeError'
import type { ReactNode } from 'react'
import type { Id } from '../../../convex/_generated/dataModel'

/** The ask was refused after Messages had already opened, in words. */
const ASK_ERROR_COPY: ErrorCopy = {
  REVIEW_TEXTS_OFF:
    'Don’t send it: this client asked for no review texts. Close Messages without sending.',
  JOB_NOT_DONE:
    'Messages opened, but this job isn’t done yet, so the ask wasn’t noted. Mark it completed first.',
  default:
    'Messages opened, but PestM8 could not note the ask in this job’s History. The text itself is unaffected — send it as usual.',
}

/** How often the business asks, after "Already asked today — ". */
const WARN_WORDS: Record<ReviewWarnWithin, string> = {
  threeMonths: 'once every three months is plenty',
  sixMonths: 'once every six months is plenty',
  oneYear: 'once a year is plenty',
  never: '',
}

/**
 * A job's Google review section, on its sheet's Visit tab after Payment,
 * once the job is done (`reviews.forJob`): who the text goes to, when the
 * client was last asked, and "Ask for a review", a hold that opens Messages
 * with the text written and addressed, and notes the ask in the job's
 * History (`reviews.recordAsk`). Nothing at all for someone who can't ask
 * and has nothing to set up.
 *
 * The text carries the job's short link, made as the section opens
 * (`reviews.prepareLink`), and the section says how often the client has
 * tapped it. Until the link is back, or with no signal, the text carries the
 * Google link itself, uncounted.
 */
export function JobReviewSection({
  businessId,
  businessSlug,
  jobId,
  timezone,
}: {
  businessId: Id<'businesses'>
  businessSlug: string
  jobId: Id<'jobs'>
  timezone: string
}) {
  const hydrated = useHydrated()
  const today = useBusinessDay(timezone).key
  const query = useQuery(convexQuery(api.reviews.forJob, { businessId, jobId }))
  const convexRecord = useConvexMutation(api.reviews.recordAsk)
  const record = useMutation({
    mutationFn: (code: string | null) =>
      convexRecord({ businessId, jobId, code: code ?? undefined }),
  })

  const data = query.data
  const needsLink = data?.kind === 'ready' && data.needsLink
  const convexPrepare = useConvexMutation(api.reviews.prepareLink)
  useEffect(() => {
    // Quietly: without one, the text carries the Google link instead.
    if (needsLink) void convexPrepare({ businessId, jobId }).catch(() => {})
  }, [needsLink, convexPrepare, businessId, jobId])

  if (data === undefined) {
    return query.isError ? (
      <ReviewCard>
        <LoadFailed
          what="the review text"
          onRetry={() => void query.refetch()}
        />
      </ReviewCard>
    ) : null
  }
  if (data === null) return null

  // Warned within the business's choice (Settings → Reviews); never a
  // block, and with "Never" only when they were last asked.
  const askedLine = (askedAt: number | null, warnWithin: ReviewWarnWithin) => {
    if (askedAt === null) return null
    const day = formatRecentDay(dayKeyOf(askedAt, timezone), today)
    const warnMs = REVIEW_WARN_MS[warnWithin]
    return warnMs !== null && Date.now() - askedAt < warnMs ? (
      <p className="mt-2 flex items-start gap-1.5 text-caption text-amber-ink">
        <TriangleAlert
          aria-hidden
          size={14}
          strokeWidth={2}
          className="mt-0.5 shrink-0"
        />
        Already asked {day} — {WARN_WORDS[warnWithin]}.
      </p>
    ) : (
      <p className="mt-2 text-caption text-muted">Last asked {day}</p>
    )
  }

  // Taps on this job's link: a tap, never a review.
  const opensLine = (opens: { count: number; lastAt: number | null }) => {
    if (opens.count === 0 || opens.lastAt === null) {
      return <p className="mt-1 text-caption text-muted">Link not tapped yet</p>
    }
    const day = formatRecentDay(dayKeyOf(opens.lastAt, timezone), today)
    return (
      <p className="mt-1 text-caption text-muted">
        {opens.count === 1
          ? `Link tapped once · ${day}`
          : `Link tapped ${opens.count} times · last ${day}`}
      </p>
    )
  }

  switch (data.kind) {
    case 'notSetUp':
      if (!data.canSetUp) return null
      return (
        <ReviewCard>
          <p className="text-body text-ink-2">
            Text clients a link to your Google reviews once a job is done.
          </p>
          <Link
            to="/$businessSlug/settings/reviews"
            params={{ businessSlug }}
            className={`${LINK_BUTTON_COMPACT} mt-3 flex w-full items-center justify-center`}
          >
            Set up review texts
          </Link>
        </ReviewCard>
      )

    case 'textsOff':
      return (
        <ReviewCard>
          <p className="text-body text-ink-2">
            {data.clientName} asked for no review texts.
          </p>
          <p className="mt-1 text-caption text-muted">
            {data.canAllow
              ? 'To text them again, turn review texts back on in their client sheet’s Details.'
              : 'Only someone who manages clients can turn them back on.'}
          </p>
        </ReviewCard>
      )

    case 'noMobile':
      return (
        <ReviewCard>
          <p className="text-body text-ink-2">
            {data.hasPhone
              ? `${data.name}’s number can’t take a text.`
              : `No number for ${data.name}.`}
          </p>
          <p className="mt-1 text-caption text-muted">
            Add a mobile number to text them a review link.
          </p>
          {askedLine(data.askedAt, data.warnWithin)}
        </ReviewCard>
      )

    case 'ready': {
      const again = data.askedAt !== null
      const label = again ? 'Ask again' : 'Ask for a review'
      return (
        <ReviewCard>
          <p className="text-body text-ink-2">
            Text {data.to.name} a link to leave an honest Google review.
          </p>
          <p className="mt-0.5 text-caption text-ink-2 tabular-nums">
            {data.to.phone}
          </p>
          {askedLine(data.askedAt, data.warnWithin)}
          {data.opens !== null && opensLine(data.opens)}
          {data.canAsk ? (
            <HoldButton
              ariaLabel={`${label}: text ${data.to.name}`}
              onComplete={() => {
                // Messages first, in the lift itself: a browser opens another
                // app only from inside the gesture. The note follows.
                window.location.href = smsHref(data.to.phone, data.body)
                record.mutate(data.code)
              }}
              hint={<HoldWords>Hold to open Messages</HoldWords>}
              className={`${LINK_BUTTON_COMPACT} mt-3 flex w-full items-center justify-center ${hydrated ? '' : 'opacity-50'}`}
            >
              <HoldWords>{label}</HoldWords>
            </HoldButton>
          ) : (
            <p className="mt-2 text-caption text-muted">
              Whoever is on this job can ask.
            </p>
          )}
          {record.isError && (
            <FormAlert
              className="mt-2"
              error={record.error}
              copy={ASK_ERROR_COPY}
            />
          )}
        </ReviewCard>
      )
    }
  }
}

function HoldWords({ children }: { children: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <Star aria-hidden size={16} strokeWidth={2} />
      {children}
    </span>
  )
}

function ReviewCard({ children }: { children: ReactNode }) {
  return (
    <section className="mt-6">
      <h3 className="section-label mb-2">Google review</h3>
      <div className="overflow-hidden rounded-2xl border border-hairline bg-surface p-3.5 shadow-elevation">
        {children}
      </div>
    </section>
  )
}
