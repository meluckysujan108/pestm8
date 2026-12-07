import { describe, expect, test } from 'vitest'
import {
  BOOK_AS_NEW,
  BOOK_AS_NEW_ALERTS,
  BOOK_AS_NEW_NO_MOVE,
  BOOK_AS_NEW_NO_SIGNAL,
  BOOK_AS_NEW_UNSURE,
  bookAsNewAnswers,
  bookAsNewConfirm,
  bookAsNewFailed,
  bookAsNewLocked,
  bookAsNewWaiting,
  bookedAsNew,
  bookedOnCards,
  bookedOnLine,
  bookedOnSheetOf,
  movedOffFlags,
  putBackRefusalWords,
} from './bookedOn'
import { LIVE_LOCKS } from './bookAsNew'
import { UNAUTHENTICATED } from '#/lib/signInSettling'
import { PUT_BACK_REFUSALS } from './outboxItem'
import { FLAG_KEEP_MS } from './outboxSet'
import { DISPLAY, bookingFor, itemFor } from './outboxStore.fixtures'
import type { Id } from '../../../convex/_generated/dataModel'
import type { FlaggedJob } from './bookedOn'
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
      typedAs: 'Jane Nguyen, 0499 888 777',
      site: '12 Wattle St, Bayswater',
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

  test('the live sheet showing a flagged one-off’s job on another client by now (a tap whose answer this phone never kept, the office since): that booking, by the job’s own id, for the sheet to clear; never on the client it was moved onto, unknown, a Recurring Job’s, or one no longer flagged', () => {
    // At a new site of hers, the site it made known on the phone, as the
    // one made on it asked for it (sender.ts `siteOf`).
    const moved = atNewSite({
      result: { id: 'job-1', propertyId: P('p-made') },
    })
    const child = itemFor('u1', {
      dependsOn: moved.localId,
      state: 'sent',
      sentAt: NOW - 60_000,
      result: { id: 'job-child' },
      booking: bookingFor({ property: { local: moved.localId } }),
    })
    const all = [moved, child]
    /** The address typed, as the live sheet names the job's site. */
    const typedSite = {
      addressLine: '3 Elm St',
      suburb: 'Bayswater',
      postcode: '6053',
    }
    const at = (
      id: string,
      clientId?: string,
      clientName?: string,
      site: FlaggedJob['site'] | null = typedSite,
      propertyId: string | null = 'p-made',
    ) =>
      movedOffFlags(
        all,
        {
          _id: id,
          ...(clientId && { clientId }),
          ...(clientName !== undefined && { clientName }),
          ...(site !== null && { site }),
          ...(propertyId !== null && { propertyId }),
        },
        NOW,
      )
    // On a client with the name typed, however spelt, at the address typed,
    // however written, still at the site the chain made: the client a tap
    // whose answer was lost made, handed the site with the chain on it.
    expect(at('job-1', 'c-new', ' jane  NGUYEN')).toEqual([
      { localId: moved.localId, chain: true },
    ])
    expect(
      at('job-1', 'c-new', 'Jane Nguyen', {
        addressLine: '3 elm street',
        suburb: 'BAYSWATER',
        postcode: '6053',
      }),
    ).toEqual([{ localId: moved.localId, chain: true }])
    // One made on it, read by its own job, its flag its parent's move, and
    // the name typed on that one.
    expect(at('job-child', 'c-new', 'Jane Nguyen')).toEqual([
      { localId: child.localId, chain: true },
    ])
    // Another client of the same name, at another address (the office's
    // move of that job alone), or the sheet not knowing the job's address:
    // never by the name alone, so that booking alone, the rest of its chain
    // still where the move put them.
    expect(
      at('job-1', 'c-other', 'Jane Nguyen', {
        addressLine: '9 Oak Ave',
        suburb: 'Morley',
        postcode: '6062',
      }),
    ).toEqual([{ localId: moved.localId, chain: false }])
    expect(at('job-child', 'c-new', 'Jane Nguyen', null)).toEqual([
      { localId: child.localId, chain: false },
    ])
    expect(at('job-child', 'c-new', 'Jane Nguyen', typedSite, null)).toEqual([
      { localId: child.localId, chain: false },
    ])
    // On anyone else (the office moved that job alone since), or a client
    // whose name the sheet doesn't have: that booking alone.
    expect(at('job-1', 'c-bob', 'Bob Smith')).toEqual([
      { localId: moved.localId, chain: false },
    ])
    expect(at('job-child', 'c-bob', 'Bob Smith')).toEqual([
      { localId: child.localId, chain: false },
    ])
    expect(at('job-1', 'c-new')).toEqual([
      { localId: moved.localId, chain: false },
    ])
    expect(at('job-1', 'c-new', '')).toEqual([
      { localId: moved.localId, chain: false },
    ])
    // Nothing of a new client typed: no tap could have made one.
    expect(
      movedOffFlags(
        [{ ...moved, typed: undefined }],
        {
          _id: 'job-1',
          clientId: 'c-new',
          clientName: 'Jane Nguyen',
          site: typedSite,
          propertyId: 'p-made',
        },
        NOW,
      ),
    ).toEqual([{ localId: moved.localId, chain: false }])
    expect(at('job-1', 'c-jane', 'Jane Nguyen')).toEqual([])
    expect(at('job-1')).toEqual([])
    expect(
      movedOffFlags(all, { _id: 'job-x', clientName: 'Bob Smith' }, NOW),
    ).toEqual([])
    // By a request id alone, as a card may: never.
    expect(
      movedOffFlags(
        all,
        { _id: 'job-x', clientRequestId: moved.requestId, clientId: 'c-new' },
        NOW,
      ),
    ).toEqual([])
    const series = atHerSite({ kind: 'series', result: { id: 'job-1' } })
    expect(
      movedOffFlags([series], { _id: 'job-1', clientId: 'c-new' }, NOW),
    ).toEqual([])
    for (const done of [
      { gotIt: true as const },
      { putBack: true as const },
      { noMove: true as const },
    ]) {
      expect(
        movedOffFlags(
          [{ ...moved, ...done }],
          { _id: 'job-1', clientId: 'c-new' },
          NOW,
        ),
      ).toEqual([])
    }
  })

  test('one job of a chain the office has put on a client it made by hand with the name typed, at the address typed: that booking alone, never its chain, which no tap could have split; the rest keep their flags and their cards’ lines', () => {
    const madeOn = (parent: OutboxItem) =>
      itemFor('u1', {
        dependsOn: parent.localId,
        state: 'sent',
        sentAt: NOW - 60_000,
        result: { id: 'job-child' },
        booking: bookingFor({ property: { local: parent.localId } }),
        display: { ...DISPLAY, clientName: 'Jane Nguyen' },
      })
    const office = (
      id: string,
      site: FlaggedJob['site'],
      propertyId = 'p-office',
    ): FlaggedJob => ({
      _id: id,
      clientId: 'c-office',
      clientName: 'Jane Nguyen',
      propertyId,
      site,
    })
    const wattle = {
      addressLine: '12 Wattle St',
      suburb: 'Bayswater',
      postcode: '6053',
    }
    const elm = {
      addressLine: '3 Elm St',
      suburb: 'Bayswater',
      postcode: '6053',
    }
    // Moved onto her own site with one made on it: never offered (the
    // server refuses to split the caller), so no tap moved either. Her site
    // known as the one made on it went to it (sender.ts `siteOf`).
    const own = atHerSite({ result: { id: 'job-1', propertyId: P('p-jane') } })
    const ownChild = madeOn(own)
    for (const [item, job] of [
      [ownChild, 'job-child'],
      [own, 'job-1'],
    ] as const) {
      expect(movedOffFlags([own, ownChild], office(job, wattle), NOW)).toEqual([
        { localId: item.localId, chain: false },
      ])
    }
    // Cleared alone, the other, still on her, keeps its flag and its line.
    const left = [own, { ...ownChild, noMove: true as const }]
    expect([
      ...bookedOnCards(
        left,
        [
          { _id: 'job-1', clientName: 'Jane Nguyen' },
          { _id: 'job-child', clientName: 'Jane Nguyen' },
        ],
        NOW,
      ).keys(),
    ]).toEqual(['job-1'])
    expect(
      bookedOnSheetOf(
        left,
        { _id: 'job-1', clientId: 'c-jane', clientName: 'Jane Nguyen' },
        NOW,
      ),
    ).not.toBeNull()
    // Her own site itself on the client with the name typed (handed over
    // with every one of the chain there, by a tap on another booking of the
    // same caller's that made it): the chain.
    expect(
      movedOffFlags(
        [own, ownChild],
        office('job-child', wattle, 'p-jane'),
        NOW,
      ),
    ).toEqual([{ localId: ownChild.localId, chain: true }])
    // At a site the move made: on the office's client at another site of
    // its own, that booking alone, parent or child.
    const made = atNewSite({ result: { id: 'job-1', propertyId: P('p-made') } })
    const madeChild = madeOn(made)
    expect(
      movedOffFlags([made, madeChild], office('job-child', elm), NOW),
    ).toEqual([{ localId: madeChild.localId, chain: false }])
    expect(movedOffFlags([made, madeChild], office('job-1', elm), NOW)).toEqual(
      [{ localId: made.localId, chain: false }],
    )
    // The site it made not known on the phone: never the chain on a guess.
    const unasked = atNewSite()
    expect(
      movedOffFlags(
        [unasked, madeOn(unasked)],
        office('job-1', elm, 'p-made'),
        NOW,
      ),
    ).toEqual([{ localId: unasked.localId, chain: false }])
    // Alone in its chain: put back by a lost tap wherever PestM8 left it (a
    // new site of the client made, off her own), as by the office, it alone
    // either way.
    expect(movedOffFlags([own], office('job-1', wattle), NOW)).toEqual([
      { localId: own.localId, chain: true },
    ])
    // A newer build's booking made on it (the sheet passes them too) makes
    // a chain: that booking alone. Never one of a newer build's itself, and
    // never a flag read through one: as the panel and the cards read them.
    const newer = { ...madeOn(own), v: 2 }
    expect(movedOffFlags([own, newer], office('job-1', wattle), NOW)).toEqual([
      { localId: own.localId, chain: false },
    ])
    expect(
      movedOffFlags([own, newer], office('job-child', wattle), NOW),
    ).toEqual([])
    const newerRoot = { ...own, v: 2 }
    expect(
      movedOffFlags(
        [newerRoot, ownChild],
        office('job-child', wattle, 'p-jane'),
        NOW,
      ),
    ).toEqual([])
  })

  test('at a new site of theirs: the same name and what else they alone hold, and the site', () => {
    const words = bookedOnSheetOf([atNewSite()], { _id: 'job-1' }, NOW)
    expect(words).toMatchObject({
      why: 'Jane Nguyen has the same name and mobile, so this job was booked on Jane Nguyen, at a new site, 3 Elm St.',
      typed: 'What was typed: Jane Nguyen, 0499 888 777, jane@example.com.',
      typedAs: 'Jane Nguyen, 0499 888 777, jane@example.com',
      site: '3 Elm St, Bayswater',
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

describe('“Book as a new client instead”’s words (2c-J J4)', () => {
  const words = { clientName: 'Jane Nguyen', site: '12 Wattle St, Bayswater' }

  test('the button, and its place with no signal or no move known; never that there was no move, which the panel above has just described', () => {
    expect(BOOK_AS_NEW).toBe('Book as a new client instead')
    expect(BOOK_AS_NEW_NO_SIGNAL).toBe(
      'Booking it as a new client needs signal.',
    )
    expect(BOOK_AS_NEW_NO_MOVE).toBe(
      'PestM8 can’t book this job as a new client from here, so it stays as it is.',
    )
    expect(BOOK_AS_NEW_NO_MOVE).not.toMatch(/no record|nothing to put back/)
    expect(BOOK_AS_NEW_UNSURE).toBe(
      'This phone’s storage isn’t answering, so PestM8 can’t tell yet whether this phone kept that. Reload PestM8 to see where it is.',
    )
  })

  test('the lines that can take the button’s place with no tap fit one line of the panel at 375 (319px of 13px type, about 50 characters), as the button does', () => {
    for (const line of [
      BOOK_AS_NEW_NO_SIGNAL,
      putBackRefusalWords('NO_ACCESS', words),
      ...LIVE_LOCKS.map(bookAsNewLocked),
    ]) {
      expect(line.length).toBeLessThanOrEqual(51)
    }
  })

  test('the job as the live sheet shows it, before any tap: why it can’t move, in one line, each its own; never a code', () => {
    expect(LIVE_LOCKS.map(bookAsNewLocked)).toEqual([
      'It’s on another client now, so it can’t move.',
      // Still the client's, at another of their sites: never that it is on
      // another client.
      'It’s at another site now, so it can’t move.',
      'It’s a Recurring Job’s visit now, so it can’t move.',
      'This job has been invoiced, so it can’t move.',
      'This job has been marked paid, so it can’t move.',
      'This job has a report, so it can’t move.',
      // Another booked with it there: never that this job has one.
      'Another job here has a report, so it can’t move.',
    ])
  })

  test('the room an answer needs, held once its question is closed with the call out: every line it can put in the button’s place, and every amber line it can bring under the buttons', () => {
    const panel = { clientName: 'Jane Nguyen', site: '12 Wattle St, Bayswater' }
    const lines = bookAsNewAnswers(panel)
    expect(lines).toContain(BOOK_AS_NEW_NO_MOVE)
    for (const code of [...PUT_BACK_REFUSALS, 'BOOKED_WITH_MOVED'] as const) {
      expect(lines).toContain(putBackRefusalWords(code, panel))
    }
    for (const code of [
      'offline',
      'unreachable',
      'INVALID_EMAIL',
      'INVALID_PHONE',
      'INVALID_ABN',
      UNAUTHENTICATED,
      'MFA_ENROLMENT_REQUIRED',
      'NOT_FOUND',
      'NOT_FOUND_OR_SOMETHING_NEW',
      null,
    ]) {
      expect(BOOK_AS_NEW_ALERTS).toContain(bookAsNewFailed(code))
    }
    expect(BOOK_AS_NEW_ALERTS).toContain(BOOK_AS_NEW_UNSURE)
  })

  test('waiting for those booked with it: one or more, both or all', () => {
    expect(bookAsNewWaiting(1, 2)).toBe(
      'Another job booked with this one is still on this phone, not sent yet. Once it’s sent, both can be booked as a new client instead.',
    )
    expect(bookAsNewWaiting(1, 3)).toContain('Once it’s sent, all 3 can')
    expect(bookAsNewWaiting(2, 3)).toBe(
      '2 jobs booked with this one are still on this phone, not sent yet. Once they’re sent, all 3 can be booked as a new client instead.',
    )
    // The person's others for the same caller, booked on their own (two New
    // Job taps), among those waiting: never that they were booked with it
    // (R7-4), only that they are jobs for that client, as each one is.
    expect(bookAsNewWaiting(1, 2, 'Jane Nguyen')).toBe(
      'Another job for Jane Nguyen is still on this phone, not sent yet. Once it’s sent, both can be booked as a new client instead.',
    )
    expect(bookAsNewWaiting(2, 3, 'Jane Nguyen')).toBe(
      '2 jobs for Jane Nguyen are still on this phone, not sent yet. Once they’re sent, all 3 can be booked as a new client instead.',
    )
    expect(bookAsNewWaiting(1, 2, ' ')).toContain('Another job for the client')
  })

  test('every refusal that stands for the chain has its own words, naming the client, never a code', () => {
    const kept = [...PUT_BACK_REFUSALS, 'BOOKED_WITH_MOVED'] as const
    const said = kept.map((code) => putBackRefusalWords(code, words))
    expect(new Set(said).size).toBe(kept.length)
    for (const line of said) {
      expect(line).not.toMatch(/[A-Z]{2,}_/)
      expect(line).toMatch(/[.]$/)
    }
    expect(putBackRefusalWords('JOB_HAS_FOLLOW_UPS', words)).toBe(
      'Other jobs at 12 Wattle St, Bayswater were booked on Jane Nguyen the same way, so this one can’t move on its own. Sort them out from Jane Nguyen’s sheet.',
    )
    expect(putBackRefusalWords('JOB_INVOICED', words)).toBe(
      'This job has been invoiced to Jane Nguyen, so it stays on Jane Nguyen.',
    )
    // The record, never who paid: on a booking moved by mistake, that is
    // most likely who rang, not the client it was moved onto.
    expect(putBackRefusalWords('JOB_PAID', words)).toBe(
      'This job has been marked paid as Jane Nguyen’s, so it stays on Jane Nguyen.',
    )
    expect(putBackRefusalWords('JOB_PAID', words)).not.toMatch(/paid for by/)
    expect(putBackRefusalWords('NO_ACCESS', words)).toBe(
      'Only someone who can edit this job can move it.',
    )
    // Booked with one the office has moved since: never that others are
    // still at the site with it, which that one isn't.
    const moved = putBackRefusalWords('BOOKED_WITH_MOVED', words)
    expect(moved).toBe(
      'A job booked with this one has been moved since, so this one can’t be booked as a new client from here. Sort it out from Jane Nguyen’s sheet.',
    )
    expect(moved).not.toMatch(/Other jobs|12 Wattle St/)
  })

  test('a failure says why, and nothing about a reply; anything unknown asks for signal', () => {
    expect(bookAsNewFailed('offline')).toBe(
      'Could not book it as a new client: this phone has no signal. Try again when you have signal.',
    )
    expect(bookAsNewFailed('INVALID_EMAIL')).toContain(
      'the email typed isn’t a real address',
    )
    expect(bookAsNewFailed('INVALID_EMAIL')).toBe(
      'Could not book it as a new client: the email typed isn’t a real address, so PestM8 can’t make a client from it. Add the client from Clients, then choose their site in Edit → Job details.',
    )
    expect(bookAsNewFailed('NOT_FOUND')).toBe(
      'Could not book it as a new client: this job has been deleted since. Close it and look again.',
    )
    expect(bookAsNewFailed(null)).toBe(
      'Could not book it as a new client. Check your signal and try again.',
    )
    expect(bookAsNewFailed('SOMETHING_NEW')).toBe(bookAsNewFailed(null))
    // A network with no answer from PestM8 (keeper.ts `LineDown`) is never
    // called "no signal".
    expect(bookAsNewFailed('unreachable')).toBe(
      'Could not book it as a new client: PestM8 couldn’t be reached. Try again in a moment.',
    )
    expect(bookAsNewFailed('unreachable')).not.toMatch(/signal/)
    const codes = [
      'offline',
      'unreachable',
      'INVALID_EMAIL',
      'INVALID_PHONE',
      'INVALID_ABN',
      'Unauthenticated',
      'MFA_ENROLMENT_REQUIRED',
      'NOT_FOUND',
      null,
    ]
    // Each code it words says its own, never the default's.
    for (const code of codes.filter((each) => each !== null)) {
      expect(bookAsNewFailed(code)).not.toBe(bookAsNewFailed(null))
    }
    for (const code of codes) {
      const line = bookAsNewFailed(code)
      expect(line).not.toMatch(/reply|email us|write/i)
      // What happened, then what to do: a second sentence, always.
      expect(line.split(/(?<=[.]) (?=[A-Z])/)).toHaveLength(2)
    }
  })

  test('the confirm: the question, what happens and that it can’t be undone, the verb again, and a way out that keeps it', () => {
    const typed = {
      clientName: 'Jane Nguyen',
      typedAs: 'Jane Nguyen, 0499 888 777',
      site: '3 Elm St, Bayswater',
    }
    // Always with any others still at the site booked on her the same way:
    // the server's hand-over carries every one there (rule 7), a second
    // phone's included, which this one can't see, as it can't see one the
    // office has moved since; so never a count it can't promise, and never
    // only "this job" where more may go.
    expect(bookAsNewConfirm(typed)).toEqual({
      title: 'Book this job as a new client?',
      body: 'PestM8 makes a new client from what was typed — Jane Nguyen, 0499 888 777 — and moves this job off Jane Nguyen onto the new client, with any others still at 3 Elm St, Bayswater that were booked on Jane Nguyen the same way. It can’t be undone from here.',
      confirm: 'Book as a new client',
      cancel: 'Keep it on Jane Nguyen',
    })
    expect(bookAsNewConfirm(typed).body).not.toMatch(/\d other/)
  })

  test('gone through: the panel’s words, with what was typed, and those carried with it as the confirm said', () => {
    const typed = { typedAs: 'Jane Nguyen, 0499 888 777' }
    expect(bookedAsNew(typed)).toEqual({
      heading: 'Booked on a new client instead',
      text: 'This job, and any booked the same way still at the same address, are on a new client: Jane Nguyen, 0499 888 777.',
    })
  })

  test('gone through, they take the place of the move’s words, held unseen under them, so they are shorter than those for every booking a row is drawn on, however short its client’s name and address (a CoreText wrap probe of 175 mixes, every half pixel from 200 to 420px in SF, Helvetica and Arial, found none a line taller)', () => {
    // The same words for one alone and for a chain, as others the phone
    // can't see may go with it (the server's rule 7): at a new site of
    // theirs, and at theirs (the probe's mixes had suburbs as short as "Ab"
    // and, at theirs, nothing typed but the name). The shortest name and
    // address the move can name, each way it can have found them, the
    // caller line in the notes or not.
    const at = (
      name: string,
      address: string,
      suburb: string,
      evidence: Array<'mobile' | 'email'>,
      herSite: boolean,
    ) =>
      atHerSite({
        booking: bookingFor({
          property: herSite
            ? { propertyId: P('p-jane') }
            : {
                newProperty: {
                  clientId: C('c-jane'),
                  addressLine: address,
                  suburb,
                  state: 'WA',
                  postcode: '6100',
                },
              },
        }),
        display: { ...DISPLAY, clientName: name },
        applied: {
          clientId: C('c-jane'),
          evidence: herSite ? ['name', 'site'] : ['name', ...evidence],
        },
        typed: {
          property: {
            newClient: {
              clientName: name,
              kind: 'person',
              addressLine: address,
              suburb,
              state: 'WA',
              postcode: '6100',
              ...(evidence.includes('mobile') && { phone: '0499 888 777' }),
              ...(evidence.includes('email') && { email: 'a@b.au' }),
            },
          },
          notes: '',
        },
      })
    let checked = 0
    for (const name of ['Al', 'Al Wu', 'Jane Nguyen']) {
      for (const [address, suburb] of [
        ['1 A St', 'East Victoria Park'],
        ['3 Elm St', 'East Victoria Park'],
        ['118 Great Eastern Hwy', 'Bayswater'],
      ]) {
        for (const evidence of [
          ['mobile'],
          ['email'],
          ['mobile', 'email'],
        ] as const) {
          for (const herSite of [false, true]) {
            const said = bookedOnSheetOf(
              [at(name, address, suburb, [...evidence], herSite)],
              { _id: 'job-1' },
              NOW,
            )!
            const moved = [said.why, said.typed].join(' ')
            expect(bookedAsNew(said).text.length).toBeLessThan(moved.length)
            checked++
          }
        }
      }
    }
    expect(checked).toBe(54)
  })
})
