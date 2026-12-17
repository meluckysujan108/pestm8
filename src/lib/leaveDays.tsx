import { createContext, useContext, useMemo } from 'react'
import type { ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { rq } from '#/lib/routeQueries'
import { todayKey } from '#/lib/format'
import { useToday } from '#/lib/useToday'
import { namesOf } from '#/lib/jobPeople'
import type { Id } from '../../convex/_generated/dataModel'

/**
 * Who is away on which days (`leave.days`), for the business's pages: the
 * red "Kevin is on leave this day" line on a job still to do, and the
 * warning in the staff picker (six changes plan, R6b). Jobs never move on
 * their own; this only says so.
 *
 * One subscription for the whole business, under the layout. Outside it — a
 * kept copy of a job, the UI harness — nobody is away, and nothing is said.
 */

export type LeaveDay = {
  membershipId: string
  name: string
  firstDay: string
  lastDay: string
  mine: boolean
}

const LeaveDaysContext = createContext<ReadonlyArray<LeaveDay>>([])

export function LeaveDaysProvider({
  businessId,
  timezone,
  children,
}: {
  businessId: Id<'businesses'>
  timezone: string
  children: ReactNode
}) {
  const today = useToday(timezone, todayKey(timezone))
  const { data } = useQuery(rq.leaveDays(businessId, today))
  return (
    <LeaveDaysContext.Provider value={data ?? NOBODY}>
      {children}
    </LeaveDaysContext.Provider>
  )
}

const NOBODY: ReadonlyArray<LeaveDay> = []

/** Which of `people` are on leave on `dayKey`, in the order given. */
export function awayOn(
  leave: ReadonlyArray<LeaveDay>,
  people: ReadonlyArray<string>,
  dayKey: string,
): Array<LeaveDay> {
  const away: Array<LeaveDay> = []
  for (const id of people) {
    const found = leave.find(
      (row) =>
        row.membershipId === id &&
        row.firstDay <= dayKey &&
        dayKey <= row.lastDay,
    )
    if (found && !away.includes(found)) away.push(found)
  }
  return away
}

/** `awayOn`, from the business's leave. */
export function useAwayOn(
  people: ReadonlyArray<string>,
  dayKey: string,
): Array<LeaveDay> {
  const leave = useContext(LeaveDaysContext)
  // Keyed by the ids, not the array: callers build it afresh each render.
  const key = people.join(',')
  return useMemo(
    () => awayOn(leave, key === '' ? [] : key.split(','), dayKey),
    [leave, key, dayKey],
  )
}

/** "Kevin Edgar is on leave", "You’re on leave", "Kevin and Sam are on
 * leave" — then whatever follows, " this day" or " on Tue 23 Dec". */
export function awayWords(away: ReadonlyArray<LeaveDay>): string {
  if (away.length === 0) return ''
  if (away.length === 1) {
    return away[0].mine ? 'You’re on leave' : `${away[0].name} is on leave`
  }
  const names = away.map((row) => (row.mine ? 'you' : row.name))
  const said = namesOf(names.map((name) => ({ name })))
  return `${said.charAt(0).toUpperCase()}${said.slice(1)} are on leave`
}
