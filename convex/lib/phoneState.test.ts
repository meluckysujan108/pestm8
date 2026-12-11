import { describe, expect, test } from 'vitest'
import { nextChange, phoneState } from './phoneState'

describe('phoneState', () => {
  test('installed wins; then an open link; then a profile still installable', () => {
    expect(phoneState({ installedAt: 1, linkOpenUntil: 99 }, 50)).toBe(
      'installed',
    )
    expect(phoneState({ linkOpenUntil: 100, installBy: 200 }, 50)).toBe(
      'waiting',
    )
    expect(phoneState({ linkOpenUntil: 100, installBy: 200 }, 150)).toBe(
      'downloaded',
    )
    expect(phoneState({ linkOpenUntil: 100, installBy: 200 }, 200)).toBe(
      'expired',
    )
    expect(phoneState({ linkOpenUntil: 100 }, 100)).toBe('expired')
    expect(phoneState({}, 0)).toBe('expired')
  })

  test('the next change is the soonest deadline still ahead, of phones not installed', () => {
    expect(
      nextChange(
        [
          { installedAt: 1, linkOpenUntil: 60 },
          { linkOpenUntil: 100, installBy: 200 },
          { installBy: 150 },
        ],
        80,
      ),
    ).toBe(100)
    expect(nextChange([{ linkOpenUntil: 100, installBy: 200 }], 120)).toBe(200)
    expect(nextChange([{ installedAt: 5 }, { linkOpenUntil: 10 }], 20)).toBe(
      null,
    )
  })
})
