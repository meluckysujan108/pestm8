/**
 * What the job sheet's note strip says (`JobNoteStrip`): of every note the
 * Notes tab lists first — what to know before going in (the site's and the
 * client's) and this visit's own — the one pinned, else the one most recently
 * edited, as Notes orders them. A note begun and left empty says nothing, and
 * must not hide one that does. Its words as the job card has a note's: its
 * title, then the start of what it says.
 *
 * Undefined while either list is still on its way, so the strip never shows
 * one note and then swaps it for another, and when there is nothing to say.
 */
export function jobNoteLine(
  standing: ReadonlyArray<NoteForLine> | undefined,
  thisVisit: ReadonlyArray<NoteForLine> | undefined,
): string | undefined {
  if (standing === undefined || thisVisit === undefined) return undefined
  const top = [...standing, ...thisVisit]
    .filter(
      (note) =>
        note.deletedAt === undefined &&
        (note.title.trim() !== '' || note.preview.trim() !== ''),
    )
    .sort((a, b) => {
      const pin =
        Number(b.pinnedAt !== undefined) - Number(a.pinnedAt !== undefined)
      return pin !== 0 ? pin : b.updatedAt - a.updatedAt
    })
    .at(0)
  if (!top) return undefined
  return (
    [top.title.trim(), top.preview.trim()].filter(Boolean).join(' · ') ||
    undefined
  )
}

export type NoteForLine = {
  title: string
  preview: string
  pinnedAt?: number
  updatedAt: number
  deletedAt?: number
}
