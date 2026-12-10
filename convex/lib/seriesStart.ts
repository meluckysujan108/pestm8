import { isBinned } from './bin'
import type { QueryCtx } from '../_generated/server'
import type { Doc, Id } from '../_generated/dataModel'

/**
 * The visit a series started from, when it was for something other than
 * what the series books now: the termite barrier a 12-month warranty
 * inspection follows. So a visit can say what it follows, and nobody has to
 * remember who was treated a year ago. Its first visit is the first one
 * made — `create` inserts the booked visit before projecting any, and
 * `convertJobToRecurring` takes a job made before the series — which the
 * index gives in creation order. Null when it was for the same thing (every
 * series before repeats could differ), or is in the Recycle bin.
 */
export async function startedWithOf(
  ctx: QueryCtx,
  recurrence: Doc<'recurrences'>,
): Promise<{
  jobId: Id<'jobs'>
  jobType: string
  scheduledAt: number
} | null> {
  const first = await ctx.db
    .query('jobs')
    .withIndex('by_recurrence', (q) => q.eq('recurrenceId', recurrence._id))
    .first()
  if (!first || isBinned(first) || first.jobType === recurrence.jobType) {
    return null
  }
  return {
    jobId: first._id,
    jobType: first.jobType,
    scheduledAt: first.scheduledAt,
  }
}
