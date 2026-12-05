import { MAX_JOB_NOTES_LENGTH } from '../../convex/lib/jobNotes'

/**
 * The caller's line in a job's notes ("Caller: Tom Nguyen, 0499 888 777"),
 * put first and taken off again. Apart from the matcher's words for who
 * rang (clientMatchRows.ts `callerLine`), which say what the line is: a
 * booking kept on the phone puts one in as it is sent (2c-J J3), and the
 * outbox's sender never loads the matcher.
 */

/**
 * Notes with the caller's line first, where it fits: never past the notes'
 * limit (`MAX_JOB_NOTES_LENGTH`), so nothing claims a line was added that
 * wasn't, and never twice.
 */
export function withCallerLine(notes: string, line: string | null): string {
  if (!line) return notes
  if (notes.split('\n')[0].trim() === line) return notes
  const next = notes.trim() === '' ? line : `${line}\n${notes}`
  return next.length <= MAX_JOB_NOTES_LENGTH ? next : notes
}

/**
 * Notes with the caller's line a fix put first (`line`) taken off again,
 * while it is still there as it was put: another fix says who rang afresh,
 * and a booking taken back to the New client tab is the caller's own. A line
 * the person has since edited is theirs, and stays.
 */
export function withoutCallerLine(notes: string, line: string | null): string {
  if (!line) return notes
  const [first, ...rest] = notes.split('\n')
  return first.trim() === line ? rest.join('\n') : notes
}
