import { afterEach, describe, expect, test, vi } from 'vitest'
import { checkClientRequestId } from '../../../convex/lib/clientRequest'
import { create as createJob } from '../../../convex/jobs'
import { create as createSeries } from '../../../convex/recurrences'
import { matchEvidence } from '../../../convex/schema'
import {
  APPLIED_EVIDENCE,
  OUTBOX_V,
  appliedOf,
  bookingCall,
  chainOf,
  checksToSend,
  flagOf,
  inheritedApplied,
  itemChecksOf,
  itemFromBooking,
  keptForOthers,
  newRequestId,
  sameSite,
  uuidFromBytes,
} from './outboxItem'
import { FLAG_KEEP_MS, SENT_KEEP_MS } from './outboxSet'
import { DISPLAY, bookingFor, itemFor } from './outboxStore.fixtures'
import type { Id } from '../../../convex/_generated/dataModel'
import type { ItemChecks, OutboxItem, SendableBooking } from './outboxItem'

/**
 * A kept booking, and the one mapping from what New Job holds to the
 * mutation that books it. New Job's own save goes through `bookingCall`
 * now, so it must send exactly what it sent before, field for field: a field
 * dropped or renamed here is a field every booking loses.
 */

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('a request id', () => {
  test('is a lower-case v4 UUID, as the server takes them', () => {
    const ids = new Set(Array.from({ length: 50 }, () => newRequestId()))
    expect(ids.size).toBe(50)
    for (const id of ids) {
      expect(() => checkClientRequestId(id)).not.toThrow()
      expect(id).toBe(id.toLowerCase())
    }
  })

  test('is made from random bytes where randomUUID is missing (before Safari 15.4, or not a secure context)', () => {
    vi.stubGlobal('crypto', {
      getRandomValues: (bytes: Uint8Array) => bytes.fill(0xab),
    })
    const id = newRequestId()
    expect(id).toBe('abababab-abab-4bab-abab-abababababab')
    expect(() => checkClientRequestId(id)).not.toThrow()
  })

  test.each([
    [0x00, '00000000-0000-4000-8000-000000000000'],
    [0xff, 'ffffffff-ffff-4fff-bfff-ffffffffffff'],
  ])(
    'sets the version and variant whatever the bytes (all 0x%s)',
    (byte, id) => {
      expect(uuidFromBytes(new Uint8Array(16).fill(byte))).toBe(id)
      expect(() => checkClientRequestId(id)).not.toThrow()
    },
  )
})

/**
 * What New Job's save sent until it called `bookingCall`, copied from
 * NewJobSheet.tsx as it was on main at 9b8d547 — written out here, never
 * imported, so a change to the mapping can't change what it is held to.
 */
function sentBefore(args: SendableBooking) {
  const { repeat: recurrence, property, ...job } = args
  return recurrence === null
    ? { fn: 'jobs.create', args: { ...job, ...property } }
    : {
        fn: 'recurrences.create',
        args: {
          businessId: job.businessId,
          ...property,
          assignedMembershipId: job.assignedMembershipId,
          intervalCount: recurrence.count,
          intervalUnit: recurrence.unit,
          jobType: job.jobType,
          price: job.price,
          anchorDate: job.scheduledAt,
          durationMinutes: job.durationMinutes,
          workOrder: job.workOrder,
          notes: job.notes,
        },
      }
}

const SITES: Record<string, SendableBooking['property']> = {
  'an existing site': { propertyId: 'p1' as Id<'properties'> },
  'a new site for an existing client': {
    newProperty: {
      clientId: 'c1' as Id<'clients'>,
      addressLine: '3 Ocean St',
      suburb: 'Scarborough',
      state: 'WA',
      postcode: '6019',
      addressCheck: 'typed',
      siteContactName: 'Front desk',
      siteContactPhone: '08 9000 1111',
    },
  },
  'a new client': {
    newClient: {
      clientName: 'Harbour Strata Pty Ltd',
      kind: 'business',
      addressLine: '12 Marine Pde',
      suburb: 'Cottesloe',
      state: 'WA',
      postcode: '6011',
      addressCheck: 'picked',
      phone: '08 9000 0000',
      email: 'accounts@harbourstrata.com.au',
      abn: '51824753556',
      contactPerson: 'Priya Shah',
      siteContactName: undefined,
      siteContactPhone: undefined,
    },
  },
}

const FILLED = {
  workOrder: 'WO-1182',
  notes: 'Side gate code 4411',
  alsoGoing: ['m2' as Id<'memberships'>],
}
const BLANK = { workOrder: undefined, notes: undefined, alsoGoing: undefined }
const SERIES = { repeat: { count: 3, unit: 'month' as const } }

const cases = Object.entries(SITES).flatMap(([where, property]) =>
  (
    [
      ['a one-off', {}],
      ['a Recurring Job', SERIES],
    ] as const
  ).flatMap(([what, repeat]) =>
    (
      [
        ['everything filled in', FILLED],
        ['nothing optional', BLANK],
      ] as const
    ).map(
      ([how, optional]) =>
        [
          `${what} on ${where}, ${how}`,
          bookingFor({ property, ...optional, ...repeat }) as SendableBooking,
        ] as const,
    ),
  ),
)

describe('the mutation a booking goes as', () => {
  test.each(cases)(
    '%s: exactly what New Job sent before, field for field',
    (_what, booking) => {
      expect(bookingCall(booking)).toStrictEqual(sentBefore(booking))
    },
  )

  test('with nothing more asked, no request id, membership or refuseBackfill goes', () => {
    for (const [, booking] of cases) {
      const { args } = bookingCall(booking)
      expect(args).not.toHaveProperty('clientRequestId')
      expect(args).not.toHaveProperty('asMembership')
      expect(args).not.toHaveProperty('refuseBackfill')
    }
  })

  test('a one-off carries the request id and membership, never refuseBackfill', () => {
    const booking = bookingFor(FILLED) as SendableBooking
    expect(
      bookingCall(booking, {
        clientRequestId: '6f1d3a52-1b2c-4d3e-8f4a-5b6c7d8e9f00',
        asMembership: 'm-u1' as Id<'memberships'>,
        refuseBackfill: true,
      }),
    ).toStrictEqual({
      fn: 'jobs.create',
      args: {
        ...sentBefore(booking).args,
        clientRequestId: '6f1d3a52-1b2c-4d3e-8f4a-5b6c7d8e9f00',
        asMembership: 'm-u1',
      },
    })
  })

  test('a Recurring Job carries all three, and never the people also going', () => {
    const booking = bookingFor({ ...FILLED, ...SERIES }) as SendableBooking
    const call = bookingCall(booking, {
      clientRequestId: '6f1d3a52-1b2c-4d3e-8f4a-5b6c7d8e9f00',
      asMembership: 'm-u1' as Id<'memberships'>,
      refuseBackfill: true,
    })
    expect(call).toStrictEqual({
      fn: 'recurrences.create',
      args: {
        ...sentBefore(booking).args,
        clientRequestId: '6f1d3a52-1b2c-4d3e-8f4a-5b6c7d8e9f00',
        asMembership: 'm-u1',
        refuseBackfill: true,
      },
    })
    expect(call.args).not.toHaveProperty('alsoGoing')
  })

  test('repeats for something else go as the series’ service and price', () => {
    const booking = bookingFor({
      ...BLANK,
      repeat: {
        count: 12,
        unit: 'month',
        jobType: 'Termite Barrier 12-Month Warranty Inspection',
        price: 0,
      },
    }) as SendableBooking
    const call = bookingCall(booking)
    expect(call.fn).toBe('recurrences.create')
    expect(call.args).toMatchObject({
      jobType: booking.jobType,
      price: booking.price,
      intervalCount: 12,
      repeatJobType: 'Termite Barrier 12-Month Warranty Inspection',
      repeatPrice: 0,
    })
  })

  test('a price for the repeats never goes without their service', () => {
    const booking = bookingFor({
      ...BLANK,
      repeat: { count: 3, unit: 'month', price: 5000 },
    }) as SendableBooking
    expect(bookingCall(booking).args).not.toHaveProperty('repeatPrice')
  })

  test('the sheet’s own checks go to either mutation as given, and only when given (M7)', () => {
    const checks = {
      matchCheck: {
        by: 'sheet' as const,
        dismissed: ['c-ray' as Id<'clients'>],
      },
      siteCheck: {
        seen: [{ propertyId: 'p1' as Id<'properties'>, at: 1 }],
        seenSeries: ['r-1' as Id<'recurrences'>],
      },
    }
    for (const booking of [
      bookingFor(FILLED) as SendableBooking,
      bookingFor({ ...FILLED, ...SERIES }) as SendableBooking,
    ]) {
      expect(bookingCall(booking, checks).args).toStrictEqual({
        ...sentBefore(booking).args,
        ...checks,
      })
      const none = bookingCall(booking, {
        matchCheck: undefined,
        siteCheck: undefined,
      }).args
      expect(none).not.toHaveProperty('matchCheck')
      expect(none).not.toHaveProperty('siteCheck')
    }
  })

  test('every argument either mutation takes, and nothing else, is one a booking can go with (2c-J)', () => {
    // Its arguments as the server declares them (Convex's own export of a
    // function's validator), so one added there, or here, fails until the
    // other has it: a field New Job's booking never sends is one no booking
    // kept on the phone can carry either.
    const declared = (fn: unknown) =>
      Object.keys(
        (
          JSON.parse((fn as { exportArgs: () => string }).exportArgs()) as {
            value: Record<string, unknown>
          }
        ).value,
      ).sort()
    const extra = {
      clientRequestId: '6f1d3a52-1b2c-4d3e-8f4a-5b6c7d8e9f00',
      asMembership: 'm-u1' as Id<'memberships'>,
      refuseBackfill: true as const,
      matchCheck: { by: 'outbox' as const, dismissed: [] },
      siteCheck: { seen: [], seenSeries: [] },
    }
    const sent = (repeat: object) =>
      [
        ...new Set(
          Object.values(SITES).flatMap((property) =>
            Object.keys(
              bookingCall(
                bookingFor({
                  property,
                  ...FILLED,
                  ...repeat,
                }) as SendableBooking,
                extra,
              ).args,
            ),
          ),
        ),
      ].sort()
    expect(sent({})).toEqual(declared(createJob))
    // A series with repeats for another service, which sends their two.
    expect(
      sent({
        repeat: { ...SERIES.repeat, jobType: 'Warranty Inspection', price: 0 },
      }),
    ).toEqual(declared(createSeries))
  })

  test('refuseBackfill goes only when asked', () => {
    const booking = bookingFor(SERIES) as SendableBooking
    expect(
      bookingCall(booking, { refuseBackfill: undefined }).args,
    ).not.toHaveProperty('refuseBackfill')
  })
})

describe('an item made from a booking', () => {
  const at = {
    localId: 'local-1',
    requestId: '6f1d3a52-1b2c-4d3e-8f4a-5b6c7d8e9f00',
    userId: 'u1',
    business: { slug: 'pest-co', name: 'Pest Co' },
    membershipId: 'm-u1' as Id<'memberships'>,
    display: DISPLAY,
    now: 5_000,
  }

  test('waits, at this build’s version, with nothing tried yet', () => {
    const booking = bookingFor()
    expect(itemFromBooking(booking, at)).toStrictEqual({
      localId: 'local-1',
      v: OUTBOX_V,
      kind: 'job',
      userId: 'u1',
      businessId: booking.businessId,
      state: 'waiting',
      createdAt: 5_000,
      requestId: '6f1d3a52-1b2c-4d3e-8f4a-5b6c7d8e9f00',
      slug: 'pest-co',
      businessName: 'Pest Co',
      membershipId: 'm-u1',
      booking,
      display: DISPLAY,
      attempts: 0,
      lastAttemptAt: null,
      sentKinds: [],
      serverFailures: 0,
      retryAt: null,
      holdUntil: null,
      problem: null,
      editing: null,
      sessionEndedAt: null,
      confirmedAt: null,
      result: null,
      updatedAt: 5_000,
      sentAt: null,
    })
  })

  test('a repeating booking is a series', () => {
    expect(itemFromBooking(bookingFor(SERIES), at).kind).toBe('series')
  })

  test('one on a client not sent yet waits on the item that makes it', () => {
    const item = itemFromBooking(
      bookingFor({ property: { local: 'local-0' } }),
      at,
    )
    expect(item.dependsOn).toBe('local-0')
    expect(itemFromBooking(bookingFor(), at)).not.toHaveProperty('dependsOn')
  })
})

describe('the checks it carries (2c-J)', () => {
  const P = (id: string) => id as Id<'properties'>
  const C = (id: string) => id as Id<'clients'>
  const R = (id: string) => id as Id<'recurrences'>
  const J = (id: string) => id as Id<'jobs'>
  const CHECKS: ItemChecks = {
    dismissed: [C('c1'), C('c2')],
    seen: [
      { propertyId: P('p1'), at: 1, jobId: J('j1') },
      { propertyId: P('p2'), at: 2 },
    ],
    seenSeries: [R('r1')],
  }

  test('kept from what the press sent, its matcher’s clients whatever the site, each pair in the validator’s shape; none when it sent none', () => {
    expect(
      itemChecksOf({
        matchCheck: { by: 'sheet', dismissed: [C('c1'), C('c1')] },
        siteCheck: {
          seen: [{ propertyId: P('p1'), at: 1, jobId: undefined }],
          seenSeries: [R('r1')],
        },
      }),
    ).toStrictEqual({
      dismissed: [C('c1')],
      seen: [{ propertyId: P('p1'), at: 1 }],
      seenSeries: [R('r1')],
    })
    expect(
      itemChecksOf({ siteCheck: { seen: [], seenSeries: [] } }),
    ).toStrictEqual({ dismissed: [], seen: [], seenSeries: [] })
    expect(itemChecksOf({})).toBeUndefined()
  })

  test('kept with the item it makes, and absent, never undefined, without', () => {
    const at = {
      localId: 'local-1',
      requestId: '6f1d3a52-1b2c-4d3e-8f4a-5b6c7d8e9f00',
      userId: 'u1',
      business: { slug: 'pest-co', name: 'Pest Co' },
      membershipId: 'm-u1' as Id<'memberships'>,
      display: DISPLAY,
      now: 5_000,
    }
    expect(
      itemFromBooking(bookingFor(), { ...at, checks: CHECKS }).checks,
    ).toBe(CHECKS)
    expect(itemFromBooking(bookingFor(), at)).not.toHaveProperty('checks')
  })

  test('none kept, none go', () => {
    expect(
      checksToSend(undefined, { propertyId: P('p1') }, 'outbox'),
    ).toStrictEqual({})
  })

  test('at a site that exists: the site’s check alone; with a client or site it makes, the match too, by whoever answers', () => {
    expect(
      checksToSend(CHECKS, { propertyId: P('p1') }, 'sheet'),
    ).toStrictEqual({
      siteCheck: { seen: CHECKS.seen, seenSeries: CHECKS.seenSeries },
    })
    for (const property of [
      SITES['a new client'],
      SITES['a new site for an existing client'],
    ]) {
      for (const by of ['sheet', 'outbox'] as const) {
        expect(checksToSend(CHECKS, property, by)).toStrictEqual({
          matchCheck: { by, dismissed: CHECKS.dismissed },
          siteCheck: { seen: CHECKS.seen, seenSeries: CHECKS.seenSeries },
        })
      }
    }
  })

  test('with what else is seen, each once; never one of the phone’s own keys', () => {
    expect(
      checksToSend(
        { ...CHECKS, dismissed: [C('c1'), C('local-9')] },
        SITES['a new client'],
        'outbox',
        {
          seen: [
            { propertyId: P('p2'), at: 2 },
            { propertyId: P('p3'), at: 3, jobId: J('local-9') },
            { propertyId: P('local-8'), at: 4 },
          ],
          seenSeries: [R('r1'), R('r2'), R('local-8')],
        },
        new Set(['local-8', 'local-9']),
      ),
    ).toStrictEqual({
      matchCheck: { by: 'outbox', dismissed: [C('c1')] },
      siteCheck: {
        seen: CHECKS.seen,
        seenSeries: [R('r1'), R('r2')],
      },
    })
  })

  test('the same site: the same one, or one made at the same address as typed, for the same client', () => {
    const site = SITES['a new site for an existing client']
    if (!('newProperty' in site)) throw new Error('fixture')
    expect(sameSite({ propertyId: P('p1') }, { propertyId: P('p1') })).toBe(
      true,
    )
    expect(sameSite({ propertyId: P('p1') }, { propertyId: P('p2') })).toBe(
      false,
    )
    expect(sameSite({ local: 'a' }, { local: 'a' })).toBe(true)
    expect(sameSite({ local: 'a' }, { propertyId: P('a') })).toBe(false)
    expect(
      sameSite(site, {
        newProperty: {
          ...site.newProperty,
          addressLine: ' 3  ocean st ',
          siteContactName: 'Someone else',
        },
      }),
    ).toBe(true)
    expect(
      sameSite(site, {
        newProperty: { ...site.newProperty, clientId: C('c9') },
      }),
    ).toBe(false)
    expect(sameSite(site, SITES['a new client'])).toBe(false)
  })
})

describe('a booking the server moved onto a client it had (2c-J J3)', () => {
  const C = (id: string) => id as Id<'clients'>
  const P = (id: string) => id as Id<'properties'>
  const APPLIED = { clientId: C('c-jane'), evidence: ['name' as const] }
  const NOW = 10 * 86_400_000
  const sent = (extra: Partial<OutboxItem> = {}): OutboxItem =>
    itemFor('u1', {
      state: 'sent',
      sentAt: NOW - 60_000,
      result: { id: 'job-1' },
      applied: APPLIED,
      ...extra,
    })

  test('why it was moved is kept in the server’s own words, each once, and only those', () => {
    expect([...APPLIED_EVIDENCE].sort()).toEqual(
      matchEvidence.members.map((member) => member.value).sort(),
    )
    expect(
      appliedOf({
        clientId: C('c-jane'),
        evidence: ['name', 'mobile', 'name', 'birthday'],
      }),
    ).toStrictEqual({ clientId: C('c-jane'), evidence: ['name', 'mobile'] })
  })

  test('its chain: the booking and every one made on it, from any of them', () => {
    const parent = itemFor('u1')
    const a = itemFor('u1', { dependsOn: parent.localId })
    const b = itemFor('u1', { dependsOn: parent.localId })
    const other = itemFor('u1')
    const all = [parent, a, b, other]
    for (const each of [parent, a, b]) {
      expect(chainOf(each, all).map((item) => item.localId)).toEqual([
        parent.localId,
        a.localId,
        b.localId,
      ])
    }
    expect(chainOf(other, all)).toEqual([other])
    expect(inheritedApplied(a, [{ ...parent, applied: APPLIED }, a])).toBe(
      APPLIED,
    )
    expect(inheritedApplied(a, all)).toBeUndefined()
    expect(inheritedApplied(parent, [{ ...parent, applied: APPLIED }])).toBe(
      undefined,
    )
  })

  test('flagged once sent, for seven days, until Got it; one made on it for its move', () => {
    const parent = sent()
    const child = sent({ dependsOn: parent.localId })
    delete (child as { applied?: unknown }).applied
    const all = [parent, child]
    expect(flagOf(parent, all, NOW)).toStrictEqual({
      localId: parent.localId,
      applied: APPLIED,
      inherited: false,
    })
    expect(flagOf(child, all, NOW)).toStrictEqual({
      localId: child.localId,
      applied: APPLIED,
      inherited: true,
    })
    const end = parent.sentAt! + FLAG_KEEP_MS
    expect(flagOf(parent, all, end - 1)).not.toBeNull()
    expect(flagOf(parent, all, end)).toBeNull()
    const gotIt = { ...parent, gotIt: true as const }
    expect(flagOf(gotIt, [gotIt, child], NOW)).toBeNull()
    expect(flagOf(child, [gotIt, child], NOW)).toBeNull()
  })

  test('never flagged unsent, answered without a booking, or never moved (a New site for one goes as typed)', () => {
    const waiting = sent({ state: 'waiting', sentAt: null, result: null })
    const unanswered = sent({ result: null })
    const plain = itemFor('u1', {
      state: 'sent',
      sentAt: NOW - 60_000,
      result: { id: 'job-2' },
    })
    const newer = sent({ v: OUTBOX_V + 1 })
    for (const item of [waiting, unanswered, plain, newer]) {
      expect(flagOf(item, [item], NOW)).toBeNull()
    }
  })

  test('put back by "Book as a new client instead" (2c-J J4): no flag on it, nor on one made on it, sent after included; NOT_ALLOWED takes it from that one alone; a refusal leaves it', () => {
    const parent = sent()
    const child = sent({ dependsOn: parent.localId })
    delete (child as { applied?: unknown }).applied
    const putBack = { ...parent, putBack: true as const }
    expect(flagOf(putBack, [putBack, child], NOW)).toBeNull()
    // The one made on it, never marked (sent after the tap): no flag either.
    expect(flagOf(child, [putBack, child], NOW)).toBeNull()
    expect(
      flagOf(
        { ...child, putBack: true },
        [parent, { ...child, putBack: true }],
        NOW,
      ),
    ).toBeNull()
    const noMove = { ...child, noMove: true as const }
    expect(flagOf(noMove, [parent, noMove], NOW)).toBeNull()
    expect(flagOf(parent, [parent, noMove], NOW)).not.toBeNull()
    const refused = {
      ...parent,
      putBackRefused: 'JOB_HAS_FOLLOW_UPS' as const,
    }
    expect(flagOf(refused, [refused, child], NOW)).not.toBeNull()
    expect(flagOf(child, [refused, child], NOW)).not.toBeNull()
    // Kept on the phone while flagged, as Got it's chain is: then let go.
    expect(keptForOthers(parent, [parent, noMove], NOW)).toBe(true)
    expect(keptForOthers(putBack, [putBack, child], NOW)).toBe(false)
    // Put back: kept, the whole chain, for SENT_KEEP_MS from the mark
    // (`updatedAt`), however long ago it was sent, for another tab with its
    // sheet open to read the mark; then let go.
    const marked = { ...putBack, updatedAt: NOW - 1_000 }
    for (const each of [marked, child]) {
      expect(keptForOthers(each, [marked, child], NOW)).toBe(true)
      expect(
        keptForOthers(each, [marked, child], marked.updatedAt + SENT_KEEP_MS),
      ).toBe(false)
    }
  })

  test('sends the move with its checks whatever it goes to, as the outbox’s, and with nothing dismissed for one made on it', () => {
    const CHECKS: ItemChecks = {
      dismissed: [C('c1')],
      seen: [{ propertyId: P('p1'), at: 1 }],
      seenSeries: [],
    }
    const site = { propertyId: P('p-jane') }
    expect(
      checksToSend(CHECKS, site, 'sheet', undefined, undefined, {
        applied: APPLIED,
        inherited: false,
      }),
    ).toStrictEqual({
      matchCheck: { by: 'outbox', dismissed: [C('c1')], applied: APPLIED },
      siteCheck: { seen: CHECKS.seen, seenSeries: [] },
    })
    expect(
      checksToSend(
        undefined,
        { propertyId: P('p-parent') },
        'outbox',
        undefined,
        undefined,
        {
          applied: APPLIED,
          inherited: true,
        },
      ),
    ).toStrictEqual({
      matchCheck: { by: 'outbox', dismissed: [], applied: APPLIED },
    })
  })
})
