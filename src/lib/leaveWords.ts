import { LEAVE_KIND_LABEL } from '../../convex/lib/leave'
import type { LeaveKind } from '../../convex/lib/leave'
import { addDaysToKey, formatJobDate } from './format'

/**
 * What the Schedule says about someone's leave (six changes plan, R6a), in
 * one place so the notice, the strip and Settings say it the same way.
 */

export type LeaveShown = {
  name: string
  firstDay: string
  lastDay: string
  mine: boolean
  /** Absent for anyone but the person and the owner (D11). */
  kind?: LeaveKind
  /** Jobs still to do in it; null where the reader can't see them. */
  jobs: number | null
}

/** "Mon 22 Dec – Fri 2 Jan", or one day as "Mon 22 Dec". */
export function leaveRange(
  leave: Pick<LeaveShown, 'firstDay' | 'lastDay'>,
  today: string,
): string {
  const first = formatJobDate(leave.firstDay, today)
  return leave.firstDay === leave.lastDay
    ? first
    : `${first} – ${formatJobDate(leave.lastDay, today)}`
}

const begun = (leave: LeaveShown, today: string) => leave.firstDay <= today

/** The strip's line: "Kevin is on leave", "Terence is away from Mon 22 Dec". */
export function leaveHeadline(leave: LeaveShown, today: string): string {
  if (begun(leave, today)) {
    return leave.mine ? 'You’re on leave' : `${leave.name} is on leave`
  }
  const from = formatJobDate(leave.firstDay, today)
  return leave.mine
    ? `You’re away from ${from}`
    : `${leave.name} is away from ${from}`
}

/** The strip's detail: "Holiday · back Mon 5 Jan · 3 jobs booked". */
export function leaveDetail(leave: LeaveShown, today: string): string {
  return [
    leave.kind && LEAVE_KIND_LABEL[leave.kind],
    begun(leave, today)
      ? `back ${formatJobDate(addDaysToKey(leave.lastDay, 1), today)}`
      : `until ${formatJobDate(leave.lastDay, today)}`,
    leave.jobs !== null && leave.jobs > 0 && jobsWord(leave.jobs, 'booked'),
  ]
    .filter(Boolean)
    .join(' · ')
}

/** The notice's title: "Kevin will be on leave". */
export function leaveNewsTitle(leave: LeaveShown, today: string): string {
  if (begun(leave, today)) {
    return leave.mine ? 'You’re on leave' : `${leave.name} is on leave`
  }
  return leave.mine ? 'You’ll be on leave' : `${leave.name} will be on leave`
}

/** The notice's sentence about the jobs it hits, or null with none to say. */
export function leaveNewsJobs(leave: LeaveShown): string | null {
  if (leave.jobs === null) return null
  const whose = leave.mine ? 'your' : `${leave.name}’s`
  if (leave.jobs === 0) return `None of ${whose} jobs are in that time.`
  return leave.jobs === 1
    ? `1 of ${whose} jobs is booked in that time.`
    : `${leave.jobs} of ${whose} jobs are booked in that time.`
}

function jobsWord(count: number, verb: string): string {
  return `${count} ${count === 1 ? 'job' : 'jobs'} ${verb}`
}
