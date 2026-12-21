import { addDaysToKey, startOfDayInZone } from '../../convex/lib/dates'
import { earlierLine } from './jobActivity'
import type { FeedPerson } from './jobActivity'
import type { ActivityTopic } from '../../convex/lib/jobActivityTopics'

/**
 * Settings → Activity's order and filters (its "Filter and sort" sheet):
 * what each choice is called, the instant "When" means — worked out on the
 * phone, so the server never reads the clock (`jobActivity.feed`'s `since`)
 * — and the sentences the page says about them: the caption over the list,
 * what it says when nothing matches, and its foot.
 */

export const ACTIVITY_SORTS = ['newest', 'oldest'] as const
export type ActivitySort = (typeof ACTIVITY_SORTS)[number]

export const ACTIVITY_SORT_OPTIONS: Array<{
  value: ActivitySort
  label: string
}> = [
  { value: 'newest', label: 'Newest first' },
  { value: 'oldest', label: 'Oldest first' },
]

export const ACTIVITY_WHENS = ['today', '7d', '30d'] as const
export type ActivityWhen = (typeof ACTIVITY_WHENS)[number]

export const ACTIVITY_WHEN_OPTIONS: Array<{
  value: ActivityWhen | 'any'
  label: string
}> = [
  { value: 'any', label: 'Any time' },
  { value: 'today', label: 'Today' },
  { value: '7d', label: 'Last 7 days' },
  { value: '30d', label: 'Last 30 days' },
]

/** "What changed", in the order `ACTIVITY_TOPICS` has them. */
export const ACTIVITY_TOPIC_OPTIONS: Array<{
  value: ActivityTopic | 'all'
  label: string
}> = [
  { value: 'all', label: 'All changes' },
  { value: 'booked', label: 'Booked' },
  { value: 'moved', label: 'Moved' },
  { value: 'status', label: 'Status' },
  { value: 'people', label: 'People' },
  { value: 'money', label: 'Price and payments' },
  { value: 'details', label: 'Details and photos' },
  { value: 'bin', label: 'Deleted and restored' },
  { value: 'recurring', label: 'Recurring' },
  { value: 'review', label: 'Review texts' },
]

/** What the page's address asks for (`?sort=`, `?when=`, `?what=`,
 * `?staff=`): newest first, and everything, unless it says otherwise. */
export type ActivityFilters = {
  sort: ActivitySort
  when?: ActivityWhen
  topic?: ActivityTopic
  /** Whose changes: one person's, or everyone's when unset. */
  staffId?: string
}

/** The address for a set of filters: newest first, the order a link to the
 * page has, is left out. */
export function activityAddress(filters: ActivityFilters) {
  return {
    sort: filters.sort === 'oldest' ? ('oldest' as const) : undefined,
    when: filters.when,
    what: filters.topic,
    staff: filters.staffId,
  }
}

/** How many filters are on, for the icon's count: the order hides nothing,
 * so it isn't one. */
export function activityFiltersOn(filters: ActivityFilters): number {
  return (
    Number(filters.when !== undefined) +
    Number(filters.topic !== undefined) +
    Number(filters.staffId !== undefined)
  )
}

/**
 * The first instant a "When" choice keeps, in the business's time zone:
 * whole days, so "Last 7 days" is today and the six before it, never a
 * rolling 168 hours that cuts Monday morning in half.
 */
export function activitySince(
  when: ActivityWhen | undefined,
  today: string,
  timezone: string,
): number | undefined {
  if (when === undefined) return undefined
  const first =
    when === 'today' ? today : addDaysToKey(today, when === '7d' ? -6 : -29)
  return startOfDayInZone(first, timezone)
}

/** What changed, at the start of the caption. */
const TOPIC_SUBJECT: Record<ActivityTopic, string> = {
  booked: 'Bookings',
  moved: 'Changes to day, time or length',
  status: 'Status changes',
  people: 'Changes to who’s going',
  money: 'Price and payment changes',
  details: 'Changes to details and photos',
  bin: 'Deletes and restores',
  recurring: 'Recurring Job changes',
  review: 'Review texts',
}

/** What changed, after "No" when nothing did. */
const TOPIC_NOUN: Record<ActivityTopic, string> = {
  booked: 'bookings',
  moved: 'changes to day, time or length',
  status: 'status changes',
  people: 'changes to who’s going',
  money: 'price or payment changes',
  details: 'changes to details or photos',
  bin: 'deletes or restores',
  recurring: 'Recurring Job changes',
  review: 'review texts',
}

const WHEN_WORDS: Record<ActivityWhen, string> = {
  today: 'today',
  '7d': 'in the last 7 days',
  '30d': 'in the last 30 days',
}

function madeBy(person: FeedPerson | null): string {
  if (person === null) return ''
  return ` made by ${person.you ? 'you' : person.name}`
}

function within(when: ActivityWhen | undefined): string {
  return when === undefined ? '' : ` ${WHEN_WORDS[when]}`
}

/**
 * The line over the list, as one sentence: what, whose, when, and which way
 * round. "Every change to every job, newest first."; "Price and payment
 * changes made by Kevin Doyle in the last 7 days, newest first."
 *
 * `person` is whose changes the list is narrowed to, named as its lines name
 * them (`FeedPerson`), or null for everyone's.
 */
export function activityCaption(
  filters: Pick<ActivityFilters, 'sort' | 'when' | 'topic'>,
  person: FeedPerson | null,
): string {
  const order = filters.sort === 'oldest' ? 'oldest first' : 'newest first'
  if (
    filters.topic === undefined &&
    filters.when === undefined &&
    person === null
  ) {
    return `Every change to every job, ${order}.`
  }
  const what =
    filters.topic === undefined ? 'Changes' : TOPIC_SUBJECT[filters.topic]
  return `${what}${madeBy(person)}${within(filters.when)}, ${order}.`
}

/**
 * What a filtered list with nothing in it says, above Clear filters. Just
 * one person: "Kevin hasn’t changed a job."; otherwise what was asked for:
 * "No price or payment changes made by Kevin in the last 7 days."
 */
export function activityNothing(
  filters: Pick<ActivityFilters, 'when' | 'topic'>,
  person: FeedPerson | null,
): string {
  if (
    filters.topic === undefined &&
    filters.when === undefined &&
    person !== null
  ) {
    return person.you
      ? 'You haven’t changed a job.'
      : `${person.name} hasn’t changed a job.`
  }
  const what =
    filters.topic === undefined ? 'changes' : TOPIC_NOUN[filters.topic]
  return `No ${what}${madeBy(person)}${within(filters.when)}.`
}

/**
 * "Changes before Mon 24 Nov weren’t recorded." — for a business whose jobs
 * were booked before its history began (`jobActivity.feedStart`), where the
 * list reaches back that far: always, unless "When" starts after it.
 */
export function activityBeganLine(
  recordedSince: number | null,
  since: number | undefined,
  timezone: string,
  today: string,
): string | null {
  if (recordedSince === null) return null
  if (since !== undefined && since > recordedSince) return null
  return earlierLine(recordedSince, timezone, today)
}

/**
 * The foot of the list once every line is in: that there is nothing more —
 * of anyone's, of the one person it is narrowed to, or that matches — and,
 * newest first, where the history began (`activityBeganLine`), which oldest
 * first says at the top instead, where the list starts.
 */
export function activityEndLine(
  filters: ActivityFilters,
  person: FeedPerson | null,
  began: string | null,
): string {
  const more = filters.sort === 'oldest' ? 'later' : 'earlier'
  const nothingMore =
    filters.topic !== undefined || filters.when !== undefined
      ? `Nothing ${more} matches these filters.`
      : person !== null
        ? `Nothing ${more} by ${person.you ? 'you' : person.name}.`
        : null
  if (filters.sort === 'oldest' || began === null) {
    return nothingMore ?? 'That’s every change.'
  }
  return nothingMore === null ? began : `${nothingMore} ${began}`
}
