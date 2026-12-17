import { alsoKey, alsoNamed } from '../../src/lib/reportTemplates/technicians'
import { canDispatchTo } from './capabilities'
import type { ReadActor } from './capabilities'
import { alsoGoingOf } from './jobPeople'
import { factsFromMembership } from './membershipFacts'
import type { Doc, Id } from '../_generated/dataModel'
import type { MutationCtx, QueryCtx } from '../_generated/server'

/**
 * Who a report names as having done the work, kept as rows (`reportPeople`)
 * so a person's Reports list, and whether they may open one, can find a
 * report someone else wrote that names them (six changes plan, R5).
 */

/** More than a form's member fields and their crew could ever name. */
const MAX_ROWS = 32

/**
 * Every membership id the answers name: each `member` field's person, and
 * the people beside the first one's. As stored — not yet checked.
 */
export function namedIds(
  data: Record<string, unknown>,
  memberKeys: ReadonlyArray<string>,
): Array<string> {
  const ids = new Set<string>()
  for (const key of memberKeys) {
    const value = data[key]
    if (typeof value === 'string' && value !== '') ids.add(value)
  }
  if (memberKeys.length > 0) {
    for (const id of alsoNamed(data, memberKeys[0])) ids.add(id)
  }
  return [...ids]
}

/**
 * Make the report's rows exactly the people its answers name, its author
 * apart: rows for the new, none for the gone. Only members of the report's
 * business are kept, whatever the answers hold.
 */
export async function syncReportPeople(
  ctx: MutationCtx,
  report: Pick<Doc<'reports'>, '_id' | 'businessId' | 'authorMembershipId'>,
  data: Record<string, unknown>,
  memberKeys: ReadonlyArray<string>,
): Promise<void> {
  const rows = await ctx.db
    .query('reportPeople')
    .withIndex('by_report', (q) => q.eq('reportId', report._id))
    .take(MAX_ROWS)
  const have = new Map(rows.map((row) => [row.membershipId as string, row]))

  const want = new Set<Id<'memberships'>>()
  for (const raw of namedIds(data, memberKeys)) {
    const id = ctx.db.normalizeId('memberships', raw)
    if (!id || id === report.authorMembershipId) continue
    // A row already here was checked when it was written.
    if (have.has(id)) {
      want.add(id)
      continue
    }
    const member = await ctx.db.get(id)
    if (member && member.businessId === report.businessId) want.add(id)
  }

  for (const row of rows) {
    if (!want.has(row.membershipId)) await ctx.db.delete(row._id)
  }
  for (const id of want) {
    if (have.has(id)) continue
    await ctx.db.insert('reportPeople', {
      businessId: report.businessId,
      reportId: report._id,
      membershipId: id,
    })
  }
}

/** A report going for good takes its rows with it. */
export async function dropReportPeople(
  ctx: MutationCtx,
  reportId: Id<'reports'>,
): Promise<void> {
  const rows = await ctx.db
    .query('reportPeople')
    .withIndex('by_report', (q) => q.eq('reportId', reportId))
    .take(MAX_ROWS)
  for (const row of rows) await ctx.db.delete(row._id)
}

/** Whether this report names this person (other than as its author). */
export async function isNamedOn(
  ctx: QueryCtx,
  reportId: Id<'reports'>,
  membershipId: Id<'memberships'>,
): Promise<boolean> {
  const row = await ctx.db
    .query('reportPeople')
    .withIndex('by_report_member', (q) =>
      q.eq('reportId', reportId).eq('membershipId', membershipId),
    )
    .first()
  return row !== null
}

/** Everyone on a job, its lead first: who a report on it starts naming. */
export async function everyoneOnJob(
  ctx: QueryCtx,
  job: Pick<Doc<'jobs'>, '_id' | 'assignedMembershipId'>,
): Promise<Array<Id<'memberships'>>> {
  const also = await alsoGoingOf(ctx, job._id)
  return [
    job.assignedMembershipId,
    ...also.filter((id) => id !== job.assignedMembershipId),
  ]
}

/**
 * The people beside the named technician, as the writer may have them.
 *
 * Kept: anyone already on the report, anyone on its job, and anyone the
 * writer could book onto work (`canDispatchTo`: the owner anyone, a
 * contractor their team, everyone else themselves) — the rule jobs use for
 * "Also going". Anyone else is left off rather than refused: this runs on
 * every autosave, and the picker never offers them.
 */
export async function tidyAlso(
  ctx: QueryCtx,
  actor: ReadActor,
  report: Pick<Doc<'reports'>, 'jobId' | 'businessId'>,
  next: Record<string, unknown>,
  previous: Record<string, unknown>,
  firstMemberKey: string | undefined,
): Promise<Record<string, unknown>> {
  if (firstMemberKey === undefined) return next
  const key = alsoKey(firstMemberKey)
  const listed = next[key]
  if (listed === undefined) return next

  const kept: Array<string> = []
  const already = new Set(namedIds(previous, [firstMemberKey]))
  let onJob: Set<string> | null = null
  for (const id of alsoNamed(next, firstMemberKey)) {
    if (already.has(id)) {
      kept.push(id)
      continue
    }
    if (onJob === null) {
      const job = report.jobId ? await ctx.db.get(report.jobId) : null
      onJob = new Set(
        job && job.businessId === report.businessId
          ? await everyoneOnJob(ctx, job)
          : [],
      )
    }
    if (onJob.has(id)) {
      kept.push(id)
      continue
    }
    const membershipId = ctx.db.normalizeId('memberships', id)
    const member = membershipId ? await ctx.db.get(membershipId) : null
    if (member && canDispatchTo(actor, factsFromMembership(member))) {
      kept.push(id)
    }
  }

  const same =
    Array.isArray(listed) &&
    listed.length === kept.length &&
    listed.every((id, i) => id === kept[i])
  return same ? next : { ...next, [key]: kept }
}
