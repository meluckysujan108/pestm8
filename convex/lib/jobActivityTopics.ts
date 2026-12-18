import type { Infer } from 'convex/values'
import type { jobActivityTopic } from '../schema'
import type { JobActivityAction, JobChange } from './jobActivity'

/**
 * What a line of a job's Activity is about, for Settings → Activity's "What
 * changed" filter (`jobActivityTopics` in schema.ts).
 *
 * A line is about what it says. Its action says one thing (a payment, a
 * delete, a Recurring Job made), and each change it carries says another (a
 * new day, a new lead, a new price), so a line that moved a job and changed
 * its price is about both, and shows under each.
 */

export type ActivityTopic = Infer<typeof jobActivityTopic>

/** Every topic, in the order the filter offers them. */
export const ACTIVITY_TOPICS = [
  'booked',
  'moved',
  'status',
  'people',
  'money',
  'details',
  'bin',
  'recurring',
  'review',
] as const satisfies ReadonlyArray<ActivityTopic>

/** What the action itself is about, before its changes say any more. */
const ACTION_TOPICS: Record<JobActivityAction, ReadonlyArray<ActivityTopic>> = {
  'job.create': ['booked'],
  'job.update': [],
  'job.complete': ['status'],
  'job.cancel': ['status'],
  'job.invoice': ['status'],
  'job.photo.add': ['details'],
  'job.photo.remove': ['details'],
  // Put back onto a client made from what was typed: who it is for.
  'job.unmatch': ['details'],
  'payment.record': ['money'],
  'payment.remove': ['money'],
  'payment.handOver': ['money'],
  'recurrence.convert': ['recurring'],
  'recurrence.leave': ['recurring'],
  // "Cancelled when its Recurring Job was stopped": a cancel, said with
  // its reason, so it is found under either.
  'recurrence.stop': ['recurring', 'status'],
  'membership.handOn': ['people'],
  'membership.takeOff': ['people'],
  'bin.delete': ['bin'],
  'bin.restore': ['bin'],
  'review.ask': ['review'],
}

/** What each kind of change is about. */
const CHANGE_TOPIC: Record<JobChange['field'], ActivityTopic> = {
  status: 'status',
  scheduledAt: 'moved',
  durationMinutes: 'moved',
  lead: 'people',
  alsoGoing: 'people',
  propertyId: 'details',
  jobType: 'details',
  workOrder: 'details',
  price: 'money',
}

/** A line's topics, each once, in the filter's order. */
export function activityTopics(line: {
  action: JobActivityAction
  changes: ReadonlyArray<Pick<JobChange, 'field'>>
}): Array<ActivityTopic> {
  const topics = new Set<ActivityTopic>(ACTION_TOPICS[line.action])
  for (const change of line.changes) topics.add(CHANGE_TOPIC[change.field])
  return ACTIVITY_TOPICS.filter((topic) => topics.has(topic))
}
