import { callerLineOf, flagOf, notesToSend } from './outboxItem'
import { isReadable } from './outboxSet'
import type { LatchRow } from './latchSlots'
import type { BookedOnFlag, OutboxItem } from './outboxItem'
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
 * job's sheet), else `clientName` (a card).
 */
export type FlaggedJob = LatchRow & { clientId?: string; clientName?: string }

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
    return {
      localId: item.localId,
      clientId: flag.applied.clientId,
      clientName: item.display.clientName.trim(),
      series:
        item.kind === 'series' && item.result !== null ? item.result.id : null,
      why: whyWords(moved, item.display.clientName),
      typed: typedWords(moved),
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
  const typed = moved.typed?.property
  const site =
    typed !== undefined && 'newClient' in typed
      ? typed.newClient
      : typed !== undefined
        ? typed.newProperty
        : moved.display
  const address = [site.addressLine.trim(), site.suburb.trim()]
    .filter((part) => part !== '')
    .join(', ')
  return `${address || 'The address'} was already ${name}’s, so this job was booked on ${name}, not on a new client.`
}

/** "What was typed: Jane Nguyen, 0499 888 777.": the new client's name,
 * mobile and email as typed. */
function typedWords(moved: OutboxItem): string | null {
  const typed = moved.typed?.property
  if (typed === undefined || !('newClient' in typed)) return null
  const client = typed.newClient
  const parts = [client.clientName, client.phone ?? '', client.email ?? '']
    .map((part) => part.trim())
    .filter((part) => part !== '')
  return parts.length > 0 ? `What was typed: ${parts.join(', ')}.` : null
}
