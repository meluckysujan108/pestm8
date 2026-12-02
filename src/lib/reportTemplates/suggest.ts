import { findJobType, splitJobTypes } from '../../../convex/lib/jobTypes'
import type { JobTypeEntry } from '../../../convex/lib/jobTypes'
import { CREATABLE_TEMPLATES } from './index'
import type { TemplateId } from './types'
import type { Id } from '../../../convex/_generated/dataModel'

/**
 * What the app knows about a job before the technician types anything.
 *
 * Two small vocabularies map the schedule's words onto the forms' words. They
 * are separate because they answer different questions — which form to start,
 * and which treatment that job records — and because only one of them touches
 * wording the business owns: a treatment name is a business's own option list
 * and may be renamed, so every value here is checked against the template's
 * live options before it is used (`seedFromContext`), never trusted blind.
 */

/**
 * The form a job of this type usually produces.
 *
 * A suggestion, not a rule: the picker still offers every form, and a
 * technician who starts the "wrong" one has lost nothing. Absent job types
 * (Bed Bugs) fall through to no suggestion rather than to a wrong one.
 *
 * A job for several services asks this of each (`suggestReports`): a general
 * pest treatment with a termite inspection is a Service Report AND a Timber
 * Pest Inspection.
 */
const TEMPLATE_BY_JOB_TYPE: Partial<Record<string, TemplateId>> = {
  'General Pest Control': 'serviceReport',
  Rodents: 'serviceReport',
  Ants: 'serviceReport',
  Cockroaches: 'serviceReport',
  Spiders: 'serviceReport',
  Wasps: 'serviceReport',
  'Termite Inspection': 'timberPestInspection',
  'Termite Treatment': 'termiteManagementCert',
}

/**
 * A business's own list of job types (Settings → Job types), as far as the
 * suggestions need it: each service's form, and the names it used to have.
 * Left out, every service is read against the built-in table below.
 */
export type JobTypeList = ReadonlyArray<
  Pick<JobTypeEntry, 'name' | 'report' | 'customTemplateId' | 'formerNames'>
>

/**
 * A form a service produces: one of the standard forms, or one of the
 * business's own templates (Settings → Job types).
 */
export type SuggestedForm =
  | { templateId: TemplateId }
  | { templateId: 'custom'; customTemplateId: Id<'customReportTemplates'> }

export const builtinKey = (templateId: string) => `builtin:${templateId}`
export const customKey = (customTemplateId: string) =>
  `custom:${customTemplateId}`

/** One handle for a form of either kind: the picker's row keys. */
export function formKey(form: SuggestedForm): string {
  return form.templateId === 'custom'
    ? customKey(form.customTemplateId)
    : builtinKey(form.templateId)
}

/**
 * One service's form, or null when it has none.
 *
 * The business's own list answers first — the owner chose each service's
 * form there, "No report" included, or one of its own templates. A service
 * the list does not have (typed into a job, or read with no list at hand)
 * falls back to the table and the wording rules below, as every service
 * always did.
 *
 * One of the business's own templates is suggested whatever state it is in:
 * whether it can still be started (archived, deleted) is for whoever has the
 * business's templates at hand to say (`pickerSections`, `StartReportButtons`,
 * `jobFormDue` on the server).
 */
function formForService(
  service: string,
  jobTypes?: JobTypeList,
): SuggestedForm | null {
  const entry = jobTypes ? findJobType(jobTypes, service) : undefined
  if (entry) {
    if (entry.report === 'none') return null
    if (entry.report === 'custom') {
      return entry.customTemplateId === undefined
        ? null
        : { templateId: 'custom', customTemplateId: entry.customTemplateId }
    }
    const templateId = entry.report
    return CREATABLE_TEMPLATES.some((t) => t.id === templateId)
      ? { templateId }
      : null
  }
  const templateId = standardFormFor(service)
  return templateId ? { templateId } : null
}

/** The standard form a service's name points to, when the list has no say. */
function standardFormFor(service: string): TemplateId | null {
  const direct = lookUp(TEMPLATE_BY_JOB_TYPE, service)
  // Never suggest a form that can no longer be started — a retired template
  // would send the technician into a picker that refuses them.
  if (direct && CREATABLE_TEMPLATES.some((t) => t.id === direct)) return direct
  // A business that renames a job type ("Rodent Bait Top-Up") still gets the
  // obvious answer, without a table entry per wording.
  const lower = service.toLowerCase()
  if (lower.includes('termite') && lower.includes('inspect'))
    return 'timberPestInspection'
  if (lower.includes('termite')) return 'termiteManagementCert'
  if (lower.includes('timber') || lower.includes('borer'))
    return 'timberPestInspection'
  return null
}

/** A form a job produces, and which of the job's services it is for. */
export type ReportSuggestion = SuggestedForm & { services: Array<string> }

/**
 * Every form a job's services produce, each once, in the order the services
 * are listed — so the first is the one the job's first service needs.
 */
export function suggestReports(
  jobType: string | undefined,
  jobTypes?: JobTypeList,
): Array<ReportSuggestion> {
  const suggestions: Array<ReportSuggestion> = []
  for (const service of splitJobTypes(jobType)) {
    const form = formForService(service, jobTypes)
    if (!form) continue
    const known = suggestions.find((s) => formKey(s) === formKey(form))
    if (known) known.services.push(service)
    else suggestions.push({ ...form, services: [service] })
  }
  return suggestions
}

/**
 * The standard forms alone, in the same order: what a service's name
 * produces where a business's own templates are not in play (a new
 * service's guessed form in Settings, the tests). Whether a job is held up
 * for a report reads every form, the business's own included
 * (`jobFormDue` in convex/lib/jobForms.ts).
 */
export function suggestTemplates(
  jobType: string | undefined,
  jobTypes?: JobTypeList,
): Array<TemplateId> {
  return suggestReports(jobType, jobTypes).flatMap((s) =>
    s.templateId === 'custom' ? [] : [s.templateId],
  )
}

/** The first of them: the form a job of one service produces. */
export function suggestTemplate(
  jobType: string | undefined,
  jobTypes?: JobTypeList,
): TemplateId | null {
  return suggestTemplates(jobType, jobTypes)[0] ?? null
}

/**
 * The treatment a job of this type records on a service report, in the Service
 * Report's own words.
 *
 * Only the unambiguous ones. "Rodents" is a treatment on the form; "Bed Bugs"
 * is not on it at all, and guessing "Other" would be a wrong answer dressed as
 * a helpful one — the technician can see the list.
 */
const TREATMENT_BY_JOB_TYPE: Partial<Record<string, string>> = {
  'General Pest Control': 'General Pest Control',
  Rodents: 'Rodents',
  Ants: 'Ant Full Block Spray',
  Cockroaches: 'Cockroach Treatment',
  Spiders: 'Spider Spray External',
  Wasps: 'Wasps',
}

/**
 * Every treatment a job's services record, each once, in the order the
 * services are listed: "General Pest Control, Rodents" starts a service
 * report on both.
 */
export function treatmentsForJobType(
  jobType: string | undefined,
  jobTypes?: JobTypeList,
): Array<string> {
  const treatments: Array<string> = []
  for (const service of splitJobTypes(jobType)) {
    // A service renamed in Settings keeps the treatment of the name it had:
    // "Rodent Baiting", once "Rodents", still ticks Rodents.
    const entry = jobTypes ? findJobType(jobTypes, service) : undefined
    const names = entry
      ? [service, entry.name, ...entry.formerNames]
      : [service]
    const treatment = names
      .map((name) => lookUp(TREATMENT_BY_JOB_TYPE, name))
      .find((found) => found !== undefined)
    if (treatment && !treatments.includes(treatment)) treatments.push(treatment)
  }
  return treatments
}

/** The first of them: the treatment a job of one service records. */
export function treatmentForJobType(
  jobType: string | undefined,
  jobTypes?: JobTypeList,
): string | null {
  return treatmentsForJobType(jobType, jobTypes)[0] ?? null
}

/**
 * A table's entry for a service as someone typed it: in any case ("rodents"
 * is Rodents), and never an entry it inherits — looked up plainly, "toString"
 * finds a function.
 */
function lookUp<T>(
  table: Partial<Record<string, T>>,
  service: string,
): T | undefined {
  const wanted = service.toLowerCase()
  for (const [name, value] of Object.entries(table)) {
    if (name.toLowerCase() === wanted) return value
  }
  return undefined
}
