import { describe, expect, test } from 'vitest'
import { startOfDayInZone } from '../../convex/lib/dates'
import { ACTIVITY_TOPICS } from '../../convex/lib/jobActivityTopics'
import {
  ACTIVITY_TOPIC_OPTIONS,
  activityAddress,
  activityBeganLine,
  activityCaption,
  activityEndLine,
  activityFiltersOn,
  activityNothing,
  activitySince,
} from './activityView'
import type { ActivityFilters } from './activityView'

/**
 * Settings → Activity's Filter and sort (src/lib/activityView.ts): what
 * "When" means, and what the page says about what it shows.
 */

const PERTH = 'Australia/Perth'
const SYDNEY = 'Australia/Sydney'
const TODAY = '2026-11-24'
/** 9:00am, Wed 25 Nov 2026, in Perth. */
const NINE = Date.UTC(2026, 10, 25, 1, 0)

const kevin = { name: 'Kevin Tran', you: false }
const you = { name: 'Terence', you: true }
const newest: ActivityFilters = { sort: 'newest' }
const oldest: ActivityFilters = { sort: 'oldest' }

describe('activitySince', () => {
  test('is the start of a whole day in the business’s zone', () => {
    expect(activitySince('today', '2026-12-03', PERTH)).toBe(
      startOfDayInZone('2026-12-03', PERTH),
    )
    expect(activitySince('7d', '2026-12-03', PERTH)).toBe(
      startOfDayInZone('2026-11-27', PERTH),
    )
    expect(activitySince('30d', '2026-12-03', SYDNEY)).toBe(
      startOfDayInZone('2026-11-04', SYDNEY),
    )
  })

  test('is midnight where the business is, not where the phone is', () => {
    // 3 Dec 2026 00:00 in Perth (UTC+8) is 2 Dec 16:00 UTC.
    expect(activitySince('today', '2026-12-03', PERTH)).toBe(
      Date.UTC(2026, 11, 2, 16, 0),
    )
  })

  test('is nothing for Any time', () => {
    expect(activitySince(undefined, '2026-12-03', PERTH)).toBeUndefined()
  })
})

describe('the filters', () => {
  test('offer every topic once, in the server’s order, after All changes', () => {
    expect(ACTIVITY_TOPIC_OPTIONS.map((option) => option.value)).toEqual([
      'all',
      ...ACTIVITY_TOPICS,
    ])
  })

  test('count what narrows the list, not its order', () => {
    expect(activityFiltersOn(oldest)).toBe(0)
    expect(
      activityFiltersOn({
        sort: 'oldest',
        when: '7d',
        topic: 'money',
        staffId: 'm1',
      }),
    ).toBe(3)
  })

  test('leave newest first out of the address', () => {
    expect(activityAddress(newest)).toEqual({
      sort: undefined,
      when: undefined,
      what: undefined,
      staff: undefined,
    })
    expect(
      activityAddress({
        sort: 'oldest',
        when: 'today',
        topic: 'bin',
        staffId: 'm1',
      }),
    ).toEqual({ sort: 'oldest', when: 'today', what: 'bin', staff: 'm1' })
  })
})

describe('the caption', () => {
  test('everything, either way round', () => {
    expect(activityCaption(newest, null)).toBe(
      'Every change to every job, newest first.',
    )
    expect(activityCaption(oldest, null)).toBe(
      'Every change to every job, oldest first.',
    )
  })

  test('one person, named as the lines name them', () => {
    expect(activityCaption(newest, kevin)).toBe(
      'Changes made by Kevin Tran, newest first.',
    )
    expect(activityCaption(newest, you)).toBe(
      'Changes made by you, newest first.',
    )
  })

  test('what, whose, when and which way round, as one sentence', () => {
    expect(
      activityCaption({ sort: 'newest', topic: 'money', when: '7d' }, kevin),
    ).toBe(
      'Price and payment changes made by Kevin Tran in the last 7 days, newest first.',
    )
    expect(activityCaption({ sort: 'oldest', when: 'today' }, null)).toBe(
      'Changes today, oldest first.',
    )
    expect(activityCaption({ sort: 'newest', topic: 'booked' }, you)).toBe(
      'Bookings made by you, newest first.',
    )
    expect(
      activityCaption(
        { sort: 'newest', topic: 'recurring', when: '30d' },
        null,
      ),
    ).toBe('Recurring Job changes in the last 30 days, newest first.')
  })
})

describe('nothing to show', () => {
  test('one person who hasn’t changed a job', () => {
    expect(activityNothing({}, kevin)).toBe('Kevin Tran hasn’t changed a job.')
    expect(activityNothing({}, you)).toBe('You haven’t changed a job.')
  })

  test('says what was asked for', () => {
    expect(activityNothing({ topic: 'money', when: '7d' }, kevin)).toBe(
      'No price or payment changes made by Kevin Tran in the last 7 days.',
    )
    expect(activityNothing({ when: 'today' }, null)).toBe('No changes today.')
    expect(activityNothing({ topic: 'bin' }, you)).toBe(
      'No deletes or restores made by you.',
    )
    expect(activityNothing({ when: 'today' }, you)).toBe(
      'No changes made by you today.',
    )
  })
})

describe('where the history began', () => {
  test('said wherever the list reaches back that far', () => {
    expect(activityBeganLine(NINE, undefined, PERTH, TODAY)).toBe(
      'Changes before Wed 25 Nov weren’t recorded.',
    )
    expect(activityBeganLine(NINE, NINE, PERTH, TODAY)).toBe(
      'Changes before Wed 25 Nov weren’t recorded.',
    )
  })

  test('not where "When" starts after it, nor for a business that began with it', () => {
    expect(activityBeganLine(NINE, NINE + 1, PERTH, TODAY)).toBeNull()
    expect(activityBeganLine(null, undefined, PERTH, TODAY)).toBeNull()
  })
})

describe('the foot', () => {
  const began = 'Changes before Wed 25 Nov weren’t recorded.'

  test('newest first: nothing older, and where the history began', () => {
    // A business that began with its history holds every change.
    expect(activityEndLine(newest, null, null)).toBe('That’s every change.')
    expect(activityEndLine(newest, kevin, null)).toBe(
      'Nothing earlier by Kevin Tran.',
    )
    expect(activityEndLine(newest, you, null)).toBe('Nothing earlier by you.')
    // One whose jobs were booked before it began says when it began.
    expect(activityEndLine(newest, null, began)).toBe(began)
    expect(activityEndLine(newest, kevin, began)).toBe(
      `Nothing earlier by Kevin Tran. ${began}`,
    )
  })

  test('narrowed by what or when: nothing more that matches', () => {
    expect(
      activityEndLine({ sort: 'newest', topic: 'money' }, kevin, null),
    ).toBe('Nothing earlier matches these filters.')
    expect(activityEndLine({ sort: 'newest', when: '7d' }, null, began)).toBe(
      `Nothing earlier matches these filters. ${began}`,
    )
  })

  test('oldest first: nothing newer, where the history began said at the top instead', () => {
    expect(activityEndLine(oldest, null, began)).toBe('That’s every change.')
    expect(activityEndLine(oldest, kevin, began)).toBe(
      'Nothing later by Kevin Tran.',
    )
    expect(
      activityEndLine({ sort: 'oldest', topic: 'status' }, null, began),
    ).toBe('Nothing later matches these filters.')
  })
})
