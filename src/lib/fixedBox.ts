/**
 * The height of the box `position: fixed` places things in, measured rather
 * than taken from `window.innerHeight`.
 *
 * They are meant to be the same, and iOS 27 sometimes says otherwise: with the
 * keyboard up, `innerHeight` shrank from 699 to 610 while a sheet fixed to the
 * bottom was still placed in the whole 699, so the sheet was lifted 89px too
 * little and sat behind the keyboard (iPhone 17e, iOS 27.2 simulator, New job
 * → New client → Client name, 18 Dec 2026; Terence's phone did the same on
 * Phone). Other times, and on other phones, the two agree. A probe fixed from
 * top to bottom, beside what it measures for, is placed in the same box, so
 * its height is that box's whatever the browser reports.
 */
export type FixedBox = {
  /** The box's height now; `innerHeight` where nothing can be measured. */
  height: () => number
  /** Takes the probe off the page. */
  stop: () => void
}

/**
 * Measures the fixed box that elements in `parent` are placed in, for as long
 * as it is needed: `stop` it when done.
 */
export function measureFixedBox(parent: Element): FixedBox {
  const probe = document.createElement('div')
  probe.setAttribute('aria-hidden', 'true')
  probe.style.cssText =
    'position:fixed;top:0;bottom:0;left:0;width:0;visibility:hidden;pointer-events:none'
  parent.appendChild(probe)
  return {
    height: () => {
      const { height } = probe.getBoundingClientRect()
      // Nothing laid out (a test's DOM, a page not shown): the window's.
      return height > 0 ? height : window.innerHeight
    },
    stop: () => probe.remove(),
  }
}
