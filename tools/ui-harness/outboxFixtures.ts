import { itemFromBooking } from '#/lib/outbox/outboxItem'
import { latchSlots } from '#/lib/outbox/latchSlots'
import { outboxRow } from '#/lib/outbox/outboxRow'
import {
  BIZ,
  BOOK_AS_NEW_BIZ,
  FLAGGED_JOB_NOTES,
  FLAG_BIZ,
  JOBS,
  MEMBERS,
  TZ,
  perthTodayKey,
} from './fixtures'
import type {
  AppliedMatch,
  BookingArgs,
  CheckRefusal,
  OutboxItem,
  TypedBooking,
} from '#/lib/outbox/outboxItem'
import type { Id } from '../../convex/_generated/dataModel'
import type { OutboxDay, OutboxList } from '#/lib/outbox/useOutbox'
import type { LatchRow, SlotLatch } from '#/lib/outbox/latchSlots'
import type { JobRow } from '#/components/schedule/JobCard'

/**
 * Bookings kept on the phone, not sent yet (lib/outbox/), for the outbox's
 * specimens: a new client's job this afternoon, still on the phone; an
 * existing client's sent as the signal went; and one sent, which its day's
 * list now has as job #1046.
 */

/** Who the specimens sign in as: a stand-in session, whose token says only
 * who it is (the bookings are theirs). */
export const HARNESS_USER = 'harness-user'
export const HARNESS_TOKEN = `x.${btoa(
  JSON.stringify({ sub: HARNESS_USER, name: 'Terence Walsh' }),
)}.x`

/** `hour`:`minute` today in Perth. */
function todayAt(hour: number, minute = 0): number {
  return Date.parse(
    `${perthTodayKey()}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00+08:00`,
  )
}

/** A day after today, at nine, for a day with nothing booked yet. */
export function laterAt(days: number, hour = 9): number {
  return todayAt(hour) + days * 86_400_000
}

function kept(
  localId: string,
  booking: Partial<BookingArgs> & { scheduledAt: number },
  display: Partial<OutboxItem['display']>,
  extra: Partial<OutboxItem> = {},
): OutboxItem {
  const lead = MEMBERS.find(
    (m) => m._id === (booking.assignedMembershipId ?? 'm_owner'),
  )
  return {
    ...itemFromBooking(
      {
        businessId: BIZ as never,
        property: { propertyId: 'p_harness' as never },
        assignedMembershipId: 'm_owner' as never,
        jobType: 'General Pest Control',
        price: 19_500,
        durationMinutes: 60,
        repeat: null,
        ...booking,
      },
      {
        localId,
        requestId: `00000000-0000-4000-8000-${localId.padStart(12, '0').slice(-12)}`,
        userId: HARNESS_USER,
        business: { slug: 'demo', name: 'Swan River Pest Co' },
        membershipId: 'm_owner' as never,
        display: {
          clientName: '',
          clientPhone: '',
          clientEmail: '',
          contactPersonName: '',
          contactPersonPhone: '',
          siteContactName: '',
          siteContactPhone: '',
          addressLine: '',
          suburb: '',
          postcode: '',
          propertyState: 'WA',
          assigneeName: lead?.name ?? '',
          assigneeColour: lead?.colour ?? '',
          alsoGoing: [],
          ...display,
        },
        now: Date.now() - 20 * 60_000,
      },
    ),
    ...extra,
  }
}

/** A new client booked offline this afternoon, still on the phone. */
export const WAITING = kept(
  '1',
  {
    scheduledAt: todayAt(14),
    property: {
      newClient: {
        clientName: 'Marta Kowalski',
        kind: 'person',
        addressLine: '9 Coode St',
        suburb: 'Bayswater',
        state: 'WA',
        postcode: '6053',
        phone: '0412 998 001',
      },
    },
    notes: 'Side gate — ring on arrival',
  },
  {
    clientName: 'Marta Kowalski',
    clientKind: 'person',
    clientPhone: '0412 998 001',
    addressLine: '9 Coode St',
    suburb: 'Bayswater',
    postcode: '6053',
  },
)

/** An existing business's job, sent as the signal went: no answer yet. */
export const SENDING = kept(
  '2',
  {
    scheduledAt: todayAt(16, 30),
    assignedMembershipId: 'm_kev' as never,
    jobType: 'Termite Inspection',
    price: 38_500,
    workOrder: 'WO-77120',
  },
  {
    clientName: 'Wattle Grove Strata',
    clientKind: 'business',
    clientPhone: '08 9300 4400',
    clientEmail: 'office@wattlegrove.example',
    contactPersonName: 'Jan Morris',
    contactPersonPhone: '0400 222 111',
    addressLine: '41 Grand Bvd',
    suburb: 'Joondalup',
    postcode: '6027',
  },
  {
    state: 'sending',
    attempts: 1,
    lastAttemptAt: Date.now() - 5 * 60_000,
    sentKinds: ['job'],
  },
)

/** The job the third booking made, as its day's list now has it. */
export const MADE: JobRow = {
  ...(JOBS[0] as unknown as JobRow),
  _id: 'j_made',
  jobNumber: 1046,
  status: 'pending',
  jobType: 'Rodents',
  scheduledAt: todayAt(18),
  clientName: 'Ollie Brandt',
  addressLine: '3 Reserve St',
  suburb: 'Scarborough',
  postcode: '6019',
  clientEmail: undefined,
  clientPhone: '0433 765 100',
  notePreview: undefined,
  alsoGoing: [],
}

/** The booking that made it, before and after its answer. */
export const TO_SEND = kept(
  '3',
  { scheduledAt: MADE.scheduledAt, jobType: 'Rodents', price: 18_000 },
  {
    clientName: 'Ollie Brandt',
    clientKind: 'person',
    clientPhone: '0433 765 100',
    addressLine: '3 Reserve St',
    suburb: 'Scarborough',
    postcode: '6019',
  },
)
export const SENT: OutboxItem = {
  ...TO_SEND,
  state: 'sent',
  result: { id: MADE._id },
  sentAt: Date.now(),
  updatedAt: TO_SEND.updatedAt + 1,
}

/**
 * A day's group as `useOutboxDay` would draw it, from these bookings: the
 * latch run over each set in turn, as renders one after another hold it.
 */
export function outboxDayOf(
  steps: Array<{
    items: Array<OutboxItem>
    rows?: Array<JobRow>
    dayLive?: boolean
  }>,
  dayShown = perthTodayKey(),
  lineLive = false,
): OutboxDay {
  let latch: SlotLatch | null = null
  let result = latchSlots<JobRow>(null, {
    items: null,
    drawing: true,
    rows: [],
    redrawKey: 'harness',
    dayShown,
    timezone: TZ,
    dayLive: false,
    now: Date.now(),
    mayAdd: () => true,
  })
  for (const step of steps) {
    result = latchSlots<JobRow>(latch, {
      items: step.items,
      drawing: true,
      rows: step.rows ?? [],
      redrawKey: 'harness',
      dayShown,
      timezone: TZ,
      dayLive: step.dayLive ?? false,
      now: Date.now(),
      mayAdd: () => true,
    })
    latch = result.latch
  }
  return {
    slots: result.slots.map((slot) => ({
      ...slot,
      row:
        slot.real ??
        outboxRow(slot.item, { seesPrices: true, roster: MEMBERS }),
    })),
    hidden: result.hidden,
    heading: result.heading,
    lineLive,
  }
}

/**
 * A list of every day's group (the Job tab's, a client's) as `useOutboxList`
 * would draw it, from these bookings: the latch run over each set in turn,
 * every day at once (`dayShown` null).
 */
export function outboxListOf<TRow extends LatchRow>(
  steps: Array<{ items: Array<OutboxItem>; rows?: Array<TRow> }>,
  lineLive = false,
): OutboxList<TRow> {
  const at = {
    drawing: true,
    redrawKey: 'harness',
    dayShown: null,
    timezone: TZ,
    dayLive: false,
    now: Date.now(),
    mayAdd: () => true,
  }
  let latch: SlotLatch | null = null
  let result = latchSlots<TRow>(null, { ...at, items: null, rows: [] })
  for (const step of steps) {
    result = latchSlots<TRow>(latch, {
      ...at,
      items: step.items,
      rows: step.rows ?? [],
    })
    latch = result.latch
  }
  return {
    slots: result.slots.map((slot) => ({
      ...slot,
      card: outboxRow(slot.item, { seesPrices: true, roster: MEMBERS }),
    })),
    hidden: result.hidden,
    heading: result.heading,
    lineLive,
  }
}

/** Subi Café Group's (the `client` specimen's) bookings on the phone: one
 * at 220 Hay St tomorrow, not sent yet; one at 9 Rokeby Rd, sent as the
 * signal went. */
export const FOR_SUBI: OutboxItem = kept(
  'a3',
  {
    scheduledAt: laterAt(1, 10),
    property: { propertyId: 'p1' as never },
  },
  {
    clientName: 'Subi Café Group',
    clientKind: 'business',
    clientPhone: '08 9381 2200',
    addressLine: '220 Hay St',
    suburb: 'Subiaco',
    postcode: '6008',
  },
)
export const FOR_SUBI_ROKEBY: OutboxItem = kept(
  'a4',
  {
    scheduledAt: laterAt(4, 8),
    property: { propertyId: 'p2' as never },
    jobType: 'Termite Inspection',
    price: 38_500,
  },
  {
    clientName: 'Subi Café Group',
    clientKind: 'business',
    clientPhone: '08 9381 2200',
    addressLine: '9 Rokeby Rd',
    suburb: 'Subiaco',
    postcode: '6008',
  },
  {
    state: 'sending',
    attempts: 1,
    lastAttemptAt: Date.now() - 5 * 60_000,
    sentKinds: ['job'],
  },
)

/** A second job for Marta Kowalski, booked on the phone on the client the
 * first booking makes, not sent yet (2c-I): it goes once that one has. */
export const AFTER_WAITING: OutboxItem = kept(
  'a5',
  {
    scheduledAt: laterAt(7, 10),
    property: { local: WAITING.localId },
    jobType: 'Termite Inspection',
    price: 38_500,
  },
  WAITING.display,
)

// ── Refused by its checks (2c-J) ──────────────────────────────────────────

/** `item` refused by the checks it carried, as the server sent it: Needs a
 * look, the refusal kept with it for its sheet to word and fix. */
function refusedFor(item: OutboxItem, refusal: CheckRefusal): OutboxItem {
  return {
    ...item,
    state: 'needsLook',
    attempts: 1,
    lastAttemptAt: Date.now() - 2 * 60_000,
    problem: { code: refusal.code, refusal },
    checks: { dismissed: [], seen: [], seenSeries: [] },
  }
}

const AT_GRAND_BVD = 'p_harness' as Id<'properties'>

/** Wattle Grove Strata's job, refused for the office's job there tomorrow:
 * one row, with its number and client, as the server sends the person's
 * own work at a client they may see ("… (#1052, Wattle Grove Strata)."). */
export const DOUBLE_BOOKED = refusedFor(
  { ...SENDING, state: 'waiting' },
  {
    code: 'SITE_BOOKED',
    rows: [
      {
        propertyId: AT_GRAND_BVD,
        at: laterAt(1, 10),
        scheduledAt: laterAt(1, 10),
        jobId: 'j_office' as Id<'jobs'>,
        jobNumber: 1052,
        clientName: 'Wattle Grove Strata',
      },
    ],
  },
)

/** The same, refused for several: two named on their days, the person's
 * own with its number and client, and the rest counted ("and 2 more"). */
export const DOUBLE_BOOKED_SEVERAL = refusedFor(
  { ...SENDING, state: 'waiting' },
  {
    code: 'SITE_BOOKED',
    rows: [
      {
        propertyId: AT_GRAND_BVD,
        at: laterAt(1, 10),
        scheduledAt: laterAt(1, 10),
        jobId: 'j_office' as Id<'jobs'>,
        jobNumber: 1052,
        clientName: 'Wattle Grove Strata',
      },
      {
        propertyId: AT_GRAND_BVD,
        at: laterAt(3, 8),
        scheduledAt: laterAt(3, 8),
      },
    ],
    more: [
      { propertyId: AT_GRAND_BVD, at: laterAt(4, 13) },
      { propertyId: AT_GRAND_BVD, at: laterAt(5, 9) },
    ],
  },
)

/** Refused for a Recurring Job already at the site, every three months. */
export const REPEATS = refusedFor(
  { ...SENDING, state: 'waiting' },
  {
    code: 'SITE_REPEATS',
    series: [
      {
        recurrenceId: 'r_quarterly' as Id<'recurrences'>,
        propertyId: AT_GRAND_BVD,
        nextAt: laterAt(6, 9),
        intervalCount: 3,
        intervalUnit: 'month',
        jobType: 'General Pest Control',
      },
    ],
  },
)

/** Marta Kowalski's booking as a new client, refused for a client of that
 * mobile already: Book on her, or as a new client. */
export const MATCHED_NEEDS_LOOK = refusedFor(WAITING, {
  code: 'MATCHED_CLIENT',
  candidates: [
    {
      clientId: 'c_marta' as Id<'clients'>,
      name: 'Marta Kowalski',
      kind: 'person',
      suburb: 'Bayswater',
      evidence: ['mobile'],
      auto: false,
    },
  ],
})

/** The office's job there, sent past once, then refused again for more at
 * the site: "More at …". */
export const DOUBLE_BOOKED_MORE_AT: OutboxItem = {
  ...DOUBLE_BOOKED,
  checks: { dismissed: [], seen: [], seenSeries: [], sentPast: true },
}

/** Marta's booking, refused for three clients and one more counted: two of
 * her name, told apart by suburb, and an agency with a long name. The
 * tallest footer: three Book on, Book as a new client, then Discard and
 * Edit. */
export const MATCHED_SEVERAL = refusedFor(WAITING, {
  code: 'MATCHED_CLIENT',
  candidates: [
    {
      clientId: 'c_marta' as Id<'clients'>,
      name: 'Marta Kowalski',
      kind: 'person',
      suburb: 'Bayswater',
      evidence: ['mobile'],
      auto: false,
    },
    {
      clientId: 'c_marta_2' as Id<'clients'>,
      name: 'Marta Kowalski',
      kind: 'person',
      suburb: 'Maylands',
      evidence: ['name', 'email'],
      auto: false,
    },
    {
      clientId: 'c_agency' as Id<'clients'>,
      name: 'Bayswater & Morley Residential Property Management',
      kind: 'business',
      suburb: 'Bayswater',
      evidence: ['site'],
      auto: false,
    },
  ],
  more: ['c_other' as Id<'clients'>],
})

/** A new site for Marta, chosen, refused as she has that address already:
 * Book at this site, never as a new client. */
export const MATCHED_NEW_SITE = refusedFor(
  kept(
    '9',
    {
      scheduledAt: todayAt(14),
      property: {
        newProperty: {
          clientId: 'c_marta' as Id<'clients'>,
          addressLine: '9 Coode St',
          suburb: 'Bayswater',
          state: 'WA',
          postcode: '6053',
        },
      },
    },
    WAITING.display,
  ),
  {
    code: 'MATCHED_CLIENT',
    candidates: [
      {
        clientId: 'c_marta' as Id<'clients'>,
        name: 'Marta Kowalski',
        kind: 'person',
        suburb: 'Bayswater',
        propertyId: 'p_marta' as Id<'properties'>,
        evidence: ['site'],
        auto: false,
      },
    ],
  },
)

// ── Moved onto a client the business had (2c-J J3) ────────────────────────

/** The business of the bookings the server moved (fixtures.ts), whose
 * flagged jobs' notes are the ones they went with (`FLAGGED_JOB_NOTES`). */
export { BOOK_AS_NEW_BIZ, FLAG_BIZ }

const FLAG_JOB = (id: string) => JOBS.find((job) => job._id === id)!

/**
 * Sent from this phone an hour ago, as `result`, once the server's rule had
 * moved it onto a client the business had (`applied`): what New Job had is
 * kept as `typed`, and the caller line the move put first in the notes, if
 * any, as `typed.line`.
 */
function movedAndSent(
  localId: string,
  booking: Partial<BookingArgs> & { scheduledAt: number },
  display: Partial<OutboxItem['display']>,
  moved: {
    result: NonNullable<OutboxItem['result']>
    applied?: AppliedMatch
    typed?: TypedBooking
  },
  extra: Partial<OutboxItem> = {},
): OutboxItem {
  const item = kept(
    localId,
    { businessId: FLAG_BIZ as never, ...booking },
    display,
    extra,
  )
  return {
    ...item,
    state: 'sent',
    attempts: 2,
    lastAttemptAt: Date.now() - 60 * 60_000,
    sentKinds: [item.kind === 'series' ? 'series' : 'job'],
    result: moved.result,
    sentAt: Date.now() - 60 * 60_000,
    updatedAt: Date.now() - 60 * 60_000,
    ...(moved.applied && { applied: moved.applied }),
    ...(moved.typed && { typed: moved.typed }),
  }
}

/** A job's card, as the flagged booking's display has it. */
function displayOf(id: string): Partial<OutboxItem['display']> {
  const job = FLAG_JOB(id)
  return {
    clientName: job.clientName,
    clientKind: job.clientKind as 'person' | 'business',
    clientPhone: job.clientPhone,
    clientEmail: (job as { clientEmail?: string }).clientEmail ?? '',
    addressLine: job.addressLine,
    suburb: job.suburb,
    postcode: job.postcode,
  }
}

/**
 * Harriet Cole typed as a new client at her own address, with a mobile
 * that isn't hers: moved onto her at her site, the mobile put first in the
 * notes ("Caller’s number: 0499 888 777"), and sent as job #1041.
 */
export const BOOKED_ON_HARRIET = movedAndSent(
  'f1',
  {
    scheduledAt: FLAG_JOB('j1').scheduledAt,
    property: { propertyId: 'p_j1' as never },
    notes: FLAGGED_JOB_NOTES.j1,
  },
  displayOf('j1'),
  {
    result: { id: 'j1' },
    applied: { clientId: 'c_j1' as never, evidence: ['name', 'site'] },
    typed: {
      property: {
        newClient: {
          clientName: 'Harriet Cole',
          kind: 'person',
          addressLine: '14 Mounts Bay Rd',
          suburb: 'Crawley',
          state: 'WA',
          postcode: '6009',
          phone: '0499 888 777',
        },
      },
      notes: 'Tenant home after 10 — ring first.',
      line: 'Caller’s number: 0499 888 777',
    },
  },
)

/**
 * Daniel Price typed as a new client at a new address, with his own
 * mobile: moved onto him at a new site there (FW15), nothing put in the
 * notes, and sent as job #1043.
 */
export const BOOKED_ON_NEW_SITE = movedAndSent(
  'f2',
  {
    scheduledAt: FLAG_JOB('j3').scheduledAt,
    property: {
      newProperty: {
        clientId: 'c_j3' as never,
        addressLine: '7 Bagot Rd',
        suburb: 'Subiaco',
        state: 'WA',
        postcode: '6008',
      },
    },
  },
  displayOf('j3'),
  {
    result: { id: 'j3' },
    applied: { clientId: 'c_j3' as never, evidence: ['name', 'mobile'] },
    typed: {
      property: {
        newClient: {
          clientName: 'Daniel Price',
          kind: 'person',
          addressLine: '7 Bagot Rd',
          suburb: 'Subiaco',
          state: 'WA',
          postcode: '6008',
          phone: '0400 000 111',
        },
      },
      notes: '',
    },
  },
)

/** Leederville Noodle House typed as a new client at its own address, from
 * another mobile: moved onto it, the mobile put first in the notes, and
 * sent as a job of the morning's. */
const NOODLE_HOUSE_MOVED = movedAndSent(
  'f3',
  {
    scheduledAt: FLAG_JOB('j5').scheduledAt - 7 * 3_600_000,
    property: { propertyId: 'p_j5' as never },
    notes: 'Caller’s number: 0412 555 010',
  },
  displayOf('j5'),
  {
    result: { id: 'j_noodle_morning' },
    applied: { clientId: 'c_j5' as never, evidence: ['name', 'site'] },
    typed: {
      property: {
        newClient: {
          clientName: 'Leederville Noodle House Pty Ltd',
          kind: 'business',
          addressLine: '142 Oxford St',
          suburb: 'Leederville',
          state: 'WA',
          postcode: '6007',
          phone: '0412 555 010',
        },
      },
      notes: '',
      line: 'Caller’s number: 0412 555 010',
    },
  },
)

/** A second job booked on it while it was on the phone (2c-I), sent after
 * it as job #1045: flagged as the booking it was made on is, in its words,
 * with nothing in its own notes, so it went with that one's caller line
 * alone (`notesToSend`; its job's note, `FLAGGED_JOB_NOTES.j5`). */
export const BOOKED_ON_DEPENDANT: Array<OutboxItem> = [
  NOODLE_HOUSE_MOVED,
  movedAndSent(
    'f4',
    {
      scheduledAt: FLAG_JOB('j5').scheduledAt,
      property: { local: NOODLE_HOUSE_MOVED.localId },
      jobType: 'Cockroaches',
    },
    displayOf('j5'),
    { result: { id: 'j5' } },
  ),
]

/** Subi Café Group typed as a new client at its own site, as a Recurring
 * Job every three months: moved onto it, and sent, its first visit #1042. */
export const BOOKED_ON_SERIES = movedAndSent(
  'f5',
  {
    scheduledAt: FLAG_JOB('j2').scheduledAt,
    property: { propertyId: 'p_j2' as never },
    repeat: { count: 3, unit: 'month' },
    jobType: 'Termite Inspection',
    notes: FLAGGED_JOB_NOTES.j2,
  },
  displayOf('j2'),
  {
    result: { id: 'r1', firstJobId: 'j2' as never },
    applied: { clientId: 'c_j2' as never, evidence: ['name', 'site'] },
    typed: {
      property: {
        newClient: {
          clientName: 'Subi Café Group',
          kind: 'business',
          addressLine: '220 Hay St',
          suburb: 'Subiaco',
          state: 'WA',
          postcode: '6008',
          phone: '0433 111 222',
        },
      },
      notes: '',
      line: 'Caller’s number: 0433 111 222',
    },
  },
)

/**
 * Marta Kowalski typed as a new client from another mobile, moved by the
 * rule onto the Marta Kowalski the business had, at her site, then refused
 * for the office's job there tomorrow: Needs a look. Its card and sheet are
 * hers now, from the client list the phone holds (sender.ts `rewrite`): the
 * mobile on file rather than the one typed.
 */
export const MOVED_PARENT_HELD = refusedFor(
  {
    ...WAITING,
    localId: 'f6',
    requestId: '00000000-0000-4000-8000-0000000000f6',
    booking: {
      ...WAITING.booking,
      property: { propertyId: 'p_marta' as never },
      notes: 'Caller’s number: 0499 111 222\nSide gate — ring on arrival',
    },
    display: { ...WAITING.display, clientPhone: '0412 998 001' },
    applied: { clientId: 'c_marta' as never, evidence: ['name', 'site'] },
    typed: {
      property: {
        newClient: {
          clientName: 'Marta Kowalski',
          kind: 'person',
          addressLine: '9 Coode St',
          suburb: 'Bayswater',
          state: 'WA',
          postcode: '6053',
          phone: '0499 111 222',
        },
      },
      notes: 'Side gate — ring on arrival',
      line: 'Caller’s number: 0499 111 222',
    },
  },
  {
    code: 'SITE_BOOKED',
    rows: [
      {
        propertyId: 'p_marta' as never,
        at: laterAt(1, 10),
        scheduledAt: laterAt(1, 10),
        jobId: 'j_office' as Id<'jobs'>,
        jobNumber: 1052,
        clientName: 'Marta Kowalski',
      },
    ],
  },
)

/** A second job booked on it while it was on the phone: held behind it,
 * its card the client the first was moved onto (dependants follow). */
export const AFTER_MOVED_PARENT: OutboxItem = kept(
  'f7',
  {
    scheduledAt: laterAt(7, 10),
    property: { local: MOVED_PARENT_HELD.localId },
    jobType: 'Termite Inspection',
    price: 38_500,
  },
  MOVED_PARENT_HELD.display,
)

// ── Book as a new client instead (2c-J J4) ────────────────────────────────

/** `of` again, as `localId` in `businessId` (`BOOK_AS_NEW_BIZ`): a shot's
 * own, so what one shot keeps of it is never another's. */
function movedAgain(
  of: OutboxItem,
  localId: string,
  businessId: string,
  extra: Partial<OutboxItem> = {},
): OutboxItem {
  return {
    ...of,
    localId,
    requestId: `00000000-0000-4000-8000-${localId.padStart(12, '0')}`,
    businessId: businessId as never,
    booking: { ...of.booking, businessId: businessId as never },
    ...extra,
  }
}

/** A second job for Daniel Price booked on `parent` while it was on the
 * phone (2c-I), a week out: sent, unless `extra` says otherwise. */
function danielsSecond(
  parent: OutboxItem,
  localId: string,
  booking: Partial<BookingArgs> = {},
  extra: Partial<OutboxItem> = {},
): OutboxItem {
  return movedAndSent(
    localId,
    {
      businessId: parent.booking.businessId,
      scheduledAt: laterAt(7, 10),
      property: { local: parent.localId },
      jobType: 'Termite Inspection',
      ...booking,
    },
    displayOf('j3'),
    {
      // A Recurring Job's, its first visit named.
      result:
        (booking.repeat ?? null) === null
          ? { id: `j_${localId}` }
          : { id: `r_${localId}`, firstJobId: `j_${localId}` as never },
    },
    extra,
  )
}

/** Daniel Price at the new site the move made (`BOOKED_ON_NEW_SITE`), with
 * a second job booked on it, both sent: Book as a new client instead, for
 * both, and its question. */
const CHAIN_PARENT = movedAgain(
  BOOKED_ON_NEW_SITE,
  'fa1',
  BOOK_AS_NEW_BIZ.chain,
)
export const BOOK_AS_NEW_CHAIN: Array<OutboxItem> = [
  CHAIN_PARENT,
  danielsSecond(CHAIN_PARENT, 'fa2'),
]

/** Harriet Cole, moved onto her at her own site, alone (as
 * `BOOKED_ON_HARRIET`): booked as a new client instead. */
export const BOOK_AS_NEW_DONE: Array<OutboxItem> = [
  movedAgain(BOOKED_ON_HARRIET, 'fb1', BOOK_AS_NEW_BIZ.done),
]

/** The same, where the tap has no answer from PestM8. */
export const BOOK_AS_NEW_FAILS: Array<OutboxItem> = [
  movedAgain(BOOKED_ON_HARRIET, 'fc1', BOOK_AS_NEW_BIZ.failed),
]

/** Daniel Price's, its second job still on the phone, not sent: the line
 * saying both can be booked as a new client once it is. */
const WAITING_PARENT = movedAgain(
  BOOKED_ON_NEW_SITE,
  'fd1',
  BOOK_AS_NEW_BIZ.waiting,
)
export const BOOK_AS_NEW_WAITING: Array<OutboxItem> = [
  WAITING_PARENT,
  kept(
    'fd2',
    {
      businessId: BOOK_AS_NEW_BIZ.waiting as never,
      scheduledAt: laterAt(7, 10),
      property: { local: WAITING_PARENT.localId },
      jobType: 'Termite Inspection',
    },
    displayOf('j3'),
  ),
]

/** Daniel Price's, a Recurring Job booked on it: no row, as only the
 * office puts back a Recurring Job's move. */
const SERIES_PARENT = movedAgain(
  BOOKED_ON_NEW_SITE,
  'fe1',
  BOOK_AS_NEW_BIZ.series,
)
export const BOOK_AS_NEW_SERIES_CHAIN: Array<OutboxItem> = [
  SERIES_PARENT,
  danielsSecond(SERIES_PARENT, 'fe2', {
    scheduledAt: laterAt(14, 9),
    repeat: { count: 3, unit: 'month' },
    jobType: 'General Pest Control',
  }),
]

/** Daniel Price's, refused before: other jobs at the new site were booked
 * on him the same way (JOB_HAS_FOLLOW_UPS), said in the button's place. */
export const BOOK_AS_NEW_REFUSED: Array<OutboxItem> = [
  movedAgain(BOOKED_ON_NEW_SITE, 'ff1', BOOK_AS_NEW_BIZ.refused, {
    putBackRefused: 'JOB_HAS_FOLLOW_UPS',
  }),
]

/** Harriet Cole's, for the copy of her job kept on the phone, opened with
 * no signal. */
export const BOOK_AS_NEW_KEPT: Array<OutboxItem> = [
  movedAgain(BOOKED_ON_HARRIET, 'f0b1', BOOK_AS_NEW_BIZ.kept),
]
