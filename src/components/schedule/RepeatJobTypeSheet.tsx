import { useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { useConvexMutation } from '@convex-dev/react-query'
import { api } from '../../../convex/_generated/api'
import { joinJobTypes, splitJobTypes } from '../../../convex/lib/jobTypes'
import { Sheet, SheetLock } from '#/components/primitives/Sheet'
import { PRIMARY_BUTTON } from '#/components/primitives/buttons'
import { FormAlert } from '#/components/forms/FormAlert'
import { describeError } from '#/components/forms/describeError'
import { JobTypePicker } from './JobTypePicker'
import { useJobTypes } from '#/lib/useJobTypes'
import type { ErrorCopy } from '#/components/forms/describeError'
import type { Id } from '../../../convex/_generated/dataModel'

/** Changing a Recurring Job's service, refused — in words. */
const ERROR_COPY: ErrorCopy = {
  NO_ACCESS:
    'Could not change it: this Recurring Job isn’t yours to change. Ask whoever leads it, or the business owner.',
  NOT_RECURRING:
    'Could not change it: this Recurring Job has been stopped since you opened it.',
  NOT_FOUND:
    'Could not change it: this Recurring Job has been deleted since you opened it.',
}

/**
 * What a running Recurring Job's visits are for, changed from one of its
 * visits: a series set up as "Termite Barrier" that is really its yearly
 * warranty inspection (`recurrences.setJobType`). The series books the new
 * service from here, and so does every visit of it nobody has acted on yet.
 * A visit already booked, done or invoiced keeps its own: the sheet says so
 * before Save, rather than leave the person to find a visit unchanged.
 */
export function RepeatJobTypeSheet({
  open,
  onClose,
  businessId,
  recurrenceId,
  jobType,
}: {
  open: boolean
  onClose: () => void
  businessId: Id<'businesses'>
  recurrenceId: Id<'recurrences'>
  /** What its visits are for now. */
  jobType: string
}) {
  const opened = splitJobTypes(jobType)
  const [types, setTypes] = useState<Array<string>>(opened)
  const jobTypes = useJobTypes(businessId).entries
  const setJobType = useConvexMutation(api.recurrences.setJobType)
  const chosen = joinJobTypes(types)

  const save = useMutation({
    mutationFn: () => setJobType({ businessId, recurrenceId, jobType: chosen }),
    onSuccess: onClose,
  })

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Repeat visits are for"
      description="Changes this Recurring Job and its visits not booked yet."
    >
      <SheetLock
        changed={types.join() !== opened.join()}
        whileUnchanged={false}
      />
      <form
        className="px-4 pb-4 pt-1"
        onSubmit={(e) => {
          e.preventDefault()
          if (chosen !== '') save.mutate()
        }}
      >
        <label className="flex flex-col gap-1.5">
          <span className="section-label">Service</span>
          <JobTypePicker
            jobTypes={jobTypes}
            value={types}
            onChange={setTypes}
            label="Service"
            description="Tick every service on this Recurring Job’s visits."
          />
        </label>
        <p className="mt-1.5 text-caption text-muted">
          Visits already booked, done or invoiced keep their service. Change one
          of those on its own job.
        </p>

        {save.isError && (
          <FormAlert className="mt-3">
            {describeError(save.error, ERROR_COPY)}
          </FormAlert>
        )}

        <button
          type="submit"
          disabled={chosen === '' || chosen === jobType || save.isPending}
          className={`${PRIMARY_BUTTON} mt-4 w-full`}
        >
          {save.isPending ? 'Saving…' : 'Save'}
        </button>
      </form>
    </Sheet>
  )
}
