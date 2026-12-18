import { afterEach, describe, expect, it, vi } from 'vitest'
import { measureFixedBox } from './fixedBox'

/** Just enough of an element for the probe: its style, attributes and box. */
function fakeElement(height: number) {
  const attributes = new Map<string, string>()
  return {
    style: { cssText: '' },
    setAttribute: (name: string, value: string) => attributes.set(name, value),
    getAttribute: (name: string) => attributes.get(name) ?? null,
    getBoundingClientRect: () => ({ height }),
    remove: vi.fn(),
  }
}

describe('the box fixed elements are placed in', () => {
  afterEach(() => vi.unstubAllGlobals())

  function measure(probeHeight: number, innerHeight: number) {
    const probe = fakeElement(probeHeight)
    vi.stubGlobal('document', { createElement: () => probe })
    vi.stubGlobal('window', { innerHeight })
    const parent = { appendChild: vi.fn() }
    const box = measureFixedBox(parent as unknown as Element)
    return { box, probe, parent }
  }

  it('is measured from a probe fixed from top to bottom beside the sheet', () => {
    // iOS 27 with the keyboard up: innerHeight 610, the box still 699.
    const { box, probe, parent } = measure(699, 610)
    expect(parent.appendChild).toHaveBeenCalledWith(probe)
    expect(probe.style.cssText).toContain('position:fixed;top:0;bottom:0')
    expect(probe.getAttribute('aria-hidden')).toBe('true')
    expect(box.height()).toBe(699)
    box.stop()
    expect(probe.remove).toHaveBeenCalled()
  })

  it('is the window’s height where nothing is laid out', () => {
    expect(measure(0, 812).box.height()).toBe(812)
  })
})
