import { matchesAllWords } from '../searchMatch'
import { builtinKey, customKey, formKey } from './suggest'
import type { ReportSuggestion } from './suggest'
import type { TemplateId } from './types'
import type { Id } from '../../../convex/_generated/dataModel'

/**
 * What the template picker offers (`TemplatePicker`): the business's own
 * templates, then the standard forms, with the ones this visit most likely
 * needs lifted above both as Suggested, each saying why.
 *
 * Pure, so the order and the reasons are tested here rather than read off a
 * screen.
 */

/** A template the picker can start: a standard form, or one of the
 * business's own. `key` is the one handle for both. */
export type PickerTemplate =
  | {
      key: string
      kind: 'builtin'
      templateId: TemplateId
      name: string
      legalBasis: string
    }
  | {
      key: string
      kind: 'custom'
      customTemplateId: Id<'customReportTemplates'>
      name: string
      legalBasis: string
    }

/** A row of the picker: a template, and under Suggested why it is there. */
export type PickerRow = PickerTemplate & { reasons: Array<string> }

export type PickerSections = {
  suggested: Array<PickerRow>
  yours: Array<PickerRow>
  standard: Array<PickerRow>
}

export { builtinKey, customKey }

/** Past this many templates in all, the picker offers a search. */
export const PICKER_SEARCH_AFTER = 6

/**
 * The most rows Suggested holds: what the visit's services produce, and the
 * form last finished at the address. A visit whose services need more forms
 * than that lists them all, and the address's then waits in its own group.
 */
const SUGGESTED_MAX = 2

/**
 * The standard forms as offered, and the business's own: archived ones left
 * out (a report already using one keeps working), the rest A–Z, which is
 * how anyone looks for a name they gave.
 */
export function pickerTemplates(
  builtIns: ReadonlyArray<{
    id: TemplateId | 'custom'
    name: string
    legalBasis: string
  }>,
  custom: ReadonlyArray<{
    _id: Id<'customReportTemplates'>
    name: string
    legalBasis: string
    archivedAt?: number
  }>,
): { standard: Array<PickerTemplate>; yours: Array<PickerTemplate> } {
  return {
    // 'custom' is the kind of every business's own, never a form itself.
    standard: builtIns.flatMap((template): Array<PickerTemplate> =>
      template.id === 'custom'
        ? []
        : [
            {
              key: builtinKey(template.id),
              kind: 'builtin',
              templateId: template.id,
              name: template.name,
              legalBasis: template.legalBasis,
            },
          ],
    ),
    yours: custom
      .filter((template) => template.archivedAt === undefined)
      .map((template): PickerTemplate => ({
        key: customKey(template._id),
        kind: 'custom',
        customTemplateId: template._id,
        name: template.name,
        legalBasis: template.legalBasis,
      }))
      .sort((a, b) =>
        a.name.localeCompare(b.name, 'en-AU', { sensitivity: 'base' }),
      ),
  }
}

/**
 * The picker's three groups. Suggested first: each form the visit's
 * services produce, first service first ("For Rodents"), then the one last
 * finished at the address ("Last used here, Tue 3 Nov"), its reason
 * added to the row it already is when the two agree. A suggested template
 * is not listed again below.
 *
 * `query` narrows all three, every word matching the name or the legal
 * basis, in any order.
 */
export function pickerSections({
  standard,
  yours,
  forServices,
  lastHere,
  hidden,
  query = '',
}: {
  standard: ReadonlyArray<PickerTemplate>
  yours: ReadonlyArray<PickerTemplate>
  /** What the visit's services produce (`suggestReports`). */
  forServices: ReadonlyArray<ReportSuggestion>
  /** The template last finished here, and the words that say so. */
  lastHere: { key: string; reason: string } | null
  /**
   * Standard forms the business left out of the picker (Templates → a
   * built-in's Settings), by key. Still suggested where a service makes one
   * or it was last used here: a visit is never left without its form.
   */
  hidden?: ReadonlySet<string>
  query?: string
}): PickerSections {
  const offered = new Map(
    [...yours, ...standard].map((template) => [template.key, template]),
  )
  const suggested: Array<PickerRow> = []
  for (const suggestion of forServices) {
    // One of the business's own that is archived or gone is not offered,
    // so not suggested either.
    const template = offered.get(formKey(suggestion))
    if (!template) continue
    suggested.push({
      ...template,
      reasons: [`For ${suggestion.services.join(', ')}`],
    })
  }
  if (lastHere) {
    const known = suggested.find((row) => row.key === lastHere.key)
    const template = offered.get(lastHere.key)
    if (known) known.reasons.push(lastHere.reason)
    else if (template && suggested.length < SUGGESTED_MAX) {
      suggested.push({ ...template, reasons: [lastHere.reason] })
    }
  }

  const lifted = new Set(suggested.map((row) => row.key))
  const matches = (row: PickerRow) =>
    matchesAllWords(`${row.name} ${row.legalBasis}`, query)
  const rest = (list: ReadonlyArray<PickerTemplate>) =>
    list
      .filter((template) => !lifted.has(template.key))
      .map((template): PickerRow => ({ ...template, reasons: [] }))
      .filter(matches)
  return {
    suggested: suggested.filter(matches),
    yours: rest(yours),
    standard: rest(standard).filter((row) => !hidden?.has(row.key)),
  }
}

/** A report at the address, as `reports.listByProperty` lists it. */
export type ReportHere = {
  status: string
  template: string
  customTemplateId?: string
  jobId?: string
  finalisedAt?: number
  createdAt: number
}

/**
 * The template of the report finished most recently at the address, if the
 * picker still offers it: a monthly bait-station round is the same form
 * every visit. Never this visit's own (that is not "last visit"), and never
 * an older one standing in for a newest whose template has gone: that
 * would say "last" about a visit that wasn't.
 */
export function lastFinishedHere(
  reports: ReadonlyArray<ReportHere>,
  offered: ReadonlySet<string>,
  exceptJobId?: string,
): { key: string; at: number } | null {
  let newest: ReportHere | null = null
  for (const report of reports) {
    if (report.status !== 'finalised') continue
    if (exceptJobId !== undefined && report.jobId === exceptJobId) continue
    const at = report.finalisedAt ?? report.createdAt
    if (!newest || at > (newest.finalisedAt ?? newest.createdAt)) {
      newest = report
    }
  }
  if (!newest) return null
  const key =
    newest.template === 'custom'
      ? newest.customTemplateId !== undefined
        ? customKey(newest.customTemplateId)
        : null
      : builtinKey(newest.template)
  if (key === null || !offered.has(key)) return null
  return {
    key,
    at: newest.finalisedAt ?? newest.createdAt,
  }
}
