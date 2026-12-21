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
import {
  LINK_BUTTON_COMPACT,
  SECONDARY_BUTTON_COMPACT,
} from '#/components/primitives/buttons'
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
 *
 * Where the link opens the "How did we go?" page, what the client said
 * there follows: their stars, their words, whether they want a call or a
 * return visit, and Mark sorted once someone has followed it up.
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

  const convexSorted = useConvexMutation(api.reviews.markSorted)
  const sorted = useMutation({
    mutationFn: (value: boolean) =>
      convexSorted({ businessId, jobId, sorted: value }),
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

  // What the client said on the "How did we go?" page.
  const feedbackLines = (feedback: Feedback | null) =>
    feedback === null ? null : (
      <FeedbackLines
        feedback={feedback}
        day={formatRecentDay(dayKeyOf(feedback.ratedAt, timezone), today)}
        sortedDay={
          feedback.sortedAt === null
            ? null
            : formatRecentDay(dayKeyOf(feedback.sortedAt, timezone), today)
        }
        pending={sorted.isPending}
        failed={sorted.isError}
        hydrated={hydrated}
        onSorted={(value) => sorted.mutate(value)}
      />
    )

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
          {feedbackLines(data.feedback)}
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
          {feedbackLines(data.feedback)}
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
          {feedbackLines(data.feedback)}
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

type Feedback = {
  rating: number
  ratedAt: number
  words: string | null
  wantsCall: boolean
  wantsVisit: boolean
  sorry: boolean
  googleAt: number | null
  sortedAt: number | null
  canSort: boolean
}

/**
 * A rating from the "How did we go?" page: its stars, amber while one that
 * gets the sorry page waits to be followed up; the client's words; whether
 * they want a call or say the pests are back; whether they went on to
 * Google; and Mark sorted, for whoever may change the job.
 */
function FeedbackLines({
  feedback,
  day,
  sortedDay,
  pending,
  failed,
  hydrated,
  onSorted,
}: {
  feedback: Feedback
  day: string
  sortedDay: string | null
  pending: boolean
  failed: boolean
  hydrated: boolean
  onSorted: (sorted: boolean) => void
}) {
  const waiting = feedback.sorry && feedback.sortedAt === null
  const wants = [
    feedback.wantsCall ? 'Wants a call' : null,
    feedback.wantsVisit ? 'Says the pests are back' : null,
  ].filter((line): line is string => line !== null)
  return (
    <div className="mt-3 border-t border-hairline pt-3">
      <p
        className={`flex items-center gap-1.5 text-body font-semibold ${waiting ? 'text-amber-ink' : 'text-ink'}`}
      >
        <span
          aria-hidden
          className="flex shrink-0 items-center gap-0.5 text-amber"
        >
          {[1, 2, 3, 4, 5].map((n) => (
            <Star
              key={n}
              size={14}
              strokeWidth={2}
              fill={n <= feedback.rating ? 'currentColor' : 'none'}
            />
          ))}
        </span>
        Rated {feedback.rating} of 5 · {day}
      </p>
      {feedback.words !== null && (
        <p className="mt-1 text-body break-words text-ink-2">
          “{feedback.words}”
        </p>
      )}
      {wants.length > 0 && (
        <p className="mt-1 text-caption text-amber-ink">{wants.join(' · ')}</p>
      )}
      {feedback.googleAt !== null && (
        <p className="mt-1 text-caption text-muted">Went on to Google</p>
      )}
      {feedback.sortedAt !== null && sortedDay !== null ? (
        <p className="mt-1 flex flex-wrap items-center gap-x-2 text-caption text-muted">
          Marked sorted {sortedDay}
          {feedback.canSort && (
            <button
              type="button"
              disabled={!hydrated || pending}
              onClick={() => onSorted(false)}
              className="tap-target relative font-semibold text-blue disabled:opacity-50"
            >
              Undo
            </button>
          )}
        </p>
      ) : (
        feedback.sorry &&
        feedback.canSort && (
          <button
            type="button"
            disabled={!hydrated || pending}
            onClick={() => onSorted(true)}
            className={`${SECONDARY_BUTTON_COMPACT} mt-3 w-full`}
          >
            {pending ? 'Marking…' : 'Mark sorted'}
          </button>
        )
      )}
      {failed && (
        <p role="alert" className="mt-1 text-caption text-amber-ink">
          Could not save that. Check your signal and try again.
        </p>
      )}
    </div>
  )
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
