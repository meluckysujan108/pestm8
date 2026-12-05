import { describe, expect, test } from 'vitest'
import { bookedOnCards, bookedOnLine, bookedOnSheetOf } from './bookedOn'
import { FLAG_KEEP_MS } from './outboxSet'
import { DISPLAY, bookingFor, itemFor } from './outboxStore.fixtures'
import type { Id } from '../../../convex/_generated/dataModel'
import type { OutboxItem, TypedBooking } from './outboxItem'

/**
 * "Booked on {client}" (2c-J J3): which cards and sheets say it, and the
 * words, pinned here as the sheet says them.
 */

const C = (id: string) => id as Id<'clients'>
const P = (id: string) => id as Id<'properties'>
const J = (id: string) => id as Id<'jobs'>
const NOW = 20 * 86_400_000

/** Jane Nguyen as typed, from a mobile not hers: the rule moves only a
 * name that agrees, and says who rang where the number differs. */
const TYPED: TypedBooking = {
  property: {
    newClient: {
      clientName: 'Jane Nguyen',
      kind: 'person',
      addressLine: '12 Wattle St',
      suburb: 'Bayswater',
      state: 'WA',
      postcode: '6053',
      phone: '0499 888 777',
    },
  },
  notes: 'Side gate',
  line: 'Caller’s number: 0499 888 777',
}

/** Sent an hour ago, moved onto Jane at her site at the address typed. */
function atHerSite(extra: Partial<OutboxItem> = {}): OutboxItem {
  return itemFor('u1', {
    state: 'sent',
    sentAt: NOW - 3_600_000,
    result: { id: 'job-1' },
    booking: bookingFor({
      property: { propertyId: P('p-jane') },
      notes: `${TYPED.line}\nSide gate`,
    }),
    display: { ...DISPLAY, clientName: 'Jane Nguyen' },
    applied: { clientId: C('c-jane'), evidence: ['name', 'site'] },
    typed: TYPED,
    ...extra,
  })
}

/** …or at a new site of hers, found by her name and mobile. */
function atNewSite(extra: Partial<OutboxItem> = {}): OutboxItem {
  return atHerSite({
    booking: bookingFor({
      property: {
        newProperty: {
          clientId: C('c-jane'),
          addressLine: '3 Elm St',
          suburb: 'Bayswater',
          state: 'WA',
          postcode: '6053',
        },
      },
    }),
    applied: { clientId: C('c-jane'), evidence: ['name', 'mobile'] },
    typed: {
      property: {
        newClient: {
          clientName: 'Jane Nguyen',
          kind: 'person',
          addressLine: '3 Elm St',
          suburb: 'Bayswater',
          state: 'WA',
          postcode: '6053',
          phone: '0499 888 777',
          email: 'jane@example.com',
        },
      },
      notes: '',
    },
    ...extra,
  })
}

describe('the card’s line', () => {
  test('the job’s own client, by name', () => {
    expect(bookedOnLine('Jane Nguyen')).toBe('Booked on Jane Nguyen')
    expect(bookedOnLine('  ')).toBe('Booked on an existing client')
  })

  test('on the job a flagged booking made, and no other', () => {
    const moved = atHerSite()
    const plain = itemFor('u1', {
      state: 'sent',
      sentAt: NOW - 60_000,
      result: { id: 'job-2' },
    })
    const rows = [{ _id: 'job-1' }, { _id: 'job-2' }, { _id: 'job-3' }]
    expect([...bookedOnCards([moved, plain], rows, NOW)]).toEqual([
      ['job-1', moved.localId],
    ])
  })

  test('a Recurring Job’s on its first visit, as PestM8 named it, else the visit booked; never a later visit alone on its day', () => {
    const series = atHerSite({
      kind: 'series',
      result: { id: 'r-1', firstJobId: J('job-9') },
    })
    const rows = [
      { _id: 'job-8', recurrenceId: 'r-1', scheduledAt: 1 },
      { _id: 'job-9', recurrenceId: 'r-1', scheduledAt: 2 },
    ]
    expect([...bookedOnCards([series], rows, NOW).keys()]).toEqual(['job-9'])
    // Another day's list: its one visit of the series isn't the first.
    expect(bookedOnCards([series], [rows[0]], NOW).size).toBe(0)
    const unnamed = atHerSite({
      kind: 'series',
      result: { id: 'r-1' },
      booking: { ...series.booking, scheduledAt: 2 },
    })
    expect([...bookedOnCards([unnamed], rows, NOW).keys()]).toEqual(['job-9'])
    expect(bookedOnCards([unnamed], [rows[0]], NOW).size).toBe(0)
    // Its first visit moved to another time: still the one booked.
    expect([
      ...bookedOnCards(
        [unnamed],
        [
          {
            _id: 'job-9',
            recurrenceId: 'r-1',
            scheduledAt: 7,
            occurrenceAt: 2,
          },
        ],
        NOW,
      ).keys(),
    ]).toEqual(['job-9'])
  })

  test('a job the office has since put on another client: no line, as nothing moved it there', () => {
    const moved = atHerSite()
    expect(
      bookedOnCards([moved], [{ _id: 'job-1', clientName: 'Bob Smith' }], NOW)
        .size,
    ).toBe(0)
    expect([
      ...bookedOnCards(
        [moved],
        [{ _id: 'job-1', clientName: ' jane  NGUYEN ' }],
        NOW,
      ).keys(),
    ]).toEqual(['job-1'])
  })

  test('one made on a flagged booking is flagged too; none after Got it, or seven days', () => {
    const parent = atHerSite()
    const child = itemFor('u1', {
      dependsOn: parent.localId,
      state: 'sent',
      sentAt: NOW - 60_000,
      result: { id: 'job-child' },
    })
    const rows = [{ _id: 'job-1' }, { _id: 'job-child' }]
    expect([...bookedOnCards([parent, child], rows, NOW).keys()]).toEqual([
      'job-1',
      'job-child',
    ])
    const gotIt = { ...parent, gotIt: true as const }
    expect(
      bookedOnCards([gotIt, { ...child, gotIt: true }], rows, NOW).size,
    ).toBe(0)
    expect(
      bookedOnCards([parent, child], rows, parent.sentAt! + FLAG_KEEP_MS).size,
    ).toBe(1)
  })
})

describe('the sheet’s words', () => {
  test('at their site: the address typed was theirs; what was typed; who rang in the notes', () => {
    expect(bookedOnSheetOf([atHerSite()], { _id: 'job-1' }, NOW)).toEqual({
      localId: expect.any(String),
      clientId: 'c-jane',
      clientName: 'Jane Nguyen',
      series: null,
      why: '12 Wattle St, Bayswater was already Jane Nguyen’s, so this job was booked on Jane Nguyen, not on a new client.',
      typed: 'What was typed: Jane Nguyen, 0499 888 777.',
      inNotes: true,
    })
  })

  test('the caller line taken out of the notes by an Edit before it went: nothing says it is in them', () => {
    const edited = atHerSite({
      booking: bookingFor({
        property: { propertyId: P('p-jane') },
        notes: 'Side gate',
      }),
    })
    expect(bookedOnSheetOf([edited], { _id: 'job-1' }, NOW)?.inNotes).toBe(
      false,
    )
  })

  test('a job the office has since put on another client: no panel, as nothing moved it there', () => {
    const moved = atHerSite()
    expect(
      bookedOnSheetOf([moved], { _id: 'job-1', clientId: 'c-bob' }, NOW),
    ).toBeNull()
    expect(
      bookedOnSheetOf([moved], { _id: 'job-1', clientName: 'Bob Smith' }, NOW),
    ).toBeNull()
    expect(
      bookedOnSheetOf([moved], { _id: 'job-1', clientId: 'c-jane' }, NOW),
    ).not.toBeNull()
  })

  test('at a new site of theirs: the same name and what else they alone hold, and the site', () => {
    const words = bookedOnSheetOf([atNewSite()], { _id: 'job-1' }, NOW)
    expect(words).toMatchObject({
      why: 'Jane Nguyen has the same name and mobile, so this job was booked on Jane Nguyen, at a new site, 3 Elm St.',
      typed: 'What was typed: Jane Nguyen, 0499 888 777, jane@example.com.',
      inNotes: false,
    })
    for (const [evidence, said] of [
      [['name', 'email'], 'the same name and email'],
      [['name', 'mobile', 'email'], 'the same name, mobile and email'],
    ] as const) {
      expect(
        bookedOnSheetOf(
          [
            atNewSite({
              applied: { clientId: C('c-jane'), evidence: [...evidence] },
            }),
          ],
          { _id: 'job-1' },
          NOW,
        )?.why,
      ).toContain(`has ${said}, so`)
    }
  })

  test('one made on it: the move’s words, and who rang in its notes as it went with them, where they fitted', () => {
    const parent = atHerSite()
    const childWith = (notes: string) =>
      itemFor('u1', {
        dependsOn: parent.localId,
        state: 'sent',
        sentAt: NOW - 60_000,
        result: { id: 'job-child' },
        booking: bookingFor({ property: { local: parent.localId }, notes }),
        display: { ...DISPLAY, clientName: 'Jane Nguyen' },
      })
    expect(
      bookedOnSheetOf(
        [parent, childWith('Back door')],
        { _id: 'job-child' },
        NOW,
      ),
    ).toMatchObject({
      clientId: 'c-jane',
      why: expect.stringContaining('was already Jane Nguyen’s'),
      typed: 'What was typed: Jane Nguyen, 0499 888 777.',
      inNotes: true,
    })
    // Its own notes too long to take the line: it went without it.
    expect(
      bookedOnSheetOf(
        [parent, childWith('x'.repeat(990))],
        { _id: 'job-child' },
        NOW,
      )?.inNotes,
    ).toBe(false)
  })

  test('a Recurring Job’s: Open the Recurring Job, on its first visit or, unnamed, the visit booked, as its card', () => {
    const series = atHerSite({
      kind: 'series',
      result: { id: 'r-1', firstJobId: J('job-9') },
    })
    // Which Recurring Job: the one it made, for the Recurring Job view.
    expect(bookedOnSheetOf([series], { _id: 'job-9' }, NOW)?.series).toBe('r-1')
    expect(
      bookedOnSheetOf([series], { _id: 'job-8', recurrenceId: 'r-1' }, NOW),
    ).toBeNull()
    const unnamed = atHerSite({
      kind: 'series',
      result: { id: 'r-1' },
      booking: { ...series.booking, scheduledAt: 2 },
    })
    const visit = (id: string, at: number) => ({
      _id: id,
      recurrenceId: 'r-1',
      scheduledAt: at,
    })
    expect(bookedOnSheetOf([unnamed], visit('job-9', 2), NOW)).not.toBeNull()
    expect(bookedOnSheetOf([unnamed], visit('job-8', 1), NOW)).toBeNull()
    expect(bookedOnSheetOf([unnamed], visit('job-10', 3), NOW)).toBeNull()
  })

  test('nothing for a job no flagged booking made', () => {
    expect(bookedOnSheetOf([atHerSite()], { _id: 'job-2' }, NOW)).toBeNull()
    expect(
      bookedOnSheetOf([atHerSite({ gotIt: true })], { _id: 'job-1' }, NOW),
    ).toBeNull()
  })
})
