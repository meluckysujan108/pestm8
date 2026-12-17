import { CalendarOff } from 'lucide-react'
import { formatJobDate, todayKey } from '#/lib/format'
import { awayWords, useAwayOn } from '#/lib/leaveDays'

/**
 * Under the staff picker, New Job's and a job's edit form's: anyone chosen
 * who is on leave that day (six changes plan, R6b). A warning, never a
 * stop — the person booking may know better ("he's back for this one").
 */
export function AwayNote({
  people,
  dayKey,
  timezone,
}: {
  /** The lead, then anyone also going. */
  people: ReadonlyArray<string>
  dayKey: string
  timezone: string
}) {
  const away = useAwayOn(people, dayKey)
  if (away.length === 0 || dayKey === '') return null
  return (
    <p className="mt-1.5 flex items-start gap-1.5 text-caption font-semibold text-amber-ink">
      <CalendarOff
        size={14}
        strokeWidth={2}
        aria-hidden
        className="mt-[2px] shrink-0"
      />
      <span>
        {awayWords(away)} on {formatJobDate(dayKey, todayKey(timezone))}. You
        can still book it.
      </span>
    </p>
  )
}

/** "Kevin Edgar · on leave" in a picker, for someone away that day. */
export function onLeaveLabel(label: string, away: boolean): string {
  return away ? `${label} · on leave` : label
}
