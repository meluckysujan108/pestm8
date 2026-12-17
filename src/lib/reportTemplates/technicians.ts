import type { FieldDef } from './types'

/**
 * Several technicians on one report (six changes plan, R5).
 *
 * A form names who did the work in a `member` field: one person, whose name
 * and licence print and who signs. The people who worked beside them are kept
 * beside that answer, under `<key>__also`, a list of membership ids — in the
 * answers, so the builder saves, merges, keeps offline and amends them as it
 * does every other answer, and outside any key a form declares, so a phone
 * still on an older build keeps the named technician and leaves the list
 * alone (`pruneHidden` keeps keys a form does not declare).
 *
 * Only the form's first `member` field takes others: the technician on a
 * Service Report, the installer on a certificate, the inspector on a timber
 * pest inspection. A Service Report prints each of them with their licence;
 * a certificate or an inspection, legally its one licensed person's, prints
 * them as "Assisted by" (D4). The person named still signs, alone (D3), and
 * only they are checked as a regulated document's holder (`namedMembers`).
 */

export const ALSO_SUFFIX = '__also'

/** Most people beside the named one: a crew, not the business. */
export const MAX_ALSO = 6

export const alsoKey = (key: string) => `${key}${ALSO_SUFFIX}`

/** The key of the first `member` field among these: the one that may name
 * others. */
export function firstMemberKey(fields: Iterable<FieldDef>): string | undefined {
  for (const field of fields) {
    if (field.kind === 'member') return field.key
  }
  return undefined
}

/**
 * The people beside the one a member field names, as stored: each once, never
 * the named person, at most MAX_ALSO, only ids.
 */
export function alsoNamed(
  data: Record<string, unknown>,
  key: string,
): Array<string> {
  const listed = data[alsoKey(key)]
  if (!Array.isArray(listed)) return []
  const named = data[key]
  const kept: Array<string> = []
  for (const id of listed) {
    if (typeof id !== 'string' || id === '' || id === named) continue
    if (!kept.includes(id)) kept.push(id)
    if (kept.length === MAX_ALSO) break
  }
  return kept
}

/**
 * What a member field's answer reads as, for printing: the named person, then
 * the others, or the named person alone as it always was.
 */
export function memberAnswer(
  data: Record<string, unknown>,
  key: string,
): unknown {
  const named = data[key]
  const also = alsoNamed(data, key)
  return typeof named === 'string' && also.length > 0 ? [named, ...also] : named
}

/** A role a form's own licence holder has, beside whom others assist. */
export function assistsOnly(field: { roleWord?: string }): boolean {
  return field.roleWord === 'Inspector' || field.roleWord === 'Installer'
}
