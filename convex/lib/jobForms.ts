import { suggestReports } from '../../src/lib/reportTemplates/suggest'
import type { JobTypeEntry } from './jobTypes'
import type { Id } from '../_generated/dataModel'
import type { QueryCtx } from '../_generated/server'

/**
 * Whether a job should leave a report behind: any of its services produces a
 * form that can still be started. A standard form always can (`suggest.ts`
 * leaves out a retired one); one of the business's own templates can while it
 * is still the business's and not archived. A service whose template was
 * archived suggests nothing, so it holds nothing up either: a job could
 * otherwise wait for a form nobody can start.
 *
 * The rule completing a job uses (`assertReportIssued` in jobs.ts), and the
 * Paperwork card's "should have one" (`analytics.paperwork`). `startable`
 * remembers each template read, for a caller asking about many jobs.
 */
export async function jobFormDue(
  ctx: QueryCtx,
  businessId: Id<'businesses'>,
  jobType: string,
  jobTypes: ReadonlyArray<JobTypeEntry>,
  startable: Map<Id<'customReportTemplates'>, Promise<boolean>> = new Map(),
): Promise<boolean> {
  for (const form of suggestReports(jobType, jobTypes)) {
    if (form.templateId !== 'custom') return true
    // The read itself is remembered, not its answer: callers ask about many
    // jobs at once, and every one would otherwise miss and read the row.
    let ok = startable.get(form.customTemplateId)
    if (ok === undefined) {
      ok = ctx.db
        .get(form.customTemplateId)
        .then(
          (template) =>
            template !== null &&
            template.businessId === businessId &&
            template.archivedAt === undefined,
        )
      startable.set(form.customTemplateId, ok)
    }
    if (await ok) return true
  }
  return false
}
