import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { hookHarness } from '#/lib/offline/hooks.fixtures'
import { ADD_AFTER_DRAW_MS } from '#/lib/outbox/latchSlots'
import { useBookedOnShown } from './BookedOn'
import type * as React from 'react'

/**
 * When a card draws its "Booked on" line (2c-J J3): a line in a card moves
 * every card under it, so it comes only with the card's first drawing.
 */

vi.mock('react', async (importOriginal) => {
  const { hookHarness: harness } = await import('#/lib/offline/hooks.fixtures')
  return { ...(await importOriginal<typeof React>()), ...harness.hooks }
})

beforeEach(() => {
  vi.useFakeTimers({ now: 1_000_000 })
})

afterEach(() => {
  hookHarness.mount(() => null)
  vi.useRealTimers()
})

function card(first: boolean | undefined) {
  let flagged = first
  const hook = hookHarness.mount(() => useBookedOnShown(flagged))
  return {
    shown: () => hook.current(),
    set(next: boolean | undefined) {
      flagged = next
      hook.rerender()
    },
  }
}

describe('a card’s flag line', () => {
  test('none while the phone’s bookings can’t be read; read within its first drawing’s window, on', () => {
    const it = card(undefined)
    expect(it.shown()).toBe(false)
    vi.advanceTimersByTime(ADD_AFTER_DRAW_MS)
    it.set(true)
    expect(it.shown()).toBe(true)
  })

  test('the window runs from the card’s first drawing, not from when the phone’s bookings are read: read late, no line under the thumb until it is drawn afresh', () => {
    const it = card(undefined)
    vi.advanceTimersByTime(5_000)
    it.set(true)
    expect(it.shown()).toBe(false)
    vi.advanceTimersByTime(60_000)
    it.set(true)
    expect(it.shown()).toBe(false)
    expect(card(true).shown()).toBe(true)
  })

  test('a card never flagged draws once: nothing written as it draws, read or not', () => {
    card(false)
    expect(hookHarness.renders).toBe(1)
    const it = card(undefined)
    it.set(false)
    expect(hookHarness.renders).toBe(2)
  })

  test('flagged within ADD_AFTER_DRAW_MS of its first drawing: on, and it stays', () => {
    const it = card(false)
    vi.advanceTimersByTime(ADD_AFTER_DRAW_MS)
    it.set(true)
    expect(it.shown()).toBe(true)
    vi.advanceTimersByTime(60_000)
    it.set(true)
    expect(it.shown()).toBe(true)
  })

  test('flagged later, under the person’s eyes: not until the card is drawn afresh', () => {
    const it = card(false)
    vi.advanceTimersByTime(ADD_AFTER_DRAW_MS + 1)
    it.set(true)
    expect(it.shown()).toBe(false)
    expect(card(true).shown()).toBe(true)
  })

  test('Got it, or its seven days: off at once, and not back on its own', () => {
    const it = card(true)
    expect(it.shown()).toBe(true)
    vi.advanceTimersByTime(60_000)
    it.set(false)
    expect(it.shown()).toBe(false)
    it.set(true)
    expect(it.shown()).toBe(false)
  })
})
