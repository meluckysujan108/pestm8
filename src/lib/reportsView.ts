import {
  addDaysToKey,
  dayKeyOf,
  startOfDayInZone,
} from '../../convex/lib/dates'
import { formatJobDate, formatTime } from './format'

/**
 * The Reports library's order and its "Started" filter: what each is called
 * in the filter sheet, what the line over the list says about them, and the
 * instant "Started" means, worked out on the phone so the server never reads
 * the clock (`reports.list`'s `since`).
 */

export const REPORT_SORTS = ['updated', 'newest', 'oldest'] as const
export type ReportSort = (typeof REPORT_SORTS)[number]

export const REPORT_SORT_OPTIONS: Array<{ value: ReportSort; label: string }> =
  [
    { value: 'updated', label: 'Last updated' },
    { value: 'newest', label: 'Newest' },
    { value: 'oldest', label: 'Oldest' },
  ]

export const REPORT_WHENS = ['7d', '30d', 'year'] as const
export type ReportWhen = (typeof REPORT_WHENS)[number]

export const REPORT_WHEN_OPTIONS: Array<{
  value: ReportWhen | 'any'
  label: string
}> = [
  { value: 'any', label: 'Any time' },
  { value: '7d', label: 'Last 7 days' },
  { value: '30d', label: 'Last 30 days' },
  { value: 'year', label: 'This year' },
]

/**
 * The first instant a "Started" choice keeps, in the business's time zone:
 * whole days, so "Last 7 days" is today and the six before it, never a
 * rolling 168 hours that cuts Monday morning's report in half.
 */
export function startedSince(
  when: ReportWhen | undefined,
  today: string,
  timezone: string,
): number | undefined {
  if (when === undefined) return undefined
  const first =
    when === '7d'
      ? addDaysToKey(today, -6)
      : when === '30d'
        ? addDaysToKey(today, -29)
        : `${today.slice(0, 4)}-01-01`
  return startOfDayInZone(first, timezone)
}

const SORT_WORDS: Record<ReportSort, string> = {
  updated: 'Last updated first',
  newest: 'Newest first',
  oldest: 'Oldest first',
}

const WHEN_WORDS: Record<ReportWhen, string> = {
  '7d': 'Started in the last 7 days',
  '30d': 'Started in the last 30 days',
  year: 'Started this year',
}

export type LibraryCaptionSegment = 'all' | 'draft' | 'finalised' | 'sent'

/**
 * The line between the status switch and the cards: how many there are in
 * the status chosen, where that is known for the list on screen, then which
 * days and which order. "2 drafts · Last updated first",
 * "Started this year · Oldest first".
 *
 * The count is the whole book's (`reports.counts`), so it is said only while
 * the list on screen is that book: not under a search, a form or a person,
 * which the counts know nothing of. All's is the title's already.
 */
export function libraryCaption({
  segment,
  sort,
  when,
  count,
  capped,
  narrowed,
}: {
  segment: LibraryCaptionSegment
  sort: ReportSort
  when: ReportWhen | undefined
  /** The status's count, from `reports.counts`. */
  count: number | undefined
  capped: boolean
  /** A search, a form or a person is narrowing the list. */
  narrowed: boolean
}): string {
  const parts: Array<string> = []
  if (segment !== 'all' && count !== undefined && !narrowed && !when) {
    parts.push(segmentCount(segment, count, capped))
  }
  if (when) parts.push(WHEN_WORDS[when])
  parts.push(SORT_WORDS[sort])
  return parts.join(' · ')
}

function segmentCount(
  segment: Exclude<LibraryCaptionSegment, 'all'>,
  count: number,
  capped: boolean,
): string {
  const n = `${count}${capped ? '+' : ''}`
  if (segment === 'draft')
    return count === 1 && !capped ? '1 draft' : `${n} drafts`
  return `${n} ${segment}`
}

/**
 * When something happened to a report, for its card: the time if it was
 * today ("9:42am"), else the day ("Fri 27 Nov", with the year when it is not
 * this year). Never "Today" or "2h ago", which a list left open would keep
 * saying after they stopped being true.
 */
export function cardMoment(
  ts: number,
  timezone: string,
  today: string,
): string {
  const day = dayKeyOf(ts, timezone)
  return day === today ? formatTime(ts, timezone) : formatJobDate(day, today)
}

export type CardDateRow = {
  status: string
  emailedAt?: number
  finalisedAt?: number
  createdAt: number
  updatedAt?: number
  deletedAt?: number
}

/**
 * The date a report's card ends with, the one that matters for where it is:
 * when it went to Recently deleted; when it was started, in a list ordered
 * by that; otherwise the latest thing that happened to it — edited (a
 * draft), finalised, or sent.
 */
export function cardDate(
  row: CardDateRow,
  {
    sort,
    inTrash,
    timezone,
    today,
  }: { sort: ReportSort; inTrash: boolean; timezone: string; today: string },
): string {
  const at = (ts: number) => cardMoment(ts, timezone, today)
  if (inTrash && row.deletedAt !== undefined)
    return `Deleted ${at(row.deletedAt)}`
  if (sort !== 'updated') return `Started ${at(row.createdAt)}`
  if (row.status === 'draft')
    return `Edited ${at(row.updatedAt ?? row.createdAt)}`
  if (row.emailedAt !== undefined) return `Sent ${at(row.emailedAt)}`
  return `Finalised ${at(row.finalisedAt ?? row.updatedAt ?? row.createdAt)}`
}
