import { convexCode } from '#/components/forms/describeError'
import type { FunctionArgs } from 'convex/server'
import type { api } from '../../convex/_generated/api'
import type { Id } from '../../convex/_generated/dataModel'
import type {
  MatchedClient,
  SiteBooked,
  SiteRepeats,
} from '../../convex/lib/findSame'
import type { SeenPair } from './siteWorkRows'

/**
 * The server's refusals of a booking's checks (the matching plan's M6,
 * convex/lib/findSame.ts), read from its answer, and what each sends back
 * once booked past: the one reader New Job's sheet (lib/sheetChecks.ts) and
 * the outbox's sender (lib/outbox/sender.ts, 2c-J) share.
 *
 * Kept apart from lib/sheetChecks.ts, which re-exports all of it, so the
 * sender, which every page loads, reads a refusal without bringing the
 * sheet's matcher and site rows in with it. Types and `convexCode` only.
 */

/** The refusals a sheet shows as rows of its panel (§4.3). */
export const SHEET_CHECK_CODES = [
  'MATCHED_CLIENT',
  'SITE_BOOKED',
  'SITE_REPEATS',
] as const

export type SheetCheckCode = (typeof SHEET_CHECK_CODES)[number]

/** A refusal's details, as the server sends them (convex/lib/findSame.ts). */
export type SheetRefusal = MatchedClient | SiteBooked | SiteRepeats

/** `matchCheck` and `siteCheck`, as `jobs.create`, `recurrences.create`,
 * `properties.create` and `createForClient` take them (§4.2). */
export type MatchCheckArg = NonNullable<
  FunctionArgs<typeof api.jobs.create>['matchCheck']
>
export type SiteCheckArg = NonNullable<
  FunctionArgs<typeof api.jobs.create>['siteCheck']
>

export function isCheckCode(code: string | null): code is SheetCheckCode {
  return (SHEET_CHECK_CODES as ReadonlyArray<string>).includes(code ?? '')
}

type Loose = Record<string, unknown>

function isObject(value: unknown): value is Loose {
  return typeof value === 'object' && value !== null
}

const isString = (value: unknown): value is string => typeof value === 'string'
const isNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value)

/** Only the entries in the shape they are sent in: one in any other was
 * never the server's, and is left out rather than shown. */
function listOf<T>(value: unknown, ok: (entry: unknown) => boolean): Array<T> {
  return Array.isArray(value) ? (value.filter(ok) as Array<T>) : []
}

/**
 * The refusal's details, read from the server's own answer: a ConvexError
 * whose data is `{ code, … }` for one of the three, each entry in the shape
 * it is sent in. Null for anything else, a refusal by its code alone among
 * them (no rows to show: FormAlert says it), or a message that only names
 * one (RK16).
 */
export function sheetRefusalOf(error: unknown): SheetRefusal | null {
  const code = convexCode(error)
  if (!isCheckCode(code)) return null
  const data = (error as { data?: unknown }).data
  if (!isObject(data)) return null
  const ids = (value: unknown) => listOf<string>(value, isString)
  if (code === 'MATCHED_CLIENT') {
    const candidates = listOf<MatchedClient['candidates'][number]>(
      data.candidates,
      (c) => isObject(c) && isString(c.clientId) && isString(c.name),
    ).map((c) => ({ ...c, evidence: ids(c.evidence) }))
    if (candidates.length === 0) return null
    const more = ids(data.more)
    return {
      code,
      candidates: candidates as MatchedClient['candidates'],
      ...(more.length > 0 ? { more: more as Array<Id<'clients'>> } : {}),
    }
  }
  if (code === 'SITE_BOOKED') {
    const pair = (r: unknown) =>
      isObject(r) &&
      isString(r.propertyId) &&
      isNumber(r.at) &&
      (r.jobId === undefined || isString(r.jobId))
    const rows = listOf<SiteBooked['rows'][number]>(
      data.rows,
      (r) => pair(r) && isNumber((r as Loose).scheduledAt),
    )
    if (rows.length === 0) return null
    const more = listOf<NonNullable<SiteBooked['more']>[number]>(
      data.more,
      pair,
    )
    return { code, rows, ...(more.length > 0 ? { more } : {}) }
  }
  const series = listOf<SiteRepeats['series'][number]>(
    data.series,
    (r) => isObject(r) && isString(r.recurrenceId) && isString(r.propertyId),
  )
  if (series.length === 0) return null
  const more = ids(data.more)
  return {
    code,
    series,
    ...(more.length > 0 ? { more: more as Array<Id<'recurrences'>> } : {}),
  }
}

// ── What a save sends back ────────────────────────────────────────────────

/** What a refusal's rows, once booked past, send back with the next save:
 * its clients as dismissed, its jobs and visits as seen, its Recurring Jobs
 * as seen series. Every one it named, and every one in `more`. */
export type SheetSends = {
  dismissed: ReadonlyArray<Id<'clients'>>
  seen: ReadonlyArray<SeenPair>
  seenSeries: ReadonlyArray<Id<'recurrences'>>
}

export const NOTHING_SENT: SheetSends = {
  dismissed: [],
  seen: [],
  seenSeries: [],
}

/** A pair as `siteCheck` takes it: the site and the slot told, and the
 * job's id only where the server sent one (the person's own, C5). */
export function pairOf(row: {
  propertyId: Id<'properties'>
  at: number
  jobId?: Id<'jobs'>
}): SeenPair {
  return row.jobId !== undefined
    ? { propertyId: row.propertyId, at: row.at, jobId: row.jobId }
    : { propertyId: row.propertyId, at: row.at }
}

/** Everything a refusal names, named or in `more`, as the save after it
 * sends it back ("Found while building M6"). */
export function sendsOf(refusal: SheetRefusal): SheetSends {
  switch (refusal.code) {
    case 'MATCHED_CLIENT':
      return {
        ...NOTHING_SENT,
        dismissed: [
          ...refusal.candidates.map((c) => c.clientId),
          ...(refusal.more ?? []),
        ],
      }
    case 'SITE_BOOKED':
      return {
        ...NOTHING_SENT,
        seen: [...refusal.rows, ...(refusal.more ?? [])].map(pairOf),
        // A visit's series, as the phone's own rows send it (`seenSeriesOf`).
        seenSeries: refusal.rows.flatMap((r) =>
          r.series !== undefined ? [r.series] : [],
        ),
      }
    case 'SITE_REPEATS':
      return {
        ...NOTHING_SENT,
        seenSeries: [
          ...refusal.series.map((s) => s.recurrenceId),
          ...(refusal.more ?? []),
        ],
      }
  }
}

/** A pair's key: the same site, slot and job are one pair. */
export const pairKey = (p: SeenPair) =>
  `${p.propertyId}|${p.at}|${p.jobId ?? ''}`

/** Each once. */
export function joinSends(...all: ReadonlyArray<SheetSends>): SheetSends {
  const pairs = new Map<string, SeenPair>()
  for (const sends of all) {
    for (const pair of sends.seen) pairs.set(pairKey(pair), pair)
  }
  return {
    dismissed: [...new Set(all.flatMap((s) => s.dismissed))],
    seen: [...pairs.values()],
    seenSeries: [...new Set(all.flatMap((s) => s.seenSeries))],
  }
}
