import { dayKeyOf } from '../../../convex/lib/dates'
import { withCallerLine } from '#/lib/callerLine'
import { FLAG_KEEP_MS, OUTBOX_V, SENT_KEEP_MS, isReadable } from './outboxSet'
import type { FunctionArgs } from 'convex/server'
import type { api } from '../../../convex/_generated/api'
import type { Id } from '../../../convex/_generated/dataModel'
import type {
  MatchedClient,
  SiteBooked,
  SiteRepeats,
} from '../../../convex/lib/findSame'
import type { IntervalUnit } from '../../../convex/lib/recurrence'
import type {
  NewClientArgs,
  NewSiteArgs,
} from '#/components/clients/NewClientFields'
import type { OutboxKind } from './outboxSet'

/**
 * A booking kept on the phone (the outbox), and the one mapping from what
 * New Job holds to the mutation that books it.
 *
 * No screens: type imports, plus outboxSet.ts and small pure helpers
 * (convex/lib/dates' `dayKeyOf`, for `checksAfterEdit`; lib/callerLine.ts's
 * `withCallerLine`, for `notesToSend`, which brings convex/lib/jobNotes'
 * `MAX_JOB_NOTES_LENGTH` and, through it, `convex/values`, which the
 * client has already), so outboxStore.ts and the root route can name an
 * item without bringing a screen, or anything heavy, in with it. Anything
 * more goes in the module that needs it, never here.
 */

export { OUTBOX_V } from './outboxSet'

/** Where the booking goes: a site that exists, or one made with it. */
export type BookingSite =
  | { propertyId: Id<'properties'> }
  | { newProperty: NewSiteArgs }
  | { newClient: NewClientArgs }

/**
 * …or, for a booking made on a client or site that is itself still on this
 * phone, not sent yet: that item's `localId`. The phone swaps it for the
 * site the first one made before sending this one; it never goes to the
 * server as it is.
 */
export type BookingProperty = BookingSite | { local: string }

/**
 * A booking as New Job holds it (`bookingArgs()`, NewJobSheet.tsx), the
 * shape a kept item stores at OUTBOX_V 1. One shape for both mutations: a
 * repeating booking is a Recurring Job, mapped by `bookingCall`.
 */
export type BookingArgs = {
  businessId: Id<'businesses'>
  property: BookingProperty
  assignedMembershipId: Id<'memberships'>
  jobType: string
  /** Cents. */
  price: number
  scheduledAt: number
  durationMinutes: number
  workOrder?: string
  notes?: string
  /** A one-off's only: a repeating service takes people visit by visit. */
  alsoGoing?: Array<Id<'memberships'>>
  /**
   * How often, for a Recurring Job; and, when its repeats are for something
   * other than this visit (a termite barrier, then its yearly warranty
   * inspection), what they are for and cost (cents). Absent from a booking
   * kept before repeats could differ: every visit is then this one.
   */
  repeat: {
    count: number
    unit: IntervalUnit
    jobType?: string
    price?: number
  } | null
}

/** A booking ready to send: its site is one the server knows. */
export type SendableBooking = Omit<BookingArgs, 'property'> & {
  property: BookingSite
}

/**
 * What the item's card shows that its booking doesn't say: who the client is
 * and how to reach them, where, and who is going. Taken when it is saved,
 * from the client directory for a site that exists, or from the booking for
 * one made with it. Named as `jobs.listDay`'s rows name them, so the card is
 * drawn from it as from a real one.
 */
export type OutboxDisplay = {
  clientName: string
  clientKind?: 'person' | 'business'
  clientNumber?: number
  clientPhone: string
  /** A new client's only: the client directory carries no email. */
  clientEmail: string
  contactPersonName: string
  contactPersonPhone: string
  siteContactName: string
  siteContactPhone: string
  addressLine: string
  suburb: string
  postcode: string
  propertyState: string
  assigneeName: string
  assigneeColour: string
  alsoGoing: Array<{ _id: Id<'memberships'>; name: string; colour: string }>
}

/** `matchCheck` and `siteCheck`, as the server takes them (`jobs.create`,
 * `recurrences.create`: the same validators). */
type MatchCheck = NonNullable<
  FunctionArgs<typeof api.jobs.create>['matchCheck']
>
type SiteCheck = NonNullable<FunctionArgs<typeof api.jobs.create>['siteCheck']>

/**
 * What New Job's checks found at the press that kept the booking (the
 * matching plan's M7, lib/sheetChecks.ts), kept with it (2c-J), for the
 * server to check again when it goes: every client the phone's matcher
 * returned (`dismissed`), and the work at the site shown and booked past
 * (`seen`, `seenSeries`), each in the server's shape, never a booking's own
 * `{ local }` key. A fix of a refusal adds to it (itemActions.ts), and an
 * Edit's Book keeps what still holds (`checksAfterEdit`). Absent on one kept
 * with none, which goes without them, as every one did before 2c-J.
 */
export type ItemChecks = {
  dismissed: MatchCheck['dismissed']
  seen: SiteCheck['seen']
  seenSeries: SiteCheck['seenSeries']
  /** Send was pressed past a double booking (`SITE_BOOKED`,
   * `SITE_REPEATS`): a second one is "More at" the site. Kept and dropped
   * with `seen`. */
  sentPast?: true
}

/** A refusal of the checks, as the server sent it (convex/lib/findSame.ts),
 * kept with the problem it made, for the booking's sheet to word and fix. */
export type CheckRefusal = MatchedClient | SiteBooked | SiteRepeats

/**
 * The client the server's automatic rule moved a booking onto, and why (the
 * candidate's evidence), as `matchCheck.applied` sends it back (2c-J J3):
 * never refused again for that client, and on the booking's audit row as
 * the move (convex/lib/findSame.ts `matchedOn`).
 */
export type AppliedMatch = NonNullable<MatchCheck['applied']>

/** Every word `matchCheck.applied.evidence` takes (convex/schema.ts
 * `matchEvidence`): a refusal is read unchecked (lib/checkRefusals.ts), so
 * a move is sent back with these alone, never a word the validator would
 * refuse. */
export const APPLIED_EVIDENCE = [
  'name',
  'nameNear',
  'site',
  'mobile',
  'email',
  'landline',
] as const satisfies ReadonlyArray<AppliedMatch['evidence'][number]>

/** The move onto `candidate`, as `matchCheck.applied` sends it. */
export function appliedOf(candidate: {
  clientId: AppliedMatch['clientId']
  evidence: ReadonlyArray<string>
}): AppliedMatch {
  const words: ReadonlyArray<string> = APPLIED_EVIDENCE
  return {
    clientId: candidate.clientId,
    evidence: [
      ...new Set(
        candidate.evidence.filter(
          (word): word is AppliedMatch['evidence'][number] =>
            words.includes(word),
        ),
      ),
    ],
  }
}

/** Where a booking was typed to go when it makes a client or a site. */
export type TypedSite =
  { newClient: NewClientArgs } | { newProperty: NewSiteArgs }

/**
 * What was typed, kept when the automatic rule moved the booking (2c-J
 * J3): the new client (or site) as typed, the notes as typed before any
 * caller line, and the caller line the move put first in them, only when
 * it fitted (`withCallerLine`). For the flag's words, and for Book as a new
 * client, which puts it back.
 */
export type TypedBooking = {
  property: TypedSite
  notes: string
  line?: string
}

/**
 * Why the server kept a moved booking's job on the client it was moved onto
 * when "Book as a new client instead" was pressed (2c-J J4; convex/jobs.ts
 * `bookAsNewClient`, docs/plans/m6-undo-deferred.md): each a refusal that
 * stands for every booking of its chain, so the button goes from all of them
 * and the panel says why in its place (lib/outbox/bookedOn.ts
 * `putBackRefusalWords`). `NOT_ALLOWED` is not one: it says the server
 * knows no move on that one job, whose flag goes instead (`noMove`).
 */
export const PUT_BACK_REFUSALS = [
  'JOB_HAS_FOLLOW_UPS',
  'JOB_MOVED',
  'JOB_IN_SERIES',
  'JOB_HAS_REPORT',
  'JOB_INVOICED',
  'JOB_PAID',
  'NO_ACCESS',
] as const

export type PutBackRefusal = (typeof PUT_BACK_REFUSALS)[number]

/**
 * The refusal a booking keeps (`putBackRefused`): the server's, on the one
 * tapped and, where it stands for each, on every other of its chain; or,
 * on every other where the one tapped was moved since (`JOB_MOVED`), the
 * phone's own `BOOKED_WITH_MOVED`: that one has gone from the site, so
 * never that the others are booked with one still there
 * (outboxStore.ts `refusalOf`). Never sent anywhere.
 */
export type KeptRefusal = PutBackRefusal | 'BOOKED_WITH_MOVED'

/**
 * Where an item is. `sending`: an attempt went and nothing has been heard
 * back, so it may already be booked, and it is locked until that is known.
 */
export type OutboxState = 'waiting' | 'sending' | 'needsLook' | 'sent'

export type OutboxItem = {
  // ── The envelope: the same names and meanings in every build, for good. ──
  /** The key. Made with the draft, never changed: whatever points at an
   * item (a booking made after it, a link, a slot on screen) uses this. */
  localId: string
  /** OUTBOX_V when it was written (outboxSet.ts). */
  v: number
  /** 'job' or 'series' in v1. */
  kind: string
  userId: string
  businessId: Id<'businesses'>
  state: OutboxState
  createdAt: number
  // ── v1 ──
  /** The `clientRequestId` every attempt carries (convex/lib/clientRequest.ts):
   * one per draft, replaced in place only when the server refused it. */
  requestId: string
  slug: string
  businessName: string
  /** The person's own membership when it was saved, sent as `asMembership`. */
  membershipId: Id<'memberships'>
  booking: BookingArgs
  /** The item that makes this one's client or site, not sent yet. */
  dependsOn?: string
  display: OutboxDisplay
  attempts: number
  lastAttemptAt: number | null
  /** Every kind an attempt has gone as, so a lost answer is looked for in
   * each table it could have made a record in. */
  sentKinds: Array<OutboxKind>
  serverFailures: number
  retryAt: number | null
  /** After an answer that says "not now": signed out, switched, paused. */
  holdUntil: number | null
  /** Why it needs a look: the server's code, or the phone's own; with a
   * refusal of its checks, what the server named (2c-J). */
  problem: { code: string; refusal?: CheckRefusal } | null
  /** What New Job's checks found at the press (2c-J): absent, none go. */
  checks?: ItemChecks
  /** An Edit open in a tab, held against the others until `until`. */
  editing: { tab: string; until: number } | null
  /** The session it was saved in ended on the server (a password changed
   * elsewhere, say): it is then sent only once the person says so. */
  sessionEndedAt: number | null
  /** The person said to send one that had waited too long: for the wait
   * and the session as they stood then (`isStale`), never for later. */
  confirmedAt: number | null
  result: {
    id: string
    propertyId?: Id<'properties'>
    firstJobId?: Id<'jobs'>
  } | null
  updatedAt: number
  sentAt: number | null
  /** The client the server's automatic rule moved it onto (2c-J J3),
   * sent back with every attempt after (`checksToSend`): absent on one
   * never moved, and on one a tap has since put elsewhere. */
  applied?: AppliedMatch
  /** What was typed before that move (2c-J J3): with `applied`. */
  typed?: TypedBooking
  /** Got it was pressed on its "Booked on {client}" flag, here or on one of
   * its chain (`flagOf`). */
  gotIt?: true
  /** "Book as a new client instead" went through for its chain (2c-J J4):
   * the server put the move back, so the flag and the button go from every
   * booking of it (`flagOf`). Set by the tap's answer, on each of the chain
   * that is sent. */
  putBack?: true
  /** The server knows no move on this one's job (`NOT_ALLOWED` to "Book as
   * a new client instead", 2c-J J4), or its live sheet shows it on another
   * client by now (the office's, lib/outbox/bookedOn.ts `movedOffFlags`):
   * its flag goes, it alone. */
  noMove?: true
  /** "Book as a new client instead" was refused for its chain (2c-J J4),
   * with the server's reason (`KeptRefusal`): the button goes from every
   * booking of it, the flag stays until Got it, and the panel says why. */
  putBackRefused?: KeptRefusal
}

/**
 * A new request id: a lower-case v4 UUID, which is the only spelling the
 * server accepts (`checkClientRequestId`). `crypto.randomUUID` needs a secure
 * context, which prod and localhost are, and Safari 15.4; anything else gets
 * the same shape from random bytes. Never keptStore's epoch, which drops the
 * dashes and would be refused.
 */
export function newRequestId(): string {
  try {
    return crypto.randomUUID().toLowerCase()
  } catch {
    return uuidFromBytes(crypto.getRandomValues(new Uint8Array(16)))
  }
}

/** 16 random bytes as a v4 UUID: the version and variant bits set. */
export function uuidFromBytes(random: Uint8Array): string {
  const bytes = Uint8Array.from(random.subarray(0, 16))
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20, 32),
  ].join('-')
}

/** A one-off is a job; a repeating booking a Recurring Job. */
export function kindOf(booking: BookingArgs): OutboxKind {
  return booking.repeat === null ? 'job' : 'series'
}

/** The item a booking's site waits on, if it is one not sent yet. */
export function parentOf(booking: BookingArgs): string | undefined {
  return 'local' in booking.property ? booking.property.local : undefined
}

/**
 * Whether a booking not sent yet waits on `item` for its site (2c-I): while
 * one does, `item` stays on the phone once sent, wherever else a sent one
 * goes (the page load's sweep, ten minutes after it was sent), for the site
 * it made to be asked for by its request id.
 */
export function waitedOn(
  item: Pick<OutboxItem, 'localId'>,
  all: ReadonlyArray<OutboxItem>,
): boolean {
  return all.some(
    (other) => other.dependsOn === item.localId && other.state !== 'sent',
  )
}

/**
 * Whether a booking sent stays on the phone for others still to go (2c-I,
 * 2c-J's D7): one a booking not sent yet waits on (`waitedOn`); or one made
 * on another's client or site while another made there too isn't sent yet,
 * whose job, and what it was booked past, that one goes with as seen
 * (`Sender.seenBeside`), however long after, and after a reload; or one of
 * a chain (`chainOf`) any of which is flagged "Booked on {client}" (2c-J
 * J3, `flagOf`), for as long as it is; or one of a chain put back by "Book
 * as a new client instead" (2c-J J4, `putBack`), for SENT_KEEP_MS after it
 * was marked (`updatedAt`), so another tab with its sheet open reads the
 * mark before it goes, and says the job is on a new client rather than
 * only greying the panel. Where a sent one would otherwise go (the page
 * load's sweep, ten minutes after it was sent); not for a refusal's booking
 * the sheet takes off the phone, which only `waitedOn` keeps (book.ts
 * `leftDropChange`).
 */
export function keptForOthers(
  item: Pick<OutboxItem, 'localId' | 'dependsOn'>,
  all: ReadonlyArray<OutboxItem>,
  now: number = Date.now(),
): boolean {
  const parent = item.dependsOn
  return (
    waitedOn(item, all) ||
    (parent !== undefined &&
      all.some(
        (other) =>
          other.localId !== item.localId &&
          other.dependsOn === parent &&
          other.state !== 'sent',
      )) ||
    // Flagged "Booked on {client}" (2c-J J3), it or one of its chain: the
    // whole chain stays for its seven days, or until Got it, as the flag
    // of one made on it is read from the booking it was made on. Put back
    // (2c-J J4): ten minutes from the mark, for every tab to read it.
    chainOf(item, all).some(
      (each) =>
        flagOf(each, all, now) !== null ||
        (each.putBack === true && now < each.updatedAt + SENT_KEEP_MS),
    )
  )
}

/**
 * A booking and those made on it (2c-I), as `all` holds them: for one made
 * on another, that one and every one made on it, itself included. What a
 * move's flag covers (2c-J J3): one Got it clears it from all of them.
 */
export function chainOf(
  item: Pick<OutboxItem, 'localId' | 'dependsOn'>,
  all: ReadonlyArray<OutboxItem>,
): Array<OutboxItem> {
  const root = item.dependsOn ?? item.localId
  return all.filter(
    (other) => other.localId === root || other.dependsOn === root,
  )
}

/**
 * The client a booking made on another (2c-I) goes as moved onto, worked
 * out as it goes and never kept on it (2c-J J3, §5.2): the one that booking
 * holds (`applied`), while it holds one. Undefined for any other.
 */
export function inheritedApplied(
  item: Pick<OutboxItem, 'dependsOn'>,
  all: ReadonlyArray<OutboxItem>,
): AppliedMatch | undefined {
  if (item.dependsOn === undefined) return undefined
  return all.find((other) => other.localId === item.dependsOn)?.applied
}

/**
 * The caller line the server's rule put first in a moved booking's notes
 * (`typed.line`, 2c-J J3), while it is still their first line as it was
 * put: one edited or taken out since (an Edit keeping where it goes) is the
 * person's, and nothing says it is there.
 */
export function callerLineOf(
  item: Pick<OutboxItem, 'typed' | 'booking'>,
): string | undefined {
  const line = item.typed?.line
  if (line === undefined) return undefined
  const first = (item.booking.notes ?? '').split('\n')[0].trim()
  return first === line ? line : undefined
}

/**
 * The notes a booking goes with: its own; and for one made on a booking the
 * server's rule moved (2c-I; 2c-J J3, §5.5), that one's caller line first
 * too, where it fits (`withCallerLine`), while that one holds the move and
 * the line is still first in its notes (`callerLineOf`). Worked out as it
 * goes, as its move is (`inheritedApplied`), never kept on it.
 */
export function notesToSend(
  item: Pick<OutboxItem, 'applied' | 'dependsOn' | 'booking'>,
  all: ReadonlyArray<OutboxItem>,
): string | undefined {
  const notes = item.booking.notes
  if (item.applied !== undefined || item.dependsOn === undefined) return notes
  const parent = all.find((other) => other.localId === item.dependsOn)
  const line = parent?.applied === undefined ? undefined : callerLineOf(parent)
  if (line === undefined) return notes
  const next = withCallerLine(notes ?? '', line)
  return next.trim() === '' ? notes : next
}

/** A booking flagged "Booked on {client}" (2c-J J3), for its card and its
 * job's sheet. */
export type BookedOnFlag = {
  /** The booking flagged. */
  localId: string
  /** The client it was moved onto, and why. */
  applied: AppliedMatch
  /** One made on another (2c-I), flagged for that one's move. */
  inherited: boolean
}

/**
 * Whether `item` is flagged "Booked on {client}" now (2c-J J3): sent,
 * moved onto a client by the server's automatic rule (`applied`, its own,
 * or, for one made on another, that one's: `inheritedApplied`), within
 * FLAG_KEEP_MS of being sent, and Got it not pressed (on it, or for one
 * made on another, on that one). A New site for
 * {client} sent on at that client's own site holds no `applied`, so is
 * never flagged.
 *
 * Nor once "Book as a new client instead" put the move back (2c-J J4): on
 * it, or on the booking it was made on (`putBack`, marked on each of the
 * chain), so one made on it and sent after says nothing of a move either;
 * nor on one whose job the server knows no move on (`noMove`).
 */
export function flagOf(
  item: OutboxItem,
  all: ReadonlyArray<OutboxItem>,
  now: number,
): BookedOnFlag | null {
  if (
    !isReadable(item) ||
    item.state !== 'sent' ||
    item.result === null ||
    item.sentAt === null ||
    item.gotIt === true ||
    item.putBack === true ||
    item.noMove === true ||
    now >= item.sentAt + FLAG_KEEP_MS
  ) {
    return null
  }
  if (
    item.dependsOn !== undefined &&
    all.some((other) => other.localId === item.dependsOn && other.putBack)
  ) {
    return null
  }
  const inherited = item.applied === undefined
  // Got it on the booking it was made on answers for it too: Got it marks
  // the whole chain, so only one made on it after (chosen in New Job) could
  // be without it, and that one was booked there knowingly.
  if (
    inherited &&
    all.some((other) => other.localId === item.dependsOn && other.gotIt)
  ) {
    return null
  }
  const applied = item.applied ?? inheritedApplied(item, all)
  return applied === undefined
    ? null
    : { localId: item.localId, applied, inherited }
}

/**
 * A card's whose and where: what a booking made on a client or site another
 * booking on the phone makes (2c-I) shows of that one's, and is rewritten
 * with whenever that one is changed. Who is going stays its own.
 */
const SITE_KEYS = [
  'clientName',
  'clientKind',
  'clientNumber',
  'clientPhone',
  'clientEmail',
  'contactPersonName',
  'contactPersonPhone',
  'siteContactName',
  'siteContactPhone',
  'addressLine',
  'suburb',
  'postcode',
  'propertyState',
] as const satisfies ReadonlyArray<keyof OutboxDisplay>

/** `display`, showing `parent`'s whose and where (`SITE_KEYS`). */
export function withSiteOf(
  display: OutboxDisplay,
  parent: OutboxDisplay,
): OutboxDisplay {
  const out: Record<string, unknown> = { ...display }
  for (const key of SITE_KEYS) {
    if (parent[key] === undefined) delete out[key]
    else out[key] = parent[key]
  }
  return out as OutboxDisplay
}

/** Whether `display` already shows `parent`'s whose and where. */
export function showsSiteOf(
  display: OutboxDisplay,
  parent: OutboxDisplay,
): boolean {
  return SITE_KEYS.every((key) => display[key] === parent[key])
}

/** A booking, as an item not sent yet. */
export function itemFromBooking(
  booking: BookingArgs,
  at: {
    localId: string
    requestId: string
    userId: string
    business: { slug: string; name: string }
    membershipId: Id<'memberships'>
    display: OutboxDisplay
    now: number
    /** What the press's checks found (`itemChecksOf`). */
    checks?: ItemChecks
  },
): OutboxItem {
  const parent = parentOf(booking)
  return {
    localId: at.localId,
    v: OUTBOX_V,
    kind: kindOf(booking),
    userId: at.userId,
    businessId: booking.businessId,
    state: 'waiting',
    createdAt: at.now,
    requestId: at.requestId,
    slug: at.business.slug,
    businessName: at.business.name,
    membershipId: at.membershipId,
    booking,
    ...(parent !== undefined && { dependsOn: parent }),
    display: at.display,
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
    updatedAt: at.now,
    sentAt: null,
    ...(at.checks !== undefined && { checks: at.checks }),
  }
}

// ── The checks it carries (2c-J) ──────────────────────────────────────────

type Pair = SiteCheck['seen'][number]

/** A pair in the validator's shape exactly: the job's id only when there
 * is one. */
function pairOf(pair: Pair): Pair {
  return pair.jobId !== undefined
    ? { propertyId: pair.propertyId, at: pair.at, jobId: pair.jobId }
    : { propertyId: pair.propertyId, at: pair.at }
}

const pairKey = (pair: Pair) =>
  `${pair.propertyId}|${pair.at}|${pair.jobId ?? ''}`

/** Each pair once, in the validator's shape. */
export function joinPairs(...lists: ReadonlyArray<ReadonlyArray<Pair>>) {
  const pairs = new Map<string, Pair>()
  for (const list of lists) {
    for (const pair of list) pairs.set(pairKey(pair), pairOf(pair))
  }
  return [...pairs.values()]
}

/**
 * A press's checks as the booking keeps them (`ItemChecks`): what New Job
 * would have sent straight (`createPressReads`, M7), its matcher's clients
 * whether a client or site is made or not, so an Edit onto New client
 * carries them on. None when the press sent none.
 */
export function itemChecksOf(checks: {
  matchCheck?: MatchCheck
  siteCheck?: SiteCheck
}): ItemChecks | undefined {
  if (checks.matchCheck === undefined && checks.siteCheck === undefined) {
    return undefined
  }
  return {
    dismissed: [...new Set(checks.matchCheck?.dismissed ?? [])],
    seen: joinPairs(checks.siteCheck?.seen ?? []),
    seenSeries: [...new Set(checks.siteCheck?.seenSeries ?? [])],
  }
}

/** Whether two bookings go to the same site: the same one, the same one
 * not sent yet, or one made at the same address (of the same client, for a
 * new site), as typed. */
export function sameSite(a: BookingProperty, b: BookingProperty): boolean {
  const typed = (x: {
    addressLine: string
    suburb: string
    postcode: string
  }) =>
    [x.addressLine, x.suburb, x.postcode]
      .map((part) => part.trim().replace(/\s+/g, ' ').toLowerCase())
      .join('|')
  if ('propertyId' in a)
    return 'propertyId' in b && a.propertyId === b.propertyId
  if ('local' in a) return 'local' in b && a.local === b.local
  if ('newProperty' in a) {
    return (
      'newProperty' in b &&
      a.newProperty.clientId === b.newProperty.clientId &&
      typed(a.newProperty) === typed(b.newProperty)
    )
  }
  return 'newClient' in b && typed(a.newClient) === typed(b.newClient)
}

/**
 * What an Edit's Book keeps (plan 2c-J, D2): the new press's checks; every
 * client the booking was ever booked past (`dismissed`), always; and the
 * work it was booked past (`seen`, `seenSeries`, a Send's `sentPast`) only
 * while it is at the same site on the same day (in the business's zone;
 * without it, at the same time), as nothing else was shown for anywhere
 * else. A press that sent nothing keeps nothing: it goes without.
 */
export function checksAfterEdit(
  was: Pick<OutboxItem, 'booking' | 'checks'>,
  next: { booking: BookingArgs; checks?: ItemChecks; timezone?: string },
): ItemChecks | undefined {
  const fresh = next.checks
  if (fresh === undefined) return undefined
  const kept = was.checks
  if (kept === undefined) return fresh
  const day = (at: number) =>
    next.timezone !== undefined ? dayKeyOf(at, next.timezone) : String(at)
  const same =
    sameSite(was.booking.property, next.booking.property) &&
    day(was.booking.scheduledAt) === day(next.booking.scheduledAt)
  const { sentPast: _fresh, ...rest } = fresh
  return {
    ...rest,
    dismissed: [...new Set([...fresh.dismissed, ...kept.dismissed])],
    ...(same && {
      seen: joinPairs(fresh.seen, kept.seen),
      seenSeries: [...new Set([...fresh.seenSeries, ...kept.seenSeries])],
      ...(kept.sentPast && { sentPast: true as const }),
    }),
  }
}

/** Who answers a refusal: the sheet that kept it, waiting for its answer
 * (`Sender.sendHeld`), or the outbox, which holds it for a look. */
export type CheckedBy = 'sheet' | 'outbox'

/**
 * The checks a booking goes with (2c-J, D3): none without stored checks;
 * else `siteCheck` always, with what is seen besides (`also`: for a booking
 * made on another's client or site, that one's and its siblings', D7), and
 * `matchCheck` only with a client or site it makes. Nothing in `local` (the
 * phone's own keys) ever goes.
 *
 * One moved onto a client by the server's automatic rule (`moved`, 2c-J
 * J3) sends `matchCheck` with that move (`applied`) whatever it goes to,
 * stored checks or none, and always as the outbox's (`by: 'outbox'`): a
 * sheet's `applied` is ignored, and the move would go unrecorded. One made
 * on such a booking (2c-I) sends it too, as inherited (`inherited`), with
 * nothing dismissed: it goes to that booking's site, where nobody is
 * matched.
 */
export function checksToSend(
  checks: ItemChecks | undefined,
  property: BookingSite,
  by: CheckedBy,
  also: {
    seen: ReadonlyArray<Pair>
    seenSeries: ReadonlyArray<Id<'recurrences'>>
  } = { seen: [], seenSeries: [] },
  local: ReadonlySet<string> = new Set(),
  moved?: { applied: AppliedMatch; inherited: boolean },
): Pick<BookingCallExtra, 'matchCheck' | 'siteCheck'> {
  const real = (id: string) => !local.has(id)
  const dismissed = [...new Set(checks?.dismissed ?? [])].filter(real)
  const matchCheck: BookingCallExtra['matchCheck'] =
    moved !== undefined
      ? {
          by: 'outbox',
          dismissed: moved.inherited ? [] : dismissed,
          applied: moved.applied,
        }
      : undefined
  if (checks === undefined) return matchCheck ? { matchCheck } : {}
  const makes = 'newClient' in property || 'newProperty' in property
  return {
    ...(matchCheck
      ? { matchCheck }
      : makes && { matchCheck: { by, dismissed } }),
    siteCheck: {
      seen: joinPairs(checks.seen, also.seen).filter(
        (pair) =>
          real(pair.propertyId) &&
          (pair.jobId === undefined || real(pair.jobId)),
      ),
      seenSeries: [
        ...new Set([...checks.seenSeries, ...also.seenSeries]),
      ].filter(real),
    },
  }
}

/** The mutation a booking goes as, with its arguments. */
export type BookingCall =
  | { fn: 'jobs.create'; args: FunctionArgs<typeof api.jobs.create> }
  | {
      fn: 'recurrences.create'
      args: FunctionArgs<typeof api.recurrences.create>
    }

/** What a send adds to the booking itself. Each is sent only when given. */
export type BookingCallExtra = {
  /** The draft's request id (convex/lib/clientRequest.ts). */
  clientRequestId?: string
  /** Whose booking it is, from one the phone sends by itself
   * (convex/lib/outboxGuards.ts). */
  asMembership?: Id<'memberships'>
  /** A Recurring Job's only: refuse it if its first visit has gone by. */
  refuseBackfill?: true
  /**
   * What New Job showed and booked past (the matching plan's M7,
   * lib/sheetChecks.ts): the clients the phone's matcher found, with a new
   * client or site, and the work at the site. Sent by the sheet's own
   * straight call, and, since the outbox answers refusals itself (2c-J),
   * with a booking kept on the phone, from what it keeps (`ItemChecks`,
   * `checksToSend`): `by: 'sheet'` while the sheet that kept it waits for
   * the answer, `by: 'outbox'` after.
   */
  matchCheck?: FunctionArgs<typeof api.jobs.create>['matchCheck']
  siteCheck?: FunctionArgs<typeof api.jobs.create>['siteCheck']
}

/**
 * The one mapping from a booking to the mutation that makes it, for New
 * Job's own save and for a kept booking sent later alike. Listed by hand for
 * the Recurring Job, as it always was: a field left off here is silently
 * dropped from every visit of the series. The client or site goes to either
 * mutation whole, in the server's shape already (`newClientArgs`,
 * `newSiteArgs`).
 */
export function bookingCall(
  booking: SendableBooking,
  extra: BookingCallExtra = {},
): BookingCall {
  const { repeat: recurrence, property, ...job } = booking
  const keyed = {
    ...(extra.clientRequestId !== undefined && {
      clientRequestId: extra.clientRequestId,
    }),
    ...(extra.asMembership !== undefined && {
      asMembership: extra.asMembership,
    }),
    ...(extra.matchCheck !== undefined && { matchCheck: extra.matchCheck }),
    ...(extra.siteCheck !== undefined && { siteCheck: extra.siteCheck }),
  }
  if (recurrence === null) {
    return { fn: 'jobs.create', args: { ...job, ...property, ...keyed } }
  }
  return {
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
      // Only when asked for, so a series repeating its first visit never
      // depends on a backend that knows them.
      ...(recurrence.jobType !== undefined && {
        repeatJobType: recurrence.jobType,
      }),
      ...(recurrence.jobType !== undefined &&
        recurrence.price !== undefined && { repeatPrice: recurrence.price }),
      // The first visit's only (recurrences.create says why). No people
      // also going: a series takes them visit by visit.
      notes: job.notes,
      ...keyed,
      ...(extra.refuseBackfill && { refuseBackfill: true as const }),
    },
  }
}
