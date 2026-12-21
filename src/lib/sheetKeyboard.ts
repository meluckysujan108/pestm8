import { useCallback, useRef } from 'react'
import { isAppleTouch } from './device'
import { measureFixedBox } from './fixedBox'

/**
 * A sheet with the phone's keyboard up: sat on the keyboard, no taller than
 * what is left to see above it, its body scrolling the field being typed in
 * into view. `SheetShell` follows the keyboard with this, not with Vaul's
 * own `repositionInputs`.
 *
 * Vaul takes the keyboard's height as `innerHeight − visualViewport.height`.
 * From iOS 27, `innerHeight` shrinks with the keyboard too, so that is 0, and
 * Vaul held a tall sheet at its full height, sat on the keyboard: New Job's
 * title, ✕, Client and Property went off the top of the screen as Price was
 * tapped, and nothing scrolled until the keyboard was put away (iOS 27.2
 * simulator, Safari and the Home Screen app, 23 Nov 2026). Earlier iOS keeps
 * `innerHeight` and moves the visual viewport instead, which Vaul read with a
 * guess — a jump of 60px or more flips "the keyboard is open" — that a
 * letters-to-number-pad switch or a sheet closed with the keyboard up could
 * leave the wrong way round.
 *
 * Here nothing is guessed. The sheet's foot goes where the visible part of
 * the screen ends (`lift`: what the keyboard covers of the box fixed elements
 * are placed in, 0 where they already sit on it), and the sheet is at most
 * 92% of what is visible (`room`) — the 92vh it is without a keyboard, of what
 * is left with one.
 *
 * That box is measured (`measureFixedBox`), not taken to be `innerHeight`:
 * iOS 27 can shrink `innerHeight` with the keyboard while still placing fixed
 * elements in the whole screen, and a sheet lifted by the smaller number sat
 * 89px behind the keyboard — its top dropped, its foot and the field being
 * typed in hidden (Terence, New job → New client → Phone, 12 Dec 2026).
 *
 * iOS 26 and later float the keyboard's ˄ ˅ ✓ bar over the page, and the
 * visible part can end under it rather than above it, so on an iPhone or iPad
 * with the keyboard up the field is kept clear of it too (`bar`).
 *
 * With the keyboard up the sheet's foot is on the keyboard, not at the bottom
 * of the screen, so it need not clear the home indicator (`keyboard`: the
 * panel's `--sheet-inset` is 0), and it is marked `data-keyboard` for a
 * footer that steps aside while typing (`Sheet`'s `footerWhileTyping`). That
 * inset, the bar's room and a picker's Done all came off a sheet already
 * short of room: the list under the search was left no taller than the
 * search itself, and typing a client's name in New Job's Property seemed to
 * find nothing (Terence, Home Screen app, 21 Dec 2026).
 */

/** The share of the visible screen a sheet may take: its 92vh. */
const ROOM = 0.92

/** Below this, a field reaching the edge of the sheet's body is moved in. */
const FIELD_MARGIN = 16

/** How far above a field its label may start: a section label and its gap. */
const LABEL_REACH = 48

/**
 * What iOS's floating ˄ ˅ ✓ bar takes of the bottom of what is visible: the
 * bar and the gap under it (iOS 27.2: 47pt and 11pt).
 */
export const KEYBOARD_BAR = 58

/** Less covered than this is a browser's own bars coming and going, not a keyboard. */
const KEYBOARD_LEAST = 120

export type VisibleArea = {
  /** The height of the box fixed elements are placed in (`measureFixedBox`). */
  fixedHeight: number
  height: number
  offsetTop: number
  scale: number
}

/**
 * Where the sheet goes for what is visible: `lift` above the bottom of the
 * box fixed elements are placed in, and at most `room` tall. Pinch-zoomed in,
 * the visible part is a window onto the page, not what the keyboard left, and
 * the sheet stays as it is laid out (`room` null). `bar` is what to keep the
 * field being typed in clear of at the foot: iOS's floating keyboard bar, on
 * an iPhone or iPad (`floatingBar`) with the keyboard up. `keyboard` is
 * whether it is up: then the foot is on it, clear of the home indicator.
 */
export function sheetPlace(
  area: VisibleArea,
  floatingBar = false,
): {
  lift: number
  room: number | null
  bar: number
  keyboard: boolean
} {
  if (area.scale > 1.01) return { lift: 0, room: null, bar: 0, keyboard: false }
  const keyboardUp = area.fixedHeight - area.height >= KEYBOARD_LEAST
  return {
    lift: Math.max(
      0,
      Math.round(area.fixedHeight - area.height - area.offsetTop),
    ),
    room: Math.floor(area.height * ROOM),
    bar: floatingBar && keyboardUp ? KEYBOARD_BAR : 0,
    keyboard: keyboardUp,
  }
}

/**
 * How far to scroll a sheet's body (`view`) so a field (`field`, its label
 * at `labelTop` where it has one above it) is in it: its label clear of the
 * top, the field clear of the bottom and of `bar` there. 0 when it already is.
 */
export function revealBy(
  view: { top: number; bottom: number },
  field: { top: number; bottom: number },
  labelTop: number = field.top,
  bar = 0,
): number {
  const top = Math.min(labelTop, field.top)
  const below = field.bottom - (view.bottom - bar - FIELD_MARGIN)
  if (below > 0) {
    // A field taller than the body keeps its top in sight, not its foot.
    return Math.min(below, top - (view.top + FIELD_MARGIN))
  }
  const above = view.top + FIELD_MARGIN - top
  return above > 0 ? -above : 0
}

const NOT_TYPED = new Set([
  'button',
  'checkbox',
  'color',
  'file',
  'hidden',
  'image',
  'radio',
  'range',
  'reset',
  'submit',
])

/** A control the phone puts its keyboard up for. */
function takesKeyboard(element: Element | null): element is HTMLElement {
  if (element instanceof HTMLInputElement) return !NOT_TYPED.has(element.type)
  return (
    element instanceof HTMLTextAreaElement ||
    (element instanceof HTMLElement && element.isContentEditable)
  )
}

/** The scrolling box inside `sheet` that holds `element`, if one does. */
function scrollingBox(element: HTMLElement, sheet: HTMLElement) {
  for (
    let box = element.parentElement;
    box && box !== sheet;
    box = box.parentElement
  ) {
    const { overflowY } = getComputedStyle(box)
    if (
      (overflowY === 'auto' || overflowY === 'scroll') &&
      box.scrollHeight > box.clientHeight
    ) {
      return box
    }
  }
  return null
}

/** Scrolls the sheet's body so the field being typed in is in sight. */
function revealFocused(sheet: HTMLElement, bar: number) {
  const field = document.activeElement
  if (!takesKeyboard(field) || !sheet.contains(field)) return
  const box = scrollingBox(field, sheet)
  if (!box) return
  const rect = field.getBoundingClientRect()
  // The field's own label, just above it (`FormField`), comes into view with
  // it; not a label that wraps more than one line of something.
  const label = field.closest('label')?.getBoundingClientRect()
  const by = revealBy(
    box.getBoundingClientRect(),
    rect,
    label && rect.top - label.top <= LABEL_REACH ? label.top : undefined,
    bar,
  )
  if (by !== 0) box.scrollTop += by
}

/**
 * Follows the visible part of the screen for one sheet: its `--sheet-lift`,
 * `--sheet-room`, `--sheet-bar`, `--sheet-inset` and `data-keyboard` as the
 * keyboard comes, goes or changes,
 * and the field being typed in scrolled into view once the sheet has its new
 * size, and as focus moves to another field (the keyboard's ˄ ˅, or a tap on
 * one half hidden). Returns what stops it.
 */
function followKeyboard(sheet: HTMLElement): () => void {
  const viewport = window.visualViewport
  if (!viewport) return () => {}
  const box = measureFixedBox(sheet.parentElement ?? document.body)
  const floatingBar = isAppleTouch(navigator)
  let frame = 0
  let bar = 0

  const place = () => {
    const placed = sheetPlace(
      {
        fixedHeight: box.height(),
        height: viewport.height,
        offsetTop: viewport.offsetTop,
        scale: viewport.scale,
      },
      floatingBar,
    )
    bar = placed.bar
    sheet.style.setProperty('--sheet-lift', `${placed.lift}px`)
    if (placed.room === null) sheet.style.removeProperty('--sheet-room')
    else sheet.style.setProperty('--sheet-room', `${placed.room}px`)
    if (bar === 0) sheet.style.removeProperty('--sheet-bar')
    else sheet.style.setProperty('--sheet-bar', `${bar}px`)
    if (placed.keyboard) sheet.style.setProperty('--sheet-inset', '0px')
    else sheet.style.removeProperty('--sheet-inset')
    sheet.toggleAttribute('data-keyboard', placed.keyboard)
  }
  // A frame later, so the sheet has been laid out at its new size.
  const reveal = () => {
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(() => revealFocused(sheet, bar))
  }
  const moved = () => {
    place()
    reveal()
  }

  place()
  viewport.addEventListener('resize', moved)
  // iOS moves the visual viewport as well as, or rather than, resizing it as
  // the keyboard comes and the page under it is scrolled.
  viewport.addEventListener('scroll', moved)
  sheet.addEventListener('focusin', reveal)
  return () => {
    cancelAnimationFrame(frame)
    viewport.removeEventListener('resize', moved)
    viewport.removeEventListener('scroll', moved)
    sheet.removeEventListener('focusin', reveal)
    box.stop()
  }
}

/**
 * A ref for a sheet's panel that keeps it above the keyboard
 * (`followKeyboard`) for as long as the panel is on the page. The panel's
 * classes read `--sheet-lift` and `--sheet-room`, and its body's and
 * footer's foot `--sheet-inset` and `--sheet-bar`.
 */
export function useFollowKeyboard(): (sheet: HTMLElement | null) => void {
  const stop = useRef<(() => void) | null>(null)
  return useCallback((sheet: HTMLElement | null) => {
    stop.current?.()
    stop.current = sheet ? followKeyboard(sheet) : null
  }, [])
}
