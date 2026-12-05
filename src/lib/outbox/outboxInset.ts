import { formatJobDate, formatTime } from '#/lib/format'
import { dayKeyOf } from '../../../convex/lib/dates'
import { describeInterval } from '../../../convex/lib/recurrence'
import { LEFT_ON_PHONE } from './book'
import {
  MAY_HAVE_GONE_AFTER_MS,
  MAY_HAVE_GONE_FINDS,
  PAUSED_HOLD_MS,
  isReadable,
  sessionEndUnanswered,
} from './outboxSet'
import { goesOnlyAfterALook, preSendProblem } from './outboxRules'
import type { Id } from '../../../convex/_generated/dataModel'
import type { CheckRefusal, OutboxItem } from './outboxItem'
import type { HeldReason } from './sender'

/**
 * What a booking's sheet says of it, under who to call, in the kept copy's
 * line's place (plan part 2c §9.5): where it is, and why it hasn't gone, in
 * the words the person needs to know whether to book it again (never). One
 * that needs a look says why in a `FormAlert` instead (`outboxProblemCopy`).
 */

export type InsetFacts = {
  item: OutboxItem
  /** The line is live (`keeper.lineLive`). */
  lineLive: boolean
  /** Why it can't go now, if it can't (`Sender.heldReason`). */
  held: HeldReason | null
  /** This tab has its call out (`Sender.sendingHere`). */
  sendingHere: boolean
  /** Another tab or window had its lock (`Sender.sendingElsewhere`). */
  sendingElsewhere: boolean
  /** The phone's storage didn't answer the last send's mark. */
  storageTrouble: boolean
  timezone: string
  todayKey: string
  /** An Edit of it is open in this tab (`OutboxModel.editingHere`). */
  editingHere?: boolean
  /** The client of the booking it is made on (2c-I), for `held` `parent`
   * and `sibling`. */
  parentClient?: string | null
  /** When this looked, and this tab (`OutboxModel.tab`): for an Edit open
   * in another tab. */
  now?: number
  tab?: string
  /** A client's number, where the phone's client list holds them: what
   * tells clients the server found by one name apart (`candidateNames`). */
  clientNumberOf?: ClientNumberOf
}

/** Saved by a build newer than this one, which can't read it (G7). */
export const NEWER_BUILD_WORDS =
  'Saved by a newer PestM8. It goes once this phone has the newer PestM8.'

/** The same, sent with no answer heard: why Discard can't be pressed. */
export const NEWER_BUILD_SENT_WORDS =
  'Saved by a newer PestM8 and sent, so it may already be booked. Don’t book it again: it can be changed once this phone has the newer PestM8.'

/** An Edit of it is open in another tab or window. */
export const EDITED_ELSEWHERE_WORDS =
  'Not sent yet — it’s being changed in another PestM8 tab or window.'

/**
 * Waiting, but the phone stops it before it goes (`goesOnlyAfterALook`):
 * why, by `preSendProblem`'s reason, and what to do. Send is offered once
 * PestM8 could send it, when the sender says it needs a look, which it says
 * only once every gate lets it (sender.ts `stepItem`): so Send waits on
 * what holds it now (`held`), named here, never on signal it may have.
 * Edit, then Book, is the look as well, and the sheet has Edit now (one
 * made on a client or site another booking makes too: it opens on that
 * one, 2c-I's D-I4).
 */
export function needsALookWords(facts: InsetFacts, now: number): string {
  const { item, timezone, todayKey } = facts
  if (preSendProblem(item, now) === 'FIRST_VISIT_PAST') {
    const first = item.booking.scheduledAt
    return `Not sent yet — its first visit, ${formatJobDate(dayKeyOf(first, timezone), todayKey)} at ${formatTime(first, timezone)}, went by before it was sent. Edit it to change the start date.`
  }
  // STALE: its session ended, or it has waited STALE_AFTER_MS (three days).
  const why = sessionEndUnanswered(item)
    ? 'Not sent yet — you’ve signed in again since it was saved, so it won’t go by itself.'
    : 'Not sent yet — it’s waited more than three days, so it won’t go by itself.'
  const or = 'or edit it'
  const at = (time: number) => when(time, timezone, todayKey)
  switch (facts.held) {
    case 'parent':
      return `${why} Send it once the first booking for ${facts.parentClient ?? 'its client'} is sent, ${or}.`
    case 'sibling':
      return `${why} Send it once ${otherBooked(facts)}, ${or}.`
    case 'switched':
    case 'switched-hold':
      return `${why} Send it when you’re back in your own account, ${or}.`
    case 'two-step':
      return `${why} Send it once two-step sign-in is set up, ${or}.`
    case 'other-person':
      return `${why} Send it once nobody else is signed in to PestM8 in another tab, ${or}.`
    case 'retry':
      return `${why} PestM8 couldn’t take it just now. Send it after ${at(item.retryAt ?? now)}, ${or}.`
    case 'hold': {
      const paused = pausedUntil(item)
      return paused !== null
        ? `${why} PestM8 has paused sending from phones until ${at(paused)}. Send it then, ${or}.`
        : `${why} Send it once PestM8 has checked your sign-in, ${or}.`
    }
    case 'access':
      return `${why} Send it once PestM8 has checked your sign-in, ${or}.`
    case 'line':
      return `${why} Send it when you have signal, ${or}.`
    default:
      // Nothing named holds it: with the line live, the sender says it needs
      // a look at its next step (OUTBOX_TICK_MS at most).
      return facts.lineLive
        ? `${why} Send it in a moment, ${or}.`
        : `${why} Send it when you have signal, ${or}.`
  }
}

/**
 * What one waiting beside another made on the same booking waits for
 * (`held` is `sibling`): that one went and isn't answered, so its own sheet
 * says it may already be booked. Both are for the client of the booking
 * they are made on.
 */
function otherBooked(facts: InsetFacts): string {
  return `PestM8 knows whether the other booking for ${facts.parentClient ?? 'its client'} was booked`
}

/** A hold this long can only be the server's pause (PAUSED_HOLD_MS): every
 * other hold is five minutes at most. */
const PAUSE_LIKE_MS = PAUSED_HOLD_MS - 5 * 60_000

/** Until when PestM8 has paused sending from phones, where its hold
 * (`holdUntil`) is that pause; null for a shorter one (a sign-in check). */
function pausedUntil(item: OutboxItem): number | null {
  const until = item.holdUntil ?? 0
  const from = item.lastAttemptAt ?? item.updatedAt
  return until - from >= PAUSE_LIKE_MS ? until : null
}

/** "9:42am", or "Mon 20 Oct at 9:42am" on another day. */
function when(at: number, timezone: string, todayKey: string): string {
  const day = dayKeyOf(at, timezone)
  const time = formatTime(at, timezone)
  return day === todayKey ? time : `${formatJobDate(day, todayKey)} at ${time}`
}

/** "Saved on this phone at 9:42am.", under every line. */
export function savedLine(
  item: Pick<OutboxItem, 'createdAt'>,
  timezone: string,
  todayKey: string,
): string {
  const day = dayKeyOf(item.createdAt, timezone)
  const at = when(item.createdAt, timezone, todayKey)
  return day === todayKey
    ? `Saved on this phone at ${at}.`
    : `Saved on this phone on ${at}.`
}

/**
 * The inset's words, or `problem` with the code a `FormAlert` words for a
 * booking that needs a look.
 */
export function outboxInset(
  facts: InsetFacts,
): { words: string } | { problem: string } {
  const { item, timezone, todayKey } = facts
  const words = (text: string) => ({ words: text })
  // Nothing of it but its envelope can be read: whatever its state, save
  // that one sent says why its Discard is locked.
  if (!isReadable(item)) {
    return words(
      item.state === 'sending' ? NEWER_BUILD_SENT_WORDS : NEWER_BUILD_WORDS,
    )
  }
  switch (item.state) {
    case 'needsLook':
      return { problem: item.problem?.code ?? 'default' }
    case 'sent':
      return words('Sent — PestM8 has booked it.')
    case 'sending':
      if (facts.sendingHere) {
        return words(
          facts.lineLive
            ? 'Sending now.'
            : 'Sent as the signal went. It goes again when PestM8 is open with signal, and can be changed once PestM8 answers.',
        )
      }
      if (facts.sendingElsewhere) {
        return words(
          'It’s being sent from another PestM8 tab or window. It can be changed once PestM8 answers there.',
        )
      }
      return words(
        'It was sent and PestM8 hasn’t answered yet, so it may already be booked. Don’t book it again: it can be changed once PestM8 answers.',
      )
    case 'waiting':
      break
  }
  if (facts.storageTrouble) {
    return words(
      'This phone’s storage isn’t answering. Reload PestM8 to send it.',
    )
  }
  if (facts.editingHere) {
    return words('Not sent yet — it goes once the change is booked.')
  }
  const now = facts.now ?? Date.now()
  if (editedElsewhere(item, now, facts.tab)) {
    return words(EDITED_ELSEWHERE_WORDS)
  }
  // Waited three days, its session ended, or a Recurring Job's first visit
  // gone by: the phone stops it before it goes, whatever the signal, and
  // the sender says so only once it could send it (`goesOnlyAfterALook`).
  // With the line down, or a hold, that is not yet, so this says why, what
  // to do, and what Send waits on, rather than that it goes once that
  // lets it. An Edit's Book counts as the look.
  if (goesOnlyAfterALook(item, now)) {
    return words(needsALookWords(facts, now))
  }
  switch (facts.held) {
    case 'newer-build':
      return words(NEWER_BUILD_WORDS)
    case 'parent':
      return words(
        `Not sent yet — it goes after the first booking for ${facts.parentClient ?? 'its client'}.`,
      )
    case 'sibling':
      return words(`Not sent yet — it goes once ${otherBooked(facts)}.`)
    case 'switched':
    case 'switched-hold':
      return words(
        'Not sent yet — it goes when you’re back in your own account.',
      )
    case 'two-step':
      return words('Not sent yet — it goes once two-step sign-in is set up.')
    case 'other-person':
      return words(
        'Not sent yet — someone else is signed in to PestM8 in another tab.',
      )
    case 'retry':
      return words(
        `Not sent yet — PestM8 couldn’t take it just now. It tries again at ${when(item.retryAt ?? Date.now(), timezone, todayKey)}.`,
      )
    case 'hold': {
      const paused = pausedUntil(item)
      return words(
        paused !== null
          ? `Not sent yet — PestM8 has paused sending from phones. It tries again at ${when(paused, timezone, todayKey)}.`
          : 'Not sent yet — it goes once PestM8 has checked your sign-in.',
      )
    }
    case 'access':
      return words(
        'Not sent yet — it goes once PestM8 has checked your sign-in.',
      )
    case 'line':
      return words(
        'Not sent yet — it’s on this phone and goes when PestM8 is open with signal.',
      )
    default:
      return words(
        facts.lineLive
          ? 'Not sent yet — it goes in a moment.'
          : 'Not sent yet — it’s on this phone and goes when PestM8 is open with signal.',
      )
  }
}

/**
 * The words for why a booking needs a look, by its code, beside the
 * server's own refusals (New Job's `BOOKING_ERROR_COPY`), which a sheet
 * adds them to: the ones only the phone says (it waited too long, its
 * first visit went by, it couldn't be taken off the phone after it went
 * straight or was discarded), its site gone, and a server that wouldn't
 * take it.
 */
export function outboxProblemCopy(
  item: OutboxItem,
  timezone: string,
  todayKey: string,
  numberOf?: ClientNumberOf,
): Record<string, string> {
  const saved = formatJobDate(dayKeyOf(item.createdAt, timezone), todayKey)
  const first = item.booking.scheduledAt
  const siteGone =
    'Could not book this job: its client or site has been deleted. Edit it to choose another.'
  return {
    STALE: `Saved on this phone on ${saved} and not sent. Send it now, or discard it.`,
    FIRST_VISIT_PAST: `Could not book this job: its first visit, ${formatJobDate(dayKeyOf(first, timezone), todayKey)} at ${formatTime(first, timezone)}, went by before it was sent. Change the start date to book it.`,
    NOT_FOUND: siteGone,
    MISSING_PROPERTY: siteGone,
    SERVER: 'PestM8 couldn’t book this job. Try again, or edit it.',
    [LEFT_ON_PHONE]:
      'Could not take this booking off this phone, and it may already be booked. Check the schedule before you send it, or discard it.',
    // The server's backstop (the matching plan's M6), for a booking sent
    // with what New Job's checks found (2c-J): what it named, and its fixes
    // (`checkRefusalWords`, `outboxFooter`). One whose details can't be read
    // says its code alone, and Edit is how it goes again: New Job's "book it
    // again" would be wrong here.
    MATCHED_CLIENT:
      checkRefusalWords(item, timezone, todayKey, numberOf) ??
      'Could not book this job: the caller may already be a client. Nothing was booked — check the client, then edit it to book it, or discard it.',
    SITE_BOOKED:
      checkRefusalWords(item, timezone, todayKey, numberOf) ??
      'Could not book this job: work is already booked at that site near that date. Nothing was booked — check the schedule, then edit it to book it, or discard it.',
    SITE_REPEATS:
      checkRefusalWords(item, timezone, todayKey, numberOf) ??
      'Could not book this job: a Recurring Job already runs at that site. Nothing was booked — check the schedule, then edit it to book it, or discard it.',
    // Anything else the server refused: New Job's "Check your signal and try
    // again" offers what this sheet doesn't (Try again is for SERVER alone).
    default:
      'Could not book this job. Nothing was booked — edit it to book it, or discard it.',
  }
}

// ── A refusal of its checks (2c-J) ───────────────────────────────────────

/** "A", "A and B", "A, B and C"; with `or`, "A, B or C". */
function listed(parts: ReadonlyArray<string>, word = 'and'): string {
  if (parts.length <= 1) return parts.join('')
  return `${parts.slice(0, -1).join(', ')} ${word} ${parts[parts.length - 1]}`
}

/** The refusal of its checks the booking needs a look for, if one whose
 * details were read is (outboxItem.ts `problem.refusal`). */
export function checkRefusalOf(item: OutboxItem): CheckRefusal | null {
  if (!isReadable(item) || item.state !== 'needsLook') return null
  const refusal = item.problem?.refusal
  return refusal !== undefined && refusal.code === item.problem?.code
    ? refusal
    : null
}

type Candidate = Extract<
  CheckRefusal,
  { code: 'MATCHED_CLIENT' }
>['candidates'][number]

/** A client's number, where the phone's client list holds them
 * (`InsetFacts.clientNumberOf`). */
export type ClientNumberOf = (clientId: string) => number | undefined

/** What the server found a client by, in words that tell two apart:
 * "same mobile and email". Null where it found them by none of these. */
function foundBy(candidate: Candidate): string | null {
  const words = (['site', 'mobile', 'email', 'landline'] as const).flatMap(
    (e) =>
      candidate.evidence.includes(e) ? [e === 'site' ? 'address' : e] : [],
  )
  return words.length > 0 ? `same ${listed(words)}` : null
}

/** Said of a client saved with a blank name (the server takes one as sent,
 * and finds them by mobile, email or site), as the client import says it. */
const NO_NAME = 'a client with no name'

/** A client's name as the sheet says it: theirs, or with none, their
 * number where the phone's list holds it ("client #2041"), else
 * `NO_NAME`, so no sentence or button names nobody. */
function nameOf(candidate: Candidate, numberOf?: ClientNumberOf): string {
  const name = candidate.name.trim()
  if (name !== '') return name
  const number = numberOf?.(candidate.clientId)
  return number !== undefined ? `client #${number}` : NO_NAME
}

/** How a client the server found is named before anything tells them
 * apart: with their suburb where another found has the same name ("Jane
 * Nguyen of Bayswater"); never for one with no name. */
function namedAmong(
  candidate: Candidate,
  all: ReadonlyArray<Candidate>,
  numberOf?: ClientNumberOf,
): string {
  const name = nameOf(candidate, numberOf)
  const suburb = candidate.suburb?.trim() ?? ''
  const shared = all.some(
    (other) =>
      other.clientId !== candidate.clientId &&
      nameOf(other, numberOf).toLowerCase() === name.toLowerCase(),
  )
  return shared && suburb !== '' && candidate.name.trim() !== ''
    ? `${name} of ${suburb}`
    : name
}

/** The ones `all` holds named as `candidate` is, it included. */
function namedAlike(
  candidate: Candidate,
  all: ReadonlyArray<Candidate>,
  numberOf?: ClientNumberOf,
): Array<Candidate> {
  const key = namedAmong(candidate, all, numberOf).toLowerCase()
  return all.filter(
    (other) => namedAmong(other, all, numberOf).toLowerCase() === key,
  )
}

/**
 * The clients the server found, each by a label of its own (by `clientId`),
 * as the sheet's words and buttons name them: by name, tagged where archived
 * or inactive ("Sam Wu (archived)", as New Job's panel says it); with their
 * suburb where another found has the same name ("Jane Nguyen of
 * Bayswater"); where that still doesn't tell them apart, with their client
 * number where the phone's list holds it ("(#2041)"), else what the server
 * found them by ("(same mobile)"), else their place among those alike
 * ("(1 of 2)"). Never two the same, so no two buttons are.
 */
export function candidateNames(
  candidates: ReadonlyArray<Candidate>,
  numberOf?: ClientNumberOf,
): Map<string, string> {
  const tag = (c: Candidate) =>
    c.archived ? 'archived' : c.status === 'inactive' ? 'inactive' : null
  const label = (c: Candidate, apart: string | null) => {
    const parts = [apart, tag(c)].filter((p): p is string => p !== null)
    const named = namedAmong(c, candidates, numberOf)
    return parts.length > 0 ? `${named} (${parts.join(', ')})` : named
  }
  const apart = (c: Candidate) => {
    if (namedAlike(c, candidates, numberOf).length < 2) return null
    const number = numberOf?.(c.clientId)
    return number !== undefined ? `#${number}` : foundBy(c)
  }
  const told = new Map(
    candidates.map((c) => [c.clientId, label(c, apart(c))] as const),
  )
  const labels = new Map<string, string>()
  for (const c of candidates) {
    const mine = told.get(c.clientId) ?? ''
    const same = candidates.filter(
      (other) =>
        (told.get(other.clientId) ?? '').toLowerCase() === mine.toLowerCase(),
    )
    labels.set(
      c.clientId,
      same.length < 2
        ? mine
        : label(c, `${same.indexOf(c) + 1} of ${same.length}`),
    )
  }
  return labels
}

/** "#123, Jane Nguyen": what a row of booked work has of its job and
 * client, only what it has, and only for the person's own work, a job the
 * server sent the id of (`jobId`): someone else's is its date alone, whose
 * site it is at included (C5), as New Job's panel says it. */
function bookedParts(
  rows: ReadonlyArray<{
    jobId?: string
    jobNumber?: number
    clientName?: string
  }>,
): string {
  const own = rows.filter((r) => r.jobId !== undefined)
  const parts = [
    ...own.flatMap((r) =>
      r.jobNumber !== undefined ? [`#${r.jobNumber}`] : [],
    ),
    ...new Set(
      own.flatMap((r) =>
        r.clientName !== undefined && r.clientName.trim() !== ''
          ? [r.clientName.trim()]
          : [],
      ),
    ),
  ]
  return parts.length > 0 ? ` (${parts.join(', ')})` : ''
}

/**
 * What a refusal of the booking's checks says (D6), in the business's zone:
 * the client or clients the server found, and how to book it; or the work
 * at the site, by day, and "Send this one too, or discard it." After a Send
 * past one ("sentPast"), a second is "More at 12 Wattle St:". Null for any
 * other problem, or one whose details couldn't be read.
 */
export function checkRefusalWords(
  item: OutboxItem,
  timezone: string,
  todayKey: string,
  numberOf?: ClientNumberOf,
): string | null {
  const refusal = checkRefusalOf(item)
  if (refusal === null) return null
  const address = item.display.addressLine.trim() || 'The site'
  if (refusal.code === 'MATCHED_CLIENT') {
    const labels = candidateNames(refusal.candidates, numberOf)
    const names = refusal.candidates.map((c) => labels.get(c.clientId) ?? '')
    // A new site for a client chosen: the server found that client, the
    // booking's own, has the address already. Booked at that site, it goes,
    // as New Job's panel says it ("Book at this site"). One the server's
    // rule moved there from a new client (2c-J J3) can still go as typed.
    if ('newProperty' in item.booking.property) {
      const or = typedNewClient(item) ? 'or as a new client' : 'or discard it'
      return `Could not book this job: ${listed(names)} already ${names.length === 1 ? 'has' : 'have'} ${address}. Book it at this site, ${or}.`
    }
    // Two named alike, name and suburb, told apart only by the buttons (a
    // number, how they were found): each name more than one has is counted,
    // "2 clients named Jane Nguyen", and it is booked on "one of them".
    const counted = refusal.candidates.some(
      (c) => namedAlike(c, refusal.candidates, numberOf).length > 1,
    )
    const byName = new Map<string, Array<Candidate>>()
    for (const c of refusal.candidates) {
      const key = nameOf(c, numberOf).toLowerCase()
      byName.set(key, [...(byName.get(key) ?? []), c])
    }
    const parts = counted
      ? [...byName.values()].map((same) =>
          same.length < 2
            ? (labels.get(same[0].clientId) ?? '')
            : nameOf(same[0], numberOf) === NO_NAME
              ? `${same.length} clients with no name`
              : `${same.length} clients named ${nameOf(same[0], numberOf)}`,
        )
      : names
    const more = refusal.more?.length ?? 0
    const who =
      more > 0
        ? `${parts.join(', ')} and ${more === 1 ? '1 other client' : `${more} other clients`}`
        : listed(parts)
    const many = names.length + more > 1
    // Each named once: the buttons below name every one again.
    const on = counted || names.length > 1 ? 'one of them' : names[0]
    return `Could not book this job: ${who} ${many ? 'look' : 'looks'} like the same customer. Book it on ${on}, or as a new client.`
  }
  const then = 'Send this one too, or discard it.'
  let what: string
  if (refusal.code === 'SITE_BOOKED') {
    const byDay = new Map<string, Array<(typeof refusal.rows)[number]>>()
    for (const row of [...refusal.rows].sort(
      (a, b) => a.scheduledAt - b.scheduledAt,
    )) {
      const day = dayKeyOf(row.scheduledAt, timezone)
      byDay.set(day, [...(byDay.get(day) ?? []), row])
    }
    // The rest as New Job's panel counts it ("And 2 more", siteWorkRows.ts
    // `refusedSiteRows`), never by day: `more` sends a job by its slot
    // (`at`), not the day it is booked, so a visit moved off its slot would
    // name a day with no job, or hide in a day already said. Each of the
    // person's own is one, by its id; someone else's one a day at a site,
    // by its slot's day (C5: their number is no more the person's in a
    // count than in a row); none already said above.
    const key = (pair: { propertyId: string; jobId?: string; day: string }) =>
      pair.jobId !== undefined
        ? `job:${pair.jobId}`
        : `day:${pair.propertyId}:${pair.day}`
    const said = new Set(
      refusal.rows.map((r) =>
        key({ ...r, day: dayKeyOf(r.scheduledAt, timezone) }),
      ),
    )
    const rest = new Set(
      (refusal.more ?? [])
        .map((pair) => key({ ...pair, day: dayKeyOf(pair.at, timezone) }))
        .filter((k) => !said.has(k)),
    ).size
    const days = [...byDay].map(
      ([day, rows]) => `${formatJobDate(day, todayKey)}${bookedParts(rows)}`,
    )
    if (rest > 0) days.push(`${rest} more`)
    const jobs = refusal.rows.length + (refusal.more?.length ?? 0)
    what = `${jobs === 1 ? 'a job' : 'jobs'} on ${listed(days)}`
  } else {
    const count = refusal.series.length + (refusal.more?.length ?? 0)
    const only = refusal.series[0]
    what =
      count === 1
        ? only.intervalCount !== undefined && only.intervalUnit !== undefined
          ? `a Recurring Job, ${describeInterval({ count: only.intervalCount, unit: only.intervalUnit }).toLowerCase()}`
          : 'a Recurring Job'
        : `${count} Recurring Jobs`
  }
  if (item.checks?.sentPast) return `More at ${address}: ${what}. ${then}`
  const has = refusal.code === 'SITE_REPEATS' ? 'already has' : 'has'
  return `${address} ${has} ${what}. ${then}`
}

/** Typed as a new client, and moved onto one the business had by the
 * server's automatic rule (2c-J J3): Book as a new client puts it back. */
function typedNewClient(item: OutboxItem): boolean {
  return item.typed !== undefined && 'newClient' in item.typed.property
}

/** A fix of a refusal of the booking's checks that is a choice among
 * several (`OutboxFooter.choices`): Book on each client the server found,
 * and Book as a new client. */
export type OutboxChoice =
  | { kind: 'bookOn'; clientId: Id<'clients'>; label: string }
  | { kind: 'bookAsNew'; label: string }

/** The choices a booking refused for a client the server found offers
 * (D5): Book on each, and, for a new client, Book as a new client; for a
 * new site of the client chosen, whose own site it is, Book at this site,
 * as New Job's panel says it. One typed as a new client and moved by the
 * server's rule (2c-J J3) offers Book as a new client wherever it now
 * goes. None for anything else. */
export function outboxChoices(
  item: OutboxItem,
  numberOf?: ClientNumberOf,
): Array<OutboxChoice> {
  const refusal = checkRefusalOf(item)
  if (refusal?.code !== 'MATCHED_CLIENT') return []
  const atSite =
    'newProperty' in item.booking.property && refusal.candidates.length === 1
  const labels = candidateNames(refusal.candidates, numberOf)
  const choices: Array<OutboxChoice> = refusal.candidates.map((c) => ({
    kind: 'bookOn',
    clientId: c.clientId,
    label: atSite
      ? 'Book at this site'
      : `Book on ${labels.get(c.clientId) ?? nameOf(c, numberOf)}`,
  }))
  if ('newClient' in item.booking.property || typedNewClient(item)) {
    choices.push({ kind: 'bookAsNew', label: 'Book as a new client' })
  }
  return choices
}

/** An Edit open in another tab than `tab`, its lease not yet run out. */
export function editedElsewhere(
  item: OutboxItem,
  now: number,
  tab: string | undefined,
): boolean {
  return (
    item.editing !== null &&
    item.editing.until > now &&
    item.editing.tab !== tab
  )
}

// ── The footer ─────────────────────────────────────────────────────────────

/** The fix a booking's sheet offers as its primary button (plan §9.5).
 * `sendPast`: Send, past work already at the site (2c-J). */
export type OutboxFix = 'edit' | 'changeDate' | 'tryAgain' | 'send' | 'sendPast'

export const FIX_LABELS: Record<OutboxFix, string> = {
  edit: 'Edit',
  changeDate: 'Change the date',
  tryAgain: 'Try again',
  send: 'Send',
  sendPast: 'Send',
}

export type OutboxFooter = {
  /** The primary button: null with nothing to fix here. */
  fix: OutboxFix | null
  /** Edit beside the fix, as a quieter button: "Try again, or edit it". */
  alsoEdit: boolean
  /** Discard, and which dialog it asks with: null when it can't be. */
  discard: 'item' | 'mayHaveGone' | null
  /** Shown, but neither can be pressed: it is locked, and the inset says
   * why. */
  locked: boolean
  /** Refused for a client the server found (2c-J): a button for each way
   * to book it, above the rest (`outboxChoices`). Absent otherwise. */
  choices?: Array<OutboxChoice>
}

/**
 * Whether a booking sent with no answer can be discarded knowing it may be
 * booked (plan §6.3): only once it has waited a day since it went, or the
 * server has refused three times to say, and only while no tab holds its
 * lock and this page has no call out for it (S22f).
 */
export function mayAlreadyBeBooked(
  item: OutboxItem,
  at: {
    now: number
    refusedFinds: number
    sendingHere: boolean
    /** No tab, this one included, holds the item's lock. */
    lockFree: boolean
  },
): boolean {
  if (!isReadable(item) || item.state !== 'sending') return false
  if (at.sendingHere || !at.lockFree) return false
  const went = item.lastAttemptAt ?? item.updatedAt
  return (
    at.now - went >= MAY_HAVE_GONE_AFTER_MS ||
    at.refusedFinds >= MAY_HAVE_GONE_FINDS
  )
}

/**
 * The sheet's footer for a booking (plan §9.5 item 5): its fix as the
 * primary button, and Discard as the destructive text button. Both are
 * shown but locked while it is sending, or being changed in another tab.
 * One saved by a newer build has Discard alone; one sent has no footer.
 * `mayHaveGone`: `mayAlreadyBeBooked`.
 */
export function outboxFooter(
  item: OutboxItem,
  at: {
    now: number
    mayHaveGone: boolean
    tab?: string
    /** A client's number, for the choices' labels (`candidateNames`). */
    numberOf?: ClientNumberOf
  },
): OutboxFooter | null {
  if (item.state === 'sent') return null
  if (!isReadable(item)) {
    return {
      fix: null,
      alsoEdit: false,
      discard: 'item',
      locked: item.state === 'sending',
    }
  }
  if (item.state === 'sending') {
    return at.mayHaveGone
      ? { fix: null, alsoEdit: false, discard: 'mayHaveGone', locked: false }
      : { fix: 'edit', alsoEdit: false, discard: 'item', locked: true }
  }
  // One made on a client or site another booking on the phone makes
  // (2c-I) is changed the same way: its Edit opens New Job on that one,
  // as the Property picker offers it ("Not sent yet").
  let fix: OutboxFix | null = 'edit'
  let alsoEdit = false
  if (item.state === 'needsLook') {
    switch (item.problem?.code) {
      case 'STALE':
      case LEFT_ON_PHONE:
        fix = 'send'
        break
      case 'FIRST_VISIT_PAST':
        fix = 'changeDate'
        break
      case 'SERVER':
        fix = 'tryAgain'
        alsoEdit = true
        break
    }
  }
  // A refusal of its checks whose details were read (2c-J): past work at
  // the site, Send, or Edit; for a client the server found, a choice of
  // how to book it, then Edit.
  const refusal = checkRefusalOf(item)
  if (refusal?.code === 'SITE_BOOKED' || refusal?.code === 'SITE_REPEATS') {
    fix = 'sendPast'
    alsoEdit = true
  }
  const choices = outboxChoices(item, at.numberOf)
  return {
    fix,
    alsoEdit,
    discard: 'item',
    locked: editedElsewhere(item, at.now, at.tab),
    ...(choices.length > 0 && { choices }),
  }
}

// ── The dialogs, and what a refused tap says ──────────────────────────────

/** Discard (plan §9.7): the booking, never edits. */
export const DISCARD_ITEM = {
  title: 'Discard this job?',
  body: 'It hasn’t been sent, so it’s only on this phone. This can’t be undone.',
  confirm: 'Discard',
  cancel: 'Keep job',
} as const

/** Discard of one sent with no answer that can't be settled (§6.3). */
export const DISCARD_MAY_HAVE_GONE = {
  title: 'This may already be booked. Discard it from this phone?',
  body: 'It was sent and PestM8 never said whether it was booked. Check the schedule with signal before booking it again.',
  confirm: 'Discard',
  cancel: 'Keep job',
} as const

/** Discard of one New Job sent straight and couldn't take off the phone
 * (`LEFT_ON_PHONE`): its call may have gone, or still go with signal. */
export const DISCARD_LEFT_ON_PHONE = {
  title: 'This may already be booked. Discard it from this phone?',
  body: 'New Job sent it to PestM8, so it may already be booked, or be booked once this phone has signal. Check the schedule with signal before booking it again.',
  confirm: 'Discard',
  cancel: 'Keep job',
} as const

/** A Discard dialog's words (`ConfirmDialog`). */
export type DiscardWords = {
  title: string
  body: string
  confirm: string
  cancel: string
}

/**
 * Discard of a booking others were made on (plan §7, 2c-I): they go with it,
 * in the one transaction (outboxStore.ts `updateDecision`), so the dialog
 * says how many, and for whom. `after`: how many were booked after it on its
 * client or site, not sent yet (`dependantsOf`); `client`: its client.
 */
export function discardCascade(after: number, client: string): DiscardWords {
  const forWhom = client.trim() === '' ? '' : ` for ${client.trim()}`
  return after === 1
    ? {
        title: `Discard this job and the 1 booked after it${forWhom}?`,
        body: 'Neither has been sent, so they’re only on this phone. This can’t be undone.',
        confirm: 'Discard both',
        cancel: 'Keep jobs',
      }
    : {
        title: `Discard this job and the ${after} booked after it${forWhom}?`,
        body: 'None of them has been sent, so they’re only on this phone. This can’t be undone.',
        confirm: `Discard all ${after + 1}`,
        cancel: 'Keep jobs',
      }
}

/** Which dialog Discard asks with (`OutboxFooter.discard`'s, by the
 * booking): only one that can't have gone says it is only on this phone.
 * `after`: how many not sent yet were booked after it on its client or
 * site (2c-I), which go with it, and are said to. */
export function discardDialog(
  item: OutboxItem,
  discard: 'item' | 'mayHaveGone',
  after = 0,
): DiscardWords {
  const client = isReadable(item) ? item.display.clientName : ''
  const own =
    discard === 'mayHaveGone'
      ? DISCARD_MAY_HAVE_GONE
      : item.problem?.code === LEFT_ON_PHONE
        ? DISCARD_LEFT_ON_PHONE
        : null
  if (after === 0) return own ?? DISCARD_ITEM
  if (own === null) return discardCascade(after, client)
  // It may have gone; the ones made on it haven't, and go with it: the
  // title and the buttons count them, as the cascade's do, so neither the
  // red word nor the way out reads as one job.
  const forWhom = client.trim() === '' ? '' : ` for ${client.trim()}`
  const cascade = discardCascade(after, client)
  return {
    title: `This may already be booked. Discard it and the ${after} booked after it from this phone?`,
    body:
      after === 1
        ? `${own.body} The job booked after it${forWhom} hasn’t been sent, and goes from this phone too.`
        : `${own.body} The ${after} jobs booked after it${forWhom} haven’t been sent, and go from this phone too.`,
    confirm: cascade.confirm,
    cancel: cascade.cancel,
  }
}

/**
 * The phone's own refusals of a tap on a booking's sheet or its Edit, by
 * code, for `FormAlert` (S22b, §9.7, §10.3).
 */
export const OUTBOX_ACTION_COPY: Record<string, string> = {
  OUTBOX_DISCARD_REFUSED:
    'It started sending before it could be discarded. It can be discarded once PestM8 answers, if it still needs to be.',
  OUTBOX_DISCARD_ELSEWHERE:
    'It’s being changed in another PestM8 tab or window, so it wasn’t discarded. Close New Job there, then discard it here.',
  OUTBOX_DISCARD_BUSY:
    'PestM8 is checking whether it was booked, so it wasn’t discarded. Try Discard again in a moment.',
  OUTBOX_EDIT_REFUSED:
    'It started sending, so it can’t be changed now. Open it again once PestM8 answers.',
  OUTBOX_EDIT_ELSEWHERE:
    'It’s being changed in another PestM8 tab or window, so it can’t be changed here now. Close New Job there, then edit it here.',
  OUTBOX_EDIT_TAKEN:
    'It’s being changed in another PestM8 tab or window, so this change wasn’t booked. Close this, then edit it again once New Job is closed there.',
  OUTBOX_EDIT_SENT:
    'This was sent while you were changing it. Open the job to change it with signal.',
  // Not sent, and this form's hold on it let go while the page was away.
  OUTBOX_EDIT_LAPSED:
    'This job is still on this phone, not sent yet, and the change wasn’t booked — close this and edit it again.',
  OUTBOX_EDIT_BUSY:
    'It’s being sent from another PestM8 tab or window, so the change wasn’t booked. Try again once PestM8 answers there.',
  OUTBOX_EDIT_GONE:
    'This job isn’t on this phone any more: it was sent, or discarded. The change wasn’t booked — close this and check the schedule.',
  OUTBOX_STORAGE:
    'This phone’s storage isn’t answering, so nothing was changed. Reload PestM8 and try again.',
  // A fix of a refusal tapped once it had already been taken, here or in
  // another tab, or after the booking was changed (2c-J).
  OUTBOX_FIX_TAKEN:
    'This was already sent again, or changed, so nothing more was done. Look at the job as it is now.',
  // The part of the app Book on runs couldn't be loaded (2c-J): nothing
  // was changed. Said as the guide's errors are ("Could not …"), never of
  // a code chunk.
  OUTBOX_FIX_UNLOADED:
    'Could not book it on that client: part of PestM8 didn’t load. Nothing was changed — reload PestM8 and try again.',
  // A Send, Discard or Book the storage didn't answer in time may land yet.
  OUTBOX_STORAGE_UNSURE:
    'This phone’s storage isn’t answering, so PestM8 can’t tell yet whether that was done. Reload PestM8 to see where it is.',
  default:
    'This phone’s storage isn’t answering, so nothing was changed. Reload PestM8 and try again.',
}
