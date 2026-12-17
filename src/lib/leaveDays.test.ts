import { describe, expect, it } from 'vitest'
import { awayOn, awayWords } from './leaveDays'
import type { LeaveDay } from './leaveDays'
import { onLeaveLabel } from '#/components/schedule/AwayNote'

const kevin: LeaveDay = {
  membershipId: 'm_kev',
  name: 'Kevin Edgar',
  firstDay: '2026-12-22',
  lastDay: '2027-01-02',
  mine: false,
}
const sam: LeaveDay = {
  membershipId: 'm_sam',
  name: 'Sam Nguyen',
  firstDay: '2026-12-23',
  lastDay: '2026-12-23',
  mine: false,
}

describe('who is away on a job’s day (R6b)', () => {
  it('counts the first and last days, and nothing either side', () => {
    expect(awayOn([kevin], ['m_kev'], '2026-12-21')).toEqual([])
    expect(awayOn([kevin], ['m_kev'], '2026-12-22')).toEqual([kevin])
    expect(awayOn([kevin], ['m_kev'], '2027-01-02')).toEqual([kevin])
    expect(awayOn([kevin], ['m_kev'], '2027-01-03')).toEqual([])
  })

  it('reads the lead and everyone also going, in that order', () => {
    expect(
      awayOn([kevin, sam], ['m_owner', 'm_sam', 'm_kev'], '2026-12-23'),
    ).toEqual([sam, kevin])
    expect(awayOn([kevin, sam], [], '2026-12-23')).toEqual([])
  })

  it('says who, and “you” to the person', () => {
    expect(awayWords([kevin])).toBe('Kevin Edgar is on leave')
    expect(awayWords([{ ...kevin, mine: true }])).toBe('You’re on leave')
    expect(awayWords([sam, kevin])).toBe(
      'Sam Nguyen and Kevin Edgar are on leave',
    )
    expect(awayWords([{ ...kevin, mine: true }, sam])).toBe(
      'You and Sam Nguyen are on leave',
    )
  })

  it('marks the picker’s option, and only when away', () => {
    expect(onLeaveLabel('Kevin Edgar', true)).toBe('Kevin Edgar · on leave')
    expect(onLeaveLabel('Kevin Edgar', false)).toBe('Kevin Edgar')
  })
})
