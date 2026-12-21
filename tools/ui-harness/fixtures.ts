/* Sample data for the harness, keyed by Convex function name ("module:fn"). */

import {
  BUSY_PROJECTED,
  BUSY_SERIES,
  BUSY_SITES_FOR_LIST,
  busyServices,
  resolveBusy,
} from './busyFixtures'
import { JOB_TYPES_LIST, JOB_TYPES_MANAGE } from './jobTypeFixtures'
import {
  jobActivityFeedFixture,
  jobActivityFeedStartFixture,
  jobActivityFixture,
} from './activityFixtures'
import { resolveMatch } from './matchFixtures'
import { resolveMergeFixture } from './mergeFixtures'
import { openWorkFixture, resolveSiteBook } from './siteWorkFixtures'
import { resolveSheetCheckBook, sheetCheckMutation } from './sheetCheckFixtures'
import { clientFacets } from '../../convex/lib/clientFacets'
import { dayKeyOf } from '../../convex/lib/dates'
import { DEFAULT_REVIEW_PAGE } from '../../convex/lib/reviewPage'
import {
  FEEDBACK_REVIEW_MESSAGE,
  fillReviewMessage,
} from '../../convex/lib/reviews'
import { XERO_FIXTURES, XERO_LIVE, XERO_MUTATIONS } from './xeroFixtures'
import { PHONE_ACTIONS, PHONE_FIXTURES } from './phoneContactsFixtures'
import {
  paymentsForJob,
  paymentsOutstanding,
  paymentsPaidIn,
  paymentsSummary,
} from './paymentFixtures'

export const TZ = 'Australia/Perth'
export const BIZ = 'biz_demo'

/** The business of the bookings the server moved (2c-J J3,
 * outboxFixtures.ts): their own, so that those kept for these shots flag
 * no job in another shot's business (a run keeps one browser's storage
 * from shot to shot). */
export const FLAG_BIZ = 'biz_flags'

/**
 * "Book as a new client instead"'s shots (2c-J J4, outboxFixtures.ts): a
 * business each, so a booking one shot puts back is never another's, and
 * each FLAG_BIZ and more, so their flagged jobs' notes are FLAG_BIZ's. In
 * `failed`, `jobs.update` throws at once with no code of the server's
 * (`resolveMutation`), so the panel says its words for anything else.
 */
export const BOOK_AS_NEW_BIZ = {
  chain: `${FLAG_BIZ}_chain`,
  done: `${FLAG_BIZ}_done`,
  failed: `${FLAG_BIZ}_failed`,
  waiting: `${FLAG_BIZ}_waiting`,
  series: `${FLAG_BIZ}_series`,
  refused: `${FLAG_BIZ}_refused`,
  kept: `${FLAG_BIZ}_kept`,
} as const

/**
 * The notes the jobs flagged "Booked on {client}" went with, who rang put
 * first by the server's rule (outboxFixtures.ts): Harriet Cole's (j1), Subi
 * Café Group's first visit (j2), and the Noodle House's second job (j5),
 * which went with the caller line of the booking it was made on. In
 * FLAG_BIZ, each job's note is these, so the sheet's Notes holds what its
 * panel says is in them, and the card's Note row starts with it.
 */
export const FLAGGED_JOB_NOTES: Readonly<Record<string, string>> = {
  j1: 'Caller’s number: 0499 888 777\nTenant home after 10 — ring first.',
  j2: 'Caller’s number: 0433 111 222',
  j5: 'Caller’s number: 0412 555 010',
}

/** A job's notes as its card's Note row previews them (`notePreview`). */
export function notePreviewOf(notes: string): string {
  return notes.split('\n').join(' · ')
}

function perthToday(h: number, m = 0): number {
  const now = new Date()
  const key = new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(now)
  // Perth is UTC+8 all year.
  return Date.parse(
    `${key}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00+08:00`,
  )
}

/** A day from today, `YYYY-MM-DD`: leave reads against the real day. */
const leaveDay = (n: number) =>
  new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10)

const LEAVE_KEVIN = {
  leaveId: 'lv_kev',
  membershipId: 'm_kev',
  name: 'Kevin Doyle',
  colour: '#FF3B30',
  firstDay: leaveDay(5),
  lastDay: leaveDay(16),
  mine: false,
  kind: 'holiday',
  note: 'Back Monday',
  jobs: 3,
}

const LEAVE_SAM = {
  leaveId: 'lv_sam',
  membershipId: 'm_sam',
  name: 'Sam Nguyen',
  colour: '#34C759',
  firstDay: leaveDay(-1),
  lastDay: leaveDay(1),
  mine: false,
  kind: 'sick',
  jobs: 1,
}

export const MEMBERS = [
  { _id: 'm_owner', name: 'Terence Walsh', colour: '#0A84FF', role: 'owner' },
  {
    _id: 'm_kev',
    name: 'Kevin Doyle',
    colour: '#FF3B30',
    role: 'subcontractor',
  },
  {
    _id: 'm_sam',
    name: 'Sam Nguyen',
    colour: '#34C759',
    role: 'subcontractor',
  },
]

export const JOBS = [
  {
    _id: 'j1',
    jobNumber: 1041,
    // Several services on one visit (convex/lib/jobTypes.ts), and a note.
    jobType: 'General Pest Control, Termite Inspection, Rodents',
    notePreview: 'Tenant home after 10 — ring first. · Dog in the back yard.',
    price: 22000,
    scheduledAt: perthToday(8),
    durationMinutes: 60,
    status: 'booked',
    addressLine: '14 Mounts Bay Rd',
    suburb: 'Crawley',
    postcode: '6009',
    propertyState: 'WA',
    clientName: 'Harriet Cole',
    clientPhone: '0412 345 678',
    clientEmail: 'harriet@example.com',
    clientKind: 'person',
    assigneeColour: '#0A84FF',
    assigneeName: 'Terence Walsh',
    assignedMembershipId: 'm_owner',
    // A shared job: Kevin is also going (convex/lib/jobPeople.ts).
    alsoGoing: [{ _id: 'm_kev', name: 'Kevin Doyle', colour: '#FF3B30' }],
  },
  {
    _id: 'j2',
    jobNumber: 1042,
    jobType: 'Termite Inspection',
    price: 38500,
    scheduledAt: perthToday(10, 30),
    durationMinutes: 90,
    status: 'pending',
    addressLine: '220 Hay St',
    suburb: 'Subiaco',
    postcode: '6008',
    propertyState: 'WA',
    clientName: 'Subi Café Group',
    clientPhone: '08 9381 2200',
    clientEmail: 'ops@subicafe.example',
    clientKind: 'business',
    siteContactName: 'Priya (manager)',
    siteContactPhone: '0433 111 222',
    assigneeColour: '#FF3B30',
    assigneeName: 'Kevin Doyle',
    assignedMembershipId: 'm_kev',
    recurrenceId: 'r1',
    repeats: { count: 3, unit: 'month' },
  },
  {
    _id: 'j3',
    jobNumber: 1043,
    jobType: 'Rodents',
    price: 18000,
    scheduledAt: perthToday(13),
    durationMinutes: 45,
    status: 'completed',
    addressLine: '7 Bagot Rd',
    suburb: 'Subiaco',
    postcode: '6008',
    propertyState: 'WA',
    clientName: 'Daniel Price',
    clientPhone: '0400 000 111',
    clientKind: 'person',
    assigneeColour: '#34C759',
    assigneeName: 'Sam Nguyen',
    assignedMembershipId: 'm_sam',
  },
  {
    _id: 'j4',
    jobNumber: 1044,
    jobType: 'General Pest Control',
    price: 19500,
    scheduledAt: perthToday(15, 30),
    durationMinutes: 60,
    status: 'recurring',
    // Long, so the card's "…" on the street (never the suburb) is seen.
    addressLine: 'Unit 12, 1450 Great Eastern Highway',
    suburb: 'Mount Lawley',
    postcode: '6050',
    propertyState: 'WA',
    clientName: 'Lena Brooks',
    clientPhone: '0455 222 333',
    clientKind: 'person',
    assigneeColour: '#0A84FF',
    assigneeName: 'Terence Walsh',
    assignedMembershipId: 'm_owner',
    recurrenceId: 'r2',
    repeats: { count: 6, unit: 'month' },
  },
  {
    _id: 'j5',
    jobNumber: 1045,
    jobType: 'Cockroaches',
    price: 17500,
    scheduledAt: perthToday(17),
    durationMinutes: 60,
    status: 'booked',
    addressLine: '142 Oxford St',
    suburb: 'Leederville',
    postcode: '6007',
    propertyState: 'WA',
    // A business with a contact person and no site contact: the card's
    // Contact line says who to ask for on the business's line
    // (convex/lib/siteContact.ts).
    clientName: 'Leederville Noodle House Pty Ltd',
    clientPhone: '08 9444 1200',
    clientEmail: 'accounts@noodlehouse.example',
    clientKind: 'business',
    contactPersonName: 'Jan Morris',
    contactPersonPhone: '',
    assigneeColour: '#0A84FF',
    assigneeName: 'Terence Walsh',
    assignedMembershipId: 'm_owner',
  },
]

const ALL_CAPS = {
  'business.manage': true,
  'templates.manage': true,
  'team.manage': true,
  'clients.manage': true,
  'jobs.dispatch': true,
  'prices.see': true,
  'clients.directory': true,
  'schedules.seeOthers': true,
  'jobs.editOthers': true,
  'accounts.switch': false,
}

const DAY_MS = 86_400_000

/** Today's day key in Perth, as the business's schedule counts it. */
export function perthTodayKey(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date())
}

/** `dayKey` moved on by `days` (negative for back). */
export function addDays(dayKey: string, days: number): string {
  return new Date(Date.parse(`${dayKey}T00:00:00Z`) + days * DAY_MS)
    .toISOString()
    .slice(0, 10)
}

function daysFromToday(dayKey: string): number {
  return Math.round(
    (Date.parse(`${dayKey}T00:00:00Z`) -
      Date.parse(`${perthTodayKey()}T00:00:00Z`)) /
      DAY_MS,
  )
}

/**
 * A day of the schedule (`jobs.listDay`): today's sample jobs on today, and
 * two of them, moved, on every third day either side, so a week has some
 * days busy and some clear. No projection off its own day, as the server.
 */
export function scheduleDay(dayKey: string) {
  const offset = daysFromToday(dayKey)
  const jobs =
    offset === 0
      ? JOBS
      : Math.abs(offset) % 3 === 1
        ? JOBS.filter((job) => job.status !== 'recurring').slice(0, 2)
        : []
  return jobs.map((job) => ({
    ...job,
    _id: offset === 0 ? job._id : `${job._id}_${dayKey}`,
    scheduledAt: job.scheduledAt + offset * DAY_MS,
  }))
}

/** The week strip's counts (`jobs.listWeek`) for the days above, with two
 * recurring visits due on the Thursday. */
export function scheduleWeek(startKey: string) {
  return Array.from({ length: 7 }, (_, offset) => {
    const dayKey = addDays(startKey, offset)
    const booked = scheduleDay(dayKey).filter(
      (job) => job.status !== 'recurring',
    )
    return {
      offset,
      dayKey,
      count: booked.length,
      recurringCount: offset === 3 ? 2 : 0,
      suburb: booked[0]?.suburb ?? '',
      postcode: booked[0]?.postcode ?? '',
      colours: [...new Set(booked.map((job) => job.assigneeColour))],
    }
  })
}

/** `actingAs`: working in Kevin's account. `technician`: signed in as a
 * subcontractor, with no owner's capabilities. `noClientEdits`: one who
 * can't change clients either (`clients.manage` off), as a subcontractor
 * without the client book is. */
export const state = {
  actingAs: false,
  technician: false,
  noClientEdits: false,
  /** The client's sheet says they owe money (`payments:forClient`). */
  clientOwes: false,
  /** Settings → Payments with one way left on (`payments:methodSettings`). */
  oneMethodLeft: false,
  /** The view menu's view (`access:me`); null is someone with no menu. */
  view: 'everyone' as 'everyone' | 'mine' | null,
  /** New report's picker at Harriet Cole's (`reportPicker*` specimens): a
   * Rodents visit today, and a bait-station check finished there last
   * visit. */
  reportPicker: false,
  /** Settings → Reviews with the owner's own words and a link that isn't
   * Google's (`reviews:settings`). */
  reviewsCustom: false,
  /** The feedback page with only 4 and 5 stars shown Google
   * (`reviews:settings`), so its warning shows. */
  reviewsGated: false,
}

/** A Business Profile's review link, as Settings → Reviews keeps it. */
const REVIEW_LINK = 'https://g.page/r/CdEfGh12345/review'

/** The visit and the last report New report's picker reads at the address. */
export function reportPickerVisit() {
  return {
    _id: 'j_rodents',
    scheduledAt: perthToday(8, 30),
    jobType: 'Rodents',
    jobNumber: 412,
    status: 'booked',
  }
}

function reportsAtPicked() {
  const finishedAt = perthToday(10) - 30 * 24 * 60 * 60 * 1000
  return [
    {
      _id: 'r_last_visit',
      template: 'custom',
      customTemplateId: 'ct_rodent',
      legalBasis: 'APVMA',
      status: 'finalised',
      propertyId: 'p_j1',
      jobId: 'j_last_visit',
      finalisedAt: finishedAt,
      createdAt: finishedAt - 2 * 60 * 60 * 1000,
      updatedAt: finishedAt,
      reportNumber: 1038,
      version: 1,
      replaced: false,
      clientName: 'Harriet Cole',
      suburb: 'Crawley',
      templateName: 'Rodent Bait Station Check',
      correcting: null,
    },
  ]
}

/**
 * The view menu (`views:options`): Terence, with Kevin and Jo to work in; or,
 * as a technician, Kevin alone, whose menu lists no accounts.
 */
function viewOptions() {
  return state.technician
    ? {
        overview: 'everyone',
        me: {
          membershipId: 'm_kev',
          name: 'Kevin Doyle',
          colour: '#FF3B30',
          licenceMissing: false,
        },
        accounts: [],
      }
    : {
        overview: 'everyone',
        me: {
          membershipId: 'm_owner',
          name: 'Terence Walsh',
          colour: '#0A84FF',
          licenceMissing: false,
        },
        accounts: [
          {
            membershipId: 'm_kev',
            name: 'Kevin Doyle',
            colour: '#FF3B30',
            role: 'subcontractor',
          },
        ],
      }
}

/**
 * What a client owes on their sheet: nothing, unless the specimen says they
 * owe (`state.clientOwes`): two bills, one part paid, and a job done with a
 * deposit on it.
 */
function clientOwed() {
  const day = 24 * 60 * 60 * 1000
  const now = Date.now()
  const nothing = {
    pricesHidden: false,
    owing: { count: 0, value: 0, since: null },
    toBill: { count: 0, value: 0 },
    rows: [],
    more: false,
  }
  if (!state.clientOwes) return nothing
  const job = (over: Record<string, unknown>) => ({
    completedAt: null,
    invoicedAt: null,
    paid: 0,
    ...over,
  })
  return {
    ...nothing,
    owing: { count: 2, value: 42000, since: now - 20 * day },
    toBill: { count: 1, value: 16000 },
    rows: [
      job({
        _id: 'j_owe1',
        list: 'owing',
        jobNumber: 2402,
        jobType: 'Termite Inspection',
        scheduledAt: now - 21 * day,
        completedAt: now - 21 * day,
        invoicedAt: now - 20 * day,
        price: 35000,
        paid: 15000,
        owed: 20000,
      }),
      job({
        _id: 'j_owe2',
        list: 'owing',
        jobNumber: 2418,
        jobType: 'General Pest Control',
        scheduledAt: now - 6 * day,
        completedAt: now - 6 * day,
        invoicedAt: now - 6 * day,
        price: 22000,
        owed: 22000,
      }),
      job({
        _id: 'j_owe3',
        list: 'toBill',
        jobNumber: 2433,
        jobType: 'Rodent Control',
        scheduledAt: now - 2 * day,
        completedAt: now - 2 * day,
        price: 26000,
        paid: 10000,
        owed: 16000,
      }),
    ],
  }
}

function accessMe() {
  return {
    membershipId: 'm_owner',
    role: state.technician ? 'subcontractor' : 'owner',
    caps: state.technician
      ? {
          ...ALL_CAPS,
          'business.manage': false,
          'team.manage': false,
          'clients.manage': !state.noClientEdits,
        }
      : ALL_CAPS,
    actingAs: state.actingAs
      ? { membershipId: 'm_kev', name: 'Kevin Doyle' }
      : null,
    expiresAt: state.actingAs ? Date.now() + 5 * 3600_000 : null,
    degraded: null,
    view: state.view === null ? null : { mode: state.view },
    // The everyone view, and a technician here sees every schedule too: the
    // Job tab pages the whole business (`jobs.listPage`).
    listsEverything: state.view !== 'mine',
    // In My jobs, the reader's own: Reports asks for its pages as theirs.
    listsOwnOnly: state.view === 'mine' && !state.actingAs,
  }
}

/** The sample's booked jobs (no projections), of one status or all, in the
 * order they were booked. */
function bookedJobs(status?: string) {
  return JOBS.filter(
    (j) => j.status !== 'recurring' && (!status || j.status === status),
  )
}

/** A finished job for each thing a card's price line can say. */
export const PAYMENT_JOBS = [
  {
    _id: 'jp1',
    status: 'paid',
    payment: { methods: ['card'], paid: 22000, owing: 0 },
  },
  {
    _id: 'jp2',
    status: 'invoiced',
    payment: { methods: ['card'], paid: 15000, owing: 20000 },
  },
  {
    _id: 'jp3',
    status: 'completed',
    payment: { methods: [], paid: 0, owing: 22000 },
  },
  {
    _id: 'jp4',
    status: 'paid',
    payment: { methods: ['bankTransfer', 'card'], paid: 22000, owing: 0 },
  },
  {
    _id: 'jp5',
    status: 'paid',
    payment: { methods: ['noCharge'], paid: 0, owing: 0 },
  },
  {
    _id: 'jp6',
    status: 'invoiced',
    payment: { methods: [], paid: 0, owing: 38500 },
  },
].map((over, i) => ({
  ...JOBS[1],
  ...over,
  jobNumber: 2418 + i,
  clientKind: i % 3 === 2 ? 'business' : 'person',
  clientName: ['Jan Morris', 'Dev Patel', 'Cottesloe Café'][i % 3],
  contactPersonName: undefined,
  siteContactName: undefined,
  price: over.payment.paid + over.payment.owing,
}))

/** A job's id with this after it: the visit opened by someone going on it,
 * whose it is to change but not its Recurring Job to stop (`canStop`). */
export const NOT_LEAD = ':not-lead'

function jobGet(args: { jobId: string }) {
  if (args.jobId === 'loading') return undefined
  const notLead = args.jobId.endsWith(NOT_LEAD)
  const jobId = notLead ? args.jobId.slice(0, -NOT_LEAD.length) : args.jobId
  const row =
    PAYMENT_JOBS.find((j) => j._id === jobId) ??
    JOBS.find((j) => j._id === jobId) ??
    JOBS[1]
  return {
    ...row,
    businessId: BIZ,
    propertyId: 'p_' + row._id,
    workOrder: row.clientKind === 'business' ? 'PO-88213' : undefined,
    // `jobs.get` reads the business's contact person (lib/contactPerson.ts).
    contactPerson: (row as { contactPersonName?: string }).contactPersonName
      ? {
          name: (row as { contactPersonName: string }).contactPersonName,
          phone:
            (row as { contactPersonPhone?: string }).contactPersonPhone ||
            undefined,
        }
      : null,
    property: {
      _id: 'p_' + row._id,
      addressLine: row.addressLine,
      suburb: row.suburb,
      state: 'WA',
      postcode: row.postcode,
      siteContactName: (row as { siteContactName?: string }).siteContactName,
      siteContactPhone: (row as { siteContactPhone?: string }).siteContactPhone,
      client: {
        _id: 'c_' + row._id,
        name: row.clientName,
        kind: row.clientKind,
        phone: row.clientPhone,
        email: (row as { clientEmail?: string }).clientEmail,
      },
    },
    recurrence: row.recurrenceId
      ? {
          _id: row.recurrenceId,
          interval: { count: 3, unit: 'month' },
          active: true,
          // Not the viewer's to stop: someone else's on the roster leads it
          // (the viewer leading it is the owner in another's account).
          leadMembershipId: notLead ? 'm_kev' : row.assignedMembershipId,
          canStop: !notLead,
          // A warranty inspection that follows a termite barrier: what the
          // Repeats row says it follows, and what its visits are for.
          jobType: row.jobType,
          startedWith:
            row.recurrenceId === 'r2'
              ? {
                  jobId: 'j_barrier',
                  jobType: 'Termite Barrier',
                  scheduledAt: row.scheduledAt - 365 * 24 * 60 * 60 * 1000,
                }
              : null,
        }
      : null,
    assignee: {
      _id: row.assignedMembershipId,
      colour: row.assigneeColour,
      role: 'owner',
    },
    alsoGoing: (
      (row as { alsoGoing?: Array<{ _id: string; colour: string }> })
        .alsoGoing ?? []
    ).map((p) => ({ _id: p._id, colour: p.colour, role: 'subcontractor' })),
    canEdit: true,
  }
}

/**
 * What `properties.list` answers: every job's own site, then enough more that
 * a picker's list is longer than the screen — the case that has to scroll.
 */
const MORE_SITES = [
  ['Aisha Rahman', '4 Coode St', 'Como', '6152'],
  ['Ben Carter', '17 Leake St', 'Bayswater', '6053'],
  ['Chloe Nguyen', '88 Walcott St', 'Mount Lawley', '6050'],
  ['Dev Patel', '3 Rokeby Rd', 'Subiaco', '6008'],
  ['Ella Moore', '120 Oxford St', 'Leederville', '6007'],
  ['Finn O’Brien', '9 Harvest Tce', 'West Perth', '6005'],
  ['Grace Liu', '41 Guildford Rd', 'Maylands', '6051'],
  ['Hamish Reid', '6 Kalamunda Rd', 'Kalamunda', '6076'],
  ['Isla Thompson', '22 Canning Hwy', 'Applecross', '6153'],
  ['Jack Wilson', '15 Scarborough Beach Rd', 'Scarborough', '6019'],
  ['Kira Anand', '70 Great Eastern Hwy', 'Rivervale', '6103'],
  ['Liam Hughes', '2 Marine Pde', 'Cottesloe', '6011'],
] as const

function propertiesList() {
  const jobSites = JOBS.map((row) => ({
    _id: 'p_' + row._id,
    addressLine: row.addressLine,
    suburb: row.suburb,
    postcode: row.postcode,
    client: {
      name: row.clientName,
      kind: row.clientKind,
      phone: row.clientPhone,
    },
  }))
  // Two of them added by hand this week, the rest long ago: the picker opens
  // on "Added recently", then everyone A–Z.
  const DAY = 24 * 60 * 60 * 1000
  const more = MORE_SITES.map(([name, addressLine, suburb, postcode], i) => {
    const createdAt = Date.now() - (i >= 10 ? (12 - i) * DAY : 400 * DAY)
    return {
      _id: `p_more${i}`,
      addressLine,
      suburb,
      postcode,
      createdAt,
      client: { name, kind: 'person', createdAt },
    }
  })
  return [...jobSites, ...more, ...BUSY_SITES_FOR_LIST()]
}

const CLIENT = {
  _id: 'c1',
  businessId: BIZ,
  kind: 'business',
  name: 'Subi Café Group',
  abn: '51824753556',
  phone: '08 9381 2200',
  email: 'ops@subicafe.example',
  addressLine: '220 Hay St',
  suburb: 'Subiaco',
  state: 'WA',
  postcode: '6008',
}

/** What `deliveries.known` says about Terence's business, whose copy inbox
 * is info@. `r_nomail` is a deployment with no email set up; `r_big` a
 * report with more photos than an email carries (convex/emailCopy.ts). */
function deliveriesKnown(args: { reportId: string }) {
  // `r_none` and `r_noclientmail`: a client with no address on their record.
  const noEmail =
    args.reportId === 'r_none' || args.reportId === 'r_noclientmail'
  return {
    addresses: noEmail
      ? ['info@pestm8.com.au']
      : [
          'jane@gmail.com',
          'bob@harbourside-strata.com.au',
          'kim@coastalagents.com.au',
          'info@pestm8.com.au',
        ],
    copy: 'info@pestm8.com.au',
    emailReady: args.reportId !== 'r_nomail',
    largeForEmail: args.reportId === 'r_big',
    // The client book, by name: the client, then their contacts.
    people: noEmail
      ? []
      : [
          {
            address: 'jane@gmail.com',
            name: 'Jane Nguyen',
            kind: 'client',
            role: null,
            primary: false,
          },
          {
            address: 'bob@harbourside-strata.com.au',
            name: 'Bob Lee',
            kind: 'contact',
            role: 'Strata manager',
            primary: false,
          },
          {
            address: 'kim@coastalagents.com.au',
            name: 'Kim Wu',
            kind: 'contact',
            role: 'Property manager',
            primary: true,
          },
        ],
    client: { clientId: 'c1', name: 'Jane Nguyen', hasEmail: !noEmail },
  }
}

/** One delivery per report id, one per state a finished report's Email list
 * can show. */
function deliveryRows(args: { reportId: string }) {
  const at = perthToday(14, 38)
  const base = {
    _id: `d_${args.reportId}`,
    to: ['jane@gmail.com'],
    cc: [],
    bcc: ['info@pestm8.com.au'],
    subject: 'Service Report — 30 Sloan Drive, Leda',
    trigger: 'finalise',
    createdAt: at,
    sentBy: { name: 'Terence Walsh', colour: '#0A84FF' },
    onBehalfOf: null,
    newAddresses: [],
    waitingForEmailSetup: false,
  }
  const kevin = { name: 'Kevin Doyle', colour: '#FF3B30' }
  // The strata manager the form was asked to copy, who is on nobody's
  // record: one email with the client, marked new (`queueFormDeliveries`).
  const withStrata = {
    ...base,
    to: ['jane@gmail.com', 'strata@harbourside.com.au'],
    newAddresses: ['strata@harbourside.com.au'],
  }
  const rows: Record<string, Array<unknown>> = {
    // Moments ago, so it is still on its way.
    r_sending: [{ ...base, status: 'queued', createdAt: Date.now() }],
    // Queued ten minutes ago and never sent: not "Sending…" any more.
    r_stuck: [{ ...base, status: 'queued', createdAt: Date.now() - 600_000 }],
    r_sent: [{ ...base, status: 'sent', sentAt: at + 10_000 }],
    r_new: [{ ...withStrata, status: 'sent', sentAt: at + 10_000 }],
    r_failed: [
      {
        ...base,
        status: 'failed',
        error:
          'Not sent: the PDF could not be prepared to attach. Open the PDF tab, then send it again.',
      },
    ],
    // A finished report's Email list: the form's own as Kevin locked it, one
    // to someone new made by Terence in Kevin's account, then Kevin's own to
    // a typo that failed.
    r_history: [
      {
        ...base,
        _id: 'd_history_3',
        sentBy: kevin,
        trigger: 'manual',
        to: ['acounts@ridgeline.com.au'],
        newAddresses: ['acounts@ridgeline.com.au'],
        status: 'failed',
        createdAt: at + 3_600_000,
        error:
          'Not sent: the PDF could not be prepared to attach. Open the PDF tab, then send it again.',
      },
      {
        ...withStrata,
        _id: 'd_history_2',
        trigger: 'manual',
        sentBy: { name: 'Terence Walsh', colour: '#0A84FF' },
        onBehalfOf: kevin,
        status: 'sent',
        createdAt: at + 1_800_000,
        sentAt: at + 1_810_000,
      },
      { ...base, sentBy: kevin, status: 'sent', sentAt: at + 10_000 },
    ],
    // What rows from before approval was retired (29 Sept 2026) look like:
    // one that was still held and was released as not sent, one an owner
    // refused, and a send with no `newAddresses` at all.
    r_legacy: [
      {
        ...base,
        _id: 'd_legacy_3',
        to: ['strata@harbourside.com.au'],
        newAddresses: undefined,
        sentBy: kevin,
        status: 'failed',
        createdAt: at + 2_000_000,
        error:
          'Not sent: it was waiting for an owner’s approval, which isn’t needed any more. Send it again if it should still go.',
      },
      {
        ...base,
        _id: 'd_legacy_2',
        to: ['strata.committee@example.org'],
        newAddresses: undefined,
        sentBy: kevin,
        status: 'failed',
        createdAt: at + 1_000_000,
        error: 'Not approved',
      },
      {
        ...base,
        _id: 'd_legacy_1',
        newAddresses: undefined,
        onBehalfOf: undefined,
        status: 'sent',
        sentAt: at + 10_000,
      },
    ],
    // Refused by an owner before approval was retired.
    r_refused: [
      {
        ...base,
        to: ['strata.committee@example.org'],
        status: 'failed',
        error: 'Not approved',
      },
    ],
    r_setup: [{ ...base, status: 'queued', waitingForEmailSetup: true }],
    // A 53-photo job: its own PDF was more than an email carries, so the
    // copy with smaller photos went.
    r_big: [
      {
        ...base,
        _id: 'd_big',
        status: 'sent',
        sentAt: at + 60_000,
        lighterCopy: true,
      },
    ],
  }
  return rows[args.reportId] ?? []
}

/** A report's audit rows: who did what, and every email's addresses (which
 * the page's Activity leaves to its Email list). `r_logs_legacy` and
 * `r_legacy` are from before approval was retired. */
function auditEntries(args: { entityId: string }) {
  const at = perthToday(14, 38)
  const kevin = { actorName: 'Kevin Doyle', actorColour: '#FF3B30' }
  const terence = { actorName: 'Terence Walsh', actorColour: '#0A84FF' }
  if (args.entityId === 'r_big') {
    return [
      {
        _id: 'b1',
        action: 'report.email.sent',
        at: at + 60_000,
        ...terence,
        meta: {
          to: ['jane@gmail.com'],
          bcc: ['info@pestm8.com.au'],
          trigger: 'finalise',
          lighterCopy: true,
          photoEdge: 1000,
        },
      },
    ]
  }
  // Just locked, or never emailed: only the lock is on record.
  if (args.entityId === 'r_sending' || args.entityId === 'r_none') {
    return [
      {
        _id: 'f1',
        action: 'report.finalise',
        at: Date.now() - 20_000,
        ...kevin,
        meta: {},
      },
    ]
  }
  if (args.entityId === 'r_logs_legacy' || args.entityId === 'r_legacy') {
    return [
      {
        _id: 'l4',
        action: 'report.email.bounced',
        at: at + 7_200_000,
        ...kevin,
        meta: {
          to: ['jane@gmail.com'],
          event: 'complained',
          detail: 'Marked as spam by the recipient',
        },
      },
      {
        _id: 'l3',
        action: 'report.email.rejected',
        at: at + 3_600_000,
        ...terence,
        meta: { to: ['strata.committee@example.org'] },
      },
      {
        _id: 'l2',
        action: 'report.email.pending_approval',
        at: at + 60_000,
        ...kevin,
        meta: {
          to: ['strata.committee@example.org'],
          novel: ['strata.committee@example.org'],
        },
      },
      {
        _id: 'l1',
        action: 'report.email',
        at,
        ...kevin,
        meta: { to: 'jane@gmail.com' },
      },
    ]
  }
  return [
    {
      _id: 'a4',
      action: 'report.email.failed',
      at: at + 3_600_000,
      ...kevin,
      meta: {
        to: ['acounts@ridgeline.com.au'],
        bcc: ['info@pestm8.com.au'],
        newAddresses: ['acounts@ridgeline.com.au'],
        trigger: 'manual',
        detail:
          'Not sent: the PDF could not be prepared to attach. Open the PDF tab, then send it again.',
      },
    },
    {
      _id: 'a3',
      action: 'report.email.sent',
      at: at + 1_810_000,
      actorName: 'Terence Walsh',
      actorColour: '#0A84FF',
      onBehalfOfName: 'Kevin Doyle',
      meta: {
        to: ['jane@gmail.com', 'strata@harbourside.com.au'],
        bcc: ['info@pestm8.com.au'],
        newAddresses: ['strata@harbourside.com.au'],
        trigger: 'manual',
      },
    },
    {
      _id: 'a2',
      action: 'report.email.sent',
      at: at + 10_000,
      ...kevin,
      meta: {
        to: ['jane@gmail.com'],
        bcc: ['info@pestm8.com.au'],
        trigger: 'finalise',
      },
    },
    { _id: 'a1', action: 'report.finalise', at, ...kevin, meta: {} },
  ]
}

/**
 * A finalised Pest Service Report as `reports.get` returns it — #12, Kevin's,
 * for Jane Nguyen at 30 Sloan Drive — with `overrides` for the state a
 * specimen shows (sent, replaced, no PDF yet). Its sends and activity come
 * from the fixtures above, by `id`.
 */
export function finishedReport(
  id: string,
  overrides: Record<string, unknown> = {},
) {
  const at = perthToday(14, 38)
  return {
    _id: id,
    _creationTime: at - 3_600_000,
    businessId: BIZ,
    template: 'serviceReport',
    // The form every Service Report since the verbatim rewrite is on, which
    // says which answer of each safety check is the problem one.
    templateVersion: 2,
    customTemplate: null,
    templateSnapshot: null,
    legalBasis: 'APVMA · AEPMA',
    status: 'finalised',
    finalisedAt: at,
    reportNumber: 12,
    version: 1,
    jobId: 'j1',
    businessName: 'Coastal Pest Control',
    business: {
      logoUrl: SAMPLE_LOGO,
      phone: '08 9381 2200',
      email: 'info@pestm8.com.au',
    },
    property: {
      client: { name: 'Jane Nguyen' },
      addressLine: '30 Sloan Drive',
      suburb: 'Leda',
      state: 'WA',
      postcode: '6170',
    },
    author: { name: 'Kevin Doyle', licenceNumber: 'PMT 4471' },
    context: {
      client: {
        name: 'Jane Nguyen',
        email: 'jane@gmail.com',
        phone: '0412 345 678',
      },
      technician: { name: 'Kevin Doyle', licence: 'PMT 4471' },
      job: { number: '1042' },
    },
    contextSnapshot: {
      client: { name: 'Jane Nguyen' },
      property: { suburb: 'Leda' },
    },
    // Any URL: "Ready" is all the page reads from it until the viewer opens.
    pdfUrl: 'https://example.invalid/report.pdf',
    data: {
      serviceDate: '2026-09-30',
      startTime: '09:30',
      finishTime: '10:15',
      sendCopy: true,
      spillKit: true,
      msds: true,
      // One No, so the finished report shows a problem answer in red.
      ppe: false,
      chemicalsSecured: true,
      firstAid: true,
      signage: true,
      safeToStart: true,
      comments:
        'Treated the perimeter and the garage. German cockroach activity under the kitchen sink — gel baits placed.',
    },
    canEdit: false,
    canAmend: true,
    correcting: false,
    ...overrides,
  }
}

/**
 * A made-up business's logo, drawn rather than shipped: dark lettering for
 * paper, and the version with white lettering for dark backgrounds.
 */
function sampleLogo(ink: string): string {
  return (
    'data:image/svg+xml;utf8,' +
    encodeURIComponent(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 104"><circle cx="52" cy="52" r="40" fill="#e8352b"/><path d="M28 62c12-26 34-34 48-29-9 5-16 13-18 25-9-7-21-5-30 4z" fill="#fff"/><text x="108" y="62" font-family="Helvetica,Arial,sans-serif" font-weight="700" font-size="46" fill="${ink}">COASTAL</text><text x="110" y="90" font-family="Helvetica,Arial,sans-serif" font-size="19" fill="#e8352b">Pest Control</text></svg>`,
    )
  )
}
export const SAMPLE_LOGO = sampleLogo('#141414')
export const SAMPLE_LOGO_ON_DARK = sampleLogo('#ffffff')

/** The businesses the Letterhead specimens show: with both logos, with no
 * dark version, and with no logo at all. */
export const LETTERHEAD_BIZ = {
  both: BIZ,
  noDark: 'biz_nodark',
  noLogo: 'biz_nologo',
} as const

/** A flagged job's note in FLAG_BIZ (`FLAGGED_JOB_NOTES`): its first line
 * the title, the rest its preview, as Notes shows a job's note. */
function flaggedJobNote(jobId: string) {
  const notes = FLAGGED_JOB_NOTES[jobId] as string | undefined
  if (notes === undefined) return []
  const [title, ...rest] = notes.split('\n')
  return [
    {
      _id: `n_flag_${jobId}`,
      kind: 'job',
      title,
      preview: rest.join('\n'),
      jobId,
      job: null,
      authorColour: '#0A84FF',
      authorName: 'Terence Walsh',
      editorName: 'Terence Walsh',
      authorRole: 'owner',
      createdAt: Date.now() - 3600_000,
      updatedAt: Date.now() - 3600_000,
      canEdit: true,
      canDelete: true,
      private: false,
      mine: true,
      clientName: '',
      addressLine: '',
      suburb: '',
    },
  ]
}

const FIXTURES: Partial<Record<string, (args: any) => unknown>> = {
  // Settings → Reports for Terence's business: its copy goes to info@.
  'businesses:reportSettings': (args: { businessId?: string }) => ({
    tradingName: undefined,
    reportBrandName: undefined,
    website: 'www.pestm8.com.au',
    reportCopyEmail: 'info@pestm8.com.au',
    requireReportToComplete: false,
    email: 'info@pestm8.com.au',
    logoOnDarkUrl:
      args.businessId === LETTERHEAD_BIZ.both ? SAMPLE_LOGO_ON_DARK : null,
  }),
  // The sidebar's business switcher: the sample business, and a second one
  // this person subcontracts for (`businesses.listForUser`).
  'businesses:listForUser': () => [
    {
      membershipId: 'm_owner',
      role: 'owner',
      colour: '#0A84FF',
      businessId: BIZ,
      name: 'Swan River Pest Co',
      slug: 'demo',
      setupStep: null,
    },
    {
      membershipId: 'm_hills',
      role: 'subcontractor',
      colour: '#FF9F0A',
      businessId: 'biz_hills',
      name: 'Hills Pest & Termite',
      slug: 'hills',
      setupStep: null,
    },
  ],
  // What Settings → Business reads live, keyed by which of the three.
  'businesses:getBySlug': (args: { slug: string }) => ({
    _id:
      args.slug === 'nodark'
        ? LETTERHEAD_BIZ.noDark
        : args.slug === 'nologo'
          ? LETTERHEAD_BIZ.noLogo
          : LETTERHEAD_BIZ.both,
    name: 'Pest M8 Pest Control',
    slug: args.slug,
    state: 'WA',
    timezone: TZ,
    abn: '51 824 753 556',
    addressLine: '12 Wattle Street',
    suburb: 'Bayswater',
    postcode: '6053',
    phone: '1800 737 868',
    email: 'info@pestm8.com.au',
    licenceNumber: 'PMT 4132',
    logoUrl: args.slug === 'nologo' ? null : SAMPLE_LOGO,
    membership: {
      _id: 'm_owner',
      role: 'owner',
      colour: '#0A84FF',
    },
  }),
  'deliveries:known': deliveriesKnown,
  'auditLog:forEntity': auditEntries,
  // Nothing set yet: the form's own rule, as a new business finds it.
  'templateSettings:get': () => null,
  'deliveries:forReport': deliveryRows,
  'setupGuide:progress': () => ({
    hidden: false,
    items: [
      { key: 'business', done: true },
      { key: 'letterhead', done: true },
      { key: 'licence', done: false },
      { key: 'firstJob', done: false },
      { key: 'firstReport', done: false },
    ],
  }),
  'clients:get': () => CLIENT,
  'clientContacts:list': () => [
    {
      _id: 'cc1',
      name: 'Priya Raman',
      role: 'Venue manager',
      phone: '0433 111 222',
      email: 'priya@subicafe.example',
      isPrimary: true,
    },
    {
      _id: 'cc2',
      name: 'Tom Hale',
      role: 'Accounts',
      phone: '08 9381 2201',
      email: 'accounts@subicafe.example',
      isPrimary: false,
    },
  ],
  'properties:listByClient': () => [
    {
      _id: 'p1',
      addressLine: '220 Hay St',
      suburb: 'Subiaco',
      state: 'WA',
      postcode: '6008',
      siteContactName: 'Priya',
      siteContactPhone: '0433 111 222',
    },
    {
      _id: 'p2',
      addressLine: '9 Rokeby Rd',
      suburb: 'Subiaco',
      state: 'WA',
      postcode: '6008',
    },
  ],
  'clients:jobHistory': () => [],
  'clients:reports': () => [],
  'clients:summary': () => ({
    properties: [
      { _id: 'p1', addressLine: '220 Hay St', suburb: 'Subiaco' },
      { _id: 'p2', addressLine: '9 Rokeby Rd', suburb: 'Subiaco' },
    ],
    series: [],
    visits: [],
    capped: false,
  }),
  'clients:visitReports': () => ({ reports: [], capped: false }),
  'notes:listForClient': () => [],
  'notes:listForProperty': () => ({ site: [], visits: [] }),
  // j1's note, as the card's preview says it: a note in Notes on the job.
  // In FLAG_BIZ (and BOOK_AS_NEW_BIZ's), a flagged job's: who rang first
  // (`FLAGGED_JOB_NOTES`).
  'notes:listForJob': (
    args: { businessId?: string; jobId?: string } | undefined,
  ) =>
    args?.businessId !== undefined &&
    args.businessId.startsWith(FLAG_BIZ) &&
    args.jobId !== undefined
      ? flaggedJobNote(args.jobId)
      : args?.jobId === 'j1'
        ? [
            {
              _id: 'n_j1',
              kind: 'job',
              title: 'Tenant home after 10 — ring first.',
              preview: 'Dog in the back yard.',
              jobId: 'j1',
              job: null,
              authorColour: '#0A84FF',
              authorName: 'Terence Walsh',
              editorName: 'Terence Walsh',
              authorRole: 'owner',
              createdAt: Date.now() - 3600_000,
              updatedAt: Date.now() - 3600_000,
              canEdit: true,
              canDelete: true,
              private: false,
              mine: true,
              clientName: 'Subi Café Group',
              addressLine: '220 Hay St',
              suburb: 'Subiaco',
            },
          ]
        : [],
  'access:me': accessMe,
  'views:options': viewOptions,
  'jobs:get': jobGet,
  'payments:summary': paymentsSummary,
  'payments:outstanding': paymentsOutstanding,
  'payments:paidIn': (args: { businessId: string; month?: string }) =>
    paymentsPaidIn({ ...args, dayKeyOf: (ts) => dayKeyOf(ts, TZ) }),
  'payments:forClient': () => clientOwed(),
  // Settings → Payments: cheques turned off and the machine named, or one
  // way left, whose switch is locked.
  'payments:methodSettings': () =>
    state.oneMethodLeft
      ? { methods: ['card'], cardMachine: null }
      : {
          methods: ['card', 'bankTransfer', 'other'],
          cardMachine: 'Square',
        },
  // Settings → Reviews: the standard message and the Business Profile's
  // link, or the owner's own words.
  'reviews:settings': () =>
    state.reviewsCustom
      ? {
          link: 'https://www.productreview.com.au/listings/coastal-pest',
          message:
            'Hi {first name}! Thanks for having us out. Tell us how we did: {link} — {technician}, {business}',
          standard: false,
          warnWithin: 'oneYear',
          shortLinkSite: 'https://pestm8.vercel.app',
          page: { ...DEFAULT_REVIEW_PAGE, on: false },
          alertsTo: 'info@coastalpest.com.au',
          canEmail: true,
          logo: { light: null, dark: null },
          sample: {
            business: 'Coastal Pest',
            phone: '08 9000 0000',
            technician: 'Terence',
            jobLine: 'General pest treatment · Tue 9 Dec · Terence',
          },
        }
      : {
          link: REVIEW_LINK,
          message: FEEDBACK_REVIEW_MESSAGE,
          standard: true,
          warnWithin: 'sixMonths',
          shortLinkSite: 'https://pestm8.vercel.app',
          page: state.reviewsGated
            ? {
                ...DEFAULT_REVIEW_PAGE,
                googleFor: [4, 5],
                buttonColour: '#0F6B3A',
                words: { thanksHeading: 'Cheers, {first name}!' },
              }
            : DEFAULT_REVIEW_PAGE,
          alertsTo: 'info@coastalpest.com.au',
          canEmail: true,
          logo: { light: null, dark: null },
          sample: {
            business: 'Coastal Pest',
            phone: '08 9000 0000',
            technician: 'Terence',
            jobLine: 'General pest treatment · Tue 9 Dec · Terence',
          },
        },
  // The client sheet's Review texts switch shows once the business offers
  // them.
  'reviews:offered': () => true,
  // A done job's Google review: Lee Thomas not yet asked (jp3), and the
  // paid job's client asked three days ago (jp1), which is amber, its link
  // tapped twice since, and rated 2 of 5 on the feedback page, wanting a
  // call.
  'reviews:forJob': (args: { jobId: string }) => ({
    kind: 'ready',
    clientId: 'c_review',
    to: { name: 'Lee Thomas', phone: '0412 345 678' },
    body: fillReviewMessage(FEEDBACK_REVIEW_MESSAGE, {
      'first name': 'Lee',
      business: 'Coastal Pest',
      technician: 'Terence',
      phone: '08 9000 0000',
      link: 'https://pestm8.vercel.app/r/Kq7Rm2Xa',
    }),
    askedAt: args.jobId === 'jp1' ? Date.now() - 3 * DAY_MS : null,
    warnWithin: 'sixMonths',
    canAsk: true,
    code: 'Kq7Rm2Xa',
    needsLink: false,
    opens:
      args.jobId === 'jp1'
        ? { count: 2, lastAt: Date.now() - 2 * DAY_MS }
        : null,
    feedback:
      args.jobId === 'jp1'
        ? {
            rating: 2,
            ratedAt: Date.now() - 2 * DAY_MS,
            words:
              'Still seeing cockroaches in the kitchen two days later. The tech was lovely though.',
            wantsCall: true,
            wantsVisit: true,
            sorry: true,
            googleAt: null,
            sortedAt: null,
            canSort: true,
          }
        : null,
  }),
  // Settings → Reviews' latest asks: a 2 waiting for a reply, a 5 that
  // went on to Google, one not tapped and one tapped but not rated.
  'reviews:recentAsks': () => ({
    asksFirst: true,
    asks: [
      {
        jobId: 'jp1',
        to: 'Lee Thomas',
        askedAt: Date.now() - 3 * DAY_MS,
        opens: 2,
        lastOpenedAt: Date.now() - 2 * DAY_MS,
        rating: 2,
        sorry: true,
        sorted: false,
        googleAt: null,
      },
      {
        jobId: 'jp6',
        to: 'Amira Haddad',
        askedAt: Date.now() - 5 * DAY_MS,
        opens: 1,
        lastOpenedAt: Date.now() - 5 * DAY_MS,
        rating: 5,
        sorry: false,
        sorted: false,
        googleAt: Date.now() - 5 * DAY_MS,
      },
      {
        jobId: 'jp7',
        to: 'Mai Nguyen',
        askedAt: Date.now() - 9 * DAY_MS,
        opens: 0,
        lastOpenedAt: null,
        rating: null,
        sorry: false,
        sorted: false,
        googleAt: null,
      },
      {
        jobId: 'jp8',
        to: 'Raj Patel',
        askedAt: Date.now() - 16 * DAY_MS,
        opens: 1,
        lastOpenedAt: Date.now() - 15 * DAY_MS,
        rating: null,
        sorry: false,
        sorted: false,
        googleAt: null,
      },
    ],
  }),
  'payments:forJob': (args: { jobId: string }) =>
    paymentsForJob({
      jobId:
        args.jobId === 'jp1'
          ? 'pay_recorded'
          : args.jobId === 'jp3'
            ? 'pay_ask'
            : args.jobId,
    }),
  // The Job tab a page at a time, and its caption: the sample's booked jobs,
  // newest first, as one finished page (`jobs.listPage`, `jobs.listCounts`).
  'jobs:listPage': (args: { status?: string }) => ({
    page: bookedJobs(args.status).reverse(),
    isDone: true,
    continueCursor: '',
  }),
  'jobs:listCounts': (args: { status?: string }) => ({
    count: bookedJobs(args.status).length,
    capped: false,
  }),
  // The Recurring view (`RecurringView`, the Schedule's Recurring and the
  // Job section's Recurring Job): the busy client's services, its bar and,
  // by date, its projected visits, so the three agree.
  'jobs:recurringSummary': () => ({
    seriesCount: BUSY_SERIES.length,
    visitCount: BUSY_PROJECTED.length,
    horizonDays: 180,
  }),
  'recurrences:services': () => busyServices(),
  'jobs:listRecurring': () => ({
    jobs: BUSY_PROJECTED,
    seriesCount: BUSY_SERIES.length,
    horizonDays: 180,
  }),
  'jobs:photos': () => [],
  'properties:jobHistory': () =>
    state.reportPicker ? [reportPickerVisit()] : [],
  'jobActivity:list': (args: { jobId: string }) =>
    jobActivityFixture(args.jobId),
  'jobActivity:feed': (args: Parameters<typeof jobActivityFeedFixture>[0]) =>
    jobActivityFeedFixture(args),
  'jobActivity:feedStart': (args: { businessId: string }) =>
    jobActivityFeedStartFixture(args.businessId),
  'reports:listByProperty': () => (state.reportPicker ? reportsAtPicked() : []),
  // A finished report's photos: none on the sample.
  'reports:galleryPhotos': () => [],
  // A saved signature, for the technician's own pad.
  'reports:mySavedSignature': () => ({
    storageId: 'st_saved_signature',
    url: 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="300" height="90"><path d="M10 70 C 60 10, 90 10, 120 60 S 190 90, 230 30 S 280 40, 290 50" stroke="%231C1C1E" stroke-width="3" fill="none"/></svg>',
  }),
  'reports:photoUrls': () => ({}),
  // No signature on the sample forms yet.
  'reports:signatureUrls': () => ({}),
  'properties:list': propertiesList,
  // What `clients.directory` answers for the same sites: slim rows, each
  // client once (by name, as these samples have no ids for them) beside its
  // sites rather than inside each, as the booking pickers read it.
  'clients:directory': () => {
    const LONG_AGO = Date.now() - 400 * 24 * 60 * 60 * 1000
    const clients = new Map<string, Record<string, unknown>>()
    const sites = (
      propertiesList() as Array<{
        _id: string
        addressLine: string
        suburb: string
        postcode: string
        createdAt?: number
        siteContactName?: string
        siteContactPhone?: string
        client: {
          name: string
          kind: string
          phone?: string
          createdAt?: number
        }
      }>
    ).map(({ client, ...site }) => {
      const clientId = 'c_' + client.name
      if (!clients.has(clientId)) {
        clients.set(clientId, {
          _id: clientId,
          _creationTime: client.createdAt ?? LONG_AGO,
          name: client.name,
          kind: client.kind,
          ...(client.phone ? { phone: client.phone } : {}),
          createdAt: client.createdAt ?? LONG_AGO,
        })
      }
      return {
        ...site,
        clientId,
        createdAt: site.createdAt ?? LONG_AGO,
      }
    })
    return { clients: [...clients.values()], sites, capped: false }
  },
  // The Clients page as it opens: its newest clients a page at a time
  // (`clients.page`), and the whole book's count and filter choices
  // (`clients.overview`). The pickers' people above, newest first, after a
  // strata client with more sites than a card is sent ("50+ properties"), a
  // café group with three, a lead, and someone with no site yet. The first
  // page has more behind it, as a big book's does, so "Show more" shows.
  'clients:page': (args: {
    paginationOpts?: { numItems: number; cursor: string | null }
  }) => {
    const DAY = 24 * 60 * 60 * 1000
    const now = Date.now()
    const client = (
      id: string,
      daysAgo: number,
      fields: { name: string; kind: string } & Record<string, unknown>,
    ) => ({
      _id: id,
      _creationTime: now - daysAgo * DAY,
      createdAt: now - daysAgo * DAY,
      ...fields,
    })
    const rows = [
      {
        client: client('c_strata', 1, {
          name: 'Harbourside Strata',
          kind: 'business',
          clientNumber: 1934,
          tags: ['Strata', 'Weekly contract'],
        }),
        // The newest 50 of more: what `clients.page` sends a card.
        properties: Array.from({ length: 50 }, (_, i) => ({
          _id: `p_strata${i}`,
          addressLine: `${i + 1}/88 Adelaide Tce`,
          suburb: i % 3 ? 'East Perth' : 'Perth',
        })),
        propertiesCapped: true,
      },
      {
        client: client('c_subi', 2, {
          name: 'Subi Café Group',
          kind: 'business',
          clientNumber: 1933,
          tags: ['Monthly'],
        }),
        properties: [
          { _id: 'p_subi1', addressLine: '220 Hay St', suburb: 'Subiaco' },
          { _id: 'p_subi2', addressLine: '14 Rokeby Rd', suburb: 'Subiaco' },
          { _id: 'p_subi3', addressLine: '3 Oxford St', suburb: 'Leederville' },
        ],
        propertiesCapped: false,
      },
      {
        client: client('c_lena', 3, {
          name: 'Lena Brooks',
          kind: 'person',
          clientNumber: 1932,
          status: 'lead',
        }),
        properties: [
          { _id: 'p_lena', addressLine: '9 Stirling Hwy', suburb: 'Nedlands' },
        ],
        propertiesCapped: false,
      },
      {
        client: client('c_mia', 4, {
          name: 'Mia Santos',
          kind: 'person',
          clientNumber: 1931,
        }),
        properties: [],
        propertiesCapped: false,
      },
      ...MORE_SITES.map(([name, addressLine, suburb], i) => ({
        client: client(`c_more${i}`, 10 + i, {
          name,
          kind: 'person',
          clientNumber: 1930 - i,
          ...(i === 4 ? { status: 'inactive' } : {}),
          ...(i % 3 === 0 ? { tags: ['GPC'] } : {}),
        }),
        properties: [{ _id: `p_more${i}`, addressLine, suburb }],
        propertiesCapped: false,
      })),
    ]
    const size = args.paginationOpts?.numItems ?? rows.length
    return { page: rows.slice(0, size), isDone: false, continueCursor: 'more' }
  },
  'clients:overview': () => {
    const { page } = FIXTURES['clients:page']!({}) as {
      page: Parameters<typeof clientFacets>[0]
    }
    return { total: page.length, capped: false, ...clientFacets(page) }
  },
  'memberships:listForBusiness': () =>
    MEMBERS.map((m) => ({ ...m, displayName: m.name, status: 'active' })),
  'weather:forDays': () => [],
  // Leave (R6): Kevin's holiday next week is news; Sam is off sick now.
  'leave:board': () => ({
    news: [LEAVE_KEVIN],
    ahead: [LEAVE_KEVIN, LEAVE_SAM],
  }),
  // The days, for job lines and the staff picker (R6b): Kevin's holiday.
  'leave:days': () => [
    {
      leaveId: LEAVE_KEVIN.leaveId,
      membershipId: LEAVE_KEVIN.membershipId,
      name: LEAVE_KEVIN.name,
      firstDay: LEAVE_KEVIN.firstDay,
      lastDay: LEAVE_KEVIN.lastDay,
      mine: false,
    },
  ],
  'leave:list': () => [
    { ...LEAVE_SAM, state: 'now' },
    { ...LEAVE_KEVIN, state: 'ahead' },
  ],
  'notes:unreadMentionCount': () => 2,
  'bin:list': () => ({ entries: BIN_ENTRIES, capped: false }),
  'reports:list': (args: { filter: string }) => ({
    page: args.filter === 'trash' ? REPORTS_DELETED : REPORTS,
    isDone: true,
    continueCursor: '',
  }),
  'reports:staleDrafts': () => ({ count: 0, oldest: null }),
  // The business's own forms, for the library's Form filter and New
  // report's picker (which leaves the archived one out).
  'customTemplates:list': () => [
    {
      _id: 'ct_birds',
      name: 'Bird proofing',
      shortName: 'Birds',
      legalBasis: 'APVMA',
      hasUnpublishedChanges: false,
    },
    {
      _id: 'ct_rodent',
      name: 'Rodent Bait Station Check',
      shortName: 'Bait stations',
      legalBasis: 'APVMA',
      hasUnpublishedChanges: false,
    },
    {
      _id: 'ct_swan',
      name: 'Swan River Service Report — Residential & Strata',
      shortName: 'Swan River',
      legalBasis: 'APVMA · AEPMA',
      hasUnpublishedChanges: false,
    },
    {
      _id: 'ct_possum',
      name: 'Possum Exclusion Check',
      shortName: 'Possums',
      legalBasis: 'APVMA',
      archivedAt: Date.now() - 60 * 24 * 60 * 60 * 1000,
      hasUnpublishedChanges: false,
    },
  ],
  'jobTypes:manage': () => JOB_TYPES_MANAGE,
  // The built-in lists: a business that has not changed its products.
  'optionSets:list': () => ({}),
  'optionSets:usual': () => ({}),
  'jobTypes:list': () => JOB_TYPES_LIST,
  'jobs:listDay': (args: { dayKey: string }) => scheduleDay(args.dayKey),
  'jobs:listWeek': (args: { startKey: string }) => scheduleWeek(args.startKey),
  // What is booked at each site, for New Job's check at Book: nothing,
  // but for siteWorkFixtures.ts's businesses.
  'jobs:openWork': openWorkFixture,
  ...XERO_FIXTURES,
  ...PHONE_FIXTURES,
}

export function resolveFixture(fn: string, args: unknown): unknown {
  const busy = resolveBusy(fn, args)
  if (busy !== undefined) return busy
  const match =
    resolveMatch(fn, args) ??
    resolveMergeFixture(fn, args) ??
    resolveSiteBook(fn, args) ??
    resolveSheetCheckBook(fn, args)
  if (match !== undefined) return match
  const f = FIXTURES[fn]
  return f ? f(args) : undefined
}

/**
 * What a query read through the Convex client itself answers — a paginated
 * list (`usePaginatedQuery`), which never reads React Query's cache. Only
 * the queries listed as live: everything else stays loading there, as it
 * always has, and is read through React Query instead. Throws as the
 * fixture throws, which the client reports as the query's error.
 */
export function resolveLiveFixture(fn: string, args: unknown): unknown {
  return XERO_LIVE.has(fn) ? resolveFixture(fn, args) : undefined
}

/** What an action answers: null, unless a fixture says otherwise (or
 * refuses, by throwing). */
export async function resolveAction(
  fn: string,
  args: unknown,
): Promise<unknown> {
  const f = (
    PHONE_ACTIONS as Partial<Record<string, (args: unknown) => unknown>>
  )[fn]
  return f ? f(args) : null
}

/** What a mutation answers: null, unless a fixture says otherwise (or
 * refuses, by throwing). */
export async function resolveMutation(
  fn: string,
  args: unknown,
): Promise<unknown> {
  // The online sheet's checks (sheetCheckFixtures.ts): refused, or made.
  const checked = sheetCheckMutation(fn, args)
  if (checked !== undefined) return checked
  // "Book as a new client instead" with no answer from PestM8 (2c-J J4): no
  // code of the server's, so the panel's words for anything else.
  if (
    fn === 'jobs:update' &&
    (args as { businessId?: string } | null)?.businessId ===
      BOOK_AS_NEW_BIZ.failed
  ) {
    throw new Error('Connection lost while the request was in flight')
  }
  const f = (
    XERO_MUTATIONS as Partial<Record<string, (args: unknown) => unknown>>
  )[fn]
  return f ? f(args) : null
}

/** What `bin.list` answers: one of each kind, as Settings → Recycle bin
 * shows them. */
const HOUR = 60 * 60 * 1000
export const BIN_ENTRIES = [
  // Merged into another client (`clientMerge.merge`): no Restore, said why.
  {
    _id: 'bin_merged',
    kind: 'client',
    title: 'Coastal Property Group',
    mergedInto: { clientId: 'c_cpm', name: 'Coastal Property Management' },
    deletedAt: Date.now() - 20 * 60_000,
    wipesAt: Date.now() - 20 * 60_000 + 30 * 24 * HOUR,
    deletedBy: 'Terence Van Der Walt',
    archivedAt: null,
    counts: { properties: 0, jobs: 0, recurrences: 0, notes: 0, drafts: 0 },
  },
  {
    _id: 'bin0',
    kind: 'contact',
    title: 'Tom Hale',
    clientName: 'Subi Café Group',
    deletedAt: Date.now() - HOUR,
    wipesAt: Date.now() - HOUR + 30 * 24 * HOUR,
    deletedBy: 'Terence Van Der Walt',
    archivedAt: null,
    counts: { properties: 0, jobs: 0, recurrences: 0, notes: 0, drafts: 0 },
  },
  {
    _id: 'bin1',
    kind: 'job',
    title: 'Termite Inspection',
    suburb: 'Bayswater',
    scheduledAt: Date.now() + 26 * HOUR,
    deletedAt: Date.now() - 2 * HOUR,
    wipesAt: Date.now() - 2 * HOUR + 30 * 24 * HOUR,
    deletedBy: 'Kevin Tran',
    counts: { properties: 0, jobs: 0, recurrences: 0, notes: 1, drafts: 1 },
  },
  {
    _id: 'bin2',
    kind: 'client',
    title: 'Jane Smith',
    deletedAt: Date.now() - 30 * HOUR,
    wipesAt: Date.now() - 30 * HOUR + 30 * 24 * HOUR,
    deletedBy: 'Terence Van Der Walt',
    counts: { properties: 2, jobs: 14, recurrences: 1, notes: 3, drafts: 0 },
  },
  {
    _id: 'bin3',
    kind: 'property',
    title: '9 Rokeby Rd',
    suburb: 'Subiaco',
    clientName: 'Harbour Strata',
    deletedAt: Date.now() - 5 * 24 * HOUR,
    wipesAt: Date.now() - 5 * 24 * HOUR + 30 * 24 * HOUR,
    deletedBy: 'Terence Van Der Walt',
    counts: { properties: 0, jobs: 3, recurrences: 0, notes: 0, drafts: 0 },
  },
  // A site of that client, deleted on its own before the merge: it stays
  // the merged client's, so it can't come back either.
  {
    _id: 'bin_merged_site',
    kind: 'property',
    title: '4 Marine Tce',
    suburb: 'Fremantle',
    clientName: 'Coastal Property Group',
    mergedInto: { clientId: 'c_cpm', name: 'Coastal Property Management' },
    deletedAt: Date.now() - 6 * 24 * HOUR,
    wipesAt: Date.now() - 6 * 24 * HOUR + 30 * 24 * HOUR,
    deletedBy: 'Terence Van Der Walt',
    archivedAt: null,
    counts: { properties: 0, jobs: 2, recurrences: 0, notes: 0, drafts: 0 },
  },
  // A job at that site, deleted on its own before the site was: it can't
  // come back either, and says why rather than "restore the property first".
  {
    _id: 'bin_merged_job',
    kind: 'job',
    title: 'General Pest',
    suburb: 'Fremantle',
    scheduledAt: Date.now() - 8 * 24 * HOUR,
    mergedInto: { clientId: 'c_cpm', name: 'Coastal Property Management' },
    deletedAt: Date.now() - 7 * 24 * HOUR,
    wipesAt: Date.now() - 7 * 24 * HOUR + 30 * 24 * HOUR,
    deletedBy: 'Terence Van Der Walt',
    counts: { properties: 0, jobs: 0, recurrences: 0, notes: 0, drafts: 0 },
  },
  {
    _id: 'bin4',
    kind: 'recurrence',
    title: 'General Pest',
    suburb: 'Cottesloe',
    interval: { count: 3, unit: 'month' },
    deletedAt: Date.now() - 9 * 24 * HOUR,
    wipesAt: Date.now() - 9 * 24 * HOUR + 30 * 24 * HOUR,
    deletedBy: 'Terence Van Der Walt',
    counts: { properties: 0, jobs: 4, recurrences: 0, notes: 0, drafts: 0 },
  },
  {
    _id: 'bin5',
    kind: 'client',
    title: 'Coastal Holiday Units',
    deletedAt: Date.now() - 3 * HOUR,
    wipesAt: Date.now() - 3 * HOUR + 30 * 24 * HOUR,
    deletedBy: '',
    archivedAt: Date.now() - 17 * 24 * HOUR,
    counts: { properties: 1, jobs: 9, recurrences: 0, notes: 1, drafts: 0 },
  },
]

function reportRow(
  id: string,
  row: {
    status: 'draft' | 'finalised'
    templateName: string
    legalBasis: string
    clientName: string
    suburb: string
    reportNumber?: number
    version?: number
    replaced?: boolean
    emailedAt?: number
    updatedAt?: number
    deletedAt?: number
    finalisedAt?: number
  },
) {
  return {
    _id: id,
    template: 'serviceReport',
    propertyId: 'p1',
    createdAt: Date.now() - 3 * 24 * HOUR,
    updatedAt: Date.now() - 3 * HOUR,
    finalisedAt: row.status === 'finalised' ? Date.now() - 2 * HOUR : undefined,
    ...row,
  }
}

/** What `reports.list` answers: a draft, a signed report sent to the client,
 * and a number issued twice — as the Reports list shows them. */
const REPORTS = [
  reportRow('r_draft', {
    status: 'draft',
    templateName: 'Service Report',
    legalBasis: 'APVMA',
    clientName: 'Lena Brooks',
    suburb: 'Nedlands',
  }),
  reportRow('r_sent', {
    status: 'finalised',
    templateName: 'Service Report',
    legalBasis: 'APVMA',
    clientName: 'J. Nguyen',
    suburb: 'Bayswater',
    reportNumber: 12,
    emailedAt: Date.now() - HOUR,
  }),
  reportRow('r_v2', {
    status: 'finalised',
    templateName: 'Timber Pest Inspection Report',
    legalBasis: 'AS 4349.3-2010',
    clientName: 'Subi Café Group',
    suburb: 'Subiaco',
    reportNumber: 4,
    version: 2,
    finalisedAt: Date.now() - 6 * 24 * HOUR,
  }),
]

/** Deleted: one signed report (with its versions) and one draft. */
const REPORTS_DELETED = [
  reportRow('r_gone', {
    status: 'finalised',
    templateName: 'Service Report',
    legalBasis: 'APVMA',
    clientName: 'R. Patel',
    suburb: 'Maylands',
    reportNumber: 9,
    version: 3,
    deletedAt: Date.now() - 26 * HOUR,
  }),
  reportRow('r_gone_draft', {
    status: 'draft',
    templateName: 'Service Report',
    legalBasis: 'APVMA',
    clientName: 'Lena Brooks',
    suburb: 'Nedlands',
    deletedAt: Date.now() - 5 * 24 * HOUR,
  }),
]
