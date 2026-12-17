import { fieldsOf } from './index'
import {
  USUAL_LISTS,
  tidyUsualRows,
  usualRowKey,
} from '../../../convex/lib/usualTreatment'
import { findJobType, splitJobTypes } from '../../../convex/lib/jobTypes'
import type { JobTypeEntry } from '../../../convex/lib/jobTypes'
import type { UsualList, UsualRow } from '../../../convex/lib/usualTreatment'
import type { CellDef, FieldDef, RepeaterRow, ReportTemplate } from './types'

/**
 * How a service's usual treatment (`convex/lib/usualTreatment.ts`) meets a
 * form: the table it fills, a report's rows read back into one, and the rows a
 * new report starts with.
 */

export type TreatmentTable = Extract<FieldDef, { kind: 'repeater' }>

const isUsualList = (key: string | undefined): key is UsualList =>
  (USUAL_LISTS as ReadonlyArray<string>).includes(key ?? '')

function listOf(cell: CellDef): UsualList | null {
  const key = 'optionsFrom' in cell ? cell.optionsFrom : undefined
  return cell.kind === 'checks' && isUsualList(key) ? key : null
}

/**
 * The form's treatment table: the repeater one of whose columns chooses from
 * the treatments list — the same binding that ticks a job's treatment.
 */
export function treatmentTableOf(
  template: ReportTemplate,
): TreatmentTable | null {
  return fieldsOf(template).find(isTreatmentTable) ?? null
}

export function isTreatmentTable(field: FieldDef): field is TreatmentTable {
  return (
    field.kind === 'repeater' &&
    field.columns.some((cell) => listOf(cell) === 'treatments')
  )
}

function answersIn(value: unknown): Array<string> {
  return Array.isArray(value)
    ? value.filter((answer): answer is string => typeof answer === 'string')
    : []
}

/** A report's table, as a usual treatment: "Make this the usual". */
export function usualRowsFromReport(
  table: TreatmentTable,
  rows: unknown,
): Array<UsualRow> {
  const read = (Array.isArray(rows) ? rows : []).map((row: RepeaterRow) => {
    const usual: Partial<Record<UsualList, Array<string>>> = {}
    for (const cell of table.columns) {
      const list = listOf(cell)
      if (list)
        usual[list] = [...(usual[list] ?? []), ...answersIn(row[cell.key])]
    }
    return usual
  })
  return tidyUsualRows(read) ?? []
}

/**
 * The rows a new report starts with: each usual row in the form's own columns,
 * keeping only answers this form still offers — an option renamed or removed
 * since is dropped, not printed — and a row with nothing left gone.
 */
export function usualRowsForTable(
  table: TreatmentTable,
  usual: ReadonlyArray<UsualRow>,
): Array<RepeaterRow> {
  const rows: Array<RepeaterRow> = []
  const seen = new Set<string>()
  for (const from of usual) {
    const row: RepeaterRow = { _id: crypto.randomUUID() }
    const kept = {} as Record<UsualList, Array<string>>
    for (const list of USUAL_LISTS) kept[list] = []
    for (const cell of table.columns) {
      const list = listOf(cell)
      if (!list) continue
      const offered = new Set(
        'options' in cell ? cell.options.map((option) => option.value) : [],
      )
      const answers = from[list].filter((answer) => offered.has(answer))
      if (answers.length === 0) continue
      row[cell.key] = answers
      kept[list] = answers
    }
    if (USUAL_LISTS.every((list) => kept[list].length === 0)) continue
    const key = usualRowKey(kept)
    if (seen.has(key)) continue
    seen.add(key)
    rows.push(row)
  }
  return rows
}

/**
 * Every usual row of a job's services, in the order they are listed: "General
 * Pest Control, Rodents" starts with both, a row they share once.
 */
export function usualForJobType(
  jobType: string | undefined,
  jobTypes: ReadonlyArray<Pick<JobTypeEntry, 'name' | 'formerNames' | 'usual'>>,
): Array<UsualRow> {
  const rows: Array<UsualRow> = []
  const seen = new Set<string>()
  for (const service of splitJobTypes(jobType)) {
    for (const row of findJobType(jobTypes, service)?.usual ?? []) {
      const key = usualRowKey(row)
      if (seen.has(key)) continue
      seen.add(key)
      rows.push(row)
    }
  }
  return rows
}
