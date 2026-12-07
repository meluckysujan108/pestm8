import { nameKey, siteKey } from '../../../convex/lib/contactKeys'
import { UNAUTHENTICATED } from '#/lib/signInSettling'
import {
  PUT_BACK_REFUSALS,
  callerLineOf,
  chainOf,
  flagOf,
  notesToSend,
} from './outboxItem'
import { isReadable } from './outboxSet'
import type { NewClientArgs } from '#/components/clients/NewClientFields'
import type { LatchRow } from './latchSlots'
import type { BookedOnFlag, KeptRefusal, OutboxItem } from './outboxItem'
import type { LiveLock } from './bookAsNew'
import type { Id } from '../../../convex/_generated/dataModel'

/**
 * "Booked on {client}" (2c-J J3): what a booking the server moved onto a
 * client the business already had (sender.ts `rewrite`) says of itself
 * once it is sent, on its job's card and its job's sheet, for seven days
 * or until Got it (`flagOf`). Only on the phone that kept it, for the
 * person who booked it: nothing of it is on the server's job.
 *
 * Words and lookups only, no React, so a test reads them as the screens
 * do. The hooks are useOutbox.ts's `useBookedOnCards` and
 * `useBookedOnSheet`; the drawing schedule/BookedOn.tsx's.
 */

/**
 * Under the panel's buttons when Got it wasn't kept in time (`markGotIt`):
 * the phone's storage didn't answer, and may keep it yet, so it says what
 * the outbox's storage words say of a Send or Discard (outboxInset.ts
 * `OUTBOX_STORAGE_UNSURE`), never that nothing was done.
 */
export const GOT_IT_UNSURE =
  'This phone’s storage isn’t answering, so PestM8 can’t tell yet whether that was kept. Press Got it again, or reload PestM8.'

/** The line on a flagged job's card: the job's own client, as the card
 * names them. */
export function bookedOnLine(clientName: string): string {
  const name = clientName.trim()
  return name === '' ? 'Booked on an existing client' : `Booked on ${name}`
}

/**
 * A job as a list or a sheet has it, for whether a flag is its: which job
 * it is (`LatchRow`), and whose. `clientId` where the screen knows it (the
 * job's sheet), else `clientName` (a card). Where the job is, its site's id
 * and address (`propertyId`, `site`), only where the live sheet has them
 * (`jobs.get`), for "Book as a new client instead" (2c-J J4).
 */
export type FlaggedJob = LatchRow & {
  clientId?: string
  clientName?: string
  propertyId?: string
  site?: { addressLine: string; suburb: string; postcode: string }
}

/**
 * Whether `job` is on the client a tap on "Book as a new client instead"
 * makes from `typed` (2c-J J4): of the name typed (`nameKey`, as the rule
 * matches a name) and at the address typed (`siteKey`, as the server
 * compares a site with what was typed), as the server always leaves a job
 * it puts back: on the site it handed over, which is at that address, or
 * at a new site made from what was typed (convex/jobs.ts
 * `bookAsNewClient`). Never by its name alone: another client of the same
 * name, at another address, is someone the office moved it onto. Nothing
 * where the screen doesn't know the job's client's name or its address.
 */
export function onClientTyped(
  job: Pick<FlaggedJob, 'clientName' | 'site'>,
  typed: NewClientArgs,
): boolean {
  const on = job.clientName === undefined ? '' : nameKey(job.clientName)
  return (
    on !== '' &&
    on === nameKey(typed.clientName) &&
    job.site !== undefined &&
    siteKey(job.site) === siteKey(typed)
  )
}

/**
 * The site `item`'s job was booked at, as the phone knows it (the server's
 * `move.propertyId`, where the job must still be): the chain's first
 * booking moved onto the client's own site, that site (`{ propertyId }`);
 * moved onto a new site of theirs, the site it made, once a booking made on
 * it asked for it (sender.ts `siteOf`: `result.propertyId`, by the site's
 * own stamp). One made on it (2c-I) went to that site too, as it was asked
 * for. Undefined where the phone doesn't know. `root`: the booking its
 * chain was made on, or itself.
 */
export function bookedAt(
  item: OutboxItem,
  root: OutboxItem,
): string | undefined {
  if (item.localId === root.localId) {
    const property = item.booking.property
    if ('propertyId' in property) return property.propertyId
    return 'newProperty' in property ? item.result?.propertyId : undefined
  }
  return 'local' in item.booking.property ? root.result?.propertyId : undefined
}

/**
 * Whether `job`, the live sheet's, on a client other than the one `item`'s
 * move put it on, is where a tap on "Book as a new client instead" whose
 * answer this phone never kept leaves it, and the whole of `item`'s chain
 * with it (convex/jobs.ts `bookAsNewClient`, which answers it again as
 * done): on a client with the name typed at the address typed
 * (`onClientTyped`), and either alone in its chain (`items`, a newer
 * build's counted), or still at the site the chain was booked at
 * (`bookedAt`, where the phone knows it), which only a hand-over keeps, and
 * a hand-over takes every one of the chain still there with it. Never one
 * of a chain anywhere else: no tap moves one of a chain off that site while
 * the rest are there (the server refuses to split the caller,
 * JOB_HAS_FOLLOW_UPS), so the office made that client by hand and moved
 * that job, or it went alone once the rest had gone; either way it says
 * nothing of the rest, still where the move put them. What was typed is
 * read from this build's own alone.
 */
export function putBackWithChain(
  item: OutboxItem,
  items: ReadonlyArray<OutboxItem>,
  job: Pick<FlaggedJob, 'clientName' | 'propertyId' | 'site'>,
): boolean {
  const root =
    item.dependsOn === undefined
      ? item
      : items.find(
          (each) => isReadable(each) && each.localId === item.dependsOn,
        )
  const typed = root?.typed?.property
  if (
    root === undefined ||
    typed === undefined ||
    !('newClient' in typed) ||
    !onClientTyped(job, typed.newClient)
  ) {
    return false
  }
  if (chainOf(item, items).length === 1) return true
  const at = bookedAt(item, root)
  return at !== undefined && job.propertyId === at
}

/**
 * Whether `job` is the one the flagged `item` made, still on the client it
 * was moved onto. A one-off's is the job it was answered with (or one
 * carrying its request id); a Recurring Job's is its first visit, as
 * PestM8 named it (`firstJobId`), else, where it hasn't said, the series'
 * visit at the time booked (where its first visit is booked,
 * `occurrenceAt` kept however it is moved): never a later visit, alone on
 * its day's list. A card and the job's sheet ask the same, so they agree.
 * One begun in the past, whose first visit PestM8 hasn't named here, has
 * no visit at the time booked, so says nothing until it does: the sender
 * asks once a page load while it is flagged (sender.ts `askFirstVisits`).
 *
 * And the job is still that client's: one the office has since put on
 * another client's site was booked there by nobody's rule, and the server
 * recorded no move for it (convex/lib/findSame.ts `matchedOn`), so nothing
 * says it was. By the client's id where the screen has it, else by name:
 * the rule only moves a booking onto a name no other client has.
 */
function isFlaggedJob(
  item: OutboxItem,
  flag: BookedOnFlag,
  job: FlaggedJob,
): boolean {
  const made = item.result
  if (made === null) return false
  const booked = item.booking.scheduledAt
  const ours =
    item.kind === 'series'
      ? made.firstJobId !== undefined
        ? job._id === made.firstJobId
        : job.recurrenceId !== undefined &&
          job.recurrenceId === made.id &&
          (job.occurrenceAt === booked || job.scheduledAt === booked)
      : job._id === made.id || job.clientRequestId === item.requestId
  if (!ours) return false
  if (job.clientId !== undefined) return job.clientId === flag.applied.clientId
  if (job.clientName !== undefined) {
    return nameOf(job.clientName) === nameOf(item.display.clientName)
  }
  return true
}

/** A client's name as two screens may space or case it. */
const nameOf = (name: string) => name.trim().replace(/\s+/g, ' ').toLowerCase()

/**
 * The cards flagged among `rows` (a list's jobs), by the job's id: each
 * flagged booking's job as the list holds it (`isFlaggedJob`). `items`: the
 * person's own, for this business, those sent before this page load
 * included (they are kept for their flag).
 */
export function bookedOnCards(
  items: ReadonlyArray<OutboxItem>,
  rows: ReadonlyArray<FlaggedJob>,
  now: number,
): Map<string, string> {
  const cards = new Map<string, string>()
  for (const item of items) {
    const flag = flagOf(item, items, now)
    if (flag === null) continue
    const row = rows.find((each) => isFlaggedJob(item, flag, each))
    if (row !== undefined && !cards.has(row._id)) {
      cards.set(row._id, item.localId)
    }
  }
  return cards
}

/**
 * A flagged booking whose job the live sheet shows on another client by
 * now (`movedOffFlags`), and how much of its flag goes: `chain`, its whole
 * chain, put back (`putBack`); else it alone (`noMove`).
 */
export type MovedOff = { localId: string; chain: boolean }

/**
 * The flagged one-offs whose job the live sheet shows (`job`, by its own
 * id, with its client's id from PestM8) on a client other than the one the
 * move went onto, among `items`: the person's, a newer build's included,
 * which count in a chain. The job isn't that client's, and its sheet has
 * no panel to clear the flag from (`isFlaggedJob`), while its card, which
 * matches by name, would keep "Booked on {client}" for its seven days. So
 * the sheet clears it (useOutbox.ts `useBookedOnSheet`, `markPutBack`):
 *
 * - where a tap whose answer this phone never kept (the app closed with
 *   the call out, or its storage not answering) leaves it with its chain
 *   (`putBackWithChain`): on a client with the name typed, at the address
 *   typed, alone in its chain or still at the site the chain was booked
 *   at, which a hand-over keeps as it carries the chain with it; so the
 *   whole chain (`chain`): the client made has the name typed, which the
 *   rule moved on only because it was theirs, so each card would match it;
 * - anywhere else, another client of the same name at another address
 *   included, and one of a chain on a client with the name typed at
 *   another site than the chain's (the office made that client by hand and
 *   moved that job since, which says nothing of the rest of its chain,
 *   still where the move put them): that booking alone, its flag gone and
 *   the rest's kept, with their buttons. So too where the sheet doesn't
 *   know the job's address or site, or the phone the chain's site: a lost
 *   tap's chain, so left, is cleared as each of the rest's sheets is
 *   opened, on the client made.
 *
 * Never a Recurring Job's, whose visits are moved one by one while it
 * stays; never by a request id or a list's row; nothing where the client
 * isn't known.
 */
export function movedOffFlags(
  items: ReadonlyArray<OutboxItem>,
  job: FlaggedJob,
  now: number,
): Array<MovedOff> {
  const clientId = job.clientId
  if (clientId === undefined) return []
  // Flagged as this build reads them, as the panel and the cards do; a
  // newer build's counted in a chain alone (`putBackWithChain`).
  const readable = items.filter(isReadable)
  const moved: Array<MovedOff> = []
  for (const item of readable) {
    if (item.kind !== 'job' || item.result?.id !== job._id) continue
    const flag = flagOf(item, readable, now)
    if (flag === null || flag.applied.clientId === clientId) continue
    moved.push({
      localId: item.localId,
      chain: putBackWithChain(item, items, job),
    })
  }
  return moved
}

/** What a flagged job's sheet says of its move (`BookedOnPanel`). */
export type BookedOnWords = {
  /** The flagged booking. Got it marks its whole chain (`markGotIt`). */
  localId: string
  /** Who it was moved onto: Open {client} opens their sheet. */
  clientId: Id<'clients'>
  clientName: string
  /** A Recurring Job's id (`result.id`): Open the Recurring Job, rather
   * than the client, opens the Recurring Job view on it (`?series=`).
   * Null for a one-off. */
  series: string | null
  /** Why: "12 Wattle St, Bayswater was already Jane Nguyen’s, so …". */
  why: string
  /** "What was typed: Jane Nguyen, 0499 888 777.", as it was typed; null
   * where nothing of a new client was. */
  typed: string | null
  /** The same, bare ("Jane Nguyen, 0499 888 777"): the client "Book as a
   * new client instead" makes (2c-J J4), as its confirm and its answer say
   * it. Null with `typed`. */
  typedAs: string | null
  /** Where the job was booked: "12 Wattle St, Bayswater", the address
   * typed at their site, or the new site of theirs ("3 Elm St,
   * Bayswater"), for a refusal's words (`putBackRefusalWords`). */
  site: string
  /** The caller line is in this job's notes, as it went: "It’s in the
   * job’s notes." */
  inNotes: boolean
}

/**
 * The flag of the job open in a sheet, worded, or null for a job no
 * booking on the phone flags (`isFlaggedJob`, as its card).
 */
export function bookedOnSheetOf(
  items: ReadonlyArray<OutboxItem>,
  job: FlaggedJob,
  now: number,
): BookedOnWords | null {
  for (const item of items) {
    const flag = flagOf(item, items, now)
    if (flag === null || !isFlaggedJob(item, flag, job)) continue
    // Its words are the move's, and the move is the booking's that holds
    // it: for one made on another (2c-I), that one's.
    const moved = flag.inherited
      ? items.find((other) => other.localId === item.dependsOn)
      : item
    if (moved === undefined || !isReadable(moved)) continue
    // Who rang, as the move put them first in the notes, while they still
    // are: in its own notes as it went (an Edit may have taken it out), or,
    // made on it, in the notes it went with (`notesToSend`).
    const line = callerLineOf(moved)
    const sent = notesToSend(item, items) ?? ''
    const typedAs = typedDetails(moved)
    return {
      localId: item.localId,
      clientId: flag.applied.clientId,
      clientName: item.display.clientName.trim(),
      series:
        item.kind === 'series' && item.result !== null ? item.result.id : null,
      why: whyWords(moved, item.display.clientName),
      typed: typedAs === null ? null : `What was typed: ${typedAs}.`,
      typedAs,
      site: siteOf(moved),
      inNotes: line !== undefined && sent.split('\n')[0].trim() === line,
    }
  }
  return null
}

/**
 * Why it was booked on them, by where it went: at their site at the
 * address typed ("12 Wattle St, Bayswater was already Jane Nguyen’s, so
 * this job was booked on Jane Nguyen, not on a new client."), or at a new
 * site of theirs there, found by their name with a mobile or email they
 * alone hold ("Jane Nguyen has the same name and mobile, so this job was
 * booked on Jane Nguyen, at a new site, 3 Elm St.").
 */
function whyWords(moved: OutboxItem, clientName: string): string {
  const name = clientName.trim() || 'an existing client'
  const property = moved.booking.property
  if ('newProperty' in property) {
    const evidence = new Set(moved.applied?.evidence ?? [])
    const held = [
      ...(evidence.has('mobile') ? ['mobile'] : []),
      ...(evidence.has('email') ? ['email'] : []),
    ]
    // "the same name and mobile", "the same name, mobile and email".
    const same =
      held.length === 0
        ? 'the same name'
        : held.length === 1
          ? `the same name and ${held[0]}`
          : `the same name, ${held.join(' and ')}`
    return `${name} has ${same}, so this job was booked on ${name}, at a new site, ${property.newProperty.addressLine.trim()}.`
  }
  return `${siteOf(moved) || 'The address'} was already ${name}’s, so this job was booked on ${name}, not on a new client.`
}

/**
 * Where the move booked it, as an address: a new site of theirs, its
 * address; at their site, the address typed (the same, as the rule found
 * it), else as its card has it. Empty where none was.
 */
function siteOf(moved: OutboxItem): string {
  const property = moved.booking.property
  const typed = moved.typed?.property
  const site =
    'newProperty' in property
      ? property.newProperty
      : typed !== undefined && 'newClient' in typed
        ? typed.newClient
        : typed !== undefined
          ? typed.newProperty
          : moved.display
  return [site.addressLine.trim(), site.suburb.trim()]
    .filter((part) => part !== '')
    .join(', ')
}

/** "Jane Nguyen, 0499 888 777": the new client's name, mobile and email
 * as typed, or null where nothing of a new client was. */
function typedDetails(moved: OutboxItem): string | null {
  const typed = moved.typed?.property
  if (typed === undefined || !('newClient' in typed)) return null
  const client = typed.newClient
  const parts = [client.clientName, client.phone ?? '', client.email ?? '']
    .map((part) => part.trim())
    .filter((part) => part !== '')
  return parts.length > 0 ? parts.join(', ') : null
}

// ── "Book as a new client instead" (2c-J J4) ───────────────────────────────
// Its words: the button, the line in its place, the confirm, and what the
// server's answer comes to (lib/outbox/bookAsNew.ts). Never describeError's:
// these are the panel's, said of the move.

/** The button, in its own row under Got it. */
export const BOOK_AS_NEW = 'Book as a new client instead'

/** The button, and the confirm's, while the call is out: it says so and
 * waits, as every button that calls PestM8 does ("Saving…"). */
export const BOOKING_AS_NEW = 'Booking…'

/** The confirm's way out while the call is out: closing it doesn't stop
 * the call, so never that it keeps the job on the client ("Keep it on
 * Jane Nguyen"), which the answer may yet undo. */
export const BOOK_AS_NEW_CLOSE = 'Close'

/** Its place with no line to PestM8 (`no-signal`), the copy kept on the
 * phone included: one line at a phone's width (about 236px of the panel's
 * 264px at 320), as the button is, as the line may come and go under it
 * with no tap. In the app's words for what waits ("Editing needs signal."). */
export const BOOK_AS_NEW_NO_SIGNAL = 'Booking it as a new client needs signal.'

/** Its place once the server said it knows no move on this job
 * (NOT_ALLOWED): the flag goes, and nothing is put back. Never that there
 * was no move: the panel above it has just said there was. */
export const BOOK_AS_NEW_NO_MOVE =
  'PestM8 can’t book this job as a new client from here, so it stays as it is.'

/** Under the panel's buttons when the phone's storage didn't keep the
 * server's answer within STORE_OP_MS (`markPutBack`): the panel says what
 * PestM8 answered, and this that the phone may not have it yet, as the
 * outbox's storage words do (outboxInset.ts `OUTBOX_STORAGE_UNSURE`). */
export const BOOK_AS_NEW_UNSURE =
  'This phone’s storage isn’t answering, so PestM8 can’t tell yet whether this phone kept that. Reload PestM8 to see where it is.'

/**
 * Its place where the live sheet shows the job as the server would refuse
 * it, before any tap (`liveLockFor`, `liveLockOf`): on another client by
 * now, or at another site than the one it was booked at, a Recurring Job's
 * visit, invoiced, paid, or with a report; or another job booked with it,
 * at the site, with a report there. One line at a phone's width (about
 * 296px of the panel's 319px at 375), as the line may come with no tap
 * here (the office invoicing it with the sheet open, a report started, the
 * live sheet taking the kept copy's place), held unseen in the row from
 * its first drawing as the button is: the panel above it names the client
 * and the address. A tap answered so says the server's longer words
 * (`putBackRefusalWords`).
 */
export function bookAsNewLocked(code: LiveLock): string {
  switch (code) {
    case 'JOB_MOVED':
      return 'It’s on another client now, so it can’t move.'
    case 'JOB_MOVED_SITE':
      // Still the client's, at another of their sites: never that it is on
      // another client.
      return 'It’s at another site now, so it can’t move.'
    case 'BOOKED_WITH_REPORT':
      // The server won't hand over a site with a report on it, and won't
      // leave the caller on two clients (JOB_HAS_FOLLOW_UPS).
      return 'Another job here has a report, so it can’t move.'
    case 'JOB_IN_SERIES':
      return 'It’s a Recurring Job’s visit now, so it can’t move.'
    case 'JOB_INVOICED':
      return 'This job has been invoiced, so it can’t move.'
    case 'JOB_PAID':
      return 'This job has been marked paid, so it can’t move.'
    case 'JOB_HAS_REPORT':
      return 'This job has a report, so it can’t move.'
  }
}

/**
 * Its place while bookings made with it (2c-I) are still on the phone, not
 * sent (`chain-waiting`): the server knows only what has been sent, so it
 * waits for them. `waiting` of the `total` that go together. `forCaller`:
 * the client's name where one or more of those waiting are the person's
 * others for the same caller, booked on their own rather than with it
 * (bookAsNew.ts `callerMatesOf`), so never that they were booked with it:
 * jobs for that client, as each of them is.
 */
export function bookAsNewWaiting(
  waiting: number,
  total: number,
  forCaller?: string,
): string {
  const all = total === 2 ? 'both' : `all ${total}`
  if (forCaller !== undefined) {
    const name = forCaller.trim() || 'the client'
    return waiting === 1
      ? `Another job for ${name} is still on this phone, not sent yet. Once it’s sent, ${all} can be booked as a new client instead.`
      : `${waiting} jobs for ${name} are still on this phone, not sent yet. Once they’re sent, ${all} can be booked as a new client instead.`
  }
  return waiting === 1
    ? `Another job booked with this one is still on this phone, not sent yet. Once it’s sent, ${all} can be booked as a new client instead.`
    : `${waiting} jobs booked with this one are still on this phone, not sent yet. Once they’re sent, ${all} can be booked as a new client instead.`
}

/**
 * Its place once the server refused it for the chain (`putBackRefused`),
 * kept until Got it: why the job stays on {client}. `words`: the panel's.
 */
export function putBackRefusalWords(
  code: KeptRefusal,
  words: Pick<BookedOnWords, 'clientName' | 'site'>,
): string {
  const name = words.clientName.trim() || 'the client'
  switch (code) {
    case 'JOB_HAS_FOLLOW_UPS':
      return `Other jobs at ${words.site || 'this address'} were booked on ${name} the same way, so this one can’t move on its own. Sort them out from ${name}’s sheet.`
    case 'JOB_MOVED':
      return 'This job has been moved since it was booked, so it stays where it was put.'
    case 'BOOKED_WITH_MOVED':
      // The one tapped has gone from the site, maybe off the client: never
      // that others are still there with this one.
      return `A job booked with this one has been moved since, so this one can’t be booked as a new client from here. Sort it out from ${name}’s sheet.`
    case 'JOB_IN_SERIES':
      return `This job is a Recurring Job’s visit now, so it stays on ${name} with the Recurring Job.`
    case 'JOB_HAS_REPORT':
      return `This job has a report written for ${name}, so it stays on ${name}.`
    case 'JOB_INVOICED':
      return `This job has been invoiced to ${name}, so it stays on ${name}.`
    case 'JOB_PAID':
      // Paid as their job, as the record has it: never who paid, which on
      // a booking moved by mistake is most likely who rang.
      return `This job has been marked paid as ${name}’s, so it stays on ${name}.`
    case 'NO_ACCESS':
      // One line at 375 (about 292px of the panel's 319px): the row holds
      // it unseen from its first drawing, as the live sheet may say the
      // person can't edit the job after the kept copy drew it.
      return 'Only someone who can edit this job can move it.'
  }
}

/**
 * Why a tap didn't go through, when nothing was kept and the button stays
 * (`failed`: under the panel's buttons, and in its confirm), then what to
 * do. `code`: the server's, or the phone's own: `offline`, no network (its
 * fail-fast, or the line down for it); `unreachable`, a network but no
 * answer from PestM8 in time (keeper.ts `LineDown`), as on a Wi-Fi with no
 * internet, where "no signal" would be untrue.
 */
export function bookAsNewFailed(code: string | null): string {
  const lead = 'Could not book it as a new client'
  // What was typed can't make a client, however often it is tapped: the
  // client made by hand, then the job put at their site.
  const byHand =
    'Add the client from Clients, then choose their site in Edit → Job details.'
  switch (code) {
    case 'offline':
      return `${lead}: this phone has no signal. Try again when you have signal.`
    case 'unreachable':
      return `${lead}: PestM8 couldn’t be reached. Try again in a moment.`
    case 'INVALID_EMAIL':
      return `${lead}: the email typed isn’t a real address, so PestM8 can’t make a client from it. ${byHand}`
    case 'INVALID_PHONE':
      return `${lead}: the number typed can’t be dialled, so PestM8 can’t make a client from it. ${byHand}`
    case 'INVALID_ABN':
      return `${lead}: the ABN typed isn’t a real one, so PestM8 can’t make a client from it. ${byHand}`
    // As the server says it ("Unauthenticated", `bookAsNewAnswer`).
    case UNAUTHENTICATED:
      return `${lead}: you’ve been signed out. Sign in again, then try again.`
    // The two-step card is up too (root-provider.tsx's mutation cache).
    case 'MFA_ENROLMENT_REQUIRED':
      return `${lead}: two-step sign-in isn’t set up yet. Set it up with the button at the bottom of the screen, then try again.`
    case 'NOT_FOUND':
      return `${lead}: this job has been deleted since. Close it and look again.`
    default:
      return `${lead}. Check your signal and try again.`
  }
}

/**
 * The room an answer needs, held unseen from the moment its question is
 * closed with the call out (schedule/BookedOn.tsx `BookAsNew`), as the
 * answer then lands whenever the signal lets it, with nobody's tap to
 * follow: in the row, each line an answer can put in the button's place
 * (PestM8 knowing no move on the job, each refusal's words, the panel's);
 * under the panel's buttons, each amber line an answer can bring there
 * (`BOOK_AS_NEW_ALERTS`). So the answer, whatever it is, moves nothing.
 */
export function bookAsNewAnswers(
  words: Pick<BookedOnWords, 'clientName' | 'site'>,
): Array<string> {
  const refusals: ReadonlyArray<KeptRefusal> = [
    ...PUT_BACK_REFUSALS,
    'BOOKED_WITH_MOVED',
  ]
  return [
    BOOK_AS_NEW_NO_MOVE,
    ...refusals.map((code) => putBackRefusalWords(code, words)),
  ]
}

/** Each amber line an answer can bring under the panel's buttons: every
 * failure's (`bookAsNewFailed`, by each code it words, and any other), and
 * the phone's storage not keeping the answer (`BOOK_AS_NEW_UNSURE`). */
export const BOOK_AS_NEW_ALERTS: ReadonlyArray<string> = [
  ...[
    'offline',
    'unreachable',
    'INVALID_EMAIL',
    'INVALID_PHONE',
    'INVALID_ABN',
    UNAUTHENTICATED,
    'MFA_ENROLMENT_REQUIRED',
    'NOT_FOUND',
    null,
  ].map(bookAsNewFailed),
  BOOK_AS_NEW_UNSURE,
]

/**
 * What its confirm asks: the question, what happens, and whether it can be
 * undone, as the guide words a ConfirmDialog. The jobs a tap moves: this
 * one, and any others still at the site booked on the client the same way,
 * however many, as the server's hand-over carries every one there it may
 * (rule 7): those booked with it (2c-I), the person's others of the same
 * caller (`siteMatesOf`), and a second phone's, which this one can't see,
 * as it can't see one the office has moved since. So always so, never a
 * count it can't promise.
 */
export function bookAsNewConfirm(
  words: Pick<BookedOnWords, 'clientName' | 'typedAs' | 'site'>,
): { title: string; body: string; confirm: string; cancel: string } {
  const name = words.clientName.trim() || 'the client'
  const typed = words.typedAs ?? 'the details typed'
  const site = words.site || 'the same address'
  return {
    title: 'Book this job as a new client?',
    body: `PestM8 makes a new client from what was typed — ${typed} — and moves this job off ${name} onto the new client, with any others still at ${site} that were booked on ${name} the same way. It can’t be undone from here.`,
    confirm: 'Book as a new client',
    cancel: `Keep it on ${name}`,
  }
}

/**
 * The panel's words once it went through: the job is on the client made
 * from what was typed, with any others the server carried with it, as the
 * confirm said (`bookAsNewConfirm`). They take the place of the move's
 * words, held unseen under them so the panel keeps its height
 * (`BookedOnPanel`), so they are shorter than the move's by how they are
 * made, never only by luck: what was typed is in both, and the rest here
 * is shorter than the move's why however short its client's name or
 * address. Never its address, which the move's why names once where it
 * names the client twice: "the same address", as the server carries only
 * those still there (rule 7).
 */
export function bookedAsNew(words: Pick<BookedOnWords, 'typedAs'>): {
  heading: string
  text: string
} {
  const typed = words.typedAs ?? 'the details typed'
  return {
    heading: 'Booked on a new client instead',
    text: `This job, and any booked the same way still at the same address, are on a new client: ${typed}.`,
  }
}

/**
 * The row "Book as a new client instead" holds on a flagged job's panel
 * (useOutbox.ts `useBookedOnSheet`, drawn by `BookedOnPanel`), decided as
 * the panel is first drawn: null where it is never offered.
 */
export type BookAsNewRow = {
  /** What it holds now: the button, greyed out (`aria-disabled`) while a
   * tap would do nothing, or a line in its place. */
  now: { kind: 'button'; greyed: boolean } | { kind: 'line'; text: string }
  /** The lines that may take the button's place with no tap here (the
   * first it drew, no signal, can't edit), held unseen under what it holds
   * now, so it keeps its height as the button and they take each other's
   * place. */
  reserve: ReadonlyArray<string>
  /** The tap's call is out. */
  pending: boolean
  /** Why the last tap didn't go through (`bookAsNewFailed`): under the
   * panel's buttons, and in its confirm; only while nothing has answered
   * since (no answer kept, Got it not pressed, the flag still there), and
   * cleared as it is asked again (`clear`). */
  failed: string | null
  /** The phone's storage didn't keep the server's answer in time
   * (`markPutBack`): `BOOK_AS_NEW_UNSURE` under the panel's buttons. */
  unsure: boolean
  /** Put back: the panel's words say so in place of the move's. */
  booked: { heading: string; text: string } | null
  /** What its confirm asks (`bookAsNewConfirm`). */
  confirm: { title: string; body: string; confirm: string; cancel: string }
  /** Forgets the last failure, as the confirm is opened again: a new ask
   * never opens on an old answer. */
  clear: () => void
  /** The tap, once confirmed: what it came to. `kept`: refused, or no move
   * known, its line in the button's place; `gone`: nothing to send by now
   * (put back in another tab, or no longer offered), or a failure with
   * nothing left to say, the flag answered for while the call was out
   * (`failed` null). */
  press: () => Promise<'booked' | 'kept' | 'failed' | 'gone'>
}
