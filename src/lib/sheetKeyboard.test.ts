import { describe, expect, it } from 'vitest'
import { KEYBOARD_BAR, revealBy, sheetPlace } from './sheetKeyboard'

/**
 * Where a sheet goes with the phone's keyboard up. The numbers are the ones
 * read off an iPhone 18 Pro Max in the iOS 27.2 simulator (23 Nov 2026), and
 * the same keyboard as earlier iOS lays it out.
 */
describe('a sheet with the keyboard up', () => {
  it('sits on the keyboard where iOS 27 shrinks the window with it', () => {
    // Safari, Price tapped: the number pad is 323 tall, and iOS 27 says so
    // in offsetTop while innerHeight shrinks to what is left.
    expect(
      sheetPlace({ fixedHeight: 473, height: 473, offsetTop: 323, scale: 1 }),
    ).toEqual({ lift: 0, room: 435, bar: 0, keyboard: false })
    // The Home Screen app, the same field.
    expect(
      sheetPlace({ fixedHeight: 573, height: 573, offsetTop: 321, scale: 1 }),
    ).toEqual({ lift: 0, room: 527, bar: 0, keyboard: false })
  })

  it('is lifted over the keyboard where the window keeps its height', () => {
    expect(
      sheetPlace({ fixedHeight: 796, height: 473, offsetTop: 0, scale: 1 }),
    ).toEqual({ lift: 323, room: 435, bar: 0, keyboard: true })
  })

  it('follows the visible part when iOS has moved it up the page', () => {
    expect(
      sheetPlace({ fixedHeight: 796, height: 473, offsetTop: 100, scale: 1 }),
    ).toMatchObject({ lift: 223 })
  })

  it('is lifted by what the keyboard covers of the fixed box, not of innerHeight', () => {
    // iPhone 17e, iOS 27.2 simulator, New client → Client name (18 Dec
    // 2026): innerHeight said 610, but the sheet was still placed in the
    // whole 699. Lifted by innerHeight (12px) its foot was 89px behind the
    // keyboard; by the box, it ends where the visible part does.
    expect(
      sheetPlace({ fixedHeight: 699, height: 469, offsetTop: 129, scale: 1 }),
    ).toEqual({ lift: 101, room: 431, bar: 0, keyboard: true })
  })

  it('keeps clear of the floating keyboard bar on an iPhone with the keyboard up', () => {
    expect(
      sheetPlace(
        { fixedHeight: 699, height: 469, offsetTop: 129, scale: 1 },
        true,
      ),
    ).toMatchObject({ bar: KEYBOARD_BAR })
    // No keyboard, or only Safari's own bars coming and going: nothing.
    expect(
      sheetPlace(
        { fixedHeight: 699, height: 699, offsetTop: 0, scale: 1 },
        true,
      ),
    ).toMatchObject({ bar: 0 })
    expect(
      sheetPlace(
        { fixedHeight: 699, height: 610, offsetTop: 0, scale: 1 },
        true,
      ),
    ).toMatchObject({ bar: 0 })
  })

  it('says the keyboard is up, so its foot need not clear the home indicator', () => {
    // iPhone 17e, iOS 27.2 simulator, Safari, New Job → Property → the
    // search tapped (21 Dec 2026). The sheet was 364 tall, and Done kept 58
    // for the bar and, in the Home Screen app, 34 for the home indicator
    // under the keyboard: the list above it was no taller than the search.
    expect(
      sheetPlace(
        { fixedHeight: 699, height: 396, offsetTop: 0, scale: 1 },
        true,
      ),
    ).toEqual({ lift: 303, room: 364, bar: KEYBOARD_BAR, keyboard: true })
    // Safari's own bars coming and going are not a keyboard.
    expect(
      sheetPlace({ fixedHeight: 699, height: 610, offsetTop: 0, scale: 1 }),
    ).toMatchObject({ keyboard: false })
  })

  it('is as tall as it always was with no keyboard', () => {
    // 92% of the window: the panel's own 92vh.
    expect(
      sheetPlace({ fixedHeight: 796, height: 796, offsetTop: 0, scale: 1 }),
    ).toEqual({ lift: 0, room: 732, bar: 0, keyboard: false })
  })

  it('is left as laid out while the page is pinch-zoomed', () => {
    expect(
      sheetPlace({ fixedHeight: 796, height: 398, offsetTop: 120, scale: 2 }),
    ).toEqual({ lift: 0, room: null, bar: 0, keyboard: false })
  })
})

describe('the field being typed in, in the sheet’s body', () => {
  const body = { top: 40, bottom: 473 }

  it('is scrolled up into view when the keyboard hid it', () => {
    // Price, below the shrunk body: brought 16px clear of its foot.
    expect(revealBy(body, { top: 700, bottom: 748 })).toBe(748 - 457)
  })

  it('is scrolled down into view, its label with it', () => {
    expect(revealBy(body, { top: 30, bottom: 78 }, 8)).toBe(8 - 56)
  })

  it('stays where it is when it is in view', () => {
    expect(revealBy(body, { top: 200, bottom: 248 }, 180)).toBe(0)
  })

  it('is kept clear of the floating keyboard bar as well as the foot', () => {
    // Phone, just above the body's foot: in view, but under iOS's ˄ ˅ ✓ bar.
    expect(revealBy(body, { top: 400, bottom: 448 })).toBe(0)
    expect(revealBy(body, { top: 400, bottom: 448 }, 400, KEYBOARD_BAR)).toBe(
      448 - (473 - KEYBOARD_BAR - 16),
    )
  })

  it('keeps the top of a field taller than the body in sight', () => {
    // A long note: its label 16px under the top, not its foot at the bottom.
    expect(revealBy(body, { top: 400, bottom: 1000 }, 380)).toBe(380 - 56)
  })
})
