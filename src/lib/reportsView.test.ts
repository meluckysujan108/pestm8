import { describe, expect, test } from 'vitest'
import { startOfDayInZone } from '../../convex/lib/dates'
import {
  cardDate,
  cardMoment,
  libraryCaption,
  startedSince,
} from './reportsView'

const PERTH = 'Australia/Perth'
const SYDNEY = 'Australia/Sydney'

describe('startedSince', () => {
  test('is the start of a whole day in the business’s zone', () => {
    expect(startedSince('7d', '2026-12-03', PERTH)).toBe(
      startOfDayInZone('2026-11-27', PERTH),
    )
    expect(startedSince('30d', '2026-12-03', PERTH)).toBe(
      startOfDayInZone('2026-11-04', PERTH),
    )
    expect(startedSince('year', '2026-12-03', SYDNEY)).toBe(
      startOfDayInZone('2026-01-01', SYDNEY),
    )
  })

  test('is midnight where the business is, not where the phone is', () => {
    // 27 Nov 2026 00:00 in Perth (UTC+8) is 26 Nov 16:00 UTC.
    expect(startedSince('7d', '2026-12-03', PERTH)).toBe(
      Date.UTC(2026, 10, 26, 16, 0),
    )
  })

  test('is nothing for Any time', () => {
    expect(startedSince(undefined, '2026-12-03', PERTH)).toBeUndefined()
  })
})

describe('libraryCaption', () => {
  const base = {
    segment: 'all' as const,
    sort: 'updated' as const,
    when: undefined,
    count: 12,
    capped: false,
    narrowed: false,
  }

  test('says the order', () => {
    expect(libraryCaption(base)).toBe('Last updated first')
    expect(libraryCaption({ ...base, sort: 'oldest' })).toBe('Oldest first')
  })

  test('counts a status, but not All, whose count is the title’s', () => {
    expect(libraryCaption({ ...base, segment: 'draft', count: 2 })).toBe(
      '2 drafts · Last updated first',
    )
    expect(libraryCaption({ ...base, segment: 'draft', count: 1 })).toBe(
      '1 draft · Last updated first',
    )
    expect(
      libraryCaption({ ...base, segment: 'sent', count: 200, capped: true }),
    ).toBe('200+ sent · Last updated first')
  })

  test('says no count the counts can’t vouch for', () => {
    expect(
      libraryCaption({ ...base, segment: 'draft', count: 2, narrowed: true }),
    ).toBe('Last updated first')
    expect(
      libraryCaption({
        ...base,
        segment: 'finalised',
        count: 9,
        when: '30d',
        sort: 'newest',
      }),
    ).toBe('Started in the last 30 days · Newest first')
  })
})

describe('the card’s date', () => {
  const today = '2026-12-03'
  const at = (day: string, hh: number) =>
    startOfDayInZone(day, PERTH) + hh * 60 * 60 * 1000
  const opts = {
    sort: 'updated' as const,
    inTrash: false,
    timezone: PERTH,
    today,
  }

  test('is a time today and a day before that', () => {
    expect(cardMoment(at(today, 10), PERTH, today)).toBe('10:00am')
    expect(cardMoment(at('2026-11-27', 10), PERTH, today)).toBe('Fri 27 Nov')
    expect(cardMoment(at('2025-11-27', 10), PERTH, today)).toBe(
      'Thu 27 Nov 2025',
    )
  })

  test('is the latest thing that happened to it', () => {
    const started = at('2026-11-20', 9)
    expect(
      cardDate(
        { status: 'draft', createdAt: started, updatedAt: at(today, 14) },
        opts,
      ),
    ).toBe('Edited 2:00pm')
    expect(
      cardDate(
        {
          status: 'finalised',
          createdAt: started,
          finalisedAt: at('2026-12-01', 9),
        },
        opts,
      ),
    ).toBe('Finalised Tue 1 Dec')
    expect(
      cardDate(
        {
          status: 'finalised',
          createdAt: started,
          finalisedAt: at('2026-12-01', 9),
          emailedAt: at('2026-12-02', 9),
        },
        opts,
      ),
    ).toBe('Sent Wed 2 Dec')
  })

  test('is when it was started in a list ordered by that', () => {
    expect(
      cardDate(
        {
          status: 'draft',
          createdAt: at('2026-11-20', 9),
          updatedAt: at(today, 9),
        },
        { ...opts, sort: 'newest' },
      ),
    ).toBe('Started Fri 20 Nov')
  })

  test('is when it was deleted, in Recently deleted', () => {
    expect(
      cardDate(
        {
          status: 'draft',
          createdAt: at('2026-11-20', 9),
          deletedAt: at('2026-12-02', 9),
        },
        { ...opts, inTrash: true, sort: 'newest' },
      ),
    ).toBe('Deleted Wed 2 Dec')
  })
})
