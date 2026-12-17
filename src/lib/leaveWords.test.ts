import { describe, expect, it } from 'vitest'
import {
  leaveDetail,
  leaveHeadline,
  leaveNewsJobs,
  leaveNewsTitle,
  leaveRange,
} from './leaveWords'
import type { LeaveShown } from './leaveWords'
import { isDayKey, leaveProblem, overlaps } from '../../convex/lib/leave'

const today = '2026-12-17'
const kevin: LeaveShown = {
  name: 'Kevin',
  firstDay: '2026-12-22',
  lastDay: '2027-01-02',
  mine: false,
  kind: 'holiday',
  jobs: 3,
}

describe('what the Schedule says about leave', () => {
  it('names the days, with the year only where it differs', () => {
    expect(leaveRange(kevin, today)).toBe('Tue 22 Dec – Sat 2 Jan 2027')
    expect(
      leaveRange({ firstDay: '2026-12-18', lastDay: '2026-12-18' }, today),
    ).toBe('Fri 18 Dec')
  })

  it('says someone will be away, then that they are, and when they’re back', () => {
    expect(leaveNewsTitle(kevin, today)).toBe('Kevin will be on leave')
    expect(leaveHeadline(kevin, today)).toBe('Kevin is away from Tue 22 Dec')
    expect(leaveHeadline(kevin, '2026-12-23')).toBe('Kevin is on leave')
    expect(leaveDetail(kevin, '2026-12-23')).toBe(
      'Holiday · back Sun 3 Jan 2027 · 3 jobs booked',
    )
  })

  it('never says the kind or the jobs to someone not told them', () => {
    const toSam = { ...kevin, kind: undefined, jobs: null }
    expect(leaveDetail(toSam, today)).toBe('until Sat 2 Jan 2027')
    expect(leaveNewsJobs(toSam)).toBeNull()
  })

  it('speaks to the person about their own', () => {
    const mine = { ...kevin, mine: true }
    expect(leaveNewsTitle(mine, today)).toBe('You’ll be on leave')
    expect(leaveNewsJobs(mine)).toBe('3 of your jobs are booked in that time.')
    expect(leaveNewsJobs({ ...kevin, jobs: 1 })).toBe(
      '1 of Kevin’s jobs is booked in that time.',
    )
    expect(leaveNewsJobs({ ...kevin, jobs: 0 })).toBe(
      'None of Kevin’s jobs are in that time.',
    )
  })
})

describe('what a leave may be', () => {
  it('real days only', () => {
    expect(isDayKey('2026-02-28')).toBe(true)
    expect(isDayKey('2026-02-30')).toBe(false)
    expect(isDayKey('28/02/2026')).toBe(false)
  })

  it('first before last, a year at most, a short note', () => {
    expect(leaveProblem({ firstDay: today, lastDay: today })).toBeNull()
    expect(leaveProblem({ firstDay: today, lastDay: '2026-12-16' })).toBe(
      'LEAVE_DAYS',
    )
    expect(leaveProblem({ firstDay: today, lastDay: '2028-01-01' })).toBe(
      'LEAVE_TOO_LONG',
    )
    expect(
      leaveProblem({ firstDay: today, lastDay: today, note: 'x'.repeat(201) }),
    ).toBe('LEAVE_NOTE_TOO_LONG')
  })

  it('two runs of days overlap when they share one', () => {
    const a = { firstDay: '2026-12-22', lastDay: '2026-12-24' }
    expect(overlaps(a, { firstDay: '2026-12-24', lastDay: '2026-12-30' })).toBe(
      true,
    )
    expect(overlaps(a, { firstDay: '2026-12-25', lastDay: '2026-12-30' })).toBe(
      false,
    )
  })
})
