import { useId, useRef, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { convexQuery, useConvexMutation } from '@convex-dev/react-query'
import { Plus } from 'lucide-react'
import { Sheet, SheetLock } from '#/components/primitives/Sheet'
import { LoadFailed } from '#/components/primitives/EmptyState'
import { Segmented } from '#/components/primitives/Segmented'
import {
  LINK_BUTTON_COMPACT,
  PRIMARY_BUTTON,
  SECONDARY_BUTTON_COMPACT,
} from '#/components/primitives/buttons'
import { FormAlert } from '#/components/forms/FormAlert'
import { fieldInputClass } from '#/components/forms/FormField'
import { ListPending } from '#/components/shell/Pending'
import { useAccess, useCan } from '#/lib/access'
import { leaveRange } from '#/lib/leaveWords'
import { addDaysToKey } from '#/lib/format'
import { rq } from '#/lib/routeQueries'
import { useHydrated } from '#/lib/useHydrated'
import { api } from '../../../convex/_generated/api'
import {
  LEAVE_KIND_LABEL,
  LEAVE_KINDS,
  MAX_LEAVE_NOTE,
  leaveProblem,
} from '../../../convex/lib/leave'
import type { LeaveKind } from '../../../convex/lib/leave'
import { ConfirmDialog } from './ConfirmDialog'
import { FieldRow, RowBadge, SettingsGroup } from './ui'
import type { ErrorCopy } from '#/components/forms/describeError'
import type { Id } from '../../../convex/_generated/dataModel'
import type { FunctionReturnType } from 'convex/server'
import type { RefObject } from 'react'

/**
 * Settings → Leave (six changes plan, R6a): one's own leave, set at once with
 * no approval, and ended early or cancelled. The owner sees everyone's and
 * may set anyone's (D8) — Kevin rings in sick and Terence enters it.
 */

const ERROR_COPY: ErrorCopy = {
  LEAVE_OVERLAPS:
    'There’s already leave on some of those days. End or cancel it first.',
  LEAVE_DAYS: 'The last day can’t be before the first.',
  LEAVE_TOO_LONG: 'Leave can be a year at most.',
  LEAVE_NOTE_TOO_LONG: `Keep the note to ${MAX_LEAVE_NOTE} characters.`,
  LEAVE_ENDED: 'That leave has already ended.',
}

const KIND_OPTIONS = LEAVE_KINDS.map((kind) => ({
  value: kind,
  label: LEAVE_KIND_LABEL[kind],
}))

export function LeaveSettings({
  businessId,
  today,
}: {
  businessId: Id<'businesses'>
  /** The business's day (`useToday`). */
  today: string
}) {
  const hydrated = useHydrated()
  const manager = useCan('business.manage')
  const leave = useQuery(convexQuery(api.leave.list, { businessId, today }))
  const [adding, setAdding] = useState(false)
  const addRef = useRef<HTMLButtonElement>(null)

  return (
    <>
      <SettingsGroup
        title={manager ? 'Everyone’s leave' : 'My leave'}
        footer={
          manager
            ? 'Everyone sees who’s away on the Schedule. Only you and the person see the kind.'
            : 'Everyone sees you’re away on the Schedule. Only you and the owner see the kind.'
        }
      >
        {leave.data === undefined ? (
          leave.error ? (
            <div className="p-3">
              <LoadFailed what="leave" onRetry={() => void leave.refetch()} />
            </div>
          ) : (
            <div className="p-3">
              <ListPending label="Loading leave" count={2} />
            </div>
          )
        ) : leave.data.length === 0 ? (
          <p className="px-3.5 py-3 text-body text-muted">
            {manager ? 'Nobody has leave set.' : 'You have no leave set.'}
          </p>
        ) : (
          leave.data.map((row) => (
            <LeaveRow
              key={row.leaveId}
              businessId={businessId}
              today={today}
              row={row}
              showName={manager}
            />
          ))
        )}
        <button
          ref={addRef}
          type="button"
          disabled={!hydrated}
          onClick={() => setAdding(true)}
          className="flex min-h-[52px] w-full items-center gap-3 px-3.5 py-2.5 text-left text-body font-medium text-blue outline-none transition focus-visible:bg-surface-2 active:bg-surface-2 disabled:opacity-60"
        >
          <Plus size={18} strokeWidth={2.2} aria-hidden />
          Add leave
        </button>
      </SettingsGroup>

      {adding && (
        <AddLeaveSheet
          businessId={businessId}
          today={today}
          manager={manager}
          returnFocusRef={addRef}
          onClose={() => setAdding(false)}
        />
      )}
    </>
  )
}

type Row = FunctionReturnType<typeof api.leave.list>[number]

function LeaveRow({
  businessId,
  today,
  row,
  showName,
}: {
  businessId: Id<'businesses'>
  today: string
  row: Row
  showName: boolean
}) {
  const hydrated = useHydrated()
  const [asking, setAsking] = useState(false)
  const endLeave = useConvexMutation(api.leave.endEarly)
  const cancelLeave = useConvexMutation(api.leave.cancel)
  const change = useMutation({
    mutationFn: () =>
      row.state === 'now'
        ? endLeave({ businessId, leaveId: row.leaveId, today })
        : cancelLeave({ businessId, leaveId: row.leaveId }),
  })
  const title = showName
    ? row.mine
      ? 'You'
      : row.name
    : leaveRange(row, today)
  const subtitle = [
    showName && leaveRange(row, today),
    row.kind && LEAVE_KIND_LABEL[row.kind],
    row.note,
  ]
    .filter(Boolean)
    .join(' · ')
  const action = row.state === 'now' ? 'Back early' : 'Cancel leave'

  return (
    <div className="flex min-h-[52px] items-center gap-3 px-3.5 py-2.5">
      <span className="min-w-0 flex-1">
        <span className="block truncate text-body text-ink">{title}</span>
        {/* The days wrap rather than cut: they are the point of the row. */}
        {subtitle && (
          <span className="block text-caption text-muted">{subtitle}</span>
        )}
      </span>
      {row.state === 'now' && <RowBadge tone="amber">On leave</RowBadge>}
      {row.state === 'ended' && <RowBadge tone="grey">Ended</RowBadge>}
      {row.state !== 'ended' && (
        <button
          type="button"
          disabled={!hydrated || change.isPending}
          onClick={() => setAsking(true)}
          className={`${LINK_BUTTON_COMPACT} shrink-0 px-3`}
        >
          {action}
        </button>
      )}
      <ConfirmDialog
        open={asking}
        onOpenChange={setAsking}
        title={
          row.state === 'now'
            ? `End ${row.mine ? 'your' : `${row.name}’s`} leave today?`
            : `Cancel ${row.mine ? 'your' : `${row.name}’s`} leave?`
        }
        body={
          row.state === 'now'
            ? `${addDaysToKey(today, -1) < row.firstDay ? 'It' : 'Yesterday'} becomes the last day of it, and everyone sees ${row.mine ? 'you’re' : 'they’re'} back.`
            : `${leaveRange(row, today)} comes off the Schedule for everyone.`
        }
        confirm={row.state === 'now' ? 'End leave' : 'Cancel leave'}
        cancel="Keep it"
        pending={change.isPending}
        pendingLabel="Saving…"
        closeOnConfirm={false}
        error={
          change.error ? (
            <FormAlert error={change.error} copy={ERROR_COPY} />
          ) : undefined
        }
        onConfirm={() =>
          change.mutate(undefined, { onSuccess: () => setAsking(false) })
        }
      />
    </div>
  )
}

function AddLeaveSheet({
  businessId,
  today,
  manager,
  returnFocusRef,
  onClose,
}: {
  businessId: Id<'businesses'>
  today: string
  manager: boolean
  returnFocusRef: RefObject<HTMLElement | null>
  onClose: () => void
}) {
  const hydrated = useHydrated()
  const access = useAccess()
  const ids = {
    who: useId(),
    first: useId(),
    last: useId(),
    kind: useId(),
    note: useId(),
  }
  const roster = useQuery({
    ...(manager
      ? rq.roster(businessId)
      : convexQuery(api.memberships.listForBusiness, 'skip')),
  })
  const [whose, setWhose] = useState<string>('')
  const [firstDay, setFirstDay] = useState(today)
  const [lastDay, setLastDay] = useState(today)
  const [kind, setKind] = useState<LeaveKind>('holiday')
  const [note, setNote] = useState('')
  const add = useConvexMutation(api.leave.add)
  const save = useMutation({
    mutationFn: () =>
      add({
        businessId,
        ...(whose !== '' && { membershipId: whose as Id<'memberships'> }),
        firstDay,
        lastDay,
        kind,
        ...(note.trim() !== '' && { note: note.trim() }),
      }),
  })

  const problem = leaveProblem({ firstDay, lastDay, note })
  const people = (roster.data ?? []).filter(
    (member) => member.status === 'active',
  )
  const changed =
    whose !== '' ||
    firstDay !== today ||
    lastDay !== today ||
    kind !== 'holiday' ||
    note !== ''

  return (
    <Sheet
      open
      onClose={onClose}
      returnFocusRef={returnFocusRef}
      title="Add leave"
      description="Whole days. It’s on the Schedule as soon as it’s saved."
    >
      <SheetLock changed={changed} />
      <form
        className="flex flex-col gap-3 pt-3"
        onSubmit={(event) => {
          event.preventDefault()
          if (problem) return
          save.mutate(undefined, { onSuccess: onClose })
        }}
      >
        <div className="divide-y divide-hairline overflow-hidden rounded-2xl border border-hairline bg-surface">
          {manager && (
            <FieldRow id={ids.who} label="Who">
              <select
                id={ids.who}
                value={whose}
                onChange={(event) => setWhose(event.target.value)}
                className={fieldInputClass('lg')}
              >
                <option value="">Me</option>
                {people
                  .filter((member) => member._id !== access.membershipId)
                  .map((member) => (
                    <option key={member._id} value={member._id}>
                      {member.name || 'Someone'}
                    </option>
                  ))}
              </select>
            </FieldRow>
          )}
          <FieldRow id={ids.first} label="First day">
            <input
              id={ids.first}
              type="date"
              required
              value={firstDay}
              onChange={(event) => {
                const next = event.target.value
                setFirstDay(next)
                // The last day follows a first day moved past it.
                if (next !== '' && lastDay < next) setLastDay(next)
              }}
              className={fieldInputClass('lg')}
            />
          </FieldRow>
          <FieldRow
            id={ids.last}
            label="Last day"
            hint={
              problem === 'LEAVE_DAYS' && firstDay !== '' && lastDay !== ''
                ? ERROR_COPY.LEAVE_DAYS
                : undefined
            }
          >
            <input
              id={ids.last}
              type="date"
              required
              min={firstDay || undefined}
              value={lastDay}
              onChange={(event) => setLastDay(event.target.value)}
              className={fieldInputClass('lg', problem === 'LEAVE_DAYS')}
            />
          </FieldRow>
          <div className="flex flex-col gap-1.5 px-3.5 py-3">
            <span id={ids.kind} className="text-caption font-medium text-ink-2">
              Kind
            </span>
            <Segmented
              kind="choice"
              labelledBy={ids.kind}
              value={kind}
              options={KIND_OPTIONS}
              onChange={setKind}
              disabled={!hydrated}
            />
          </div>
          <FieldRow id={ids.note} label="Note (optional)">
            <input
              id={ids.note}
              type="text"
              value={note}
              maxLength={MAX_LEAVE_NOTE}
              onChange={(event) => setNote(event.target.value)}
              placeholder="Back Monday 5 Jan"
              className={fieldInputClass('lg')}
            />
          </FieldRow>
        </div>
        <p className="px-1 text-caption text-muted">
          {whose === ''
            ? manager
              ? 'Everyone sees you’re away. Only you see the kind.'
              : 'Everyone sees you’re away. Only you and the owner see the kind.'
            : 'They’re told the next time they open PestM8. Everyone sees they’re away; only you and they see the kind.'}
        </p>
        {save.error && <FormAlert error={save.error} copy={ERROR_COPY} />}
        <button
          type="submit"
          disabled={!hydrated || save.isPending || problem !== null}
          className={PRIMARY_BUTTON}
        >
          {save.isPending ? 'Saving…' : 'Save leave'}
        </button>
        <button
          type="button"
          onClick={onClose}
          disabled={save.isPending}
          className={SECONDARY_BUTTON_COMPACT}
        >
          Cancel
        </button>
      </form>
    </Sheet>
  )
}
