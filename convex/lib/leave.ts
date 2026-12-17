/**
 * Leave (six changes plan, R6): the rules both sides keep, with no database
 * in them, so the phone's form and the server's checks cannot disagree.
 */

export const LEAVE_KINDS = ['holiday', 'sick', 'other'] as const
export type LeaveKind = (typeof LEAVE_KINDS)[number]

export const LEAVE_KIND_LABEL: Record<LeaveKind, string> = {
  holiday: 'Holiday',
  sick: 'Sick',
  other: 'Other',
}

/** A year at most: anything longer is someone leaving, not leave. */
export const MAX_LEAVE_DAYS = 366

export const MAX_LEAVE_NOTE = 200

/** Leave starting this many days ahead shows on the Schedule already. */
export const LEAVE_AHEAD_DAYS = 14

/** A real calendar day written `YYYY-MM-DD`. */
export function isDayKey(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const [year, month, day] = value.split('-').map(Number)
  const d = new Date(Date.UTC(year, month - 1, day))
  return (
    d.getUTCFullYear() === year &&
    d.getUTCMonth() === month - 1 &&
    d.getUTCDate() === day
  )
}

/** Days from one day key to another, counting both. */
export function daysInclusive(firstDay: string, lastDay: string): number {
  const at = (key: string) => {
    const [y, m, d] = key.split('-').map(Number)
    return Date.UTC(y, m - 1, d)
  }
  return Math.round((at(lastDay) - at(firstDay)) / 86_400_000) + 1
}

/** Why a leave cannot be saved as asked, or null when it can. */
export function leaveProblem(input: {
  firstDay: string
  lastDay: string
  note?: string
}): 'LEAVE_DAYS' | 'LEAVE_TOO_LONG' | 'LEAVE_NOTE_TOO_LONG' | null {
  if (!isDayKey(input.firstDay) || !isDayKey(input.lastDay)) {
    return 'LEAVE_DAYS'
  }
  if (input.lastDay < input.firstDay) return 'LEAVE_DAYS'
  if (daysInclusive(input.firstDay, input.lastDay) > MAX_LEAVE_DAYS) {
    return 'LEAVE_TOO_LONG'
  }
  if ((input.note ?? '').trim().length > MAX_LEAVE_NOTE) {
    return 'LEAVE_NOTE_TOO_LONG'
  }
  return null
}

/** Whether two runs of days share one. */
export function overlaps(
  a: { firstDay: string; lastDay: string },
  b: { firstDay: string; lastDay: string },
): boolean {
  return a.firstDay <= b.lastDay && b.firstDay <= a.lastDay
}
