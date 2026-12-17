/**
 * A service's usual treatment (Settings → Job types): the rows a new report for
 * it starts with in its "Treatment, product(s) and quantities applied" table,
 * as a suggestion the technician confirms (`seed.ts`, source 'usual').
 *
 * Kept by the four lists the table's columns choose from, not by form or by
 * revision. A business's own form binds its columns to the same lists as the
 * Service Report (`optionsFrom`), so one usual treatment serves both, and a
 * form republished with a new version keeps it. What a form no longer offers
 * is dropped when a report is seeded (`usualRowsForField`), never printed.
 *
 * Pure, and imported by both sides: the server checks what is saved, the
 * Settings editor stops at the same limits.
 */

/** The lists a usual row holds, in the order the table's columns show them. */
export const USUAL_LISTS = [
  'treatments',
  'products',
  'quantities',
  'methods',
] as const

export type UsualList = (typeof USUAL_LISTS)[number]

/** One row of the table, each cell the answers ticked from its list. */
export type UsualRow = Record<UsualList, ReadonlyArray<string>>

/** A table a technician would recognise, not the whole product list. */
export const MAX_USUAL_ROWS = 10
/** Answers in one cell: a mix, not every product on the shelf. */
export const MAX_USUAL_ANSWERS = 30
/** As long as an option may be (`MAX_OPTION_LENGTH`). */
export const MAX_USUAL_ANSWER_LENGTH = 200

/**
 * What is kept from what was sent: each answer trimmed and once, blank rows
 * gone, identical rows once. Null when something is past a limit, which the
 * editor never sends.
 */
export function tidyUsualRows(
  rows: ReadonlyArray<Partial<Record<UsualList, ReadonlyArray<string>>>>,
): Array<UsualRow> | null {
  const kept: Array<UsualRow> = []
  const seen = new Set<string>()
  for (const row of rows) {
    const tidy = {} as Record<UsualList, Array<string>>
    for (const list of USUAL_LISTS) {
      const answers: Array<string> = []
      for (const raw of row[list] ?? []) {
        const answer = raw.trim()
        if (answer.length > MAX_USUAL_ANSWER_LENGTH) return null
        if (answer !== '' && !answers.includes(answer)) answers.push(answer)
      }
      if (answers.length > MAX_USUAL_ANSWERS) return null
      tidy[list] = answers
    }
    if (USUAL_LISTS.every((list) => tidy[list].length === 0)) continue
    const key = usualRowKey(tidy)
    if (seen.has(key)) continue
    seen.add(key)
    kept.push(tidy)
  }
  return kept.length > MAX_USUAL_ROWS ? null : kept
}

/** Two rows that tick the same answers are one row, whatever their order. */
export function usualRowKey(row: UsualRow): string {
  return JSON.stringify(USUAL_LISTS.map((list) => [...row[list]].sort()))
}
