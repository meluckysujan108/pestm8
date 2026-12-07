import { nameKey, siteKey } from '../../../convex/lib/contactKeys'
import { detailsLocked } from '../../../convex/lib/jobStatus'
import { convexCode } from '#/components/forms/describeError'
import { UNAUTHENTICATED, isUnauthenticatedError } from '#/lib/signInSettling'
import { bookedAt, putBackWithChain } from './bookedOn'
import { PUT_BACK_REFUSALS, chainOf, flagOf } from './outboxItem'
import { isReadable } from './outboxSet'
import type { NewClientArgs } from '#/components/clients/NewClientFields'
import type { FlaggedJob } from './bookedOn'
import type { KeptRefusal, OutboxItem, PutBackRefusal } from './outboxItem'

/**
 * "Book as a new client instead" (2c-J J4): on a job's "Booked on
 * {client}" panel, the way to put back the server's automatic move of a
 * booking onto a client the business already had, by making the client
 * that was typed and booking the job on them (`jobs.update` with
 * `newClient` alone; convex/jobs.ts `bookAsNewClient` is the contract).
 *
 * Whether the panel offers it (`bookAsNewGate`), what it sends
 * (`typedClientOf`) and what the server's answer comes to
 * (`bookAsNewAnswer`): pure, no React, so a test reads them as the panel
 * does. The hook is useOutbox.ts's `useBookedOnSheet`; the words
 * bookedOn.ts's; the drawing schedule/BookedOn.tsx's.
 */

/**
 * Whether the button is offered, or why not:
 * - `offer`: it is.
 * - `chain-waiting`: a booking made with it (2c-I) is still on the phone,
 *   not sent, or another of the person's for the same caller, booked on its
 *   own, that is moved there, or may be (`callerMatesOf`). The server only
 *   knows what has been sent, so a tap now would leave that one to follow
 *   the client as it stands (J1's rule 11), the caller on two clients.
 * - `series`: it, or one of its chain, is a Recurring Job, which a move
 *   is put back from only by the office (JOB_IN_SERIES); or one of its
 *   chain is of a kind this build doesn't know (a newer build's); or a
 *   Recurring Job of the same caller's, booked on its own, is moved there
 *   too (`callerMatesOf`), which the server counts at the site
 *   (JOB_HAS_FOLLOW_UPS) and never hands over.
 * - `own-site-chain`: moved onto the client's own site, with others booked
 *   there with it, or others of the same caller moved there on their own,
 *   or still to be sent (`callerMatesOf`), none of which made the site: the
 *   server would refuse to leave the caller on two clients
 *   (JOB_HAS_FOLLOW_UPS), so it is never offered. One of those having made
 *   the site (a new site of theirs, `newProperty`), the server hands the
 *   site over with them all, so it is. Nor where one of those was put back
 *   on its own already: the server keeps that on the site
 *   (`PUT_BACK_FROM_SITE`) and refuses the rest.
 * - `no-typed`: no new client was typed (a New site for a client chosen),
 *   so there is nobody to make.
 * - `refused`: the server refused it for the chain (`putBackRefused`), or
 *   the live sheet shows why it would (`locked`: `liveLockOf`,
 *   `liveLockFor`).
 * - `done`: put back already, here or in another tab; the flag gone.
 * - `not-editable`: the person can't change this job (the sheet's
 *   `canEdit`).
 * - `no-signal`: no line to PestM8 (the copy kept on the phone included).
 */
export type BookAsNewGate =
  | 'offer'
  | 'chain-waiting'
  | 'series'
  | 'own-site-chain'
  | 'no-typed'
  | 'refused'
  | 'done'
  | 'not-editable'
  | 'no-signal'

/** The gates with a row on the panel, decided as it is first drawn: the
 * button, or a line in its place. Never one it could never be offered on. */
export const ROW_GATES: ReadonlySet<BookAsNewGate> = new Set([
  'offer',
  'chain-waiting',
  'no-signal',
  'refused',
])

/** The panel's booking's chain, as the gate reads it. */
export type BookAsNewState = {
  gate: BookAsNewGate
  /** The refusal kept on the chain, the booking's own first. */
  refused: KeptRefusal | null
  /** Why the server would refuse it, as the live sheet shows the job
   * (`liveLockFor`, `liveLockOf`), where no refusal is kept: never kept
   * itself. */
  locked: LiveLock | null
  /** Put back already: on it, or on the booking it was made on. */
  putBack: boolean
  /** The server knows no move on its job (`noMove`). */
  noMove: boolean
  /** How many of the chain, and of the person's other bookings of the same
   * caller there (`callerMatesOf`), aren't sent yet; how many the chain
   * holds; and how many of those others there are. */
  waiting: number
  total: number
  mates: number
  /** How many of those not sent yet are those others, booked on their own
   * rather than with it (2c-I), for the words (bookedOn.ts
   * `bookAsNewWaiting`). */
  matesWaiting: number
}

/**
 * The gate of the flagged booking `localId` (the one the panel speaks of:
 * `BookedOnWords.localId`), over `items`, the person's own for the
 * business (useOutbox.ts `useOutboxItems`, those sent before this page load
 * included, and those saved by a newer build: `foreign`), asked again on
 * every change to them. A newer build's count only by what every build
 * keeps (`state`, `kind`) and the booking each was made on (`dependsOn`,
 * as outboxItem.ts `keptForOthers` reads it): one of the chain not sent
 * holds the button back, one of a kind unknown here is never offered on;
 * nothing else of theirs is read, and the client sent is only ever this
 * build's (`rootOf`, `typedClientOf`). `canEdit`: the live sheet's,
 * undefined on the copy kept on the phone, which doesn't know. `online`:
 * the line is up and the sheet is the live one. `locked`: why the server
 * would refuse it, as the live sheet shows the job (`liveLockFor`,
 * `liveLockOf`); none on the copy kept on the phone.
 *
 * In this order, so a reason that lasts outranks one that passes: what the
 * chain is (a Recurring Job, nobody typed, her own site shared), then what
 * the server said (a refusal kept) or would (the job as the sheet shows
 * it), then who is asking, then what is still to come (a booking not sent,
 * the signal).
 */
export function bookAsNewOf(
  localId: string,
  items: ReadonlyArray<OutboxItem>,
  now: number,
  {
    canEdit,
    online,
    locked = null,
  }: {
    canEdit: boolean | undefined
    online: boolean
    locked?: LiveLock | null
  },
): BookAsNewState {
  const readable = items.filter(isReadable)
  const item = readable.find((each) => each.localId === localId)
  // The chain as the phone holds it, a newer build's included; what it
  // says read from this build's own alone.
  const chain = item === undefined ? [] : chainOf(item, items)
  const own = chain.filter(isReadable)
  const root = item === undefined ? undefined : rootOf(item, readable)
  // The person's other bookings of the same caller there, in any state,
  // as the server's rule 7 will read the site once they are sent; those
  // whose job the server knows no move on aside (`noMove`).
  const others =
    item === undefined
      ? []
      : callerMatesOf(item, readable).filter((each) => each.noMove !== true)
  // Those sent, as the server reads the site now.
  const sent = others.filter((each) => each.state === 'sent')
  const refused =
    item?.putBackRefused ??
    own.find((each) => each.putBackRefused !== undefined)?.putBackRefused ??
    null
  const matesWaiting = others.filter((each) => each.state !== 'sent').length
  const state = {
    refused,
    locked: refused === null ? locked : null,
    putBack: own.some((each) => each.putBack === true),
    noMove: item?.noMove === true,
    waiting:
      chain.filter((each) => each.state !== 'sent').length + matesWaiting,
    total: chain.length,
    mates: others.length,
    matesWaiting,
  }
  const gate = ((): BookAsNewGate => {
    if (item === undefined) return 'done'
    if (item.kind !== 'job') return 'series'
    if (state.putBack || flagOf(item, readable, now) === null) return 'done'
    if (chain.some((each) => each.kind !== 'job')) return 'series'
    if (root === undefined || typedClientOf(root) === null) return 'no-typed'
    if (others.some((each) => each.kind !== 'job')) return 'series'
    if (others.some((each) => each.putBack === true)) return 'own-site-chain'
    // Its chain at her own site, those of it the server knows no move on
    // aside, as `followUpsAt` counts only moves (a newer build's counted,
    // which can't be read).
    const moves = chain.filter(
      (each) => !(isReadable(each) && each.noMove === true),
    )
    if (
      'propertyId' in root.booking.property &&
      moves.length + others.length > 1 &&
      !madeTheSite(sent, readable)
    ) {
      return 'own-site-chain'
    }
    if (refused !== null || state.locked !== null) return 'refused'
    if (canEdit === false) return 'not-editable'
    if (state.waiting > 0) return 'chain-waiting'
    if (!online) return 'no-signal'
    return 'offer'
  })()
  return { gate, ...state }
}

/** The refusals the live sheet can show before any tap (`liveLockFor`,
 * `liveLockOf`), in the order the server asks: the server's codes, but
 * `JOB_MOVED_SITE` (its `JOB_MOVED`, the job still the client's at another
 * of their sites) and `BOOKED_WITH_REPORT` (its `JOB_HAS_FOLLOW_UPS`, for a
 * report on another job booked with it there), which say more than the
 * server's code. */
export const LIVE_LOCKS = [
  'JOB_MOVED',
  'JOB_MOVED_SITE',
  'JOB_IN_SERIES',
  'JOB_INVOICED',
  'JOB_PAID',
  'JOB_HAS_REPORT',
  'BOOKED_WITH_REPORT',
] as const

export type LiveLock = (typeof LIVE_LOCKS)[number]

/**
 * Why the server would refuse "Book as a new client instead" for the job as
 * the live sheet shows it, in the order it asks (convex/jobs.ts
 * `bookAsNewClient`): a Recurring Job's visit, or a one-off made one since
 * (`JOB_IN_SERIES`, as its `inASeries`); invoiced or paid
 * (`detailsLocked`: `JOB_INVOICED`, `JOB_PAID`); a report on it, a draft
 * included (`JOB_HAS_REPORT`), among `reports`, the job's site's as its
 * Report & photos card lists them (`reports.listByProperty`; undefined
 * while the sheet still asks). Null for none of those. Only what the sheet
 * can see: a report binned, or past the site's newest twenty, still counts
 * on the server, and is answered after a tap.
 */
export function liveLockOf(
  job: {
    _id: string
    status: string
    recurrenceId?: string
    occurrenceAt?: number
  },
  reports?: ReadonlyArray<{ jobId?: string }>,
): LiveLock | null {
  if (job.recurrenceId !== undefined || job.occurrenceAt !== undefined) {
    return 'JOB_IN_SERIES'
  }
  if (detailsLocked(job.status)) {
    return job.status === 'paid' ? 'JOB_PAID' : 'JOB_INVOICED'
  }
  if (reports?.some((report) => report.jobId === job._id) === true) {
    return 'JOB_HAS_REPORT'
  }
  return null
}

/**
 * Why the server would refuse a tap on `localId`'s panel, as the live sheet
 * shows its job (`job`: its client, by id and name, and its site, by id and
 * address), in the order it asks (convex/jobs.ts `bookAsNewClient`):
 *
 * - The job on a client other than the one the move put it on
 *   (`movedOnto`): `JOB_MOVED`, the office having moved it since, or merged
 *   that client into another; but where a tap whose answer this phone never
 *   kept leaves it (bookedOn.ts `putBackWithChain`: on a client with the
 *   name typed at the address typed, alone in its chain or still at the
 *   site the chain was booked at; `movedOffFlags` tells them apart the same
 *   way), a tap is answered as done before anything else is asked, so
 *   nothing. One of a chain on such a client at another site is the
 *   office's (no tap moves one of a chain off the site alone while the
 *   rest are there), whose tap the server would refuse (`JOB_MOVED`), the
 *   rest of the chain with it.
 * - Still the client's, at another site than the one its booking went to
 *   (`bookedAt`, where the phone knows it): `JOB_MOVED_SITE`, the server's
 *   `JOB_MOVED`, the office having moved it to another of their sites.
 * - What the sheet shows of the job itself (`locked`: `liveLockOf`).
 * - A report among the site's (`reports`, as its Report & photos card lists
 *   them; undefined while the sheet still asks) on another job of its chain
 *   or of the same caller's moved there too (`movesBeside`): the server
 *   won't hand over a site with a report on it, and won't leave the caller
 *   on two clients, so refuses (`JOB_HAS_FOLLOW_UPS`): `BOOKED_WITH_REPORT`.
 *
 * Only what the sheet can see: a site the phone doesn't know (a new site of
 * theirs no booking made on it asked for), or a report it doesn't list, is
 * answered after a tap.
 */
export function liveLockFor(
  localId: string,
  items: ReadonlyArray<OutboxItem>,
  movedOnto: string,
  job: Pick<FlaggedJob, 'clientId' | 'clientName' | 'propertyId' | 'site'>,
  locked: LiveLock | null,
  reports?: ReadonlyArray<{ jobId?: string }>,
): LiveLock | null {
  if (job.clientId === undefined) return locked
  const readable = items.filter(isReadable)
  const item = readable.find((each) => each.localId === localId)
  if (job.clientId !== movedOnto) {
    return item !== undefined && putBackWithChain(item, items, job)
      ? null
      : 'JOB_MOVED'
  }
  const root = item === undefined ? undefined : rootOf(item, readable)
  if (item === undefined || root === undefined) return locked
  const at = bookedAt(item, root)
  if (
    at !== undefined &&
    job.propertyId !== undefined &&
    job.propertyId !== at
  ) {
    return 'JOB_MOVED_SITE'
  }
  if (locked !== null) return locked
  const beside = new Set(movesBeside(item, readable))
  return reports?.some(
    (report) => report.jobId !== undefined && beside.has(report.jobId),
  ) === true
    ? 'BOOKED_WITH_REPORT'
    : null
}

/**
 * The jobs of the person's other bookings moved there with `item`'s, as the
 * server's rule 7 reads the site: the rest of its chain, and the same
 * caller's booked on their own and moved there (`callerMatesOf`), sent, by
 * their jobs' ids (`result.id`), those the server knows no move on aside
 * (`noMove`), as `followUpsAt` counts only moves. One-offs alone: a
 * Recurring Job among them is never offered on anyway.
 */
function movesBeside(
  item: OutboxItem,
  readable: ReadonlyArray<OutboxItem>,
): Array<string> {
  return [...chainOf(item, readable), ...callerMatesOf(item, readable)]
    .filter(
      (each) =>
        each.localId !== item.localId &&
        each.kind === 'job' &&
        each.state === 'sent' &&
        each.noMove !== true,
    )
    .flatMap((each) => (each.result === null ? [] : [each.result.id]))
}

/** Whether one of `mates` was moved onto a new site of the client's, which
 * it made (`newProperty`): the server's hand-over needs one that did
 * (convex/jobs.ts `siteToHandOver`, `madeSite`). */
function madeTheSite(
  mates: ReadonlyArray<OutboxItem>,
  readable: ReadonlyArray<OutboxItem>,
): boolean {
  return mates.some((mate) => {
    const first = rootOf(mate, readable)
    return first !== undefined && 'newProperty' in first.booking.property
  })
}

/** The booking a chain was made on (2c-I): `item`'s, or itself. */
function rootOf(
  item: OutboxItem,
  items: ReadonlyArray<OutboxItem>,
): OutboxItem | undefined {
  return item.dependsOn === undefined
    ? item
    : items.find((each) => each.localId === item.dependsOn)
}

/**
 * The person's other bookings, sent, that a tap on `localId`'s panel moves
 * besides its own chain: the same caller booked again on their own (two
 * New Job taps rather than the "Not sent yet" row), and any made on that
 * one (2c-I), that the server's rule moved onto the same client at the same
 * address (`callerMatesOf`). The server's hand-over carries every one-off
 * moved onto that client at the site (convex/jobs.ts `siteToHandOver`, the
 * plan's rule 7), and refuses while one is there and the site isn't handed
 * over (JOB_HAS_FOLLOW_UPS), so a tap that goes through takes those still
 * there with it: its answer marks them put back too (`markPutBack`'s
 * `with`). Left flagged, their cards would keep "Booked on {client}" for
 * their seven days, as the client made has the name typed, which the rule
 * moved on only because it was theirs, and their sheets, on the client
 * made, have no panel to clear it from.
 *
 * One-offs alone, as the hand-over carries no Recurring Job; never one put
 * back already, nor one whose job the server knows no move on (`noMove`).
 */
export function siteMatesOf(
  localId: string,
  items: ReadonlyArray<OutboxItem>,
): Array<OutboxItem> {
  const readable = items.filter(isReadable)
  const item = readable.find((each) => each.localId === localId)
  if (item === undefined) return []
  return callerMatesOf(item, readable).filter(
    (other) =>
      other.kind === 'job' &&
      other.state === 'sent' &&
      other.result !== null &&
      other.putBack !== true &&
      other.noMove !== true &&
      // Made on one put back: put back with it.
      rootOf(other, readable)?.putBack !== true,
  )
}

/**
 * The person's other bookings of the same caller as `item`'s chain, outside
 * it, in any state, each with those made on it (2c-I), as the server's
 * rule 7 reads a site once they are sent: those whose chain's first booking
 * the rule moved onto the same client at the same address typed
 * (`movedTo`, by `siteKey`, as the server compares a site with what was
 * typed); and those not sent yet, not moved yet, typed as a new client of
 * the same name at that address (`nameKey`, as the rule matches a name),
 * which the rule may yet move there. One put back already included (its
 * own, or the one it was made on): the server keeps that on the site. This
 * build's own alone (`readable`): nothing of a new client is read from a
 * newer build's.
 */
function callerMatesOf(
  item: OutboxItem,
  readable: ReadonlyArray<OutboxItem>,
): Array<OutboxItem> {
  const root = rootOf(item, readable)
  const at = root === undefined ? null : movedTo(root)
  const typed = root === undefined ? null : typedNewClient(root)
  if (at === null || typed === null) return []
  const name = nameKey(typed.clientName)
  const chain = new Set(chainOf(item, readable).map((each) => each.localId))
  return readable.filter((other) => {
    if (
      chain.has(other.localId) ||
      other.userId !== item.userId ||
      other.businessId !== item.businessId
    ) {
      return false
    }
    const first = rootOf(other, readable)
    if (first === undefined) return false
    const there = movedTo(first)
    if (there !== null) {
      return there.clientId === at.clientId && there.site === at.site
    }
    // Not moved yet: typed as a new client of that name at that address,
    // not sent, so the rule may yet move it there.
    const property = first.booking.property
    return (
      first.applied === undefined &&
      first.state !== 'sent' &&
      'newClient' in property &&
      name !== '' &&
      nameKey(property.newClient.clientName) === name &&
      siteKey(property.newClient) === at.site
    )
  })
}

/** Where the rule moved a chain's first booking: the client, and the
 * address typed (`siteKey`). Null where nothing of a new client was typed,
 * or nothing was moved. */
function movedTo(root: OutboxItem): { clientId: string; site: string } | null {
  const typed = typedNewClient(root)
  if (root.applied === undefined || typed === null) return null
  return { clientId: root.applied.clientId, site: siteKey(typed) }
}

/** The new client typed on a chain's first booking before the rule moved
 * it (`typed`), or null where none was. */
function typedNewClient(root: OutboxItem): NewClientArgs | null {
  const typed = root.typed?.property
  return typed !== undefined && 'newClient' in typed ? typed.newClient : null
}

/**
 * The new client a tap makes: what was typed on the booking the chain was
 * made on, as it was typed (`typed.property.newClient`), when the server's
 * rule moved it (`applied`). Each field left out that was left out, never
 * sent as undefined. Null where nothing of a new client was typed.
 */
export function typedClientOf(root: OutboxItem): NewClientArgs | null {
  if (root.applied === undefined) return null
  const typed = root.typed?.property
  if (typed === undefined || !('newClient' in typed)) return null
  // Read as stored, where an older build may have kept a key as undefined.
  const stored: Record<string, unknown> = typed.newClient
  return Object.fromEntries(
    Object.entries(stored).filter(([, value]) => value !== undefined),
  ) as NewClientArgs
}

/** The new client a tap on `localId`'s panel makes (`typedClientOf` of its
 * chain's first booking), or null: only ever read from this build's own. */
export function bookAsNewClientOf(
  localId: string,
  items: ReadonlyArray<OutboxItem>,
): NewClientArgs | null {
  const readable = items.filter(isReadable)
  const item = readable.find((each) => each.localId === localId)
  const root = item === undefined ? undefined : rootOf(item, readable)
  return root === undefined ? null : typedClientOf(root)
}

/**
 * What a tap came to, by the server's answer (`error`: null for none):
 * - `put-back`: done, now or by an earlier tap whose answer was lost
 *   (answered as done): every booking of the chain is marked `putBack`.
 * - `no-move`: NOT_ALLOWED, the server knows no move on this job: its flag
 *   goes, it alone (`noMove`).
 * - `refused`: one of PUT_BACK_REFUSALS, which stands for the chain
 *   (`putBackRefused`).
 * - `failed`: anything else (no signal, a client the server won't make
 *   from what was typed, signed out, the job deleted): nothing is kept,
 *   and the button stays. `code`: the server's (signed out as
 *   `UNAUTHENTICATED`, "Unauthenticated", whose data may be lost), or
 *   `offline` for the phone's own fail-fast, for the words.
 *
 * Read from the server's own answer alone (`convexCode`), never a message.
 */
export type BookAsNewAnswer =
  | { kind: 'put-back' }
  | { kind: 'no-move' }
  | { kind: 'refused'; code: PutBackRefusal }
  | { kind: 'failed'; code: string | null }

export function bookAsNewAnswer(error: unknown): BookAsNewAnswer {
  if (error === null) return { kind: 'put-back' }
  // Signed out, as `requireAuthUser` and Better Auth say it
  // ("Unauthenticated"), its data lost on the way included.
  if (isUnauthenticatedError(error)) {
    return { kind: 'failed', code: UNAUTHENTICATED }
  }
  const code = convexCode(error)
  if (code === 'NOT_ALLOWED') return { kind: 'no-move' }
  const refusals: ReadonlyArray<string> = PUT_BACK_REFUSALS
  if (code !== null && refusals.includes(code)) {
    return { kind: 'refused', code: code as PutBackRefusal }
  }
  if (code === null && error instanceof Error && error.message === 'offline') {
    return { kind: 'failed', code: 'offline' }
  }
  return { kind: 'failed', code }
}
