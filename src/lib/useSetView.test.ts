import { afterEach, describe, expect, test, vi } from 'vitest'
import { FakeLockManager } from './outbox/fakeLocks.fixtures'
import { SEND_LOCK } from './outbox/outboxLocks'
import { resetSwitchGateForTests, switchStarting } from './outbox/switchGate'
import { NeedsSignal, VIEW_NEEDS_SIGNAL, chooseView } from './useSetView'
import type { Id } from '../../convex/_generated/dataModel'
import type { ViewChoice } from './useSetView'

/**
 * The View menu's choice. What matters: picking someone's account opens a
 * switch, as Settings' switch does, so no booking kept on the phone goes
 * while it starts, from this tab or another (lib/outbox/switchGate.ts); and
 * with the line down nothing is asked at all, rather than held for signal.
 */

// The line as the keeper decides it (keeper.ts), which the root state it
// reads ties to a deployment: each test here says its own.
vi.mock('./offline/useLineDown', () => ({ lineDown: () => null }))

const B = 'b1' as Id<'businesses'>
const KEVIN = 'm-kevin' as Id<'memberships'>

afterEach(() => {
  resetSwitchGateForTests()
})

/** `views.set`, answered by hand. */
function server() {
  const asked: Array<{ view: ViewChoice; starting: boolean }> = []
  let answer: () => void = () => {}
  const set = (args: { businessId: Id<'businesses'>; view: ViewChoice }) =>
    new Promise<null>((resolve) => {
      asked.push({ view: args.view, starting: switchStarting() })
      answer = () => resolve(null)
    })
  return { set, asked, answer: () => answer() }
}

const settled = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('choosing a view', () => {
  test('someone’s account: no booking goes while the switch starts, here or in any tab', async () => {
    const phone = new FakeLockManager()
    const s = server()
    const done = chooseView(
      s.set,
      B,
      { kind: 'account', membershipId: KEVIN },
      phone.forTab('a'),
    )
    expect(switchStarting()).toBe(true)
    await settled()
    // Asked once the send lock was had, which every send holds shared.
    expect(s.asked).toEqual([
      { view: { kind: 'account', membershipId: KEVIN }, starting: true },
    ])
    expect(phone.isHeld(SEND_LOCK, 'a')).toBe(true)
    s.answer()
    expect(await done).toBeNull()
    expect(switchStarting()).toBe(false)
    expect(phone.isHeld(SEND_LOCK)).toBe(false)
  })

  // A switch made with no signal waited for as long as the signal was gone,
  // and the view then changed under the person whenever it came.
  test.each([
    ['no-signal', { kind: 'mine' }],
    ['unreachable', { kind: 'everyone' }],
    ['no-signal', { kind: 'account', membershipId: KEVIN }],
  ] as const)(
    'with the line down (%s), %o is refused at once, and nothing is asked',
    async (down, view) => {
      const phone = new FakeLockManager()
      const s = server()
      const done = chooseView(s.set, B, view, phone.forTab('a'), () => down)
      await expect(done).rejects.toBeInstanceOf(NeedsSignal)
      await expect(done).rejects.toThrow(VIEW_NEEDS_SIGNAL)
      expect(s.asked).toEqual([])
      expect(switchStarting()).toBe(false)
      expect(phone.held).toEqual([])
    },
  )

  test.each([[{ kind: 'everyone' }], [{ kind: 'mine' }]] as const)(
    '%o only closes one, back to their own account: nothing waits on it',
    async (view) => {
      const phone = new FakeLockManager()
      const s = server()
      const done = chooseView(s.set, B, view, phone.forTab('a'))
      expect(switchStarting()).toBe(false)
      expect(s.asked).toEqual([{ view, starting: false }])
      expect(phone.held).toEqual([])
      s.answer()
      expect(await done).toBeNull()
    },
  )
})
