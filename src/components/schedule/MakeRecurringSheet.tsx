import { useId, useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { useConvexMutation } from '@convex-dev/react-query'
import { api } from '../../../convex/_generated/api'
import { dayKeyOf } from '../../../convex/lib/dates'
import { joinJobTypes, splitJobTypes } from '../../../convex/lib/jobTypes'
import {
  missedOccurrence,
  occurrencesFrom,
} from '../../../convex/lib/recurrence'
import { Sheet, SheetLock } from '#/components/primitives/Sheet'
import { Segmented } from '#/components/primitives/Segmented'
import {
  DEFAULT_INTERVAL,
  RecurrenceFields,
  intervalFromDraft,
} from './RecurrenceFields'
import { JobTypePicker } from './JobTypePicker'
import type { IntervalDraft } from './RecurrenceFields'
import type { Interval } from '../../../convex/lib/recurrence'
import type { Id } from '../../../convex/_generated/dataModel'
import { PRIMARY_BUTTON } from '#/components/primitives/buttons'
import { FormAlert } from '#/components/forms/FormAlert'
import { FIELD } from '#/components/forms/FormField'
import { formatJobDate } from '#/lib/format'
import { useJobTypes } from '#/lib/useJobTypes'

const DAY_MS = 24 * 60 * 60 * 1000

/**
 * Turning an existing job into a Recurring Job.
 *
 * The job in hand becomes the series' first visit and keeps its own id, notes,
 * photos, reports and job number — `convertJobToRecurring` patches it onto the
 * new series rather than replacing it. Everything after it is projected by the
 * engine as a `recurring` visit, which is why the copy below talks about
 * "future visits" rather than about this one changing.
 *
 * What those visits are for is asked too, starting on this job's own
 * services: a termite barrier done is followed by a yearly warranty
 * inspection, not by another barrier (Terence, Dec 2026). And a job made
 * recurring late — the barrier was 13 months ago — has already missed its
 * first repeat, which the engine never books after the fact: the sheet says
 * so, and offers to add it to book.
 */
export function MakeRecurringSheet({
  open,
  onClose,
  businessId,
  timezone,
  job,
}: {
  open: boolean
  onClose: () => void
  businessId: Id<'businesses'>
  timezone: string
  job: {
    _id: Id<'jobs'>
    jobType: string
    /** Cents. */
    price: number
    pricesHidden?: boolean
    scheduledAt: number
  }
}) {
  const ids = useId()
  const [interval, setInterval] = useState<IntervalDraft>(DEFAULT_INTERVAL)
  const ownTypes = splitJobTypes(job.jobType)
  const [repeatTypes, setRepeatTypes] = useState<Array<string>>(ownTypes)
  const [repeatPrice, setRepeatPrice] = useState('')
  const [missedChoice, setMissedChoice] = useState<'add' | 'skip'>('add')
  // Held for the sheet's life, so the dates below don't move while it's open.
  const [now] = useState(() => Date.now())
  const jobTypes = useJobTypes(businessId).entries
  const convert = useConvexMutation(api.recurrences.convertJobToRecurring)

  const parsed = intervalFromDraft(interval)
  // Another service than this job's (none chosen is this job's own).
  const repeatJobType = joinJobTypes(repeatTypes)
  const differs = repeatJobType !== '' && repeatJobType !== job.jobType
  const repeatName = differs ? repeatJobType : job.jobType
  const plan = parsed && repeatPlan(job.scheduledAt, parsed, timezone, now)
  const today = dayKeyOf(now, timezone)
  const on = (at: number) => formatJobDate(dayKeyOf(at, timezone), today)

  const save = useMutation({
    mutationFn: (args: Interval) =>
      convert({
        businessId,
        jobId: job._id,
        intervalCount: args.count,
        intervalUnit: args.unit,
        // Only what differs from the job, so a plain "Make recurring" sends
        // what it always sent.
        ...(differs && { jobType: repeatJobType }),
        ...(differs &&
          !job.pricesHidden &&
          repeatPrice.trim() !== '' && {
            price: Math.round(Number(repeatPrice) * 100),
          }),
        ...(plan?.missed !== undefined &&
          missedChoice === 'add' && { addMissed: true }),
      }),
    onSuccess: onClose,
  })

  const changed =
    JSON.stringify(interval) !== JSON.stringify(DEFAULT_INTERVAL) ||
    repeatTypes.join() !== ownTypes.join() ||
    repeatPrice.trim() !== ''

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Make recurring"
      description="This job becomes the first visit. Future visits are booked automatically."
    >
      {/* Anything changed asks before a close throws it away. */}
      <SheetLock changed={changed} whileUnchanged={false} />
      <form
        className="px-4 pb-4 pt-1"
        onSubmit={(e) => {
          e.preventDefault()
          if (parsed) save.mutate(parsed)
        }}
      >
        <RecurrenceFields
          value={interval}
          onChange={setInterval}
          disabled={save.isPending}
          idPrefix="make-recurring"
        />

        <label className="mt-4 flex flex-col gap-1.5">
          <span className="section-label">Repeat visits are for</span>
          <JobTypePicker
            jobTypes={jobTypes}
            value={repeatTypes}
            onChange={setRepeatTypes}
            label="Repeat visits are for"
            description="Tick every service on the visits after this one."
          />
        </label>
        <p className="mt-1.5 text-caption text-muted">
          {differs
            ? `This job stays ${job.jobType}.`
            : 'The same as this job. Choose another service if the follow-ups are different, such as a warranty inspection.'}
        </p>

        {differs && !job.pricesHidden && (
          <label className="mt-4 flex flex-col gap-1.5">
            <span className="section-label">Each repeat visit (AUD)</span>
            <input
              type="number"
              min="0"
              step="0.01"
              inputMode="decimal"
              value={repeatPrice}
              onChange={(e) => setRepeatPrice(e.target.value)}
              disabled={save.isPending}
              // Blank costs what this job did; 0 is free, as a warranty
              // inspection often is.
              placeholder={`${(job.price / 100).toFixed(2)} (same as this job)`}
              className={`${FIELD} w-full`}
            />
          </label>
        )}

        {plan &&
          (plan.missed !== undefined ? (
            <div className="mt-4 rounded-xl border border-amber-line bg-amber-bg px-3.5 py-3">
              <p id={`${ids}-missed`} className="text-body text-amber-ink">
                <span className="font-semibold">
                  The first {repeatName} was due {on(plan.missed)}.
                </span>{' '}
                Add it to book, or start from {on(plan.next)}?
              </p>
              <div className="mt-2.5">
                <Segmented
                  kind="choice"
                  labelledBy={`${ids}-missed`}
                  value={missedChoice}
                  onChange={setMissedChoice}
                  disabled={save.isPending}
                  options={[
                    { value: 'add', label: 'Add it to book' },
                    { value: 'skip', label: 'Skip it' },
                  ]}
                />
              </div>
            </div>
          ) : (
            <p className="mt-4 text-caption text-ink-2">
              Next: <span className="font-semibold">{repeatName}</span> on{' '}
              {on(plan.next)}.
            </p>
          ))}

        {save.isError && (
          <FormAlert className="mt-3">
            Could not make this job recurring.
          </FormAlert>
        )}

        <button
          type="submit"
          disabled={parsed === null || save.isPending}
          className={`${PRIMARY_BUTTON} mt-4 w-full`}
        >
          {save.isPending ? 'Setting up…' : 'Make recurring'}
        </button>
      </form>
    </Sheet>
  )
}

/**
 * When the repeats of a job made recurring now fall: the one already missed,
 * if any (`missedOccurrence`, as the server adds it), and the first the
 * engine will book — after the job, from a day ago on.
 */
function repeatPlan(
  anchorDate: number,
  interval: Interval,
  timezone: string,
  now: number,
): { missed?: number; next: number } | null {
  const series = { anchorDate, ...interval }
  const next = occurrencesFrom(anchorDate, interval, {
    timezone,
    from: Math.max(anchorDate + 1, now - DAY_MS),
    until: Number.MAX_SAFE_INTEGER,
    limit: 1,
  }).at(0)
  if (next === undefined) return null
  const missed = missedOccurrence(series, timezone, now)
  return missed === null ? { next } : { missed, next }
}
