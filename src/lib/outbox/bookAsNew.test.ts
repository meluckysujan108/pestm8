import { describe, expect, test } from 'vitest'
import { ConvexError } from 'convex/values'
import {
  LIVE_LOCKS,
  ROW_GATES,
  bookAsNewAnswer,
  bookAsNewClientOf,
  bookAsNewOf,
  liveLockFor,
  liveLockOf,
  siteMatesOf,
  typedClientOf,
} from './bookAsNew'
import { putBackDecision } from './outboxStore'
import { UNAUTHENTICATED } from '#/lib/signInSettling'
import { bookAsNewFailed } from './bookedOn'
import { PUT_BACK_REFUSALS } from './outboxItem'
import { FLAG_KEEP_MS } from './outboxSet'
import { DISPLAY, bookingFor, itemFor } from './outboxStore.fixtures'
import type { Id } from '../../../convex/_generated/dataModel'
import type { LiveLock } from './bookAsNew'
import type { OutboxItem, PutBackRefusal, TypedBooking } from './outboxItem'

/**
 * "Book as a new client instead" (2c-J J4): whether the panel offers it,
 * what a tap sends, and what the server's answer comes to (bookAsNew.ts),
 * held to the orchestrator's F1–F3 and the server's contract
 * (convex/jobs.ts `bookAsNewClient`).
 */

const C = (id: string) => id as Id<'clients'>
const P = (id: string) => id as Id<'properties'>
const NOW = 20 * 86_400_000
const LIVE = { canEdit: true, online: true }

/** Jane Nguyen as typed, with fields left out as New Job leaves them out,
 * and one an older build stored as undefined. */
const TYPED: TypedBooking = {
  property: {
    newClient: {
      clientName: 'Jane Nguyen',
      kind: 'person',
      addressLine: '3 Elm St',
      suburb: 'Bayswater',
      state: 'WA',
      postcode: '6053',
      phone: '0499 888 777',
      email: undefined,
    },
  },
  notes: '',
}

/** The address typed, as the live sheet names a job's site. */
const TYPED_SITE = {
  addressLine: '3 Elm St',
  suburb: 'Bayswater',
  postcode: '6053',
}

/** Sent an hour ago, moved by the server's rule onto Jane: at a new site
 * of hers (the parent-made site, `newProperty`), unless `at` says her own. */
function moved(
  extra: Partial<OutboxItem> = {},
  at: 'new-site' | 'her-site' = 'new-site',
): OutboxItem {
  return itemFor('u1', {
    state: 'sent',
    sentAt: NOW - 3_600_000,
    result: { id: 'job-1' },
    booking: bookingFor({
      property:
        at === 'her-site'
          ? { propertyId: P('p-jane') }
          : {
              newProperty: {
                clientId: C('c-jane'),
                addressLine: '3 Elm St',
                suburb: 'Bayswater',
                state: 'WA',
                postcode: '6053',
              },
            },
    }),
    display: { ...DISPLAY, clientName: 'Jane Nguyen' },
    applied: { clientId: C('c-jane'), evidence: ['name', 'mobile'] },
    typed: TYPED,
    ...extra,
  })
}

/** Made on `parent` (2c-I), sent unless said. */
function madeOn(parent: OutboxItem, extra: Partial<OutboxItem> = {}) {
  return itemFor('u1', {
    dependsOn: parent.localId,
    state: 'sent',
    sentAt: NOW - 60_000,
    result: { id: 'job-2' },
    booking: bookingFor({ property: { local: parent.localId } }),
    display: { ...DISPLAY, clientName: 'Jane Nguyen' },
    ...extra,
  })
}

const gateOf = (
  item: OutboxItem,
  items: Array<OutboxItem>,
  live: Parameters<typeof bookAsNewOf>[3] = LIVE,
) => bookAsNewOf(item.localId, items, NOW, live).gate

describe('the gate (F1)', () => {
  test('offered on a flagged one-off whose chain is all sent, with a new client typed, the person able to edit, and signal', () => {
    const one = moved()
    expect(bookAsNewOf(one.localId, [one], NOW, LIVE)).toEqual({
      gate: 'offer',
      refused: null,
      locked: null,
      putBack: false,
      noMove: false,
      waiting: 0,
      total: 1,
      mates: 0,
      matesWaiting: 0,
    })
    // Alone at her own site: offered too (the server makes a new site).
    const own = moved({}, 'her-site')
    expect(gateOf(own, [own])).toBe('offer')
  })

  test('a chain at a site the move made: offered from each of them once all are sent', () => {
    const parent = moved()
    const child = madeOn(parent)
    expect(gateOf(parent, [parent, child])).toBe('offer')
    expect(gateOf(child, [parent, child])).toBe('offer')
    expect(bookAsNewOf(child.localId, [parent, child], NOW, LIVE).total).toBe(2)
  })

  test('chain-waiting while one booked with it isn’t sent: waiting, needing a look, or being sent', () => {
    const parent = moved()
    for (const state of ['waiting', 'needsLook', 'sending'] as const) {
      const child = madeOn(parent, { state, sentAt: null, result: null })
      expect(
        bookAsNewOf(parent.localId, [parent, child], NOW, LIVE),
      ).toMatchObject({ gate: 'chain-waiting', waiting: 1, total: 2 })
    }
  })

  test('a newer build’s booking of the chain, read by what every build keeps: not sent, it holds the button back; sent, it counts; of a kind unknown here, never offered; and nothing of a new client is ever read from one', () => {
    const parent = moved()
    const newer = (extra: Partial<OutboxItem> = {}) =>
      madeOn(parent, {
        v: 2,
        state: 'waiting',
        sentAt: null,
        result: null,
        ...extra,
      })
    expect(
      bookAsNewOf(parent.localId, [parent, newer()], NOW, LIVE),
    ).toMatchObject({ gate: 'chain-waiting', waiting: 1, total: 2 })
    const sent = newer({ state: 'sent', sentAt: NOW - 60_000 })
    expect(gateOf(parent, [parent, sent])).toBe('offer')
    expect(gateOf(parent, [parent, { ...sent, kind: 'visit-plan' }])).toBe(
      'series',
    )
    // Made on a newer build's booking: its typed client is never read.
    const root = { ...moved(), v: 2 }
    const child = madeOn(root)
    expect(gateOf(child, [root, child])).not.toBe('offer')
    expect(bookAsNewClientOf(child.localId, [root, child])).toBeNull()
  })

  test('series: a Recurring Job, or one in its chain', () => {
    const series = moved({ kind: 'series', result: { id: 'r-1' } })
    expect(gateOf(series, [series])).toBe('series')
    const parent = moved()
    const visits = madeOn(parent, { kind: 'series', result: { id: 'r-2' } })
    expect(gateOf(parent, [parent, visits])).toBe('series')
  })

  test('own-site-chain: moved onto her own site with others booked there with it, never offered', () => {
    const parent = moved({}, 'her-site')
    const child = madeOn(parent)
    expect(gateOf(parent, [parent, child])).toBe('own-site-chain')
    expect(gateOf(child, [parent, child])).toBe('own-site-chain')
  })

  test('no-typed: a New site for a client chosen, moved, has no new client to make', () => {
    const site = moved({
      typed: {
        property: {
          newProperty: {
            clientId: C('c-other'),
            addressLine: '3 Elm St',
            suburb: 'Bayswater',
            state: 'WA',
            postcode: '6053',
          },
        },
        notes: '',
      },
    })
    expect(gateOf(site, [site])).toBe('no-typed')
    const bare = moved({ typed: undefined })
    expect(gateOf(bare, [bare])).toBe('no-typed')
  })

  test('refused: kept on the chain, outranking the person, the chain and the signal, so a reload keeps its words', () => {
    const parent = moved({ putBackRefused: 'JOB_HAS_FOLLOW_UPS' })
    const child = madeOn(parent, { putBackRefused: 'JOB_HAS_FOLLOW_UPS' })
    expect(
      bookAsNewOf(child.localId, [parent, child], NOW, LIVE),
    ).toMatchObject({ gate: 'refused', refused: 'JOB_HAS_FOLLOW_UPS' })
    expect(
      gateOf(parent, [parent, child], { canEdit: false, online: false }),
    ).toBe('refused')
  })

  test('done: put back (on it, or on the one it was made on), its flag gone (Got it, its seven days, NOT_ALLOWED), or not on the phone', () => {
    const parent = moved({ putBack: true })
    const child = madeOn(parent)
    expect(gateOf(child, [parent, child])).toBe('done')
    expect(gateOf(parent, [parent, child])).toBe('done')
    const gotIt = moved({ gotIt: true })
    expect(gateOf(gotIt, [gotIt])).toBe('done')
    const noMove = moved({ noMove: true })
    expect(bookAsNewOf(noMove.localId, [noMove], NOW, LIVE)).toMatchObject({
      gate: 'done',
      noMove: true,
    })
    const old = moved({ sentAt: NOW - FLAG_KEEP_MS })
    expect(gateOf(old, [old])).toBe('done')
    expect(bookAsNewOf('gone', [], NOW, LIVE).gate).toBe('done')
  })

  test('not-editable: the live sheet says the person can’t change the job; unknown on the copy kept on the phone', () => {
    const one = moved()
    expect(gateOf(one, [one], { canEdit: false, online: true })).toBe(
      'not-editable',
    )
    expect(gateOf(one, [one], { canEdit: undefined, online: false })).toBe(
      'no-signal',
    )
  })

  test('refused by the job as the live sheet shows it (on another client by now, a Recurring Job’s visit, invoiced, paid, with a report: `liveLockFor`, `liveLockOf`), before any tap: outranking the person, the chain and the signal, never a refusal kept, which outranks it, and never kept itself', () => {
    const one = moved()
    for (const locked of LIVE_LOCKS) {
      expect(
        bookAsNewOf(one.localId, [one], NOW, { ...LIVE, locked }),
      ).toMatchObject({ gate: 'refused', refused: null, locked })
      expect(
        gateOf(one, [one], { canEdit: false, online: false, locked }),
      ).toBe('refused')
      const parent = moved()
      const child = madeOn(parent, { state: 'needsLook', sentAt: null })
      expect(
        bookAsNewOf(parent.localId, [parent, child], NOW, {
          ...LIVE,
          locked,
        }).gate,
      ).toBe('refused')
    }
    // A refusal kept is the server's word: it outranks the sheet's.
    const kept = moved({ putBackRefused: 'JOB_HAS_REPORT' })
    expect(
      bookAsNewOf(kept.localId, [kept], NOW, {
        ...LIVE,
        locked: 'JOB_INVOICED',
      }),
    ).toMatchObject({
      gate: 'refused',
      refused: 'JOB_HAS_REPORT',
      locked: null,
    })
    // Nothing that lasts more: a Recurring Job, nobody typed.
    const series = moved({ kind: 'series', result: { id: 'r-1' } })
    expect(
      bookAsNewOf(series.localId, [series], NOW, {
        ...LIVE,
        locked: 'JOB_IN_SERIES',
      }).gate,
    ).toBe('series')
    expect(
      bookAsNewOf(one.localId, [one], NOW, { ...LIVE, locked: null }).gate,
    ).toBe('offer')
  })

  test('the live sheet’s job as the server reads it: a Recurring Job’s visit, or a one-off made one since (stopped from it too), first; then invoiced or paid; else nothing', () => {
    const job = { _id: 'job-1' }
    expect(liveLockOf({ ...job, status: 'scheduled' })).toBeNull()
    expect(liveLockOf({ ...job, status: 'complete' })).toBeNull()
    expect(liveLockOf({ ...job, status: 'invoiced' })).toBe('JOB_INVOICED')
    expect(liveLockOf({ ...job, status: 'paid' })).toBe('JOB_PAID')
    expect(
      liveLockOf({ ...job, status: 'scheduled', recurrenceId: 'r-1' }),
    ).toBe('JOB_IN_SERIES')
    expect(liveLockOf({ ...job, status: 'scheduled', occurrenceAt: NOW })).toBe(
      'JOB_IN_SERIES',
    )
    expect(liveLockOf({ ...job, status: 'paid', recurrenceId: 'r-1' })).toBe(
      'JOB_IN_SERIES',
    )
  })

  test('a report on the job, as its Report & photos card lists the site’s (a draft included): refused (JOB_HAS_REPORT), after a Recurring Job’s visit, invoiced or paid, as the server asks; another job’s report, none, or none read yet, nothing', () => {
    const job = { _id: 'job-1', status: 'complete' }
    const ours = { jobId: 'job-1' }
    const theirs = { jobId: 'job-9' }
    expect(liveLockOf(job, [theirs, ours])).toBe('JOB_HAS_REPORT')
    expect(liveLockOf(job, [theirs, {}])).toBeNull()
    expect(liveLockOf(job, [])).toBeNull()
    expect(liveLockOf(job, undefined)).toBeNull()
    expect(liveLockOf({ ...job, status: 'invoiced' }, [ours])).toBe(
      'JOB_INVOICED',
    )
    expect(liveLockOf({ ...job, status: 'paid' }, [ours])).toBe('JOB_PAID')
    expect(liveLockOf({ ...job, recurrenceId: 'r-1' }, [ours])).toBe(
      'JOB_IN_SERIES',
    )
  })

  test('the live sheet showing the job on another client than the one the move put it on: refused (JOB_MOVED), first, as the server asks; on a client with the name typed at the address typed (the one a lost tap made), nothing, as a tap is answered as done before anything else; still hers, or her client not known, the job’s own', () => {
    const one = moved()
    const items = [one]
    const at = (clientId?: string, clientName?: string, site = TYPED_SITE) =>
      liveLockFor(
        one.localId,
        items,
        C('c-jane'),
        { clientId, clientName, site },
        null,
      )
    // The office's: another client, whoever they are.
    expect(at('c-bob', 'Bob Smith')).toBe('JOB_MOVED')
    expect(at('c-bob')).toBe('JOB_MOVED')
    expect(
      liveLockFor(
        one.localId,
        items,
        C('c-jane'),
        { clientId: 'c-bob', clientName: 'Bob Smith', site: TYPED_SITE },
        'JOB_HAS_REPORT',
      ),
    ).toBe('JOB_MOVED')
    // The client a lost tap made: the name typed, however spaced or cased,
    // at the address typed, however written (the server leaves every job it
    // puts back there).
    expect(at('c-new', ' jane  NGUYEN ')).toBeNull()
    expect(
      at('c-new', 'Jane Nguyen', {
        addressLine: '3 elm street',
        suburb: 'BAYSWATER',
        postcode: '6053',
      }),
    ).toBeNull()
    expect(
      liveLockFor(
        one.localId,
        items,
        C('c-jane'),
        { clientId: 'c-new', clientName: 'Jane Nguyen', site: TYPED_SITE },
        'JOB_HAS_REPORT',
      ),
    ).toBeNull()
    // Another client of the same name, at another address: the office's.
    expect(
      at('c-other', 'Jane Nguyen', {
        addressLine: '9 Oak Ave',
        suburb: 'Morley',
        postcode: '6062',
      }),
    ).toBe('JOB_MOVED')
    // Where the sheet doesn't know the job's address: never by the name
    // alone.
    expect(
      liveLockFor(
        one.localId,
        items,
        C('c-jane'),
        { clientId: 'c-new', clientName: 'Jane Nguyen' },
        null,
      ),
    ).toBe('JOB_MOVED')
    // Still hers, or her client not known (the copy kept on the phone): the
    // job's own.
    expect(at('c-jane', 'Jane Nguyen')).toBeNull()
    expect(at(undefined, 'Bob Smith')).toBeNull()
    expect(
      liveLockFor(
        one.localId,
        items,
        C('c-jane'),
        { clientId: 'c-jane', clientName: 'Jane Nguyen', site: TYPED_SITE },
        'JOB_INVOICED',
      ),
    ).toBe('JOB_INVOICED')
    // Nothing typed to tell a lost tap's client by: the office's.
    const chosen = moved({ typed: undefined })
    expect(
      liveLockFor(
        chosen.localId,
        [chosen],
        C('c-jane'),
        { clientId: 'c-new', clientName: 'Jane Nguyen', site: TYPED_SITE },
        null,
      ),
    ).toBe('JOB_MOVED')
  })

  test('one of a chain on a client with the name typed at the address typed: still at the site the chain was booked at (a lost tap’s hand-over), nothing, as a tap is answered as done; at another site (the office made that client by hand and moved that job alone), refused (JOB_MOVED), never offered for PestM8 to refuse with the rest of the chain’s buttons', () => {
    // At a site the move made, known as the one made on it asked for it.
    const parent = moved({ result: { id: 'job-1', propertyId: P('p-made') } })
    const child = madeOn(parent)
    const items = [parent, child]
    const on = (
      item: OutboxItem,
      propertyId?: string,
      all: Array<OutboxItem> = items,
    ) =>
      liveLockFor(
        item.localId,
        all,
        C('c-jane'),
        {
          clientId: 'c-new',
          clientName: 'Jane Nguyen',
          propertyId,
          site: TYPED_SITE,
        },
        null,
      )
    expect(on(parent, 'p-made')).toBeNull()
    expect(on(child, 'p-made')).toBeNull()
    expect(on(parent, 'p-office')).toBe('JOB_MOVED')
    expect(on(child, 'p-office')).toBe('JOB_MOVED')
    // The job's site not known, or the chain's: never offered on a guess.
    expect(on(parent)).toBe('JOB_MOVED')
    const unasked = moved()
    expect(on(unasked, 'p-made', [unasked, madeOn(unasked)])).toBe('JOB_MOVED')
    // A newer build's booking made on it makes a chain too.
    const newer = madeOn(unasked, { v: 2 })
    expect(on(unasked, 'p-made', [unasked, newer])).toBe('JOB_MOVED')
    expect(on(unasked, 'p-made', [unasked])).toBeNull()
    // Moved onto her own site with one made on it, the office's client at
    // another site: the same.
    const own = moved(
      { result: { id: 'job-1', propertyId: P('p-jane') } },
      'her-site',
    )
    const ownChild = madeOn(own)
    expect(on(ownChild, 'p-office', [own, ownChild])).toBe('JOB_MOVED')
    expect(on(own, 'p-office', [own, ownChild])).toBe('JOB_MOVED')
    // Its line in the button's place, nothing sent.
    expect(
      bookAsNewOf(child.localId, items, NOW, {
        ...LIVE,
        locked: on(child, 'p-office'),
      }),
    ).toMatchObject({ gate: 'refused', locked: 'JOB_MOVED' })
  })

  test('still hers, at another of her sites than it was booked at (the office’s move since): refused (JOB_MOVED_SITE, the server’s JOB_MOVED), before the job’s own, as the server asks; at the site booked, or where the phone doesn’t know it, nothing', () => {
    // Moved onto her own site: that one.
    const own = moved({}, 'her-site')
    const onHer = (propertyId?: string, locked: LiveLock | null = null) =>
      liveLockFor(
        own.localId,
        [own],
        C('c-jane'),
        { clientId: 'c-jane', clientName: 'Jane Nguyen', propertyId },
        locked,
      )
    expect(onHer('p-jane-2')).toBe('JOB_MOVED_SITE')
    expect(onHer('p-jane-2', 'JOB_INVOICED')).toBe('JOB_MOVED_SITE')
    expect(onHer('p-jane')).toBeNull()
    expect(onHer('p-jane', 'JOB_INVOICED')).toBe('JOB_INVOICED')
    expect(onHer(undefined)).toBeNull()
    // At a new site of hers: the site it made, once one made on it asked
    // for it (`result.propertyId`); not known before.
    const parent = moved()
    const child = madeOn(parent)
    const at = (
      item: OutboxItem,
      items: Array<OutboxItem>,
      propertyId: string,
    ) =>
      liveLockFor(
        item.localId,
        items,
        C('c-jane'),
        { clientId: 'c-jane', clientName: 'Jane Nguyen', propertyId },
        null,
      )
    expect(at(parent, [parent, child], 'p-other')).toBeNull()
    const asked = {
      ...parent,
      result: { id: 'job-1', propertyId: P('p-made') },
    }
    expect(at(asked, [asked, child], 'p-other')).toBe('JOB_MOVED_SITE')
    expect(at(asked, [asked, child], 'p-made')).toBeNull()
    // One made on it: where it went, the site its parent made.
    expect(at(child, [asked, child], 'p-other')).toBe('JOB_MOVED_SITE')
    expect(at(child, [asked, child], 'p-made')).toBeNull()
    expect(at(child, [parent, child], 'p-other')).toBeNull()
    // On another client by now: JOB_MOVED, first.
    expect(
      liveLockFor(
        own.localId,
        [own],
        C('c-jane'),
        { clientId: 'c-bob', clientName: 'Bob Smith', propertyId: 'p-bob' },
        null,
      ),
    ).toBe('JOB_MOVED')
    // A refused gate, as any lock.
    expect(
      bookAsNewOf(own.localId, [own], NOW, {
        ...LIVE,
        locked: onHer('p-jane-2'),
      }),
    ).toMatchObject({ gate: 'refused', locked: 'JOB_MOVED_SITE' })
  })

  test('a report on another job booked with it there, as its Report & photos card lists the site’s: refused (BOOKED_WITH_REPORT, the server’s JOB_HAS_FOLLOW_UPS: no site handed over with a report on it, and never the caller on two clients), after the job’s own; one on a job of no booking of the person’s there, or the server knows no move on, or none read yet, nothing', () => {
    const parent = moved()
    const child = madeOn(parent)
    const items = [parent, child]
    const at = (
      item: OutboxItem,
      reports: ReadonlyArray<{ jobId?: string }> | undefined,
      locked: LiveLock | null = null,
      all: Array<OutboxItem> = items,
    ) =>
      liveLockFor(
        item.localId,
        all,
        C('c-jane'),
        { clientId: 'c-jane', clientName: 'Jane Nguyen' },
        locked,
        reports,
      )
    // On the one booked with it: either way round.
    expect(at(parent, [{ jobId: 'job-2' }])).toBe('BOOKED_WITH_REPORT')
    expect(at(child, [{ jobId: 'job-1' }])).toBe('BOOKED_WITH_REPORT')
    // On its own job: the job's own (`liveLockOf`), first.
    expect(at(parent, [{ jobId: 'job-2' }], 'JOB_HAS_REPORT')).toBe(
      'JOB_HAS_REPORT',
    )
    // On no job of the chain, on no job at all, none, or not read yet.
    expect(at(parent, [{ jobId: 'job-9' }, {}])).toBeNull()
    expect(at(parent, [])).toBeNull()
    expect(at(parent, undefined)).toBeNull()
    // One booked with it that the server knows no move on, or not sent.
    const off = { ...child, noMove: true as const }
    expect(at(parent, [{ jobId: 'job-2' }], null, [parent, off])).toBeNull()
    const unsent = madeOn(parent, {
      state: 'waiting',
      sentAt: null,
      result: null,
    })
    expect(at(parent, [{ jobId: 'job-2' }], null, [parent, unsent])).toBeNull()
    // The same caller booked again on its own, moved there too.
    const again = moved({ result: { id: 'job-3' } })
    expect(at(parent, [{ jobId: 'job-3' }], null, [parent, again])).toBe(
      'BOOKED_WITH_REPORT',
    )
    expect(
      bookAsNewOf(parent.localId, items, NOW, {
        ...LIVE,
        locked: at(parent, [{ jobId: 'job-2' }]),
      }),
    ).toMatchObject({ gate: 'refused', locked: 'BOOKED_WITH_REPORT' })
  })

  test('no-signal: last, once all else passes', () => {
    const one = moved()
    expect(gateOf(one, [one], { canEdit: true, online: false })).toBe(
      'no-signal',
    )
  })

  test('the row: there only for a gate it can be offered from', () => {
    expect([...ROW_GATES].sort()).toEqual(
      ['chain-waiting', 'no-signal', 'offer', 'refused'].sort(),
    )
  })
})

describe('what a tap sends (F2)', () => {
  test('the chain’s first booking’s typed client, as typed, with no field undefined', () => {
    const parent = moved()
    const child = madeOn(parent)
    const sent = bookAsNewClientOf(child.localId, [parent, child])
    expect(sent).toEqual({
      clientName: 'Jane Nguyen',
      kind: 'person',
      addressLine: '3 Elm St',
      suburb: 'Bayswater',
      state: 'WA',
      postcode: '6053',
      phone: '0499 888 777',
    })
    expect(Object.keys(sent ?? {})).not.toContain('email')
    expect(Object.values(sent ?? {})).not.toContain(undefined)
    expect(bookAsNewClientOf(parent.localId, [parent, child])).toEqual(sent)
  })

  test('nothing where nothing of a new client was typed, or nothing was moved', () => {
    expect(typedClientOf(moved({ typed: undefined }))).toBeNull()
    expect(typedClientOf(moved({ applied: undefined }))).toBeNull()
    expect(bookAsNewClientOf('gone', [])).toBeNull()
  })
})

describe('the same caller booked again on its own, moved there too (the server’s rule 7)', () => {
  /** Booked again for the same caller as a new client, sent after `first`
   * made the site: moved onto Jane at that site, now hers (`{propertyId}`),
   * the address typed as it was typed, however spelt. */
  const again = (extra: Partial<OutboxItem> = {}, address = '3 Elm Street') =>
    moved({
      sentAt: NOW - 1_800_000,
      result: { id: 'job-again' },
      booking: bookingFor({ property: { propertyId: P('p-made') } }),
      applied: { clientId: C('c-jane'), evidence: ['name', 'site'] },
      typed: {
        property: {
          newClient: {
            clientName: 'Jane Nguyen',
            kind: 'person',
            addressLine: address,
            suburb: 'Bayswater',
            state: 'WA',
            postcode: '6053',
            phone: '0499 888 777',
          },
        },
        notes: '',
      },
      ...extra,
    })
  const ids = (items: Array<OutboxItem>) => items.map((each) => each.localId)

  test('each is carried with the other: named from either, with those made on it, never its own chain', () => {
    const first = moved()
    const child = madeOn(first)
    const second = again()
    const itsChild = madeOn(second, { result: { id: 'job-3' } })
    const all = [first, child, second, itsChild]
    expect(ids(siteMatesOf(first.localId, all))).toEqual(
      ids([second, itsChild]),
    )
    expect(ids(siteMatesOf(child.localId, all))).toEqual(
      ids([second, itsChild]),
    )
    expect(ids(siteMatesOf(second.localId, all))).toEqual(ids([first, child]))
    // Its own chain counts as the chain, never twice.
    expect(siteMatesOf(first.localId, [first, child])).toEqual([])
  })

  test('the gate reads them as it reads a chain: at her own site, never offered (the server refuses to leave the caller on two clients); at a site one of them made, offered, a chain there included (the server hands the site over with them all)', () => {
    const own = moved({}, 'her-site')
    const ownAgain = again({
      booking: bookingFor({ property: { propertyId: P('p-jane') } }),
    })
    expect(gateOf(own, [own, ownAgain])).toBe('own-site-chain')
    expect(gateOf(ownAgain, [own, ownAgain])).toBe('own-site-chain')
    // Alone there, or with another at another address: offered, as before.
    expect(gateOf(own, [own, again({}, '5 Elm St')])).toBe('offer')
    // The first made the site; the second, moved onto it, has one made on
    // it: offered from each.
    const first = moved()
    const second = again()
    const itsChild = madeOn(second, { result: { id: 'job-3' } })
    const all = [first, second, itsChild]
    expect(gateOf(second, all)).toBe('offer')
    expect(gateOf(itsChild, all)).toBe('offer')
    expect(gateOf(first, all)).toBe('offer')
    // Without the one that made it, on the phone no more: as a chain at her
    // own site.
    expect(gateOf(second, [second, itsChild])).toBe('own-site-chain')
  })

  test('one not sent yet, held for a look, waiting or being sent, moved there too: the button waits for it (the server would leave it on her, the caller on two clients); at her own site, never offered, as once it is sent', () => {
    // At her own site: both there once it is sent, and neither made it.
    const own = moved({}, 'her-site')
    const herSite = bookingFor({ property: { propertyId: P('p-jane') } })
    for (const state of ['needsLook', 'waiting', 'sending'] as const) {
      const held = again({
        state,
        sentAt: null,
        result: null,
        booking: herSite,
      })
      expect(bookAsNewOf(own.localId, [own, held], NOW, LIVE)).toMatchObject({
        gate: 'own-site-chain',
        waiting: 1,
        mates: 1,
      })
    }
    // At the new site the first made: it waits for it, then offers it, as
    // the server then hands the site over with both.
    const first = moved()
    const held = again({ state: 'needsLook', sentAt: null, result: null })
    expect(bookAsNewOf(first.localId, [first, held], NOW, LIVE)).toMatchObject({
      gate: 'chain-waiting',
      waiting: 1,
      total: 1,
      mates: 1,
      // Booked on its own, not with it: worded so (R7-4).
      matesWaiting: 1,
    })
    // One booked with it waiting too: both counted, one of them the
    // caller's own.
    const childWaiting = madeOn(first, {
      state: 'waiting',
      sentAt: null,
      result: null,
    })
    expect(
      bookAsNewOf(first.localId, [first, childWaiting, held], NOW, LIVE),
    ).toMatchObject({
      gate: 'chain-waiting',
      waiting: 2,
      total: 2,
      mates: 1,
      matesWaiting: 1,
    })
    expect(
      bookAsNewOf(first.localId, [first, childWaiting, again()], NOW, LIVE),
    ).toMatchObject({ gate: 'chain-waiting', waiting: 1, matesWaiting: 0 })
    // With one made on it, still to go too.
    const itsChild = madeOn(held, {
      state: 'waiting',
      sentAt: null,
      result: null,
    })
    expect(
      bookAsNewOf(first.localId, [first, held, itsChild], NOW, LIVE),
    ).toMatchObject({ gate: 'chain-waiting', waiting: 2, mates: 2 })
    expect(gateOf(first, [first, again()])).toBe('offer')
    // Another phone's or another person's, another client, another
    // address: none of the person's to wait for.
    for (const other of [
      again({ state: 'needsLook', sentAt: null, result: null, userId: 'u2' }),
      again({
        state: 'needsLook',
        sentAt: null,
        result: null,
        applied: { clientId: C('c-bob'), evidence: ['name', 'site'] },
      }),
      again({ state: 'needsLook', sentAt: null, result: null }, '5 Elm St'),
    ]) {
      expect(gateOf(first, [first, other])).toBe('offer')
    }
  })

  test('one not sent and not moved yet, typed as a new client of the same name at that address: the rule may yet move it there, so it counts as one moved there', () => {
    const typed = (extra: Partial<OutboxItem> = {}, name = 'jane  NGUYEN') =>
      itemFor('u1', {
        state: 'waiting',
        result: { id: 'unused' },
        booking: bookingFor({
          property: {
            newClient: {
              clientName: name,
              kind: 'person',
              addressLine: '3 Elm Street',
              suburb: 'Bayswater',
              state: 'WA',
              postcode: '6053',
            },
          },
        }),
        ...extra,
      })
    const own = moved({}, 'her-site')
    expect(gateOf(own, [own, typed()])).toBe('own-site-chain')
    const first = moved()
    expect(
      bookAsNewOf(first.localId, [first, typed()], NOW, LIVE),
    ).toMatchObject({ gate: 'chain-waiting', waiting: 1, mates: 1 })
    // Another name, another address, or sent (the rule had its say).
    expect(gateOf(own, [own, typed({}, 'Bob Smith')])).toBe('offer')
    const elsewhere = typed()
    if ('newClient' in elsewhere.booking.property) {
      elsewhere.booking.property.newClient.addressLine = '5 Elm St'
    }
    expect(gateOf(own, [own, elsewhere])).toBe('offer')
    expect(
      gateOf(own, [own, typed({ state: 'sent', sentAt: NOW - 60_000 })]),
    ).toBe('offer')
  })

  test('a Recurring Job of the same caller, booked on its own and moved there too, sent or not: never offered (the server counts it at the site and never hands one over), whichever made the site', () => {
    const series = (extra: Partial<OutboxItem> = {}, address?: string) =>
      again({ kind: 'series', result: { id: 'r-9' }, ...extra }, address)
    const first = moved()
    expect(gateOf(first, [first, series()])).toBe('series')
    expect(
      gateOf(first, [first, series({ state: 'needsLook', sentAt: null })]),
    ).toBe('series')
    expect(gateOf(first, [first, series({ gotIt: true })])).toBe('series')
    // It made the site, and the one-off was moved onto it.
    const made = moved({
      kind: 'series',
      result: { id: 'r-9' },
    })
    const onto = again()
    expect(gateOf(onto, [made, onto])).toBe('series')
    // At her own site.
    const own = moved({}, 'her-site')
    const herSeries = series({
      booking: bookingFor({ property: { propertyId: P('p-jane') } }),
    })
    expect(gateOf(own, [own, herSeries])).toBe('series')
    // At another address, or onto another client: offered.
    expect(gateOf(first, [first, series({}, '5 Elm St')])).toBe('offer')
    expect(
      gateOf(first, [
        first,
        series({
          applied: { clientId: C('c-bob'), evidence: ['name', 'site'] },
        }),
      ]),
    ).toBe('offer')
  })

  test('one of the same caller put back on its own already: never offered, as the server keeps that on the site (`PUT_BACK_FROM_SITE`) and refuses the rest', () => {
    const own = moved({}, 'her-site')
    const back = again({
      putBack: true,
      booking: bookingFor({ property: { propertyId: P('p-jane') } }),
    })
    expect(gateOf(own, [own, back])).toBe('own-site-chain')
    // Made on one put back, so put back with it.
    const root = again({
      putBack: true,
      booking: bookingFor({ property: { propertyId: P('p-jane') } }),
    })
    expect(gateOf(own, [own, root, madeOn(root)])).toBe('own-site-chain')
    // The one that made the site, put back on its own (something else
    // there, not carried, kept the site hers): the rest still refused,
    // though one of them made it.
    const maker = again({ putBack: true, booking: moved().booking })
    expect(gateOf(own, [own, maker])).toBe('own-site-chain')
    // One whose job the server knows no move on: as if not there.
    expect(gateOf(own, [own, again({ noMove: true })])).toBe('offer')
  })

  test('one of them tapped and refused, its answer kept (`putBackDecision` with `with`, R7-1): the other never offered after, its line that it was booked the same way (JOB_HAS_FOLLOW_UPS: PestM8 hands the site over only with every move there, and the one tapped stays), whichever was tapped; but for a move since (JOB_MOVED), which takes the one tapped from the site and leaves the other free to go', () => {
    const answered = (
      tapped: OutboxItem,
      items: Array<OutboxItem>,
      code: PutBackRefusal,
    ) => {
      const decide = putBackDecision(
        tapped.localId,
        'u1',
        {
          refused: code,
          with: siteMatesOf(tapped.localId, items).map((each) => each.localId),
        },
        NOW,
      )
      return items.map((each) => decide(each, items) ?? each)
    }
    const first = moved()
    const second = again()
    const itsChild = madeOn(second, { result: { id: 'job-3' } })
    const all = [first, second, itsChild]
    expect(gateOf(second, all)).toBe('offer')
    for (const code of PUT_BACK_REFUSALS) {
      for (const [tapped, others] of [
        [first, [second, itsChild]],
        [second, [first]],
        [itsChild, [first]],
      ] as const) {
        const after = answered(tapped, all, code)
        for (const other of others) {
          expect(bookAsNewOf(other.localId, after, NOW, LIVE)).toMatchObject(
            code === 'JOB_MOVED'
              ? { gate: 'offer', refused: null }
              : { gate: 'refused', refused: 'JOB_HAS_FOLLOW_UPS' },
          )
        }
      }
    }
  })

  test('one of its own chain the server knows no move on (`noMove`: NOT_ALLOWED, or moved off by the office since): not counted at her own site, as the server counts only moves', () => {
    const parent = moved({}, 'her-site')
    const child = madeOn(parent)
    expect(gateOf(child, [parent, child])).toBe('own-site-chain')
    const off = { ...parent, noMove: true as const }
    expect(gateOf(child, [off, child])).toBe('offer')
    expect(gateOf(parent, [parent, { ...child, noMove: true }])).toBe('offer')
  })

  test('none at another address, onto another client, the person’s or business’s other, not sent, put back, no move known, or a Recurring Job; none where nothing was typed', () => {
    const first = moved()
    const none = [
      again({}, '5 Elm St'),
      again({ applied: { clientId: C('c-bob'), evidence: ['name', 'site'] } }),
      again({ userId: 'u2' }),
      again({ businessId: 'b-other' as Id<'businesses'> }),
      again({ state: 'waiting', sentAt: null, result: null }),
      again({ putBack: true }),
      again({ noMove: true }),
      again({ kind: 'series' }),
      again({ applied: undefined }),
    ]
    expect(siteMatesOf(first.localId, [first, ...none])).toEqual([])
    // One made on a booking put back is put back with it.
    const back = again({ putBack: true })
    expect(siteMatesOf(first.localId, [first, back, madeOn(back)])).toEqual([])
    // Nothing typed on the one tapped: nobody to find others by.
    const site = moved({ typed: undefined })
    expect(siteMatesOf(site.localId, [site, again()])).toEqual([])
    expect(siteMatesOf('gone', [first, again()])).toEqual([])
  })
})

describe('what the answer comes to (F3)', () => {
  test('success, or answered as done: put back', () => {
    expect(bookAsNewAnswer(null)).toEqual({ kind: 'put-back' })
  })

  test('NOT_ALLOWED: no move known, for that one alone', () => {
    expect(bookAsNewAnswer(new ConvexError('NOT_ALLOWED'))).toEqual({
      kind: 'no-move',
    })
  })

  test('each refusal that stands for the chain, by the server’s own code', () => {
    for (const code of PUT_BACK_REFUSALS) {
      expect(bookAsNewAnswer(new ConvexError(code))).toEqual({
        kind: 'refused',
        code,
      })
    }
    expect(
      bookAsNewAnswer(new ConvexError({ code: 'JOB_PAID', status: 'paid' })),
    ).toEqual({ kind: 'refused', code: 'JOB_PAID' })
  })

  test('anything else fails with nothing kept: the phone’s fail-fast, a client the server won’t make, a message naming a code', () => {
    expect(bookAsNewAnswer(new Error('offline'))).toEqual({
      kind: 'failed',
      code: 'offline',
    })
    expect(bookAsNewAnswer(new ConvexError('INVALID_EMAIL'))).toEqual({
      kind: 'failed',
      code: 'INVALID_EMAIL',
    })
    // A code in a message is not the server saying it.
    expect(
      bookAsNewAnswer(new Error('Uncaught ConvexError: JOB_HAS_REPORT')),
    ).toEqual({ kind: 'failed', code: null })
  })

  test('signed out, as the server says it (`Unauthenticated`, its data lost on the way included): its own words, never "check your signal"', () => {
    for (const error of [
      new ConvexError('Unauthenticated'),
      new Error(
        '[CONVEX M(jobs:update)] Uncaught ConvexError: Unauthenticated',
      ),
    ]) {
      const answer = bookAsNewAnswer(error)
      expect(answer).toEqual({ kind: 'failed', code: UNAUTHENTICATED })
      expect(
        bookAsNewFailed(answer.kind === 'failed' ? answer.code : null),
      ).toBe(
        'Could not book it as a new client: you’ve been signed out. Sign in again, then try again.',
      )
    }
    const twoStep = bookAsNewAnswer(new ConvexError('MFA_ENROLMENT_REQUIRED'))
    expect(
      bookAsNewFailed(twoStep.kind === 'failed' ? twoStep.code : null),
    ).toMatch(/^Could not book it as a new client: two-step sign-in/)
  })
})
