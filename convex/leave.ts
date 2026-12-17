import { ConvexError, v } from 'convex/values'
import { mutation, query } from './_generated/server'
import type { MutationCtx, QueryCtx } from './_generated/server'
import type { Doc, Id } from './_generated/dataModel'
import { authComponent } from './auth'
import { requireActor, requireWriteActor } from './lib/actor'
import type { ActorEnvelope } from './lib/actor'
import { forSelf, recordAudit } from './lib/audit'
import { isBinned } from './lib/bin'
import {
  addDaysToKey,
  dayKeyOf,
  endOfDayInZone,
  startOfDayInZone,
} from './lib/dates'
import { queueLeaveSet } from './accountEmails'
import {
  LEAVE_AHEAD_DAYS,
  LEAVE_KIND_LABEL,
  leaveProblem,
  overlaps,
} from './lib/leave'

/**
 * Leave (six changes plan, R6a): who is away, set by themselves or by the
 * owner for them, with no approval, and seen by everyone at once on the
 * Schedule. Jobs never move on their own: what a leave hits is counted and
 * shown, and the person booking decides.
 */

const leaveKind = v.union(
  v.literal('holiday'),
  v.literal('sick'),
  v.literal('other'),
)

/** More current and coming leave than a business has at once. */
const MAX_OPEN = 60

/** Most jobs one leave counts: past this it says "200". */
const MAX_COUNTED = 200

/** Statuses of work still to be done: what a leave can clash with. */
const TO_DO = ['pending', 'booked', 'recurring'] as const

async function personName(
  ctx: QueryCtx,
  member: Doc<'memberships'>,
): Promise<string> {
  if (member.displayName) return member.displayName
  const user = await authComponent.getAnyUserById(ctx, member.userId)
  return user?.name || user?.email || 'Someone'
}

/** The owner: who may set anyone's leave (D8) and read its kind (D11). */
function isManager(env: Pick<ActorEnvelope, 'caps'>): boolean {
  return env.caps['business.manage'] === true
}

/**
 * The jobs still to do that fall in a leave: theirs, and those they are
 * also going on. Each once.
 */
async function jobsDuring(
  ctx: QueryCtx,
  businessId: Id<'businesses'>,
  membershipId: Id<'memberships'>,
  leave: { firstDay: string; lastDay: string },
  timezone: string,
): Promise<Array<Id<'jobs'>>> {
  const start = startOfDayInZone(leave.firstDay, timezone)
  const end = endOfDayInZone(leave.lastDay, timezone)
  const found = new Set<Id<'jobs'>>()

  for (const status of TO_DO) {
    const rows = await ctx.db
      .query('jobs')
      .withIndex('by_assignedMembershipId_and_status_and_scheduledAt', (q) =>
        q
          .eq('assignedMembershipId', membershipId)
          .eq('status', status)
          .gte('scheduledAt', start)
          .lt('scheduledAt', end),
      )
      .take(MAX_COUNTED)
    for (const job of rows) {
      if (job.businessId === businessId && !isBinned(job)) found.add(job._id)
    }
  }

  const shared = await ctx.db
    .query('jobPeople')
    .withIndex('by_member_date', (q) =>
      q
        .eq('membershipId', membershipId)
        .gte('scheduledAt', start)
        .lt('scheduledAt', end),
    )
    .take(MAX_COUNTED)
  for (const row of shared) {
    if (row.businessId !== businessId || found.has(row.jobId)) continue
    const job = await ctx.db.get(row.jobId)
    if (
      job &&
      !isBinned(job) &&
      (TO_DO as ReadonlyArray<string>).includes(job.status)
    ) {
      found.add(job._id)
    }
  }
  return [...found].slice(0, MAX_COUNTED)
}

/** A leave as a reader is told it: its kind and note only to the person
 * and the owner (D11), and its jobs only to whoever can see them. */
async function shownTo(
  ctx: QueryCtx,
  env: ActorEnvelope,
  leave: Doc<'leave'>,
  member: Doc<'memberships'>,
  timezone: string,
) {
  const me = env.actor.real._id
  const mine = leave.membershipId === me
  const private_ = mine || isManager(env)
  // Someone else's jobs are only counted for a reader who sees them all.
  const counted = mine || env.scope.kind === 'business'
  return {
    leaveId: leave._id,
    membershipId: leave.membershipId,
    name: await personName(ctx, member),
    colour: member.colour,
    firstDay: leave.firstDay,
    lastDay: leave.lastDay,
    mine,
    ...(private_ && {
      kind: leave.kind,
      ...(leave.note !== undefined && { note: leave.note }),
    }),
    jobs: counted
      ? (
          await jobsDuring(
            ctx,
            leave.businessId,
            leave.membershipId,
            leave,
            timezone,
          )
        ).length
      : null,
  }
}

/**
 * What the Schedule shows about leave: `news`, each leave this reader has
 * not yet put away (the notice, D10's in-app half), and `ahead`, everyone
 * away today or from within the next fortnight (the strip).
 *
 * `today` is the business's day, worked out on the phone: a query never
 * reads the clock.
 */
export const board = query({
  args: { businessId: v.id('businesses'), today: v.string() },
  handler: async (ctx, { businessId, today }) => {
    const env = await requireActor(ctx, businessId)
    const business = await ctx.db.get(businessId)
    if (!business) return { news: [], ahead: [] }
    const me = env.actor.real._id

    const open = (
      await ctx.db
        .query('leave')
        .withIndex('by_business_lastDay', (q) =>
          q.eq('businessId', businessId).gte('lastDay', today),
        )
        .take(MAX_OPEN)
    ).filter((leave) => leave.cancelledAt === undefined)

    const horizon = addDaysToKey(today, LEAVE_AHEAD_DAYS)
    const news = []
    const ahead = []
    for (const leave of open.sort((a, b) =>
      a.firstDay.localeCompare(b.firstDay),
    )) {
      const member = await ctx.db.get(leave.membershipId)
      if (!member || member.status !== 'active') continue
      const seen = await ctx.db
        .query('leaveSeen')
        .withIndex('by_member_leave', (q) =>
          q.eq('membershipId', me).eq('leaveId', leave._id),
        )
        .first()
      const soon = leave.firstDay <= horizon
      if (seen && !soon) continue
      const shown = await shownTo(ctx, env, leave, member, business.timezone)
      if (!seen) news.push(shown)
      if (soon) ahead.push(shown)
    }
    return { news, ahead }
  },
})

/**
 * Everyone's leave from `today` on, as days only — no kind, no note, no job
 * count — for the "on leave this day" line on a job and the warning in the
 * staff picker (R6b). Everyone sees who is away (the strip says it too), so
 * this is the same for every reader.
 */
export const days = query({
  args: { businessId: v.id('businesses'), today: v.string() },
  handler: async (ctx, { businessId, today }) => {
    const env = await requireActor(ctx, businessId)
    const me = env.actor.real._id
    const open = (
      await ctx.db
        .query('leave')
        .withIndex('by_business_lastDay', (q) =>
          q.eq('businessId', businessId).gte('lastDay', today),
        )
        .take(MAX_OPEN)
    ).filter((leave) => leave.cancelledAt === undefined)
    const rows = []
    for (const leave of open) {
      const member = await ctx.db.get(leave.membershipId)
      if (!member || member.status !== 'active') continue
      rows.push({
        leaveId: leave._id,
        membershipId: leave.membershipId,
        name: await personName(ctx, member),
        firstDay: leave.firstDay,
        lastDay: leave.lastDay,
        mine: leave.membershipId === me,
      })
    }
    return rows.sort((a, b) => a.firstDay.localeCompare(b.firstDay))
  },
})

/**
 * Settings → Leave: the reader's own, current and to come, and everyone's
 * for the owner, who may set anyone's (D8). The last few that have ended
 * too, so a mistake is still in sight to put right.
 */
export const list = query({
  args: { businessId: v.id('businesses'), today: v.string() },
  handler: async (ctx, { businessId, today }) => {
    const env = await requireActor(ctx, businessId)
    const business = await ctx.db.get(businessId)
    if (!business) return []
    const me = env.actor.real._id
    const since = addDaysToKey(today, -30)

    const rows = isManager(env)
      ? await ctx.db
          .query('leave')
          .withIndex('by_business_lastDay', (q) =>
            q.eq('businessId', businessId).gte('lastDay', since),
          )
          .take(MAX_OPEN)
      : await ctx.db
          .query('leave')
          .withIndex('by_member_lastDay', (q) =>
            q.eq('membershipId', me).gte('lastDay', since),
          )
          .take(MAX_OPEN)

    const kept = rows
      .filter(
        (leave) =>
          leave.cancelledAt === undefined && leave.businessId === businessId,
      )
      .sort((a, b) => a.firstDay.localeCompare(b.firstDay))

    const out = []
    for (const leave of kept) {
      const member = await ctx.db.get(leave.membershipId)
      if (!member) continue
      out.push({
        ...(await shownTo(ctx, env, leave, member, business.timezone)),
        state:
          leave.lastDay < today
            ? ('ended' as const)
            : leave.firstDay <= today
              ? ('now' as const)
              : ('ahead' as const),
      })
    }
    return out
  },
})

/** The leave, if this writer may change it: their own, or the owner's. */
async function requireOwnLeave(
  ctx: MutationCtx,
  businessId: Id<'businesses'>,
  leaveId: Id<'leave'>,
) {
  const env = await requireWriteActor(ctx, businessId)
  const leave = await ctx.db.get(leaveId)
  if (
    !leave ||
    leave.businessId !== businessId ||
    leave.cancelledAt !== undefined
  ) {
    throw new ConvexError('NOT_FOUND')
  }
  if (leave.membershipId !== env.actor.acting._id && !isManager(env)) {
    throw new ConvexError('NO_ACCESS')
  }
  return { env, leave }
}

/**
 * Sets leave: one's own, or the owner's for anyone (D8). Whole days (D9).
 * Saved at once, no approval. Leave already set on any of those days is
 * refused rather than doubled: end or cancel that one first.
 */
export const add = mutation({
  args: {
    businessId: v.id('businesses'),
    /** Whose. Absent means one's own. */
    membershipId: v.optional(v.id('memberships')),
    firstDay: v.string(),
    lastDay: v.string(),
    kind: leaveKind,
    note: v.optional(v.string()),
  },
  handler: async (
    ctx,
    { businessId, membershipId, firstDay, lastDay, kind, note },
  ) => {
    const env = await requireWriteActor(ctx, businessId)
    const whose = membershipId ?? env.actor.acting._id
    if (whose !== env.actor.acting._id && !isManager(env)) {
      throw new ConvexError('NO_ACCESS')
    }
    const member = await ctx.db.get(whose)
    if (
      !member ||
      member.businessId !== businessId ||
      member.status !== 'active'
    ) {
      throw new ConvexError('NOT_FOUND')
    }
    const problem = leaveProblem({ firstDay, lastDay, note })
    if (problem) throw new ConvexError(problem)

    const existing = await ctx.db
      .query('leave')
      .withIndex('by_member_lastDay', (q) =>
        q.eq('membershipId', whose).gte('lastDay', firstDay),
      )
      .take(MAX_OPEN)
    if (
      existing.some(
        (other) =>
          other.cancelledAt === undefined &&
          overlaps(other, { firstDay, lastDay }),
      )
    ) {
      throw new ConvexError('LEAVE_OVERLAPS')
    }

    const now = Date.now()
    const trimmed = note?.trim()
    const leaveId = await ctx.db.insert('leave', {
      businessId,
      membershipId: whose,
      firstDay,
      lastDay,
      kind,
      ...(trimmed ? { note: trimmed } : {}),
      setByMembershipId: env.actor.real._id,
      createdAt: now,
    })
    // Whoever set it knows.
    await ctx.db.insert('leaveSeen', {
      leaveId,
      membershipId: env.actor.real._id,
      seenAt: now,
    })
    await recordAudit(ctx, forSelf(env.actor.real._id), {
      businessId,
      action: 'leave.add',
      entityType: 'leave',
      entityId: leaveId,
      meta: { membershipId: whose, firstDay, lastDay },
      at: now,
    })

    // Everyone else is emailed as well as told in the app (R6b, D10).
    const business = await ctx.db.get(businessId)
    const leave = await ctx.db.get(leaveId)
    const setter = await ctx.db.get(env.actor.real._id)
    if (business && leave && setter) {
      await queueLeaveSet(ctx, {
        business,
        leave,
        personName: await personName(ctx, member),
        setBy: setter._id,
        setByName: await personName(ctx, setter),
        kindLabel: LEAVE_KIND_LABEL[kind],
        jobs: (
          await jobsDuring(ctx, businessId, whose, leave, business.timezone)
        ).length,
        today: dayKeyOf(now, business.timezone),
      })
    }
    return leaveId
  },
})

/**
 * Back early: the leave ends the day before `today`. One that has not begun
 * yet is cancelled instead — there is nothing to end.
 */
export const endEarly = mutation({
  args: {
    businessId: v.id('businesses'),
    leaveId: v.id('leave'),
    today: v.string(),
  },
  handler: async (ctx, { businessId, leaveId, today }) => {
    const { env, leave } = await requireOwnLeave(ctx, businessId, leaveId)
    if (leave.lastDay < today) throw new ConvexError('LEAVE_ENDED')
    const now = Date.now()
    const lastDay = addDaysToKey(today, -1)
    if (lastDay < leave.firstDay) {
      await ctx.db.patch(leaveId, { cancelledAt: now })
    } else {
      await ctx.db.patch(leaveId, { lastDay })
    }
    await recordAudit(ctx, forSelf(env.actor.real._id), {
      businessId,
      action: 'leave.end',
      entityType: 'leave',
      entityId: leaveId,
      meta: { from: leave.lastDay, to: lastDay },
      at: now,
    })
  },
})

/** Takes a leave back altogether. Kept, marked, so who set it stays on record. */
export const cancel = mutation({
  args: { businessId: v.id('businesses'), leaveId: v.id('leave') },
  handler: async (ctx, { businessId, leaveId }) => {
    const { env } = await requireOwnLeave(ctx, businessId, leaveId)
    const now = Date.now()
    await ctx.db.patch(leaveId, { cancelledAt: now })
    await recordAudit(ctx, forSelf(env.actor.real._id), {
      businessId,
      action: 'leave.cancel',
      entityType: 'leave',
      entityId: leaveId,
      at: now,
    })
  },
})

/** Puts a leave's notice away for this person, on every device. */
export const dismiss = mutation({
  args: { businessId: v.id('businesses'), leaveId: v.id('leave') },
  handler: async (ctx, { businessId, leaveId }) => {
    const env = await requireActor(ctx, businessId)
    const leave = await ctx.db.get(leaveId)
    if (!leave || leave.businessId !== businessId) return
    const me = env.actor.real._id
    const seen = await ctx.db
      .query('leaveSeen')
      .withIndex('by_member_leave', (q) =>
        q.eq('membershipId', me).eq('leaveId', leaveId),
      )
      .first()
    if (seen) return
    await ctx.db.insert('leaveSeen', {
      leaveId,
      membershipId: me,
      seenAt: Date.now(),
    })
  },
})
