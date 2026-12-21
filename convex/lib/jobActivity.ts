import type { Infer } from 'convex/values'
import type { Doc, Id } from '../_generated/dataModel'
import type { MutationCtx } from '../_generated/server'
import type { intervalUnit, jobActivityAction, jobChange } from '../schema'
import type { AuditAttribution } from './audit'
import { ACTIVITY_TOPICS, activityTopics } from './jobActivityTopics'

/**
 * A job's history (`jobActivity` in schema.ts): one row each time someone
 * changes it, saying what each fact was and what it became.
 *
 * Written by comparing the job before a write with the job after it, rather
 * than by each mutation listing what it meant to change. A write's own idea
 * of what it did misses the knock-ons — a payment that settles a job moves
 * its status too (`followMoney`) — and the comparison sees them, and sees a
 * field that was sent but left as it was for what it is: no change.
 */

export type JobActivityAction = Infer<typeof jobActivityAction>
export type JobChange = Infer<typeof jobChange>

/** Who was also going, before a write and after it. */
export type PeopleChange = {
  from: ReadonlyArray<Id<'memberships'>>
  to: ReadonlyArray<Id<'memberships'>>
}

export type JobActivityExtra = {
  /** Who was also going, when the write may have changed it: the job row
   * does not carry them (lib/jobPeople.ts). */
  people?: PeopleChange
  paymentId?: Id<'payments'>
  interval?: { count: number; unit: Infer<typeof intervalUnit> }
  binRoot?: 'job' | 'recurrence' | 'property' | 'client' | 'contact'
  /** job.unmatch: whom it was put back from, and the client made for it. */
  unmatched?: { fromClientId: Id<'clients'>; toClientId: Id<'clients'> }
  /** review.ask: who the text was to, by name (reviews.ts `recordAsk`). */
  reviewTo?: string
  /** Only when the row must share a timestamp with the write it describes. */
  at?: number
}

/** The facts a job's history follows, as a job before and after a write
 * show them. In the order its sheet says them: what happens to the visit
 * first, then who and where, then what it is for and what it costs. */
export function jobChanges(
  before: Doc<'jobs'>,
  after: Doc<'jobs'>,
  people?: PeopleChange,
): Array<JobChange> {
  const changes: Array<JobChange> = []
  if (before.status !== after.status) {
    changes.push({ field: 'status', from: before.status, to: after.status })
  }
  if (before.scheduledAt !== after.scheduledAt) {
    changes.push({
      field: 'scheduledAt',
      from: before.scheduledAt,
      to: after.scheduledAt,
    })
  }
  if (before.durationMinutes !== after.durationMinutes) {
    changes.push({
      field: 'durationMinutes',
      from: before.durationMinutes,
      to: after.durationMinutes,
    })
  }
  if (before.assignedMembershipId !== after.assignedMembershipId) {
    changes.push({
      field: 'lead',
      from: before.assignedMembershipId,
      to: after.assignedMembershipId,
    })
  }
  if (people) {
    const added = people.to.filter((id) => !people.from.includes(id))
    // Someone also going who is made the lead is still on it: the lead line
    // says what happened to them.
    const removed = people.from.filter(
      (id) => !people.to.includes(id) && id !== after.assignedMembershipId,
    )
    if (added.length > 0 || removed.length > 0) {
      changes.push({ field: 'alsoGoing', added, removed })
    }
  }
  if (before.propertyId !== after.propertyId) {
    changes.push({
      field: 'propertyId',
      from: before.propertyId,
      to: after.propertyId,
    })
  }
  if (before.jobType !== after.jobType) {
    changes.push({ field: 'jobType', from: before.jobType, to: after.jobType })
  }
  if (before.price !== after.price) {
    changes.push({ field: 'price', from: before.price, to: after.price })
  }
  if (before.workOrder !== after.workOrder) {
    changes.push({
      field: 'workOrder',
      ...(before.workOrder !== undefined && { from: before.workOrder }),
      ...(after.workOrder !== undefined && { to: after.workOrder }),
    })
  }
  return changes
}

/**
 * A line in `before`'s history for what was just done to it: read the job
 * again, and write down how it differs.
 *
 * Call it AFTER the write, with the job as it was read before. An edit that
 * changed nothing the history follows (the same date sent back, a service
 * saved under the name it already had) writes nothing; any other action is
 * a line of its own, changes or none — a photo added changes no field.
 */
export async function recordJobActivity(
  ctx: MutationCtx,
  by: AuditAttribution,
  before: Doc<'jobs'>,
  action: JobActivityAction,
  extra: JobActivityExtra = {},
): Promise<void> {
  const after = await ctx.db.get(before._id)
  const changes = after ? jobChanges(before, after, extra.people) : []
  if (action === 'job.update' && changes.length === 0) return
  const at = extra.at ?? Date.now()
  const activityId = await ctx.db.insert('jobActivity', {
    businessId: before.businessId,
    jobId: before._id,
    action,
    actorMembershipId: by.actorMembershipId,
    ...(by.onBehalfOfMembershipId !== undefined && {
      onBehalfOfMembershipId: by.onBehalfOfMembershipId,
    }),
    changes,
    ...(extra.paymentId !== undefined && { paymentId: extra.paymentId }),
    ...(extra.interval !== undefined && { interval: extra.interval }),
    ...(extra.binRoot !== undefined && { binRoot: extra.binRoot }),
    ...(extra.unmatched !== undefined && { unmatched: extra.unmatched }),
    ...(extra.reviewTo !== undefined && { reviewTo: extra.reviewTo }),
    at,
  })
  // What it is about, for Settings → Activity's "What changed" filter: a
  // row per topic, read from an index (`jobActivityTopics`).
  for (const topic of activityTopics({ action, changes })) {
    await ctx.db.insert('jobActivityTopics', {
      businessId: before.businessId,
      activityId,
      topic,
      actorMembershipId: by.actorMembershipId,
      at,
    })
  }
}

/**
 * A wiped job's history, with it (bin.ts): up to `max` rows, saying how many
 * went and whether that was all of them. A line goes with its topics
 * (`jobActivityTopics`), and both count against `max`: only a first line
 * that doesn't fit on its own goes over, by its few topics, so a step always
 * moves on. A step of the wipe that runs out of room ends and lets the next
 * one carry on, so a long history never makes one transaction too big.
 */
export async function dropJobActivity(
  ctx: MutationCtx,
  jobId: Id<'jobs'>,
  max: number,
): Promise<{ deleted: number; done: boolean }> {
  // Nothing left to spend, or less than nothing: the step before went over
  // with a first line bigger than its allowance. `take` refuses a negative.
  if (max <= 0) return { deleted: 0, done: false }
  const rows = await ctx.db
    .query('jobActivity')
    .withIndex('by_jobId_and_at', (q) => q.eq('jobId', jobId))
    .take(max)
  let deleted = 0
  for (const row of rows) {
    const topics = await ctx.db
      .query('jobActivityTopics')
      .withIndex('by_activityId', (q) => q.eq('activityId', row._id))
      .take(MAX_TOPICS_PER_LINE)
    // A line that won't fit is left whole for the next step, which starts
    // with the whole allowance. The first always goes, so even an
    // allowance smaller than one line gets somewhere.
    if (deleted > 0 && deleted + topics.length + 1 > max) {
      return { deleted, done: false }
    }
    for (const topic of topics) {
      await ctx.db.delete('jobActivityTopics', topic._id)
    }
    await ctx.db.delete('jobActivity', row._id)
    deleted += topics.length + 1
  }
  return { deleted, done: rows.length < max }
}

/** A line is about at most every topic there is, once each. */
const MAX_TOPICS_PER_LINE = ACTIVITY_TOPICS.length
