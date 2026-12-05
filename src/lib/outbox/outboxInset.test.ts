import { describe, expect, test } from 'vitest'
import { LEFT_ON_PHONE } from './book'
import {
  DISCARD_ITEM,
  DISCARD_LEFT_ON_PHONE,
  DISCARD_MAY_HAVE_GONE,
  OUTBOX_ACTION_COPY,
  checkRefusalWords,
  discardDialog,
  mayAlreadyBeBooked,
  outboxFooter,
  outboxInset,
  outboxProblemCopy,
  savedLine,
} from './outboxInset'
import {
  MAY_HAVE_GONE_AFTER_MS,
  MAY_HAVE_GONE_FINDS,
  PAUSED_HOLD_MS,
  STALE_AFTER_MS,
} from './outboxSet'
import { DISPLAY, bookingFor, itemFor } from './outboxStore.fixtures'
import type { Id } from '../../../convex/_generated/dataModel'
import type { InsetFacts } from './outboxInset'
import type { CheckRefusal, OutboxItem } from './outboxItem'

/**
 * What a booking's sheet says of it: where it is, and why it hasn't gone,
 * so the person knows never to book it again.
 */

const TZ = 'Australia/Perth'
const TODAY = '2026-10-27'
/** 9:42am on TODAY in Perth. */
const SAVED = Date.UTC(2026, 9, 27, 1, 42)

function facts(
  item: Partial<OutboxItem> = {},
  extra: Partial<InsetFacts> = {},
): InsetFacts {
  return {
    item: itemFor('u1', item, SAVED),
    lineLive: true,
    held: null,
    sendingHere: false,
    sendingElsewhere: false,
    storageTrouble: false,
    timezone: TZ,
    todayKey: TODAY,
    // A minute after it was saved, whatever the test's own clock.
    now: SAVED + 60_000,
    ...extra,
  }
}

const words = (f: InsetFacts) => {
  const said = outboxInset(f)
  return 'words' in said ? said.words : `problem:${said.problem}`
}

describe('a booking’s sheet says', () => {
  test('waiting, by why', () => {
    expect(words(facts({}, { lineLive: false, held: 'line' }))).toBe(
      'Not sent yet — it’s on this phone and goes when PestM8 is open with signal.',
    )
    expect(words(facts())).toBe('Not sent yet — it goes in a moment.')
    expect(words(facts({}, { held: 'switched' }))).toBe(
      'Not sent yet — it goes when you’re back in your own account.',
    )
    expect(words(facts({}, { held: 'two-step' }))).toBe(
      'Not sent yet — it goes once two-step sign-in is set up.',
    )
    expect(words(facts({}, { held: 'other-person' }))).toBe(
      'Not sent yet — someone else is signed in to PestM8 in another tab.',
    )
    expect(words(facts({}, { storageTrouble: true }))).toBe(
      'This phone’s storage isn’t answering. Reload PestM8 to send it.',
    )
    expect(
      words(facts({ retryAt: SAVED + 5 * 60_000 }, { held: 'retry' })),
    ).toBe(
      'Not sent yet — PestM8 couldn’t take it just now. It tries again at 9:47am.',
    )
  })

  test('the server’s pause, told from a shorter hold by its length', () => {
    const paused = facts(
      { lastAttemptAt: SAVED, holdUntil: SAVED + PAUSED_HOLD_MS },
      { held: 'hold' },
    )
    expect(words(paused)).toBe(
      'Not sent yet — PestM8 has paused sending from phones. It tries again at 9:57am.',
    )
    const signIn = facts(
      { lastAttemptAt: SAVED, holdUntil: SAVED + 30_000 },
      { held: 'hold' },
    )
    expect(words(signIn)).toBe(
      'Not sent yet — it goes once PestM8 has checked your sign-in.',
    )
  })

  test('sending: here, live or not; from another tab; or from an earlier page, which may already be booked', () => {
    const sending = { state: 'sending' as const }
    expect(words(facts(sending, { sendingHere: true }))).toBe('Sending now.')
    expect(words(facts(sending, { sendingHere: true, lineLive: false }))).toBe(
      'Sent as the signal went. It goes again when PestM8 is open with signal, and can be changed once PestM8 answers.',
    )
    expect(words(facts(sending, { sendingElsewhere: true }))).toBe(
      'It’s being sent from another PestM8 tab or window. It can be changed once PestM8 answers there.',
    )
    expect(words(facts(sending))).toBe(
      'It was sent and PestM8 hasn’t answered yet, so it may already be booked. Don’t book it again: it can be changed once PestM8 answers.',
    )
  })

  test('needing a look: its code, for FormAlert', () => {
    expect(
      words(
        facts({ state: 'needsLook', problem: { code: 'INVALID_ASSIGNEE' } }),
      ),
    ).toBe('problem:INVALID_ASSIGNEE')
  })

  test('when it was saved, today or another day', () => {
    expect(savedLine({ createdAt: SAVED }, TZ, TODAY)).toBe(
      'Saved on this phone at 9:42am.',
    )
    expect(savedLine({ createdAt: SAVED }, TZ, '2026-10-28')).toBe(
      'Saved on this phone on Tue 27 Oct at 9:42am.',
    )
  })

  test('the phone’s own reasons for a look, and a site gone', () => {
    const item = itemFor(
      'u1',
      {
        booking: bookingFor({
          scheduledAt: Date.UTC(2026, 9, 20, 0),
          repeat: { count: 1, unit: 'month' },
        }),
      },
      Date.UTC(2026, 9, 20, 0),
    )
    const copy = outboxProblemCopy(item, TZ, TODAY)
    expect(copy.STALE).toBe(
      'Saved on this phone on Tue 20 Oct and not sent. Send it now, or discard it.',
    )
    expect(copy.FIRST_VISIT_PAST).toBe(
      'Could not book this job: its first visit, Tue 20 Oct at 8:00am, went by before it was sent. Change the start date to book it.',
    )
    expect(copy.NOT_FOUND).toBe(copy.MISSING_PROPERTY)
    // Left on the phone by mistake (book.ts `leftOnPhoneChange`).
    expect(copy[LEFT_ON_PHONE]).toBe(
      'Could not take this booking off this phone, and it may already be booked. Check the schedule before you send it, or discard it.',
    )
  })
})

describe('the inset, for what 2c-E adds', () => {
  test('saved by a newer build, whatever it is doing: it goes once this phone has that build', () => {
    const newer =
      'Saved by a newer PestM8. It goes once this phone has the newer PestM8.'
    expect(words(facts({ v: 2 }))).toBe(newer)
    expect(words(facts({ kind: 'invoice' }))).toBe(newer)
    expect(words(facts({ v: 2, state: 'needsLook' }))).toBe(newer)
    expect(words(facts({}, { held: 'newer-build' }))).toBe(newer)
  })

  test('saved by a newer build and sent: why its Discard is locked, and not to book it again', () => {
    expect(words(facts({ v: 2, state: 'sending' }))).toBe(
      'Saved by a newer PestM8 and sent, so it may already be booked. Don’t book it again: it can be changed once this phone has the newer PestM8.',
    )
  })

  test('waiting on the booking it is made on (2c-I): named by its client', () => {
    expect(
      words(facts({}, { held: 'parent', parentClient: 'Jane Nguyen' })),
    ).toBe('Not sent yet — it goes after the first booking for Jane Nguyen.')
  })

  test('waiting beside another made on the same booking, sent and never answered (2c-J, D7): it waits on that one, never “in a moment”', () => {
    expect(
      words(facts({}, { held: 'sibling', parentClient: 'Jane Nguyen' })),
    ).toBe(
      'Not sent yet — it goes once PestM8 knows whether the other booking for Jane Nguyen was booked.',
    )
  })

  test('changed here, or in another tab with its lease still running', () => {
    const now = SAVED + 60_000
    expect(words(facts({}, { held: 'editing', editingHere: true }))).toBe(
      'Not sent yet — it goes once the change is booked.',
    )
    expect(
      words(
        facts(
          { editing: { tab: 'other', until: now + 1 } },
          { held: 'editing', now, tab: 'mine' },
        ),
      ),
    ).toBe('Not sent yet — it’s being changed in another PestM8 tab or window.')
    // A lease of this tab's, or one run out, is no other tab's.
    expect(
      words(
        facts(
          { editing: { tab: 'mine', until: now + 1 } },
          { now, tab: 'mine' },
        ),
      ),
    ).toBe('Not sent yet — it goes in a moment.')
    expect(
      words(
        facts(
          { editing: { tab: 'other', until: now - 1 } },
          { now, tab: 'mine' },
        ),
      ),
    ).toBe('Not sent yet — it goes in a moment.')
  })

  test('one the phone will stop before it goes says why, and what to do, never that it goes with signal (the 2c-F follow-up)', () => {
    const waited =
      'Not sent yet — it’s waited more than three days, so it won’t go by itself. Send it when you have signal, or edit it.'
    const later = SAVED + STALE_AFTER_MS + 60_000
    // Three days unsent, the line down: it stays waiting all that time.
    expect(
      words(facts({}, { lineLive: false, held: 'line', now: later })),
    ).toBe(waited)
    expect(words(facts({}, { lineLive: false, now: later }))).toBe(waited)
    // With signal and nothing holding it, the sender says it needs a look
    // at its next step, when Send is there.
    expect(words(facts({}, { now: later }))).toBe(
      'Not sent yet — it’s waited more than three days, so it won’t go by itself. Send it in a moment, or edit it.',
    )
    // Its session ended, unanswered; a Send since then answered it.
    expect(
      words(facts({ sessionEndedAt: SAVED + 1 }, { lineLive: false })),
    ).toBe(
      'Not sent yet — you’ve signed in again since it was saved, so it won’t go by itself. Send it when you have signal, or edit it.',
    )
    expect(
      words(
        facts(
          { sessionEndedAt: SAVED + 1, confirmedAt: SAVED + 2 },
          { lineLive: false },
        ),
      ),
    ).toBe(
      'Not sent yet — it’s on this phone and goes when PestM8 is open with signal.',
    )
    // A Recurring Job whose first visit went by while it waited.
    const series = {
      kind: 'series' as const,
      booking: bookingFor({
        scheduledAt: SAVED + 3_600_000,
        repeat: { count: 4, unit: 'week' },
      }),
    }
    expect(
      words(facts(series, { lineLive: false, now: SAVED + 2 * 86_400_000 })),
    ).toBe(
      'Not sent yet — its first visit, Tue 27 Oct at 10:42am, went by before it was sent. Edit it to change the start date.',
    )
    // What says more than the look still says it: an Edit open, the
    // storage not answering.
    expect(
      words(facts({}, { now: later, editingHere: true, held: 'editing' })),
    ).toBe('Not sent yet — it goes once the change is booked.')
    expect(words(facts({}, { now: later, storageTrouble: true }))).toBe(
      'This phone’s storage isn’t answering. Reload PestM8 to send it.',
    )
  })

  test('one the phone will stop, held by something else with signal: Send waits on that hold, which it names, never on signal', () => {
    // Three days and a minute after it was saved, 9:43am on Fri 30 Oct.
    const later = SAVED + STALE_AFTER_MS + 60_000
    const day = { now: later, todayKey: '2026-10-30' }
    const waited =
      'Not sent yet — it’s waited more than three days, so it won’t go by itself.'
    const held = (
      hold: InsetFacts['held'],
      item: Partial<OutboxItem> = {},
      extra: Partial<InsetFacts> = {},
    ) => words(facts(item, { ...day, held: hold, ...extra }))
    expect(held('two-step')).toBe(
      `${waited} Send it once two-step sign-in is set up, or edit it.`,
    )
    expect(held('other-person')).toBe(
      `${waited} Send it once nobody else is signed in to PestM8 in another tab, or edit it.`,
    )
    expect(held('switched')).toBe(
      `${waited} Send it when you’re back in your own account, or edit it.`,
    )
    expect(held('switched-hold')).toBe(held('switched'))
    expect(held('access')).toBe(
      `${waited} Send it once PestM8 has checked your sign-in, or edit it.`,
    )
    // PestM8's pause, told from a sign-in check's hold by its length.
    expect(
      held('hold', { lastAttemptAt: later, holdUntil: later + PAUSED_HOLD_MS }),
    ).toBe(
      `${waited} PestM8 has paused sending from phones until 9:58am. Send it then, or edit it.`,
    )
    expect(
      held('hold', { lastAttemptAt: later, holdUntil: later + 30_000 }),
    ).toBe(held('access'))
    expect(held('retry', { retryAt: later + 5 * 60_000 })).toBe(
      `${waited} PestM8 couldn’t take it just now. Send it after 9:48am, or edit it.`,
    )
    // Made on a site another booking makes (2c-I): its Edit opens on that
    // one (D-I4).
    expect(
      held(
        'parent',
        { booking: bookingFor({ property: { local: 'local-parent' } }) },
        { parentClient: 'Jane Nguyen' },
      ),
    ).toBe(
      `${waited} Send it once the first booking for Jane Nguyen is sent, or edit it.`,
    )
    // Beside another made on the same one, sent and never answered (D7):
    // the sender says it needs a look only once that one is settled.
    expect(
      held(
        'sibling',
        { booking: bookingFor({ property: { local: 'local-parent' } }) },
        { parentClient: 'Jane Nguyen' },
      ),
    ).toBe(
      `${waited} Send it once PestM8 knows whether the other booking for Jane Nguyen was booked, or edit it.`,
    )
    // Its session ended: the same, by its own reason.
    expect(held('two-step', { sessionEndedAt: SAVED + 1 })).toBe(
      'Not sent yet — you’ve signed in again since it was saved, so it won’t go by itself. Send it once two-step sign-in is set up, or edit it.',
    )
    // A Recurring Job whose first visit went by: Edit is the fix now,
    // whatever holds it.
    const series = {
      kind: 'series' as const,
      booking: bookingFor({
        scheduledAt: SAVED + 3_600_000,
        repeat: { count: 4, unit: 'week' },
      }),
    }
    expect(
      held('two-step', series, {
        now: SAVED + 2 * 86_400_000,
        todayKey: TODAY,
      }),
    ).toBe(
      'Not sent yet — its first visit, Tue 27 Oct at 10:42am, went by before it was sent. Edit it to change the start date.',
    )
  })

  test('another tab’s lock, the dead-line send and storage not answering', () => {
    const sending = { state: 'sending' as const }
    expect(words(facts(sending, { sendingElsewhere: true }))).toMatch(
      /^It’s being sent from another PestM8 tab or window\./,
    )
    expect(
      words(facts(sending, { sendingHere: true, lineLive: false })),
    ).toMatch(/^Sent as the signal went\./)
    expect(words(facts({}, { storageTrouble: true }))).toBe(
      'This phone’s storage isn’t answering. Reload PestM8 to send it.',
    )
  })

  test('the server’s backstop by its code alone, and anything else it refused: honest words for one kept on the phone, with Edit and Discard', () => {
    const copy = outboxProblemCopy(itemFor('u1', {}, SAVED), TZ, TODAY)
    for (const code of ['MATCHED_CLIENT', 'SITE_BOOKED', 'SITE_REPEATS']) {
      expect(copy[code]).toMatch(
        /Nothing was booked — .*edit it to book it, or discard it\.$/,
      )
    }
    expect(copy.default).toBe(
      'Could not book this job. Nothing was booked — edit it to book it, or discard it.',
    )
    for (const code of ['MATCHED_CLIENT', 'SITE_BOOKED', 'SITE_REPEATS']) {
      const item = itemFor(
        'u1',
        { state: 'needsLook', problem: { code } },
        SAVED,
      )
      expect(outboxFooter(item, { now: SAVED, mayHaveGone: false })).toEqual({
        fix: 'edit',
        alsoEdit: false,
        discard: 'item',
        locked: false,
      })
    }
  })
})

describe('a refusal of its checks (2c-J)', () => {
  const P = (id: string) => id as Id<'properties'>
  const C = (id: string) => id as Id<'clients'>
  const J = (id: string) => id as Id<'jobs'>
  /** 9am Perth on Thu 29 Oct and Mon 2 Nov 2026. */
  const THU = Date.UTC(2026, 9, 29, 1)
  const MON = Date.UTC(2026, 10, 2, 1)
  const NEW_CLIENT = bookingFor({
    property: {
      newClient: {
        clientName: 'Tom Nguyen',
        kind: 'person',
        addressLine: '12 Wattle St',
        suburb: 'Wellard',
        state: 'WA',
        postcode: '6170',
        phone: '0499 888 777',
      },
    },
  })
  const refused = (
    refusal: CheckRefusal,
    extra: Partial<OutboxItem> = {},
  ): OutboxItem =>
    itemFor(
      'u1',
      {
        state: 'needsLook',
        problem: { code: refusal.code, refusal },
        display: { ...DISPLAY, addressLine: '12 Wattle St' },
        booking: NEW_CLIENT,
        ...extra,
      },
      SAVED,
    )
  const said = (item: OutboxItem) => checkRefusalWords(item, TZ, TODAY)
  const footer = (item: OutboxItem) =>
    outboxFooter(item, { now: SAVED, mayHaveGone: false })
  const jane = {
    clientId: C('c-jane'),
    name: 'Jane Nguyen',
    suburb: 'Bayswater',
    evidence: ['mobile' as const],
    auto: false,
  }

  test('a client the caller may be: named, with Book on them or as a new client, then Edit, and Discard', () => {
    const item = refused({ code: 'MATCHED_CLIENT', candidates: [jane] })
    expect(said(item)).toBe(
      'Could not book this job: Jane Nguyen looks like the same customer. Book it on Jane Nguyen, or as a new client.',
    )
    expect(outboxProblemCopy(item, TZ, TODAY).MATCHED_CLIENT).toBe(said(item))
    expect(footer(item)).toEqual({
      fix: 'edit',
      alsoEdit: false,
      discard: 'item',
      locked: false,
      choices: [
        { kind: 'bookOn', clientId: 'c-jane', label: 'Book on Jane Nguyen' },
        { kind: 'bookAsNew', label: 'Book as a new client' },
      ],
    })
  })

  test('several: each by name once, told apart by their suburb where the names are the same, the rest counted, and booked on one of them', () => {
    const other = { ...jane, clientId: C('c-jane-2'), suburb: 'Wellard' }
    const item = refused({
      code: 'MATCHED_CLIENT',
      candidates: [jane, other],
      more: [C('c-3'), C('c-4')],
    })
    expect(said(item)).toBe(
      'Could not book this job: Jane Nguyen of Bayswater, Jane Nguyen of Wellard and 2 other clients look like the same customer. Book it on one of them, or as a new client.',
    )
    expect(footer(item)?.choices?.map((c) => c.label)).toEqual([
      'Book on Jane Nguyen of Bayswater',
      'Book on Jane Nguyen of Wellard',
      'Book as a new client',
    ])
    const two = refused({
      code: 'MATCHED_CLIENT',
      candidates: [jane, { ...other, name: 'Jane Ng' }],
    })
    expect(said(two)).toBe(
      'Could not book this job: Jane Nguyen and Jane Ng look like the same customer. Book it on one of them, or as a new client.',
    )
    // One named, and others only counted: booked on that one by name.
    expect(
      said(
        refused({
          ...two.problem!.refusal!,
          candidates: [jane],
          more: [C('c-3')],
        } as CheckRefusal),
      ),
    ).toBe(
      'Could not book this job: Jane Nguyen and 1 other client look like the same customer. Book it on Jane Nguyen, or as a new client.',
    )
  })

  test('a client saved with no name: by their number where the phone’s list holds it, else “a client with no name”, never a blank', () => {
    const blank = { ...jane, clientId: C('c-blank'), name: '  ' }
    const item = refused({ code: 'MATCHED_CLIENT', candidates: [blank] })
    expect(said(item)).toBe(
      'Could not book this job: a client with no name looks like the same customer. Book it on a client with no name, or as a new client.',
    )
    expect(footer(item)?.choices?.[0]?.label).toBe(
      'Book on a client with no name',
    )
    const numbered = (id: string) => (id === 'c-blank' ? 2041 : undefined)
    expect(checkRefusalWords(item, TZ, TODAY, numbered)).toBe(
      'Could not book this job: client #2041 looks like the same customer. Book it on client #2041, or as a new client.',
    )
    expect(
      outboxFooter(item, { now: SAVED, mayHaveGone: false, numberOf: numbered })
        ?.choices?.[0]?.label,
    ).toBe('Book on client #2041')
    // Two with none, and no number: counted, and their buttons told apart.
    const two = refused({
      code: 'MATCHED_CLIENT',
      candidates: [
        blank,
        { ...blank, clientId: C('c-blank-2'), evidence: ['email'] },
        jane,
      ],
    })
    expect(said(two)).toBe(
      'Could not book this job: 2 clients with no name and Jane Nguyen look like the same customer. Book it on one of them, or as a new client.',
    )
    expect(footer(two)?.choices?.map((c) => c.label)).toEqual([
      'Book on a client with no name (same mobile)',
      'Book on a client with no name (same email)',
      'Book on Jane Nguyen',
      'Book as a new client',
    ])
  })

  test('archived or inactive: tagged, as New Job’s panel names them', () => {
    const sam = {
      ...jane,
      clientId: C('c-sam'),
      name: 'Sam Wu',
      archived: true as const,
    }
    const item = refused({ code: 'MATCHED_CLIENT', candidates: [sam] })
    expect(said(item)).toBe(
      'Could not book this job: Sam Wu (archived) looks like the same customer. Book it on Sam Wu (archived), or as a new client.',
    )
    const inactive = {
      ...sam,
      archived: undefined,
      status: 'inactive' as const,
    }
    expect(
      footer(refused({ code: 'MATCHED_CLIENT', candidates: [inactive] }))
        ?.choices?.[0]?.label,
    ).toBe('Book on Sam Wu (inactive)')
  })

  test('several of one name and suburb: counted by that name, and every button its own, by the number the phone’s list holds, else how they were found, else their place', () => {
    const twin = {
      ...jane,
      clientId: C('c-jane-2'),
      evidence: ['email' as const],
    }
    const item = refused({
      code: 'MATCHED_CLIENT',
      candidates: [jane, twin],
      more: [C('c-3')],
    })
    expect(said(item)).toBe(
      'Could not book this job: 2 clients named Jane Nguyen and 1 other client look like the same customer. Book it on one of them, or as a new client.',
    )
    const labels = (numberOf?: (id: string) => number | undefined) =>
      outboxFooter(item, {
        now: SAVED,
        mayHaveGone: false,
        numberOf,
      })?.choices?.map((c) => c.label)
    expect(labels()).toEqual([
      'Book on Jane Nguyen of Bayswater (same mobile)',
      'Book on Jane Nguyen of Bayswater (same email)',
      'Book as a new client',
    ])
    expect(labels((id) => (id === 'c-jane' ? 2041 : 2077))).toEqual([
      'Book on Jane Nguyen of Bayswater (#2041)',
      'Book on Jane Nguyen of Bayswater (#2077)',
      'Book as a new client',
    ])
    // Found the same way, and with no number on the phone: by their place.
    const alike = refused({
      code: 'MATCHED_CLIENT',
      candidates: [jane, { ...twin, evidence: ['mobile'] }],
    })
    const choices = footer(alike)?.choices?.map((c) => c.label) ?? []
    expect(choices).toEqual([
      'Book on Jane Nguyen of Bayswater (1 of 2)',
      'Book on Jane Nguyen of Bayswater (2 of 2)',
      'Book as a new client',
    ])
    // Every one of a name counted, its suburb or not.
    expect(
      said(
        refused({
          code: 'MATCHED_CLIENT',
          candidates: [
            jane,
            twin,
            { ...jane, clientId: C('c-wellard'), suburb: 'Wellard' },
            { ...jane, clientId: C('c-sam'), name: 'Sam Wu' },
          ],
        }),
      ),
    ).toBe(
      'Could not book this job: 3 clients named Jane Nguyen and Sam Wu look like the same customer. Book it on one of them, or as a new client.',
    )
    // Never two buttons the same, whatever the server sent.
    for (const candidates of [
      [jane, twin],
      [jane, { ...twin, evidence: ['mobile' as const] }],
      [jane, { ...twin, suburb: undefined }, { ...twin, clientId: C('c-9') }],
      [jane, { ...twin, archived: true as const }],
    ]) {
      const labelled = footer(
        refused({ code: 'MATCHED_CLIENT', candidates }),
      )?.choices?.map((c) => c.label)
      expect(new Set(labelled).size).toBe(labelled?.length)
    }
  })

  test('a new site for a client who has the address already: Book at this site, theirs, never on them as if another, nor as a new client', () => {
    const item = refused(
      {
        code: 'MATCHED_CLIENT',
        candidates: [{ ...jane, propertyId: P('p-jane'), evidence: ['site'] }],
      },
      {
        booking: bookingFor({
          property: {
            newProperty: {
              clientId: C('c-jane'),
              addressLine: '12 Wattle St',
              suburb: 'Wellard',
              state: 'WA',
              postcode: '6170',
            },
          },
        }),
      },
    )
    expect(said(item)).toBe(
      'Could not book this job: Jane Nguyen already has 12 Wattle St. Book it at this site, or discard it.',
    )
    expect(footer(item)?.choices).toEqual([
      { kind: 'bookOn', clientId: 'c-jane', label: 'Book at this site' },
    ])
  })

  test('moved by the server’s rule from a new client, then refused again: Book at this site, or as a new client, as it was typed (2c-J J3)', () => {
    const site = {
      newProperty: {
        clientId: C('c-jane'),
        addressLine: '12 Wattle St',
        suburb: 'Wellard',
        state: 'WA',
        postcode: '6170',
      },
    }
    const refusal: CheckRefusal = {
      code: 'MATCHED_CLIENT',
      candidates: [
        { ...jane, propertyId: P('p-jane'), evidence: ['site'], auto: true },
      ],
    }
    const typed = NEW_CLIENT.property
    if (!('newClient' in typed)) throw new Error('fixture')
    const moved = (property: OutboxItem['booking']['property']) =>
      refused(refusal, {
        booking: bookingFor({ property }),
        applied: { clientId: C('c-jane'), evidence: ['mobile'] },
        typed: { property: typed, notes: '' },
      })
    const item = moved(site)
    expect(said(item)).toBe(
      'Could not book this job: Jane Nguyen already has 12 Wattle St. Book it at this site, or as a new client.',
    )
    expect(footer(item)?.choices).toEqual([
      { kind: 'bookOn', clientId: 'c-jane', label: 'Book at this site' },
      { kind: 'bookAsNew', label: 'Book as a new client' },
    ])
    expect(
      footer(moved({ propertyId: P('p-jane') }))?.choices?.map((c) => c.kind),
    ).toEqual(['bookOn', 'bookAsNew'])
  })

  test('a job at the site: its day, its number and client only for the person’s own where the row has them, and Send this one too', () => {
    const row = { propertyId: P('p1'), at: THU, scheduledAt: THU }
    const item = refused({
      code: 'SITE_BOOKED',
      rows: [{ ...row, jobId: J('j1'), jobNumber: 123 }],
    })
    expect(said(item)).toBe(
      '12 Wattle St has a job on Thu 29 Oct (#123). Send this one too, or discard it.',
    )
    expect(outboxProblemCopy(item, TZ, TODAY).SITE_BOOKED).toBe(said(item))
    expect(footer(item)).toEqual({
      fix: 'sendPast',
      alsoEdit: true,
      discard: 'item',
      locked: false,
    })
    expect(
      said(
        refused({
          code: 'SITE_BOOKED',
          rows: [
            {
              ...row,
              jobId: J('j1'),
              jobNumber: 123,
              clientName: 'Arthur Wellard',
            },
          ],
        }),
      ),
    ).toBe(
      '12 Wattle St has a job on Thu 29 Oct (#123, Arthur Wellard). Send this one too, or discard it.',
    )
    // Someone else's: its date alone, though the server named whose site it
    // is at, a client the person may see (C5).
    for (const other of [row, { ...row, clientName: 'Arthur Wellard' }]) {
      expect(said(refused({ code: 'SITE_BOOKED', rows: [other] }))).toBe(
        '12 Wattle St has a job on Thu 29 Oct. Send this one too, or discard it.',
      )
    }
  })

  test('several jobs: by day, and the rest counted as New Job’s panel counts it, never as days', () => {
    const item = refused({
      code: 'SITE_BOOKED',
      rows: [
        { propertyId: P('p1'), at: MON, scheduledAt: MON },
        {
          propertyId: P('p1'),
          at: THU,
          scheduledAt: THU,
          jobId: J('j1'),
          jobNumber: 123,
        },
      ],
      more: [
        { propertyId: P('p1'), at: MON + 3_600_000 },
        { propertyId: P('p1'), at: MON + 86_400_000 },
      ],
    })
    expect(said(item)).toBe(
      '12 Wattle St has jobs on Thu 29 Oct (#123), Mon 2 Nov and 1 more. Send this one too, or discard it.',
    )
    // The person's own in `more` are told by their slot (`at`), not the
    // day they are booked: each is one, by its id. A visit moved off a day
    // named above onto another is still counted, and one moved onto a day
    // named above from another never names a day with no job.
    const own = refused({
      code: 'SITE_BOOKED',
      rows: [
        {
          propertyId: P('p1'),
          at: THU,
          scheduledAt: THU,
          jobId: J('j1'),
          jobNumber: 123,
        },
      ],
      more: [
        { propertyId: P('p1'), at: THU, jobId: J('j-moved-off') },
        { propertyId: P('p1'), at: THU - 86_400_000, jobId: J('j-moved-on') },
        { propertyId: P('p1'), at: THU, jobId: J('j1') },
      ],
    })
    expect(said(own)).toBe(
      '12 Wattle St has jobs on Thu 29 Oct (#123) and 2 more. Send this one too, or discard it.',
    )
  })

  test('a Recurring Job at the site: how often where the server said', () => {
    const series = {
      recurrenceId: 'r1' as Id<'recurrences'>,
      propertyId: P('p1'),
    }
    expect(
      said(
        refused({
          code: 'SITE_REPEATS',
          series: [{ ...series, intervalCount: 3, intervalUnit: 'month' }],
        }),
      ),
    ).toBe(
      '12 Wattle St already has a Recurring Job, every 3 months. Send this one too, or discard it.',
    )
    expect(said(refused({ code: 'SITE_REPEATS', series: [series] }))).toBe(
      '12 Wattle St already has a Recurring Job. Send this one too, or discard it.',
    )
    expect(
      said(
        refused({
          code: 'SITE_REPEATS',
          series: [series],
          more: ['r2' as Id<'recurrences'>],
        }),
      ),
    ).toBe(
      '12 Wattle St already has 2 Recurring Jobs. Send this one too, or discard it.',
    )
  })

  test('after a Send, more at the site is “More at”', () => {
    const item = refused(
      {
        code: 'SITE_BOOKED',
        rows: [
          {
            propertyId: P('p1'),
            at: THU,
            scheduledAt: THU,
            jobId: J('j2'),
            jobNumber: 124,
          },
        ],
      },
      { checks: { dismissed: [], seen: [], seenSeries: [], sentPast: true } },
    )
    expect(said(item)).toBe(
      'More at 12 Wattle St: a job on Thu 29 Oct (#124). Send this one too, or discard it.',
    )
  })

  test('never says “new” work, nor that it came after the booking was saved', () => {
    const all = [
      refused({
        code: 'SITE_BOOKED',
        rows: [{ propertyId: P('p1'), at: THU, scheduledAt: THU }],
      }),
      refused({
        code: 'SITE_REPEATS',
        series: [
          { recurrenceId: 'r1' as Id<'recurrences'>, propertyId: P('p1') },
        ],
      }),
    ]
    for (const item of all) {
      expect(said(item)).not.toMatch(/\bnew\b|after this booking was saved/i)
    }
  })
})

describe('the footer', () => {
  const at = { now: SAVED, mayHaveGone: false, tab: 'mine' }
  const footer = (item: Partial<OutboxItem>, more: Partial<typeof at> = {}) =>
    outboxFooter(itemFor('u1', item, SAVED), { ...at, ...more })
  const look = (code: string) => ({
    state: 'needsLook' as const,
    problem: { code },
  })

  test('waiting: Edit, and Discard', () => {
    expect(footer({})).toEqual({
      fix: 'edit',
      alsoEdit: false,
      discard: 'item',
      locked: false,
    })
  })

  test('needing a look: the fix its class names', () => {
    expect(footer(look('INVALID_ASSIGNEE'))?.fix).toBe('edit')
    expect(footer(look('NOT_FOUND'))?.fix).toBe('edit')
    expect(footer(look('FIRST_VISIT_PAST'))?.fix).toBe('changeDate')
    expect(footer(look('STALE'))?.fix).toBe('send')
    expect(footer(look(LEFT_ON_PHONE))?.fix).toBe('send')
    expect(footer(look('SERVER'))).toEqual({
      fix: 'tryAgain',
      alsoEdit: true,
      discard: 'item',
      locked: false,
    })
  })

  test('sending: both shown, both locked; once it may already be booked, Discard alone', () => {
    expect(footer({ state: 'sending' })).toEqual({
      fix: 'edit',
      alsoEdit: false,
      discard: 'item',
      locked: true,
    })
    expect(footer({ state: 'sending' }, { mayHaveGone: true })).toEqual({
      fix: null,
      alsoEdit: false,
      discard: 'mayHaveGone',
      locked: false,
    })
  })

  test('being changed in another tab: locked', () => {
    expect(
      footer({ editing: { tab: 'other', until: SAVED + 1 } })?.locked,
    ).toBe(true)
    expect(footer({ editing: { tab: 'mine', until: SAVED + 1 } })?.locked).toBe(
      false,
    )
  })

  test('sent: none; a newer build’s: Discard alone, locked while it sends', () => {
    expect(footer({ state: 'sent' })).toBeNull()
    expect(footer({ v: 2 })).toEqual({
      fix: null,
      alsoEdit: false,
      discard: 'item',
      locked: false,
    })
    expect(footer({ v: 2, state: 'sending' })?.locked).toBe(true)
  })

  test('made on a booking still on the phone (2c-I): edited as any other, its Edit opening on that one (D-I4)', () => {
    const local = {
      booking: bookingFor({ property: { local: 'parent-1' } }),
    }
    expect(footer(local)?.fix).toBe('edit')
    expect(footer({ ...local, ...look('FIRST_VISIT_PAST') })?.fix).toBe(
      'changeDate',
    )
    expect(footer({ ...local, ...look('SERVER') })).toMatchObject({
      fix: 'tryAgain',
      alsoEdit: true,
    })
  })
})

describe('“This may already be booked”', () => {
  const went = SAVED
  const sending = itemFor(
    'u1',
    { state: 'sending', lastAttemptAt: went },
    SAVED,
  )
  const at = {
    now: went + MAY_HAVE_GONE_AFTER_MS,
    refusedFinds: 0,
    sendingHere: false,
    lockFree: true,
  }

  test('after a day since it went, or three refused finds', () => {
    expect(mayAlreadyBeBooked(sending, at)).toBe(true)
    expect(mayAlreadyBeBooked(sending, { ...at, now: at.now - 1 })).toBe(false)
    expect(
      mayAlreadyBeBooked(sending, {
        ...at,
        now: went + 60_000,
        refusedFinds: MAY_HAVE_GONE_FINDS,
      }),
    ).toBe(true)
  })

  test('only while no tab holds its lock and this page has no call out for it', () => {
    expect(mayAlreadyBeBooked(sending, { ...at, lockFree: false })).toBe(false)
    expect(mayAlreadyBeBooked(sending, { ...at, sendingHere: true })).toBe(
      false,
    )
    expect(
      mayAlreadyBeBooked(itemFor('u1', { lastAttemptAt: went }, SAVED), at),
    ).toBe(false)
  })
})

describe('the dialogs, and the refusals mid-dialog (S22b)', () => {
  test('Discard (§9.7) and “This may already be booked” (§6.3)', () => {
    expect(DISCARD_ITEM).toEqual({
      title: 'Discard this job?',
      body: 'It hasn’t been sent, so it’s only on this phone. This can’t be undone.',
      confirm: 'Discard',
      cancel: 'Keep job',
    })
    expect(DISCARD_MAY_HAVE_GONE).toEqual({
      title: 'This may already be booked. Discard it from this phone?',
      body: 'It was sent and PestM8 never said whether it was booked. Check the schedule with signal before booking it again.',
      confirm: 'Discard',
      cancel: 'Keep job',
    })
  })

  test('one New Job sent straight and couldn’t take off the phone: asked as one that may already be booked, never as only on this phone', () => {
    const left = itemFor(
      'u1',
      { state: 'needsLook', problem: { code: LEFT_ON_PHONE } },
      SAVED,
    )
    expect(discardDialog(left, 'item')).toEqual({
      title: 'This may already be booked. Discard it from this phone?',
      body: 'New Job sent it to PestM8, so it may already be booked, or be booked once this phone has signal. Check the schedule with signal before booking it again.',
      confirm: 'Discard',
      cancel: 'Keep job',
    })
    expect(discardDialog(itemFor('u1', {}, SAVED), 'item')).toBe(DISCARD_ITEM)
    expect(
      discardDialog(itemFor('u1', { state: 'sending' }, SAVED), 'mayHaveGone'),
    ).toBe(DISCARD_MAY_HAVE_GONE)
  })

  test('one others were booked after on its client or site (2c-I): they go with it, and it says so', () => {
    const parent = itemFor('u1', {}, SAVED)
    expect(discardDialog(parent, 'item', 1)).toEqual({
      title: 'Discard this job and the 1 booked after it for Jane Nguyen?',
      body: 'Neither has been sent, so they’re only on this phone. This can’t be undone.',
      confirm: 'Discard both',
      cancel: 'Keep jobs',
    })
    expect(discardDialog(parent, 'item', 2)).toEqual({
      title: 'Discard this job and the 2 booked after it for Jane Nguyen?',
      body: 'None of them has been sent, so they’re only on this phone. This can’t be undone.',
      confirm: 'Discard all 3',
      cancel: 'Keep jobs',
    })
    expect(discardDialog(parent, 'item', 0)).toBe(DISCARD_ITEM)
    // One that may already be booked: the ones made on it haven't been.
    expect(
      discardDialog(
        itemFor('u1', { state: 'sending' }, SAVED),
        'mayHaveGone',
        1,
      ),
    ).toEqual({
      title:
        'This may already be booked. Discard it and the 1 booked after it from this phone?',
      body: `${DISCARD_MAY_HAVE_GONE.body} The job booked after it for Jane Nguyen hasn’t been sent, and goes from this phone too.`,
      confirm: 'Discard both',
      cancel: 'Keep jobs',
    })
    // The title and both buttons count them, so neither the red word nor
    // the way out reads as one job.
    expect(
      discardDialog(
        itemFor('u1', { problem: { code: LEFT_ON_PHONE } }, SAVED),
        'item',
        2,
      ),
    ).toEqual({
      title:
        'This may already be booked. Discard it and the 2 booked after it from this phone?',
      body: `${DISCARD_LEFT_ON_PHONE.body} The 2 jobs booked after it for Jane Nguyen haven’t been sent, and go from this phone too.`,
      confirm: 'Discard all 3',
      cancel: 'Keep jobs',
    })
  })

  test('a Discard, an Edit or a Book refused once the dialog or form was open', () => {
    expect(OUTBOX_ACTION_COPY.OUTBOX_DISCARD_REFUSED).toBe(
      'It started sending before it could be discarded. It can be discarded once PestM8 answers, if it still needs to be.',
    )
    expect(OUTBOX_ACTION_COPY.OUTBOX_EDIT_REFUSED).toBe(
      'It started sending, so it can’t be changed now. Open it again once PestM8 answers.',
    )
    expect(OUTBOX_ACTION_COPY.OUTBOX_EDIT_SENT).toBe(
      'This was sent while you were changing it. Open the job to change it with signal.',
    )
    expect(OUTBOX_ACTION_COPY.OUTBOX_EDIT_LAPSED).toBe(
      'This job is still on this phone, not sent yet, and the change wasn’t booked — close this and edit it again.',
    )
    expect(OUTBOX_ACTION_COPY.OUTBOX_DISCARD_ELSEWHERE).toBe(
      'It’s being changed in another PestM8 tab or window, so it wasn’t discarded. Close New Job there, then discard it here.',
    )
  })

  test('Book on, its part of PestM8 not loaded: said as an error is, “Could not”, and of nothing the person can’t picture', () => {
    expect(OUTBOX_ACTION_COPY.OUTBOX_FIX_UNLOADED).toBe(
      'Could not book it on that client: part of PestM8 didn’t load. Nothing was changed — reload PestM8 and try again.',
    )
    // The guide's §7: “Could not”, never “Couldn’t”, in a refusal of a tap.
    for (const line of Object.values(OUTBOX_ACTION_COPY)) {
      expect(line).not.toMatch(/couldn[’']t/i)
    }
  })

  test('a Send, Discard or Book the phone’s storage hasn’t answered may land yet, so it never says nothing was changed', () => {
    expect(OUTBOX_ACTION_COPY.OUTBOX_STORAGE_UNSURE).toBe(
      'This phone’s storage isn’t answering, so PestM8 can’t tell yet whether that was done. Reload PestM8 to see where it is.',
    )
  })
})
