import { v } from 'convex/values'
import { paginationOptsValidator } from 'convex/server'
import { internal } from '../_generated/api'
import { internalMutation, internalQuery } from '../_generated/server'
import { activityTopics } from '../lib/jobActivityTopics'
import type { Doc } from '../_generated/dataModel'
import type { QueryCtx } from '../_generated/server'

/**
 * One-off, with Settings → Activity's "What changed" filter: give every line
 * of every job's Activity written before it its topics (`jobActivityTopics`
 * in schema.ts), as lib/jobActivity.ts `recordJobActivity` gives each line
 * written since.
 *
 * Every line is about something (`activityTopics` never says nothing for a
 * line that was written), so a line with no topic rows is one this hasn't
 * reached. A line that has them is left as it is, so a second run writes
 * nothing. Nothing about any line changes.
 *
 * EVERY COMMAND NAMES ITS DEPLOYMENT (see jobStatusV1.ts). For production,
 * straight after the backend with `jobActivityTopics` is deployed there, and
 * before the app that offers "What changed" ships:
 *
 *   1. CHECK:   CONVEX_DEPLOYMENT=prod:rare-retriever-156 npx convex run migrations/activityTopicsV1:remaining
 *   2. PREVIEW: CONVEX_DEPLOYMENT=prod:rare-retriever-156 npx convex run migrations/activityTopicsV1:run '{"dryRun":true}'
 *   3. RUN:     CONVEX_DEPLOYMENT=prod:rare-retriever-156 npx convex run migrations/activityTopicsV1:run '{}'
 *   4. VERIFY:  step 1 again reports 0 missing and done.
 *
 * A run does a batch of lines and schedules the next batch itself, so step 3
 * may finish a moment after it answers. Until it has, "What changed" leaves
 * out the lines it hasn't reached. Nothing to contract.
 */

/** Lines a batch reads; each may write up to a row per topic. */
const BATCH = 500

/** Whether a line already has its topics. */
async function hasTopics(ctx: QueryCtx, line: Doc<'jobActivity'>) {
  const first = await ctx.db
    .query('jobActivityTopics')
    .withIndex('by_activityId', (q) => q.eq('activityId', line._id))
    .first()
  return first !== null
}

/** How many lines of one page still need their topics. Follow
 * `continueCursor` until `isDone` to count them all. */
export const remaining = internalQuery({
  args: { cursor: v.optional(v.union(v.string(), v.null())) },
  handler: async (ctx, { cursor }) => {
    const lines = await ctx.db
      .query('jobActivity')
      .paginate({ numItems: BATCH, cursor: cursor ?? null })
    let missing = 0
    for (const line of lines.page) {
      if (!(await hasTopics(ctx, line))) missing++
    }
    return {
      read: lines.page.length,
      missing,
      isDone: lines.isDone,
      continueCursor: lines.continueCursor,
    }
  },
})

export const run = internalMutation({
  args: {
    dryRun: v.optional(v.boolean()),
    paginationOpts: v.optional(paginationOptsValidator),
  },
  handler: async (ctx, { dryRun = false, paginationOpts }) => {
    const lines = await ctx.db
      .query('jobActivity')
      .paginate(paginationOpts ?? { numItems: BATCH, cursor: null })
    let linesDone = 0
    let rowsWritten = 0
    for (const line of lines.page) {
      if (await hasTopics(ctx, line)) continue
      const topics = activityTopics(line)
      linesDone++
      rowsWritten += topics.length
      if (dryRun) continue
      for (const topic of topics) {
        await ctx.db.insert('jobActivityTopics', {
          businessId: line.businessId,
          activityId: line._id,
          topic,
          actorMembershipId: line.actorMembershipId,
          at: line.at,
        })
      }
    }
    // The next batch in a transaction of its own. A dry run reads only the
    // first, which is enough to see what a run would do.
    if (!dryRun && !lines.isDone) {
      await ctx.scheduler.runAfter(
        0,
        internal.migrations.activityTopicsV1.run,
        {
          paginationOpts: { numItems: BATCH, cursor: lines.continueCursor },
        },
      )
    }
    return {
      dryRun,
      read: lines.page.length,
      linesDone,
      rowsWritten,
      isDone: lines.isDone,
    }
  },
})
