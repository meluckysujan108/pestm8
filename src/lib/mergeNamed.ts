/**
 * One person's Reports list: the pages of the reports they wrote, with the
 * reports someone else wrote that name them (`reports.listNamed`, six changes
 * plan R5) placed among them in the list's own order.
 *
 * The named ones arrive all at once and the pages one at a time, so a named
 * report that would sort after the last page loaded waits for the page that
 * reaches it — otherwise it would sit at the foot of the list and jump when
 * the next page landed above it.
 */

type Listed = {
  _id: string
  createdAt: number
  updatedAt?: number
}

export type ListSort = 'updated' | 'newest' | 'oldest'

/** Where a row sorts: smaller first. */
function rank(row: Listed, sort: ListSort): number {
  if (sort === 'oldest') return row.createdAt
  if (sort === 'newest') return -row.createdAt
  return -(row.updatedAt ?? row.createdAt)
}

export function mergeNamed<T extends Listed>(
  pages: ReadonlyArray<T>,
  named: ReadonlyArray<T>,
  sort: ListSort,
  /** Whether more pages are still to come. */
  more: boolean,
): Array<T> {
  if (named.length === 0) return [...pages]
  const listed = new Set(pages.map((row) => row._id))
  const last = pages.at(-1)
  const reached = named.filter(
    (row) =>
      !listed.has(row._id) &&
      (!more || (last !== undefined && rank(row, sort) <= rank(last, sort))),
  )
  if (reached.length === 0) return [...pages]

  // Both are already in order: a merge keeps the pages' own order exactly,
  // ties and all.
  const merged: Array<T> = []
  let n = 0
  for (const row of pages) {
    while (n < reached.length && rank(reached[n], sort) < rank(row, sort)) {
      merged.push(reached[n++])
    }
    merged.push(row)
  }
  while (n < reached.length) merged.push(reached[n++])
  return merged
}
