// @vitest-environment node
import { describe, expect, test } from 'vitest'
import { jobNoteLine } from './jobNoteLine'
import type { NoteForLine } from './jobNoteLine'

/** The job sheet's note strip, from the notes its Notes tab lists first. */

const note = (extra: Partial<NoteForLine> = {}): NoteForLine => ({
  title: 'Gate',
  preview: 'Code 4471, dog in the yard',
  updatedAt: 1_000,
  ...extra,
})

describe('the latest note line', () => {
  test('nothing until both lists are in, so it never shows one note and swaps it', () => {
    expect(jobNoteLine(undefined, [note()])).toBeUndefined()
    expect(jobNoteLine([note()], undefined)).toBeUndefined()
  })

  test('nothing when there are no notes', () => {
    expect(jobNoteLine([], [])).toBeUndefined()
  })

  test('its title, then the start of what it says', () => {
    expect(jobNoteLine([note()], [])).toBe('Gate · Code 4471, dog in the yard')
    expect(jobNoteLine([], [note({ title: '' })])).toBe(
      'Code 4471, dog in the yard',
    )
    expect(jobNoteLine([note({ preview: '  ' })], [])).toBe('Gate')
  })

  test('the one most recently edited, the site’s or this visit’s', () => {
    const site = note({ title: 'Site', updatedAt: 1_000 })
    const visit = note({ title: 'Visit', updatedAt: 2_000 })
    expect(jobNoteLine([site], [visit])).toMatch(/^Visit/)
    expect(jobNoteLine([{ ...site, updatedAt: 3_000 }], [visit])).toMatch(
      /^Site/,
    )
  })

  test('a pinned note first, however old', () => {
    const pinned = note({ title: 'Pinned', updatedAt: 1, pinnedAt: 1 })
    const fresh = note({ title: 'Fresh', updatedAt: 9_000 })
    expect(jobNoteLine([fresh], [pinned])).toMatch(/^Pinned/)
  })

  test('a note begun and left empty, or binned, never hides one that says something', () => {
    const empty = note({ title: ' ', preview: '', updatedAt: 9_000 })
    const binned = note({ title: 'Binned', updatedAt: 8_000, deletedAt: 8_500 })
    const kept = note({ title: 'Kept', updatedAt: 1_000 })
    expect(jobNoteLine([empty, binned], [kept])).toMatch(/^Kept/)
    expect(jobNoteLine([empty, binned], [])).toBeUndefined()
  })
})
