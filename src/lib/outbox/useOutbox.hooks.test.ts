import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { QueryClient } from '@tanstack/react-query'
import { ConvexError } from 'convex/values'
import { getFunctionName } from 'convex/server'
import { api } from '../../../convex/_generated/api'
import { useNewJobBooking } from '#/components/schedule/useNewJobBooking'
import { unsentSites, unsentStatus } from '#/components/schedule/newJobEdit'
import { hookHarness } from '#/lib/offline/hooks.fixtures'
import { rq } from '#/lib/routeQueries'
import { FakeLockManager } from './fakeLocks.fixtures'
import { ADD_AFTER_DRAW_MS } from './latchSlots'
import { outbox } from './outbox'
import { offerLock } from './outboxLocks'
import {
  KEEP_WAIT_MS,
  OUTBOX_TICK_MS,
  SENT_KEEP_MS,
  STORE_OP_MS,
} from './outboxSet'
import { replaceItem } from './itemActions'
import {
  beginEditChange,
  beginSendChange,
  checkOutboxOwner,
  confirmStaleChange,
  forgetSentChange,
  peekOutbox,
  setOutboxBackendForTests,
} from './outboxStore'
import {
  B1,
  DISPLAY,
  bookingFor,
  itemFor,
  memoryStorage,
  outboxOf,
  personOf,
} from './outboxStore.fixtures'
import { sender } from './sender'
import { resetSwitchGateForTests } from './switchGate'
import {
  outboxDrawn,
  pageItemDeps,
  useBookedOnCards,
  useBookedOnSheet,
  useBooking,
  useCanKeep,
  useDraftRequestId,
  useFirstDrawOffer,
  useHoldOffered,
  useOutboxDay,
  useOutboxItems,
  useOutboxList,
  useOutboxSettled,
} from './useOutbox'
import type * as React from 'react'
import type * as ReactQuery from '@tanstack/react-query'
import type { QueryKey } from '@tanstack/react-query'
import type * as TwoStep from '#/lib/twoStep'
import type * as Keeper from '#/lib/offline/keeper'
import type * as InstallPrompt from '#/lib/installPrompt'
import type { Access } from '#/lib/access'
import type { JobRow } from '#/components/schedule/JobCard'
import type { Id } from '../../../convex/_generated/dataModel'
import type { BookingPath, BookingWho } from './book'
import type { Locks } from './outboxLocks'
import type * as OutboxLocks from './outboxLocks'
import type * as OutboxSet from './outboxSet'
import type { BookingCall, SendableBooking } from './outboxItem'
import type { MemoryOutboxBackend } from './outboxStore.fixtures'
import type { SenderDeps } from './sender'
import type { BookedOnLive, OutboxDaySlot } from './useOutbox'
import type { FlaggedJob } from './bookedOn'

/**
 * New Job's Book and a day's list as the page wires them (useOutbox.ts):
 * the hooks themselves, run by the harness, over this page load's outbox
 * and sender, in memory, as book.test.ts runs a press. What they hand the
 * screens over time: whether closing the sheet loses nothing (`kept`), and
 * what a day's list draws of a booking.
 */

// React's hooks run here by the harness, effects and timers included: there
// is no document to render into. A test can hold passive effects back
// (`react.holdPassive`), as React runs them only after the commit, when a
// tap can land first; and the one context read here is the sheet's lock
// registry (`useSheetLock`), which is the test's.
type SheetLockEntry = { changed: boolean; discarded: () => void }
const react = vi.hoisted(() => ({
  holdPassive: false,
  lockRegistry: null as
    ((id: string, lock: SheetLockEntry | null) => void) | null,
}))
vi.mock('react', async (importOriginal) => {
  const { hookHarness: harness } = await import('#/lib/offline/hooks.fixtures')
  return {
    ...(await importOriginal<typeof React>()),
    ...harness.hooks,
    useEffect: (
      effect: () => void | (() => void),
      deps?: ReadonlyArray<unknown>,
    ) => harness.hooks.useEffect(react.holdPassive ? () => {} : effect, deps),
    useContext: () => react.lockRegistry,
    useId: () => 'new-job-lock',
  }
})
// Who is signed in reads a server function, which needs a deployment's
// address to load at all.
vi.mock('#/lib/initialState', () => ({ getInitialState: vi.fn() }))
/** Who is signed in: u1, unless a test signs them out. */
const signedIn = vi.hoisted((): { userId: string | null } => ({
  userId: 'u1',
}))
vi.mock('#/lib/rootState', () => ({
  signedInUserId: () => signedIn.userId,
  signedOutAfterAll: vi.fn(async () => false),
}))
vi.mock('#/lib/connectionLog', () => ({ logConnection: vi.fn() }))
// The history entry the last Back or Forward went to (`cameByHistory`).
const history = vi.hoisted(() => ({
  traversedTo: undefined as string | undefined,
}))
vi.mock('#/lib/installPrompt', async (importOriginal) => ({
  ...(await importOriginal<typeof InstallPrompt>()),
  cameByHistory: (key: string | undefined) =>
    key !== undefined && key === history.traversedTo,
}))
vi.mock('#/lib/twoStep', async (importOriginal) => ({
  ...(await importOriginal<typeof TwoStep>()),
  flagIfTwoStepNeeded: vi.fn(),
  isTwoStepNeeded: vi.fn(() => false),
}))

/** The page's parts the hooks reach for: set by each test's phone. */
const page = vi.hoisted(() => {
  class PageKeeper {
    live = true
    conn = 1
    readonly liveKeys = new Set<string>()
    private readonly listeners = new Set<() => void>()
    lineLive = () => this.live
    isLive = (key: ReadonlyArray<unknown>) =>
      this.liveKeys.has(JSON.stringify(key))
    enteredBusiness = () => ({ _id: 'b1', slug: 'pest-co' })
    socketUserId = () => 'u1'
    connection = () => this.conn
    subscribe = (listener: () => void) => {
      this.listeners.add(listener)
      return () => {
        this.listeners.delete(listener)
      }
    }
    /** Why the line is down (`keeper.downReason`): no network, while it
     * isn't live. */
    downReason = () => (this.live ? null : ('no-signal' as const))
    /** The line changed, as the keeper tells its listeners. */
    changed() {
      for (const listener of [...this.listeners]) listener()
    }
  }
  return {
    keeper: new PageKeeper(),
    access: { current: null as Access | null },
    qc: { current: null as QueryClient | null },
    locks: { current: null as Locks | null },
  }
})

vi.mock('#/lib/offline/keeper', async (importOriginal) => ({
  ...(await importOriginal<typeof Keeper>()),
  keeper: page.keeper,
}))
vi.mock('#/lib/access', () => ({ useAccess: () => page.access.current }))
vi.mock('@tanstack/react-query', async (importOriginal) => ({
  ...(await importOriginal<typeof ReactQuery>()),
  useQueryClient: () => page.qc.current,
}))
// Keeping switched on, as a build with VITE_PESTM8_OUTBOX=on has it (off
// where a test says), and the browser's Web Locks the phone's, in memory.
const build = vi.hoisted(() => ({ keeping: true }))
vi.mock('./outboxSet', async (importOriginal) => ({
  ...(await importOriginal<typeof OutboxSet>()),
  get OUTBOX_ENABLED() {
    return build.keeping
  },
}))
vi.mock('./outboxLocks', async (importOriginal) => ({
  ...(await importOriginal<typeof OutboxLocks>()),
  browserLocks: () => page.locks.current,
}))

const NOW = Date.UTC(2026, 9, 27, 0)
const M1 = 'm-u1' as Id<'memberships'>
/** The day booked: 9am Perth on 27 Oct (`bookingFor`). */
const DAY = '2026-10-27'
const TZ = 'Australia/Perth'
const ARGS = bookingFor() as SendableBooking

const own: Access = {
  membershipId: M1,
  role: 'subcontractor',
  caps: {} as Access['caps'],
  actingAs: null,
  expiresAt: null,
  degraded: null,
  lastRemovedAt: null,
}

const WHO: BookingWho = {
  userId: 'u1',
  lens: 'lens',
  membershipId: M1,
  business: { slug: 'pest-co', name: 'Pest Co' },
  display: () => DISPLAY,
}

type Call = {
  fn: string
  args: Record<string, unknown>
  resolve: (value: unknown) => void
  reject: (error: unknown) => void
}

class FakeConvex {
  readonly calls: Array<Call> = []
  mutation(fn: Parameters<typeof getFunctionName>[0], args: object) {
    return new Promise((resolve, reject) => {
      this.calls.push({
        fn: getFunctionName(fn),
        args: args as Record<string, unknown>,
        resolve,
        reject,
      })
    })
  }
  watchQuery() {
    return { onUpdate: () => () => {}, localQueryResult: () => undefined }
  }
}

const stops: Array<() => void> = []

async function flush(rounds = 12) {
  for (let i = 0; i < rounds; i++) await vi.advanceTimersByTimeAsync(0)
}

const sleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms))

/** A phone signed in as u1, in B1, access:me live, nothing kept: this page
 * load's outbox and sender over it. */
async function phone() {
  const backend = await outboxOf('u1', [])
  setOutboxBackendForTests(backend)
  checkOutboxOwner(personOf('u1'))
  await flush(3)
  const locks = new FakeLockManager().forTab('tab-a')
  page.locks.current = locks
  page.access.current = own
  page.keeper.live = true
  page.keeper.liveKeys.clear()
  const qc = new QueryClient({
    defaultOptions: { queries: { gcTime: Infinity } },
  })
  const accessKey = rq.access(B1).queryKey as QueryKey
  qc.setQueryData(accessKey, own)
  page.keeper.liveKeys.add(JSON.stringify(accessKey))
  page.qc.current = qc
  const convex = new FakeConvex()
  stops.push(outbox.start(() => null))
  stops.push(
    sender.attach({
      convex: convex as unknown as SenderDeps['convex'],
      qc,
      keeper: page.keeper as unknown as SenderDeps['keeper'],
      locks,
    }),
  )
  await outbox.refresh()
  await flush()
  return { backend, convex }
}

/** The phone's storage reaches each keep `ms` after it is asked. */
function slowKeep(backend: MemoryOutboxBackend, ms: number) {
  const real = backend.keep.bind(backend)
  backend.keep = (epoch, item, wanted) =>
    sleep(ms).then(() => real(epoch, item, wanted))
}

/** …and each change to a booking, from now. */
function slowChanges(backend: MemoryOutboxBackend, ms: number) {
  const real = backend.update.bind(backend)
  backend.update = (epoch, localId, change) =>
    sleep(ms).then(() => real(epoch, localId, change))
}

/** …and each change that deletes a booking, from now. */
function slowDeletes(backend: MemoryOutboxBackend, ms: number) {
  const real = backend.update.bind(backend)
  backend.update = (epoch, localId, change) => {
    const now = backend.items.get(localId)
    return now &&
      change(structuredClone(now), [...backend.items.values()]) === 'delete'
      ? sleep(ms).then(() => real(epoch, localId, change))
      : real(epoch, localId, change)
  }
}

/** A keep the phone's storage writes `writeAt` after it is asked, and
 * answers for `answerAfter` later. */
function keepWrittenThenAnswered(
  backend: MemoryOutboxBackend,
  writeAt: number,
  answerAfter: number,
) {
  const real = backend.keep.bind(backend)
  backend.keep = (epoch, item, wanted) =>
    sleep(writeAt)
      .then(() => real(epoch, item, wanted))
      .then((result) => sleep(answerAfter).then(() => result))
}

/** What each keep came to in the phone's storage, from now. Asked first,
 * so it sees what the storage itself did. */
function keepResults(backend: MemoryOutboxBackend): Array<string> {
  const results: Array<string> = []
  const real = backend.keep.bind(backend)
  backend.keep = (epoch, item, wanted) =>
    real(epoch, item, wanted).then((result) => {
      results.push(result)
      return result
    })
  return results
}

/** Where a booking New Job gave up keeping is noted (`giveUpKeep`). */
const GIVEN_UP_KEY = 'pestm8-outbox-given-up'

type Drawn = {
  kept: boolean
  path: BookingPath
  slots: Array<OutboxDaySlot>
  hidden: ReadonlySet<string>
  heading: string | null
}

/**
 * New Job's Book and the day's list under it, as one screen: the sheet's
 * hooks, and the day's (`useOutboxDay`) over the rows the server has sent.
 * Each render is kept. Closing the sheet is `session.dispose()`, as its
 * unmount runs it.
 */
function screen(convex: FakeConvex) {
  const sheet = { booked: vi.fn(), close: vi.fn() }
  let rows: Array<JobRow> = []
  const renders: Array<Drawn> = []
  const call = (made: BookingCall) =>
    made.fn === 'jobs.create'
      ? convex.mutation(api.jobs.create, made.args)
      : convex.mutation(api.recurrences.create, made.args)
  const hook = hookHarness.mount(() => {
    const draft = useDraftRequestId()
    const booking = useBooking(sheet, call)
    const day = useOutboxDay({
      businessId: B1,
      dayShown: DAY,
      timezone: TZ,
      rows,
      drawsCards: true,
      redrawKey: 'day',
      allStatuses: true,
      staffId: 'all',
      mineOnly: null,
    })
    renders.push({
      kept: booking.kept,
      path: booking.path,
      slots: day.slots,
      hidden: day.hidden,
      heading: day.heading,
    })
    return { draft, booking }
  })
  return {
    sheet,
    renders,
    hook,
    /** A press of Book, its outcome caught. */
    press() {
      const { booking, draft } = hook.current()
      const outcome: { value?: unknown; error?: unknown } = {}
      void booking.session.book(ARGS, draft, WHO).then(
        (value) => {
          outcome.value = value
        },
        (error: unknown) => {
          outcome.error = error
        },
      )
      return { outcome, requestId: draft.requestId, localId: draft.localId }
    },
    close: () => hook.current().booking.session.dispose(),
    setRows(next: Array<JobRow>) {
      rows = next
      hook.rerender()
    },
    now: () => renders[renders.length - 1],
  }
}

/**
 * The day's list alone, as the page has it once New Job has gone: mounted
 * in the sheet's place, so the sheet unmounts as a discard unmounts it, its
 * layout effect's cleanup and all. Each render's slots are kept.
 */
function dayAlone() {
  const draws: Array<Array<OutboxDaySlot>> = []
  const hook = hookHarness.mount(() => {
    const day = useOutboxDay({
      businessId: B1,
      dayShown: DAY,
      timezone: TZ,
      rows: [],
      drawsCards: true,
      redrawKey: 'day',
      allStatuses: true,
      staffId: 'all',
      mineOnly: null,
    })
    draws.push(day.slots)
    return day
  })
  return { draws, hook }
}

/** Each change of where the booking is, and of `kept`, in render order. */
function steps(renders: Array<Drawn>): Array<[BookingPath, boolean]> {
  const out: Array<[BookingPath, boolean]> = []
  for (const { path, kept } of renders) {
    const last = out.at(-1)
    if (last?.[0] !== path || last[1] !== kept) out.push([path, kept])
  }
  return out
}

beforeEach(() => {
  vi.useFakeTimers({ now: NOW })
  vi.stubGlobal('localStorage', memoryStorage())
})

afterEach(() => {
  hookHarness.mount(() => null)
  build.keeping = true
  react.holdPassive = false
  react.lockRegistry = null
  for (const stop of stops.splice(0)) stop()
  resetSwitchGateForTests()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('whether closing New Job loses nothing (`useBooking` kept)', () => {
  test('false while the booking is being kept, true once it is, and false again once a refusal has taken it off the phone', async () => {
    const { backend, convex } = await phone()
    slowKeep(backend, KEEP_WAIT_MS / 2)
    const s = screen(convex)
    const { outcome } = s.press()
    await flush()
    expect(s.now()).toMatchObject({ path: 'keeping', kept: false })
    await vi.advanceTimersByTimeAsync(KEEP_WAIT_MS / 2)
    await flush()
    expect(s.now()).toMatchObject({ path: 'kept', kept: true })
    expect(convex.calls).toHaveLength(1)
    const refusal = new ConvexError('INVALID_ASSIGNEE')
    convex.calls[0].reject(refusal)
    await flush()
    expect(outcome.error).toBe(refusal)
    expect(steps(s.renders)).toEqual([
      [null, false],
      ['keeping', false],
      ['kept', true],
      [null, false],
    ])
  })

  test('false again once the kill switch has sent it straight: nothing of it is on the phone', async () => {
    const { convex } = await phone()
    const s = screen(convex)
    const { outcome } = s.press()
    await flush()
    expect(s.now()).toMatchObject({ path: 'kept', kept: true })
    convex.calls[0].reject(new ConvexError('OUTBOX_PAUSED'))
    await flush()
    expect(convex.calls).toHaveLength(2)
    expect(convex.calls[1].args).not.toHaveProperty('asMembership')
    expect(s.now()).toMatchObject({ path: 'direct', kept: false })
    convex.calls[1].resolve('job-1')
    await flush()
    expect(outcome.value).toEqual({ outcome: 'sent', id: 'job-1' })
    expect(steps(s.renders)).toEqual([
      [null, false],
      ['keeping', false],
      ['kept', true],
      ['direct', false],
    ])
  })
})

describe('without localStorage taking the page’s notes (`localNotesWork`), nothing is kept', () => {
  /** As a full or blocked localStorage refuses a write. */
  function refuseNotes() {
    vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError')
    })
  }

  test('Book goes straight, as it always did: nothing on the phone, nothing said whose it is, and the sheet closes on the job', async () => {
    const { backend, convex } = await phone()
    const s = screen(convex)
    refuseNotes()
    const { outcome, requestId, localId } = s.press()
    await flush()
    expect(backend.items.has(localId)).toBe(false)
    expect(convex.calls).toHaveLength(1)
    expect(convex.calls[0].args).toMatchObject({ clientRequestId: requestId })
    expect(convex.calls[0].args).not.toHaveProperty('asMembership')
    expect(s.now()).toMatchObject({ path: 'direct', kept: false })
    convex.calls[0].resolve('job-1')
    await flush()
    expect(outcome.value).toEqual({ outcome: 'sent', id: 'job-1' })
    expect(s.sheet.close).toHaveBeenCalledTimes(1)
  })

  test('the words above Book job say so as the sheet opens (`useCanKeep`)', async () => {
    await phone()
    const can = hookHarness.mount(() => useCanKeep(true))
    expect(can.current()).toBe(true)
    refuseNotes()
    // Opened again.
    const again = hookHarness.mount(() => useCanKeep(true))
    expect(again.current()).toBe(false)
  })
})

describe('closing New Job while the phone writes what an answer says (`useBooking` kept)', () => {
  test('a refusal, the phone slow to write it: true while the phone marks it as needing a look, false once the sheet is taking it off, and FormAlert once it has', async () => {
    const { backend, convex } = await phone()
    const s = screen(convex)
    const { outcome, localId } = s.press()
    await flush()
    expect(s.now()).toMatchObject({ path: 'kept', kept: true })
    slowChanges(backend, 1_000)
    const refusal = new ConvexError('INVALID_ASSIGNEE')
    convex.calls[0].reject(refusal)
    await flush()
    // Answered, the phone still writing it: closing now keeps it.
    expect(backend.items.get(localId)?.state).toBe('sending')
    expect(s.now()).toMatchObject({ path: 'kept', kept: true })
    await vi.advanceTimersByTimeAsync(1_000)
    await flush()
    // Needing a look, and the sheet taking it off: closing now asks first.
    expect(backend.items.get(localId)?.state).toBe('needsLook')
    expect(s.now()).toMatchObject({ path: null, kept: false })
    expect(outcome.error).toBeUndefined()
    await vi.advanceTimersByTimeAsync(1_000)
    await flush()
    expect(outcome.error).toBe(refusal)
    expect(backend.items.has(localId)).toBe(false)
    expect(s.sheet.booked).not.toHaveBeenCalled()
    expect(steps(s.renders)).toEqual([
      [null, false],
      ['keeping', false],
      ['kept', true],
      [null, false],
    ])
  })

  test('closed while the phone marks a refusal: booked said once, the booking needing a look in its day’s list, and true to the last', async () => {
    const { backend, convex } = await phone()
    const s = screen(convex)
    const { outcome, localId } = s.press()
    await flush()
    slowChanges(backend, 1_000)
    convex.calls[0].reject(new ConvexError('INVALID_ASSIGNEE'))
    await flush()
    expect(s.now().kept).toBe(true)
    s.close()
    expect(s.sheet.booked).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1_000)
    await flush()
    s.hook.rerender()
    expect(outcome.value).toEqual({ outcome: 'kept' })
    expect(backend.items.get(localId)).toMatchObject({
      state: 'needsLook',
      problem: { code: 'INVALID_ASSIGNEE' },
    })
    expect(s.now().slots.map((slot) => slot.item.localId)).toEqual([localId])
    expect(s.sheet.booked).toHaveBeenCalledTimes(1)
    expect(s.sheet.close).not.toHaveBeenCalled()
    expect(steps(s.renders)).toEqual([
      [null, false],
      ['keeping', false],
      ['kept', true],
    ])
  })

  test('closed while the phone holds one the kill switch refused: booked said, held on the phone, and nothing sent straight', async () => {
    const { backend, convex } = await phone()
    const s = screen(convex)
    const { outcome, localId } = s.press()
    await flush()
    slowChanges(backend, 1_000)
    convex.calls[0].reject(new ConvexError('OUTBOX_PAUSED'))
    await flush()
    expect(s.now().kept).toBe(true)
    s.close()
    await vi.advanceTimersByTimeAsync(1_000)
    await flush()
    expect(outcome.value).toEqual({ outcome: 'kept' })
    expect(backend.items.get(localId)).toMatchObject({ state: 'waiting' })
    expect(convex.calls).toHaveLength(1)
    expect(s.sheet.booked).toHaveBeenCalledTimes(1)
  })

  test('closed by its unmount while its send is out: booked said as it goes, and a refusal after makes it need a look, never deleted (F1)', async () => {
    const { backend, convex } = await phone()
    const s = screen(convex)
    const { outcome, localId } = s.press()
    await flush()
    expect(convex.calls).toHaveLength(1)
    expect(s.now()).toMatchObject({ path: 'kept', kept: true })
    // The sheet goes, as ✕ takes it once the booking is kept: unmounted.
    s.hook.unmount()
    expect(s.sheet.booked).toHaveBeenCalledTimes(1)
    convex.calls[0].reject(new ConvexError('INVALID_ASSIGNEE'))
    await flush()
    expect(outcome.value).toEqual({ outcome: 'kept' })
    expect(backend.items.get(localId)).toMatchObject({
      state: 'needsLook',
      problem: { code: 'INVALID_ASSIGNEE' },
    })
    expect(s.sheet.booked).toHaveBeenCalledTimes(1)
    expect(s.sheet.close).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(60_000)
    await flush()
    expect(convex.calls).toHaveLength(1)
  })

  test('refused, the phone slower to take it off than the store’s own limit: false, and no FormAlert till the delete really lands; then FormAlert with nothing on the phone', async () => {
    const { backend, convex } = await phone()
    const s = screen(convex)
    const { outcome, localId } = s.press()
    await flush()
    slowDeletes(backend, STORE_OP_MS + 1_000)
    const refusal = new ConvexError('INVALID_ASSIGNEE')
    convex.calls[0].reject(refusal)
    await flush()
    expect(s.now()).toMatchObject({ path: null, kept: false })
    await vi.advanceTimersByTimeAsync(STORE_OP_MS + 500)
    await flush()
    expect(outcome.error).toBeUndefined()
    expect(outcome.value).toBeUndefined()
    expect(backend.items.get(localId)?.state).toBe('needsLook')
    await vi.advanceTimersByTimeAsync(500)
    await flush()
    expect(outcome.error).toBe(refusal)
    expect(backend.items.has(localId)).toBe(false)
    expect(s.sheet.booked).not.toHaveBeenCalled()
  })
})

describe('New Job discarded while `kept` is false ("Discard your changes?"): the booking ends with the sheet', () => {
  test('while it is being kept: the sheet’s unmount gives the keep up, so nothing is on the phone, drawn, or sent', async () => {
    const { backend, convex } = await phone()
    const keeps = keepResults(backend)
    slowKeep(backend, KEEP_WAIT_MS - 300)
    const s = screen(convex)
    const { outcome, localId } = s.press()
    await flush()
    expect(s.now()).toMatchObject({ path: 'keeping', kept: false })
    // The sheet goes, as Discard takes it: given up on as it unmounts.
    const day = dayAlone()
    expect(localStorage.getItem(GIVEN_UP_KEY)).toBe(JSON.stringify([localId]))
    await vi.advanceTimersByTimeAsync(KEEP_WAIT_MS)
    await flush()
    day.hook.rerender()
    // Refused in its own transaction, never written and taken off again.
    expect(keeps).toEqual(['refused'])
    expect(backend.items.has(localId)).toBe(false)
    await vi.advanceTimersByTimeAsync(16 * 60_000)
    await flush()
    day.hook.rerender()
    expect(convex.calls).toHaveLength(0)
    expect(day.draws.length).toBeGreaterThan(1)
    for (const slots of day.draws) expect(slots).toEqual([])
    expect(s.sheet.booked).not.toHaveBeenCalled()
    expect(outcome.value).toEqual({ outcome: 'discarded' })
  })

  test('while it went straight, its keep reaching the store only after (the review’s PROBE-1): given up on as it went straight, so refused, never written, drawn or sent', async () => {
    const { backend, convex } = await phone()
    const keeps = keepResults(backend)
    slowKeep(backend, 1_800)
    slowChanges(backend, 2_000)
    const s = screen(convex)
    const { outcome, localId } = s.press()
    await flush()
    await vi.advanceTimersByTimeAsync(KEEP_WAIT_MS)
    await flush()
    // Given up on as it went straight, before the keep reached the store.
    expect(localStorage.getItem(GIVEN_UP_KEY)).toBe(JSON.stringify([localId]))
    await vi.advanceTimersByTimeAsync(2_000 - KEEP_WAIT_MS)
    await flush()
    expect(keeps).toEqual(['refused'])
    expect(convex.calls).toHaveLength(1)
    convex.calls[0].reject(new Error('Server Error'))
    await vi.advanceTimersByTimeAsync(1_000)
    await flush()
    expect(outcome.error).toBeInstanceOf(Error)
    expect(s.now()).toMatchObject({ path: null, kept: false })
    const day = dayAlone()
    await vi.advanceTimersByTimeAsync(10_000)
    await flush()
    day.hook.rerender()
    expect(backend.items.has(localId)).toBe(false)
    await vi.advanceTimersByTimeAsync(16 * 60_000)
    await flush()
    day.hook.rerender()
    expect(convex.calls).toHaveLength(1)
    for (const slots of day.draws) expect(slots).toEqual([])
    expect(s.sheet.booked).not.toHaveBeenCalled()
  })

  test('while it went straight, its keep written in time but landing after the call was refused: taken off the phone by the sheet as it lands, and never drawn or sent', async () => {
    const { backend, convex } = await phone()
    const keeps = keepResults(backend)
    // Written at 1.4 s, before New Job stopped waiting; answered at 2.5 s.
    keepWrittenThenAnswered(backend, KEEP_WAIT_MS - 100, 1_100)
    const s = screen(convex)
    const { outcome, localId } = s.press()
    await flush()
    await vi.advanceTimersByTimeAsync(KEEP_WAIT_MS)
    await flush()
    expect(convex.calls).toHaveLength(1)
    expect(backend.items.get(localId)?.state).toBe('waiting')
    const refusal = new ConvexError('INVALID_ASSIGNEE')
    convex.calls[0].reject(refusal)
    await flush()
    expect(outcome.error).toBe(refusal)
    // FormAlert, ✕ asks, and the person discards: the sheet goes.
    const day = dayAlone()
    await vi.advanceTimersByTimeAsync(1_000)
    await flush()
    day.hook.rerender()
    expect(keeps).toEqual(['kept'])
    expect(backend.items.has(localId)).toBe(false)
    expect(localStorage.getItem(GIVEN_UP_KEY)).toBeNull()
    await vi.advanceTimersByTimeAsync(16 * 60_000)
    await flush()
    day.hook.rerender()
    expect(convex.calls).toHaveLength(1)
    expect(backend.items.has(localId)).toBe(false)
    for (const slots of day.draws) expect(slots).toEqual([])
    expect(s.sheet.booked).not.toHaveBeenCalled()
  })
})

describe('what a day’s list draws of a booking (`useOutboxDay`)', () => {
  test('booked with signal: never a slot, from the press to the job in the list and the sheet gone', async () => {
    const { convex } = await phone()
    const s = screen(convex)
    const { outcome, requestId } = s.press()
    await flush()
    expect(convex.calls).toHaveLength(1)
    convex.calls[0].resolve('job-1')
    await flush()
    expect(outcome.value).toEqual({ outcome: 'sent', id: 'job-1' })
    s.setRows([
      { _id: 'job-1', clientRequestId: requestId } as unknown as JobRow,
    ])
    s.close()
    await flush()
    s.hook.rerender()
    expect(s.renders.length).toBeGreaterThan(4)
    for (const drawn of s.renders) {
      expect(drawn.slots).toEqual([])
      expect(drawn.hidden.size).toBe(0)
      expect(drawn.heading).toBeNull()
    }
  })

  test('kept with no signal, then sent: drawn as sent the moment its answer is heard, the phone’s storage still saying sending', async () => {
    const { backend, convex } = await phone()
    page.keeper.live = false
    const s = screen(convex)
    const { localId } = s.press()
    await flush()
    expect(s.sheet.close).toHaveBeenCalledTimes(1)
    s.close()
    await flush()
    expect(s.now().slots.map((slot) => slot.chip)).toEqual(['waiting'])
    page.keeper.live = true
    page.keeper.changed()
    await flush()
    expect(convex.calls).toHaveLength(1)
    expect(s.now().slots.map((slot) => slot.chip)).toEqual(['sending'])
    slowChanges(backend, 1_000)
    convex.calls[0].resolve('job-1')
    await flush()
    expect(backend.items.get(localId)?.state).toBe('sending')
    expect(s.now().slots.map((slot) => slot.chip)).toEqual(['sent'])
    expect(s.now().heading).toBe('Sent')
    await vi.advanceTimersByTimeAsync(1_000)
    await flush()
    expect(backend.items.get(localId)?.state).toBe('sent')
    expect(s.now().slots.map((slot) => slot.chip)).toEqual(['sent'])
  })
})

describe('New Job’s lock and what Book hears of the screen go in one commit (`useNewJobBooking`, `shown`)', () => {
  /**
   * New Job's hooks as its form calls them (`useNewJobBooking`), over a
   * sheet's lock registry: the locks held at each moment, by the registry's
   * own account, and each one's Discard, as the sheet calls it when
   * "Discard your changes?" is confirmed.
   */
  function newJobForm(convex: FakeConvex) {
    const locks = new Map<string, SheetLockEntry>()
    react.lockRegistry = (id: string, lock: SheetLockEntry | null) => {
      if (lock === null) locks.delete(id)
      else locks.set(id, lock)
    }
    const sheet = { booked: vi.fn(), close: vi.fn() }
    const call = (made: BookingCall) =>
      made.fn === 'jobs.create'
        ? convex.mutation(api.jobs.create, made.args)
        : convex.mutation(api.recurrences.create, made.args)
    const hook = hookHarness.mount(() => {
      const draft = useDraftRequestId()
      // Something typed, as by the time Book can be pressed.
      const booking = useNewJobBooking(true, sheet, call)
      return { draft, booking }
    })
    return {
      locks,
      sheet,
      hook,
      /** "Discard your changes?" confirmed, as the sheet tells its forms. */
      discard() {
        for (const lock of [...locks.values()]) lock.discarded()
      },
      press() {
        const { booking, draft } = hook.current()
        const outcome: { value?: unknown; error?: unknown } = {}
        void booking.session.book(ARGS, draft, WHO).then(
          (value) => {
            outcome.value = value
          },
          (error: unknown) => {
            outcome.error = error
          },
        )
        return { outcome, localId: draft.localId }
      },
    }
  }

  test('a Discard confirmed is told to the form too, for an Edit’s Book, which no session carries (`replaceItem`’s `discarded`)', async () => {
    const { convex } = await phone()
    const form = newJobForm(convex)
    const discarded = vi.fn()
    Object.assign(form.sheet, { discarded })
    form.discard()
    expect(discarded).toHaveBeenCalledOnce()
  })

  test('sent only once the sheet’s lock is off: a tap from the moment Book goes on as kept closes it without asking', async () => {
    const { backend, convex } = await phone()
    slowKeep(backend, KEEP_WAIT_MS / 2)
    const form = newJobForm(convex)
    expect(form.locks.size).toBe(1)
    const lockedAtSend: Array<number> = []
    const send = sender.sendHeld.bind(sender)
    const spy = vi.spyOn(sender, 'sendHeld').mockImplementation((...args) => {
      lockedAtSend.push(form.locks.size)
      return send(...args)
    })
    form.press()
    await flush()
    // From here what React runs after a commit waits, as a tap can land
    // before it does.
    react.holdPassive = true
    await vi.advanceTimersByTimeAsync(KEEP_WAIT_MS / 2)
    await flush()
    expect(convex.calls).toHaveLength(1)
    expect(lockedAtSend).toEqual([0])
    spy.mockRestore()
  })

  test('a refusal taken off the phone only once the lock is back: a tap from the moment it goes asks first', async () => {
    const { backend, convex } = await phone()
    const form = newJobForm(convex)
    const { outcome, localId } = form.press()
    await flush()
    expect(form.locks.size).toBe(0)
    const lockedAtDelete: Array<number> = []
    const update = backend.update.bind(backend)
    backend.update = (epoch, id, change) => {
      const now = backend.items.get(id)
      if (
        now &&
        change(structuredClone(now), [...backend.items.values()]) === 'delete'
      ) {
        lockedAtDelete.push(form.locks.size)
      }
      return update(epoch, id, change)
    }
    react.holdPassive = true
    const refusal = new ConvexError('INVALID_ASSIGNEE')
    convex.calls[0].reject(refusal)
    await flush()
    expect(outcome.error).toBe(refusal)
    expect(backend.items.has(localId)).toBe(false)
    expect(lockedAtDelete).toEqual([1])
  })

  test('Discard confirmed over a Back before the keep lands, the move landing after it (the review’s mutation): discarded as it is confirmed, so booked is never said, and nothing is kept or sent', async () => {
    const { backend, convex } = await phone()
    page.keeper.live = false
    const keeps = keepResults(backend)
    slowKeep(backend, 1_000)
    const form = newJobForm(convex)
    const { outcome, localId } = form.press()
    // Back at 0.3 s: still being kept, so the sheet asks first.
    await vi.advanceTimersByTimeAsync(300)
    expect([...form.locks.values()].map((lock) => lock.changed)).toEqual([true])
    // Discard at 0.5 s; the keep reaches the store at 1 s; the move lands,
    // and the sheet goes, at 2 s.
    await vi.advanceTimersByTimeAsync(200)
    form.discard()
    await vi.advanceTimersByTimeAsync(1_500)
    await flush()
    form.hook.unmount()
    await flush()
    expect(outcome.value).toEqual({ outcome: 'discarded' })
    expect(keeps).toEqual(['refused'])
    expect(backend.items.has(localId)).toBe(false)
    expect(form.sheet.booked).not.toHaveBeenCalled()
    expect(form.sheet.close).not.toHaveBeenCalled()
    // The line back, and every hold and retry past: nothing goes.
    page.keeper.live = true
    page.keeper.changed()
    await vi.advanceTimersByTimeAsync(16 * 60_000)
    await flush()
    expect(convex.calls).toHaveLength(0)
    expect(backend.items.has(localId)).toBe(false)
  })

  test('Discard over a Back whose move never lands, the keep written at 0.5 s and answering at 10 s, then Book again (the review’s PROBE-R7 B2): the draft keeps nothing more, so that press goes straight as the person’s own; the booking stays given up till it is off, and nothing of it is ever sent', async () => {
    const { backend, convex } = await phone()
    keepWrittenThenAnswered(backend, 500, 9_500)
    const form = newJobForm(convex)
    const first = form.press()
    await vi.advanceTimersByTimeAsync(1_000)
    await flush()
    expect(backend.items.get(first.localId)?.state).toBe('waiting')
    // Discard at 1 s; the move never lands, so the sheet stays up.
    form.discard()
    await vi.advanceTimersByTimeAsync(600)
    await flush()
    expect(first.outcome.value).toEqual({ outcome: 'discarded' })
    expect(form.hook.current().draft.keepable).toBe(false)
    // Book again at 2 s, on the same draft.
    await vi.advanceTimersByTimeAsync(400)
    const second = form.press()
    await flush()
    expect(second.localId).toBe(first.localId)
    expect(convex.calls).toHaveLength(1)
    expect(convex.calls[0].args).toMatchObject({ asMembership: M1 })
    const refusal = new Error('Server Error')
    convex.calls[0].reject(refusal)
    await flush()
    expect(second.outcome.error).toBe(refusal)
    // Still the first press's to take off: given up, and shown by nothing.
    expect(JSON.parse(localStorage.getItem(GIVEN_UP_KEY) ?? '[]')).toEqual([
      first.localId,
    ])
    expect(outbox.get(first.localId)).toBeUndefined()
    form.hook.unmount()
    await vi.advanceTimersByTimeAsync(16 * 60_000)
    await flush()
    expect(backend.items.has(first.localId)).toBe(false)
    expect(localStorage.getItem(GIVEN_UP_KEY) ?? '[]').toBe('[]')
    expect(convex.calls).toHaveLength(1)
    expect(form.sheet.booked).not.toHaveBeenCalled()
  })
})

describe('today’s group also lists what needs a look on other days, and what a newer PestM8 saved (D13)', () => {
  /** The day's list for `dayShown`, as the page draws it. */
  function dayOf(
    dayShown: string,
    list: { drawsCards: boolean; redrawKey?: string } = { drawsCards: true },
  ) {
    const draws: Array<ReturnType<typeof useOutboxDay>> = []
    const hook = hookHarness.mount(() => {
      const day = useOutboxDay({
        businessId: B1,
        dayShown,
        timezone: TZ,
        rows: [],
        drawsCards: list.drawsCards,
        redrawKey: list.redrawKey ?? `day|${dayShown}`,
        allStatuses: true,
        staffId: 'all',
        mineOnly: null,
      })
      draws.push(day)
      return day
    })
    return { now: () => draws[draws.length - 1], hook }
  }

  /** Kept on the phone already as the page loads, the line down. */
  async function phoneWith(items: Array<ReturnType<typeof itemFor>>) {
    const made = await phone()
    page.keeper.live = false
    for (const item of items) made.backend.items.set(item.localId, item)
    await outbox.refresh()
    await flush()
    return made
  }

  const lastWeek = itemFor(
    'u1',
    {
      booking: bookingFor({ scheduledAt: Date.UTC(2026, 9, 20, 1) }),
      state: 'needsLook',
      problem: { code: 'STALE' },
    },
    Date.UTC(2026, 9, 20, 0),
  )
  const nextWeek = itemFor('u1', {
    booking: bookingFor({ scheduledAt: Date.UTC(2026, 10, 3, 1) }),
  })
  const newer = itemFor('u1', { v: 2 })

  test('today: the needs-a-look booking of another day among the slots, the newer build’s after them; the one simply waiting on another day stays on its day', async () => {
    await phoneWith([lastWeek, nextWeek, newer])
    const { now } = dayOf(DAY)
    expect(now().slots.map((slot) => slot.localId)).toEqual([lastWeek.localId])
    expect(now().foreign?.map((item) => item.localId)).toEqual([newer.localId])
    expect(now().heading).not.toBeNull()
  })

  test('today with only the newer build’s: the group draws it, so the day draws no “This day is clear.”', async () => {
    await phoneWith([newer])
    const { now } = dayOf(DAY)
    expect(now().slots).toEqual([])
    expect(outboxDrawn(now())).toBe(true)
  })

  test('a day drawn clear keeps it: the newer build’s coming after the first half second waits for the next redraw, as a booking does', async () => {
    const { backend } = await phone()
    page.keeper.live = false
    const list = { drawsCards: false, redrawKey: 'first' }
    const { now, hook } = dayOf(DAY, list)
    expect(outboxDrawn(now())).toBe(false)
    await vi.advanceTimersByTimeAsync(ADD_AFTER_DRAW_MS + 500)
    backend.items.set(newer.localId, newer)
    await outbox.refresh()
    await flush()
    hook.rerender()
    expect(outboxDrawn(now())).toBe(false)
    expect(now().heading).toBeNull()
    list.redrawKey = 'next'
    hook.rerender()
    expect(now().foreign?.map((item) => item.localId)).toEqual([newer.localId])
    expect(outboxDrawn(now())).toBe(true)
  })

  test('coming within the first half second it draws, and stays', async () => {
    const { backend } = await phone()
    page.keeper.live = false
    const { now, hook } = dayOf(DAY, { drawsCards: false })
    backend.items.set(newer.localId, newer)
    await outbox.refresh()
    hook.rerender()
    expect(outboxDrawn(now())).toBe(true)
    await vi.advanceTimersByTimeAsync(60_000)
    await flush()
    hook.rerender()
    expect(outboxDrawn(now())).toBe(true)
  })

  test('another day: neither', async () => {
    await phoneWith([lastWeek, newer])
    const { now } = dayOf('2026-10-28')
    expect(now().slots).toEqual([])
    expect(now().foreign).toEqual([])
  })

  test('fixed, it keeps its slot until the day is drawn afresh; sent, it goes at once, as its day may never be live here (S18)', async () => {
    const { backend } = await phoneWith([lastWeek])
    const { now, hook } = dayOf(DAY)
    expect(now().slots.map((slot) => slot.chip)).toEqual(['needsLook'])
    await outbox.change('send', lastWeek.localId, confirmStaleChange(NOW))
    await flush()
    hook.rerender()
    expect(now().slots.map((slot) => slot.chip)).toEqual(['waiting'])
    const fixed = backend.items.get(lastWeek.localId)!
    backend.items.set(lastWeek.localId, {
      ...fixed,
      state: 'sent',
      result: { id: 'job-9' },
      sentAt: NOW,
    })
    await outbox.refresh()
    await flush()
    hook.rerender()
    expect(now().slots).toEqual([])
  })
})

describe('the Week View’s day (`inWeek`, §9.3)', () => {
  /** One day of the week, as the Week View draws it. */
  function weekDay(dayShown: string, list = { redrawKey: 'week' }) {
    const draws: Array<ReturnType<typeof useOutboxDay>> = []
    const hook = hookHarness.mount(() => {
      const day = useOutboxDay({
        businessId: B1,
        dayShown,
        timezone: TZ,
        rows: [],
        drawsCards: false,
        redrawKey: list.redrawKey,
        allStatuses: true,
        staffId: 'all',
        mineOnly: null,
        inWeek: true,
      })
      draws.push(day)
      return day
    })
    return { now: () => draws[draws.length - 1], hook }
  }

  /** Kept on the phone already as the page loads, the line down. */
  async function phoneWith(items: Array<ReturnType<typeof itemFor>>) {
    const made = await phone()
    page.keeper.live = false
    for (const item of items) made.backend.items.set(item.localId, item)
    await outbox.refresh()
    await flush()
    return made
  }

  test('today in the week: its own bookings only — another day’s needing a look is on its own day, and a newer build’s isn’t in the week', async () => {
    const today = itemFor('u1')
    const lastWeek = itemFor(
      'u1',
      {
        booking: bookingFor({ scheduledAt: Date.UTC(2026, 9, 20, 1) }),
        state: 'needsLook',
        problem: { code: 'STALE' },
      },
      Date.UTC(2026, 9, 20, 0),
    )
    const newer = itemFor('u1', { v: 2 })
    await phoneWith([today, lastWeek, newer])
    const { now } = weekDay(DAY)
    expect(now().slots.map((slot) => slot.localId)).toEqual([today.localId])
    expect(now().foreign).toEqual([])
    expect(now().heading).not.toBeNull()
    // Its own day draws it.
    const { now: then } = weekDay('2026-10-20')
    expect(then().slots.map((slot) => slot.localId)).toEqual([lastWeek.localId])
  })

  test('one coming after the week first drew waits for the next drawing, a group already there or not: every day under it would move', async () => {
    const first = itemFor('u1')
    const { backend } = await phoneWith([first])
    const list = { redrawKey: 'week' }
    const { now, hook } = weekDay(DAY, list)
    expect(now().slots.map((slot) => slot.localId)).toEqual([first.localId])
    await vi.advanceTimersByTimeAsync(ADD_AFTER_DRAW_MS + 500)
    const second = itemFor('u1')
    backend.items.set(second.localId, second)
    await outbox.refresh()
    await flush()
    hook.rerender()
    expect(now().slots.map((slot) => slot.localId)).toEqual([first.localId])
    list.redrawKey = 'week again'
    hook.rerender()
    expect(
      now()
        .slots.map((slot) => slot.localId)
        .sort(),
    ).toEqual([first.localId, second.localId].sort())
  })

  test('an Edit booked onto another day of the week shown is drawn there at once: the person’s own doing (F4)', async () => {
    // Monday 26 Oct, kept by an earlier page load.
    const monday = itemFor('u1', {
      booking: bookingFor({ scheduledAt: Date.UTC(2026, 9, 26, 1) }),
    })
    await phoneWith([monday])
    // Monday and Wednesday, as the week draws them, side by side.
    const draws: Array<Array<ReturnType<typeof useOutboxDay>>> = []
    const hook = hookHarness.mount(() => {
      const days = ['2026-10-26', '2026-10-28'].map((dayShown) =>
        useOutboxDay({
          businessId: B1,
          dayShown,
          timezone: TZ,
          rows: [],
          drawsCards: false,
          redrawKey: 'week',
          allStatuses: true,
          staffId: 'all',
          mineOnly: null,
          inWeek: true,
        }),
      )
      draws.push(days)
      return days
    })
    const ids = () =>
      draws[draws.length - 1].map((day) => day.slots.map((s) => s.localId))
    expect(ids()).toEqual([[monday.localId], []])
    await vi.advanceTimersByTimeAsync(ADD_AFTER_DRAW_MS + 500)

    // Its sheet's Edit, then Book with Wednesday picked.
    outbox.editingHere.add(monday.localId)
    await outbox.change(
      'begin-edit',
      monday.localId,
      beginEditChange(outbox.tab, Date.now()),
    )
    const booked = replaceItem(
      monday.localId,
      {
        booking: bookingFor({ scheduledAt: Date.UTC(2026, 9, 28, 1) }),
        display: DISPLAY,
      },
      pageItemDeps(),
    )
    await flush()
    expect(await booked).toEqual({ outcome: 'kept' })
    hook.rerender()
    expect(ids()).toEqual([[], [monday.localId]])
  })
})

describe('the Job tab’s group above its list (`useOutboxList`, `useFirstDrawOffer`, §9.8)', () => {
  type ListRow = { _id: string; clientRequestId?: string }

  /** The Job tab as it draws its group: the page's first render decides
   * whether its bookings may come on then, as the install card does. */
  function jobTab(
    list: { redrawKey: string; rows: Array<ListRow> },
    at: { historyKey?: string; hydrating?: boolean } = {},
  ) {
    const draws: Array<ReturnType<typeof useOutboxList<ListRow>>> = []
    const hook = hookHarness.mount(
      () => {
        const offered = useFirstDrawOffer(at.historyKey ?? 'entry-1')
        const unsent = useOutboxList({
          businessId: B1,
          rows: list.rows,
          redrawKey: list.redrawKey,
          draws: true,
          offered,
          shows: () => true,
        })
        draws.push(unsent)
        return unsent
      },
      { hydrating: at.hydrating },
    )
    const ids = () => draws[draws.length - 1].slots.map((s) => s.localId)
    return { now: () => draws[draws.length - 1], ids, hook }
  }

  /** Kept on the phone already as the page loads, the line down. */
  async function phoneWith(items: Array<ReturnType<typeof itemFor>>) {
    const made = await phone()
    page.keeper.live = false
    for (const item of items) made.backend.items.set(item.localId, item)
    await outbox.refresh()
    await flush()
    return made
  }

  afterEach(() => {
    history.traversedTo = undefined
  })

  test('reached in the app: they come on as it first draws, of every day, and stay for the redraw', async () => {
    const today = itemFor('u1')
    const nextWeek = itemFor('u1', {
      booking: bookingFor({ scheduledAt: Date.UTC(2026, 10, 3, 1) }),
    })
    await phoneWith([today, nextWeek])
    const { ids } = jobTab({ redrawKey: 'all', rows: [] })
    expect(ids().sort()).toEqual([today.localId, nextWeek.localId].sort())
  })

  test('a full page load: none as it hydrates, nor after, until a filter draws the list afresh', async () => {
    const item = itemFor('u1')
    await phoneWith([item])
    const list = { redrawKey: 'all', rows: [] }
    const { ids, hook } = jobTab(list, { hydrating: true })
    expect(ids()).toEqual([])
    await vi.advanceTimersByTimeAsync(ADD_AFTER_DRAW_MS / 2)
    hook.rerender()
    expect(ids()).toEqual([])
    list.redrawKey = 'staff'
    hook.rerender()
    expect(ids()).toEqual([item.localId])
    // Back to the first list: drawn afresh too, the person's doing.
    list.redrawKey = 'all'
    hook.rerender()
    expect(ids()).toEqual([item.localId])
  })

  test('reached with Back or Forward (`cameByHistory`): none, its scroll put back where it was', async () => {
    const item = itemFor('u1')
    await phoneWith([item])
    history.traversedTo = 'entry-7'
    expect(
      jobTab({ redrawKey: 'all', rows: [] }, { historyKey: 'entry-7' }).ids(),
    ).toEqual([])
    // Another entry, reached in the app.
    expect(
      jobTab({ redrawKey: 'all', rows: [] }, { historyKey: 'entry-8' }).ids(),
    ).toEqual([item.localId])
  })

  test('one coming after the list first drew waits for the next redraw: the list under it would move', async () => {
    const first = itemFor('u1')
    const { backend } = await phoneWith([first])
    const list = { redrawKey: 'all', rows: [] }
    const { ids, hook } = jobTab(list)
    expect(ids()).toEqual([first.localId])
    await vi.advanceTimersByTimeAsync(ADD_AFTER_DRAW_MS + 500)
    const second = itemFor('u1')
    backend.items.set(second.localId, second)
    await outbox.refresh()
    await flush()
    hook.rerender()
    expect(ids()).toEqual([first.localId])
    list.redrawKey = 'sorted'
    hook.rerender()
    expect(ids().sort()).toEqual([first.localId, second.localId].sort())
  })

  test('its job, once the list has it, drawn in its slot and kept out of the list until the redraw', async () => {
    const item = itemFor('u1')
    await phoneWith([item])
    const list: { redrawKey: string; rows: Array<ListRow> } = {
      redrawKey: 'all',
      rows: [],
    }
    const { now, hook } = jobTab(list)
    expect(now().slots[0].chip).not.toBeNull()
    // Made by a send whose answer this tab hasn't had: it carries the
    // booking's request id.
    const job = { _id: 'job-1', clientRequestId: item.requestId }
    list.rows = [job]
    hook.rerender()
    expect(now().slots.map((s) => [s.localId, s.real, s.chip])).toEqual([
      [item.localId, job, null],
    ])
    expect([...now().hidden]).toEqual(['job-1'])
    list.redrawKey = 'staff'
    hook.rerender()
    expect(now().slots).toEqual([])
    expect(now().hidden.size).toBe(0)
  })

  test('Back to it with one booked here earlier: none when the sender changes it since, only when booked here again', async () => {
    await phone()
    page.keeper.live = false
    const item = itemFor('u1', {}, Date.now())
    expect(await outbox.keep(item)).toBe('kept')
    await flush()
    // Booked on the Schedule, then Back to the Job tab a minute later.
    await vi.advanceTimersByTimeAsync(60_000)
    history.traversedTo = 'entry-9'
    const { ids, hook } = jobTab(
      { redrawKey: 'all', rows: [] },
      { historyKey: 'entry-9' },
    )
    expect(ids()).toEqual([])
    // Signal back: the sender marks it sending. Not the person's doing.
    await vi.advanceTimersByTimeAsync(ADD_AFTER_DRAW_MS + 500)
    await outbox.change('send', item.localId, beginSendChange(Date.now()))
    await flush()
    expect(outbox.get(item.localId)?.state).toBe('sending')
    hook.rerender()
    expect(ids()).toEqual([])
    // An Edit's Book in this tab since the list drew: the person's doing.
    outbox.bookedHere(item.localId)
    hook.rerender()
    expect(ids()).toEqual([item.localId])
  })

  test('switched into someone else’s account: a slot latched before, sent, goes at once, whatever the list’s own key (`lensOf`, D2)', async () => {
    const item = itemFor('u1')
    const { backend } = await phoneWith([item])
    // A client's Jobs tab: its key is only the site.
    const list: { redrawKey: string; rows: Array<ListRow> } = {
      redrawKey: 'all',
      rows: [],
    }
    const { now, hook } = jobTab(list)
    expect(now().slots.map((s) => s.localId)).toEqual([item.localId])
    // Sent: the slot stays until the next redraw, drawing its job.
    const at = Date.now()
    backend.items.set(item.localId, {
      ...item,
      state: 'sent',
      result: { id: 'job-1' },
      sentAt: at,
      updatedAt: at,
    })
    await outbox.refresh()
    await flush()
    list.rows = [{ _id: 'job-1' }]
    hook.rerender()
    expect(now().slots.map((s) => s.real?._id)).toEqual(['job-1'])
    // The same sign-in switches into Kevin's account in another tab:
    // access:me says so here, and the screen is Kevin's.
    page.access.current = {
      ...own,
      actingAs: { membershipId: 'm-kevin' as Id<'memberships'>, name: 'Kevin' },
    }
    hook.rerender()
    expect(now().slots).toEqual([])
    expect(now().hidden.size).toBe(0)
    // Back in their own: drawn afresh, the job in the list as itself.
    page.access.current = own
    hook.rerender()
    expect(now().slots).toEqual([])
  })

  test('mounted once the page has hydrated and the phone is read: its first render draws them, never a frame of nothing first (`useOutboxSettled`, `useOutboxItems`)', async () => {
    const item = itemFor('u1')
    await phoneWith([item])
    // A client's Jobs tab: it draws its jobs once settled, and its
    // bookings with them.
    const renders: Array<{ settled: boolean; ids: Array<string> }> = []
    const tab = () => {
      const settled = useOutboxSettled()
      const unsent = useOutboxList<ListRow>({
        businessId: B1,
        rows: [],
        redrawKey: 'all',
        draws: settled,
        shows: () => true,
      })
      renders.push({ settled, ids: unsent.slots.map((s) => s.localId) })
    }
    hookHarness.mount(tab)
    expect(renders[0]).toEqual({ settled: true, ids: [item.localId] })
    // A full page load: nothing on the hydrating render, as before.
    renders.length = 0
    hookHarness.mount(tab, { hydrating: true })
    expect(renders[0]).toEqual({ settled: false, ids: [] })
    expect(renders.at(-1)).toEqual({ settled: true, ids: [item.localId] })
  })
})

describe('the Week View’s first scroll waits for its bookings to come on (`useOutboxSettled`, F5)', () => {
  test('until the phone has been read, or the week’s first drawing has had ADD_AFTER_DRAW_MS', async () => {
    const readable = vi.spyOn(outbox, 'readable').mockReturnValue(false)
    try {
      const read = hookHarness.mount(() => useOutboxSettled())
      expect(read.current()).toBe(false)
      readable.mockReturnValue(true)
      read.rerender()
      expect(read.current()).toBe(true)

      // Never read: nothing comes on after ADD_AFTER_DRAW_MS anyway.
      readable.mockReturnValue(false)
      const unread = hookHarness.mount(() => useOutboxSettled())
      expect(unread.current()).toBe(false)
      await vi.advanceTimersByTimeAsync(ADD_AFTER_DRAW_MS - 1)
      expect(unread.current()).toBe(false)
      await vi.advanceTimersByTimeAsync(1)
      expect(unread.current()).toBe(true)
    } finally {
      readable.mockRestore()
    }
  })
})

describe('New Job’s Edit of a booking made on another, sent before this page load (`useOutboxItems`’ `keep`, 2c-I’s D-I4)', () => {
  test('every list leaves that one out, but the Edit keeps it, and its picker offers it: the form opens on it, never blank', async () => {
    const parent = itemFor('u1', {
      booking: bookingFor({
        property: {
          newClient: {
            clientName: 'Daphne Dalkeith',
            kind: 'person',
            addressLine: '4 Victoria Ave',
            suburb: 'Dalkeith',
            state: 'WA',
            postcode: '6009',
          },
        },
      }),
      state: 'sent',
      sentAt: NOW - 60_000,
      result: { id: 'job-1' },
    })
    const child = itemFor('u1', {
      booking: bookingFor({ property: { local: parent.localId } }),
      dependsOn: parent.localId,
    })
    // Read by this page load's first read: sent before it, and kept only
    // because the one made on it waits (outboxStore.ts `sentAndDone`).
    const backend = await outboxOf('u1', [parent, child])
    setOutboxBackendForTests(backend)
    checkOutboxOwner(personOf('u1'))
    // The page load's first read, as the store starts it as it loads.
    await peekOutbox()
    await flush(3)
    page.access.current = own
    stops.push(outbox.start(() => null))
    await outbox.refresh()
    await flush()
    expect(outbox.get(parent.localId)?.state).toBe('sent')

    const read = hookHarness.mount(() => ({
      lists: useOutboxItems(B1),
      edit: useOutboxItems(B1, { keep: parent.localId }),
    }))
    const ids = (items: ReadonlyArray<{ localId: string }> | null) =>
      (items ?? []).map((item) => item.localId).sort()
    expect(ids(read.current().lists)).toEqual([child.localId])
    expect(ids(read.current().edit)).toEqual(
      [parent.localId, child.localId].sort(),
    )
    // The Edit's picker (NewJobSheet.tsx): the one it opens on is offered,
    // so the effect that clears a choice no longer offered leaves it.
    const edit = read.current().edit ?? []
    expect(
      unsentSites(edit, child, parent.localId).map((item) => item.localId),
    ).toEqual([parent.localId])
    expect(unsentStatus(parent, NOW)).toBe('sent')
  })
})

describe('New Job holds what its picker offers on the phone (`useHoldOffered`, 2c-I)', () => {
  test('a shared lock on each it offers, while it does: let go of as it stops offering one, and of all as the form goes', async () => {
    await phone()
    const manager = new FakeLockManager()
    page.locks.current = manager.forTab('tab-a')
    let offered = ['one', 'two']
    const form = hookHarness.mount(() => useHoldOffered(offered))
    await flush()
    expect(manager.isHeld(offerLock('one'))).toBe(true)
    expect(manager.isHeld(offerLock('two'))).toBe(true)
    offered = ['two']
    form.rerender()
    await flush()
    expect(manager.isHeld(offerLock('one'))).toBe(false)
    expect(manager.isHeld(offerLock('two'))).toBe(true)
    form.unmount()
    await flush()
    expect(manager.isHeld(offerLock('two'))).toBe(false)
  })

  test('one sent while New Job is open stays in its picker, chosen, past its ten minutes, and goes from the phone once the form has', async () => {
    const { backend } = await phone()
    const openedAt = Date.now()
    const first = itemFor('u1', {
      booking: bookingFor({
        property: {
          newClient: {
            clientName: 'Daphne Dalkeith',
            kind: 'person',
            addressLine: '4 Waratah Ave',
            suburb: 'Dalkeith',
            state: 'WA',
            postcode: '6009',
          },
        },
      }),
      state: 'sent',
      sentAt: openedAt + 1_000,
      result: { id: 'job-1' },
    })
    // As NewJobSheet.tsx wires it: what the picker offers, held.
    const form = hookHarness.mount(() => {
      const items = useOutboxItems(B1)
      const offered =
        items === null
          ? []
          : unsentSites(items, undefined, first.localId, openedAt)
      useHoldOffered(offered.map((item) => item.localId))
      return offered
    })
    await flush()
    // Sent from this page load, just after the form opened.
    backend.items.set(first.localId, structuredClone(first))
    await outbox.refresh()
    await flush()
    expect(form.current().map((item) => item.localId)).toEqual([first.localId])
    await vi.advanceTimersByTimeAsync(SENT_KEEP_MS + 3 * OUTBOX_TICK_MS)
    await flush()
    expect(backend.items.has(first.localId)).toBe(true)
    expect(form.current().map((item) => item.localId)).toEqual([first.localId])
    form.unmount()
    await vi.advanceTimersByTimeAsync(OUTBOX_TICK_MS)
    await flush()
    expect(backend.items.has(first.localId)).toBe(false)
  })
})

describe('“Booked on {client}” on the cards and the job’s sheet (2c-J J3)', () => {
  const C = (id: string) => id as Id<'clients'>
  const moved = (extra: Partial<Parameters<typeof itemFor>[1]> = {}) =>
    itemFor('u1', {
      state: 'sent',
      sentAt: NOW - 60_000,
      result: { id: 'job-1' },
      booking: bookingFor({
        property: { propertyId: 'p-jane' as Id<'properties'> },
      }),
      applied: { clientId: C('c-jane'), evidence: ['name', 'site'] },
      typed: {
        property: {
          newClient: {
            clientName: 'Jane Nguyen',
            kind: 'person',
            addressLine: '12 Wattle St',
            suburb: 'Bayswater',
            state: 'WA',
            postcode: '6053',
            phone: '0499 888 777',
          },
        },
        notes: '',
      },
      ...extra,
    })

  /** Read by this page load's first read: sent before it, kept for its
   * flag (outboxStore.ts `sentAndDone`). */
  async function sentBeforeLoad(items: Array<ReturnType<typeof itemFor>>) {
    const backend = await outboxOf('u1', items)
    setOutboxBackendForTests(backend)
    checkOutboxOwner(personOf('u1'))
    await peekOutbox()
    await flush(3)
    page.access.current = own
    stops.push(outbox.start(() => null))
    await outbox.refresh()
    await flush()
    return backend
  }

  test('the job a moved booking made, sent before this page load, and none with keeping off', async () => {
    const item = moved()
    await sentBeforeLoad([item])
    const rows = [{ _id: 'job-1' }, { _id: 'job-2' }]
    const read = hookHarness.mount(() => useBookedOnCards(B1, rows))
    expect([...(read.current() ?? new Map())]).toEqual([
      ['job-1', item.localId],
    ])
    build.keeping = false
    const off = hookHarness.mount(() => useBookedOnCards(B1, rows))
    expect(off.current()?.size).toBe(0)
  })

  test('the sheet: decided as it opens, kept for the opening; Got it marks the chain, the panel stays, done', async () => {
    const parent = moved()
    const child = itemFor('u1', {
      dependsOn: parent.localId,
      state: 'sent',
      sentAt: NOW - 60_000,
      result: { id: 'job-child' },
    })
    const backend = await sentBeforeLoad([parent, child])
    let job: { _id: string } | null = null
    const sheet = hookHarness.mount(() => useBookedOnSheet(B1, job))
    // Not decided before the job is known.
    expect(sheet.current()).toBeNull()
    job = { _id: 'job-child' }
    sheet.rerender()
    expect(sheet.current()).toMatchObject({
      done: false,
      words: { localId: child.localId, clientId: 'c-jane', inNotes: false },
    })
    sheet.current()?.gotIt()
    await flush()
    sheet.rerender()
    expect(sheet.current()?.done).toBe(true)
    expect(backend.items.get(parent.localId)?.gotIt).toBe(true)
    expect(backend.items.get(child.localId)?.gotIt).toBe(true)
    // Opened again: nothing.
    const again = hookHarness.mount(() =>
      useBookedOnSheet(B1, { _id: 'job-child' }),
    )
    expect(again.current()).toBeNull()
  })

  test('a job flagged only after its sheet opened gets no panel until it is opened again', async () => {
    const sending = moved({ state: 'sending', sentAt: null, result: null })
    const backend = await sentBeforeLoad([sending])
    const sheet = hookHarness.mount(() =>
      useBookedOnSheet(B1, { _id: 'job-1' }),
    )
    expect(sheet.current()).toBeNull()
    backend.items.set(sending.localId, {
      ...sending,
      state: 'sent',
      sentAt: NOW,
      result: { id: 'job-1' },
    })
    await outbox.refresh()
    await flush()
    sheet.rerender()
    expect(sheet.current()).toBeNull()
    const again = hookHarness.mount(() =>
      useBookedOnSheet(B1, { _id: 'job-1' }),
    )
    expect(again.current()?.words.clientId).toBe('c-jane')
  })

  test('the phone’s bookings read more than ADD_AFTER_DRAW_MS after the sheet first had its job: no panel pushed in under the Property card this opening', async () => {
    await sentBeforeLoad([moved()])
    // Not read yet; then read, which says the outbox changed.
    const at = outbox.revision()
    const readable = vi.spyOn(outbox, 'readable').mockReturnValue(false)
    const revision = vi.spyOn(outbox, 'revision')
    const read = (times: number) => {
      readable.mockReturnValue(true)
      revision.mockReturnValue(at + times)
    }
    try {
      const late = hookHarness.mount(() =>
        useBookedOnSheet(B1, { _id: 'job-1' }),
      )
      expect(late.current()).toBeNull()
      await vi.advanceTimersByTimeAsync(ADD_AFTER_DRAW_MS + 1)
      read(1)
      late.rerender()
      expect(late.current()).toBeNull()

      // Read within it: there.
      readable.mockReturnValue(false)
      const soon = hookHarness.mount(() =>
        useBookedOnSheet(B1, { _id: 'job-1' }),
      )
      expect(soon.current()).toBeNull()
      await vi.advanceTimersByTimeAsync(ADD_AFTER_DRAW_MS)
      read(2)
      soon.rerender()
      expect(soon.current()?.words.clientId).toBe('c-jane')
    } finally {
      readable.mockRestore()
      revision.mockRestore()
    }
  })

  test('none with keeping switched off', async () => {
    await sentBeforeLoad([moved()])
    build.keeping = false
    const sheet = hookHarness.mount(() =>
      useBookedOnSheet(B1, { _id: 'job-1' }),
    )
    expect(sheet.current()).toBeNull()
  })

  test('Got it not kept in time: its buttons back, and the panel says so, till the next press', async () => {
    const item = moved()
    const backend = await sentBeforeLoad([item])
    const sheet = hookHarness.mount(() =>
      useBookedOnSheet(B1, { _id: 'job-1' }),
    )
    expect(sheet.current()).toMatchObject({ done: false, failed: false })
    // The phone's storage not answering.
    const stuck = vi
      .spyOn(backend, 'updateWhere')
      .mockReturnValue(new Promise(() => {}))
    sheet.current()?.gotIt()
    sheet.rerender()
    expect(sheet.current()).toMatchObject({ done: true, failed: false })
    await vi.advanceTimersByTimeAsync(STORE_OP_MS)
    await flush()
    sheet.rerender()
    expect(sheet.current()).toMatchObject({ done: false, failed: true })
    expect(backend.items.get(item.localId)).not.toHaveProperty('gotIt')
    // Pressed again, and kept: greyed out, and nothing more said.
    stuck.mockRestore()
    sheet.current()?.gotIt()
    sheet.rerender()
    expect(sheet.current()).toMatchObject({ done: true, failed: false })
    await flush()
    sheet.rerender()
    expect(sheet.current()).toMatchObject({ done: true, failed: false })
    expect(backend.items.get(item.localId)?.gotIt).toBe(true)
  })

  test('nobody signed in: Got it greyed out, never a press that does nothing', async () => {
    await sentBeforeLoad([moved()])
    const sheet = hookHarness.mount(() =>
      useBookedOnSheet(B1, { _id: 'job-1' }),
    )
    expect(sheet.current()?.done).toBe(false)
    signedIn.userId = null
    try {
      sheet.rerender()
      expect(sheet.current()?.done).toBe(true)
    } finally {
      signedIn.userId = 'u1'
    }
  })

  describe('“Book as a new client instead” on the panel (2c-J J4)', () => {
    /** The sheet's own call, answered when the test says. */
    function sheetCall() {
      const calls: Array<{
        newClient: unknown
        answer: (error?: unknown) => void
      }> = []
      const send = vi.fn(
        (newClient: unknown) =>
          new Promise<void>((resolve, reject) => {
            calls.push({
              newClient,
              answer: (error) =>
                error === undefined ? resolve() : reject(error),
            })
          }),
      )
      return { send, calls }
    }
    /** At a new site of Jane's the move made (a `newProperty` booking), so
     * a chain there is offered too. */
    const atNewSite = (extra: Partial<Parameters<typeof itemFor>[1]> = {}) =>
      moved({
        booking: bookingFor({
          property: {
            newProperty: {
              clientId: C('c-jane'),
              addressLine: '3 Elm St',
              suburb: 'Bayswater',
              state: 'WA',
              postcode: '6053',
            },
          },
        }),
        ...extra,
      })
    const madeOn = (
      parent: ReturnType<typeof itemFor>,
      extra: Partial<Parameters<typeof itemFor>[1]> = {},
    ) =>
      itemFor('u1', {
        dependsOn: parent.localId,
        state: 'sent',
        sentAt: NOW - 60_000,
        result: { id: 'job-child' },
        booking: bookingFor({ property: { local: parent.localId } }),
        ...extra,
      })

    // The line up, whatever a test before left it as (one run alone, or
    // under a filter, included).
    beforeEach(() => {
      page.keeper.live = true
    })
    afterEach(() => {
      page.keeper.live = true
    })

    /** The lines a row holds unseen from its first drawing, whatever it
     * drew first: no signal, who may edit, and the job as the live sheet
     * shows it (Jane Nguyen's panel). */
    const NO_SIGNAL = 'Booking it as a new client needs signal.'
    const NO_EDIT = 'Only someone who can edit this job can move it.'
    const MOVED = 'It’s on another client now, so it can’t move.'
    const IN_SERIES = 'It’s a Recurring Job’s visit now, so it can’t move.'
    const INVOICED = 'This job has been invoiced, so it can’t move.'
    const PAID = 'This job has been marked paid, so it can’t move.'
    const REPORT = 'This job has a report, so it can’t move.'
    const MOVED_SITE = 'It’s at another site now, so it can’t move.'
    const WITH_REPORT = 'Another job here has a report, so it can’t move.'
    const HELD = [
      NO_SIGNAL,
      NO_EDIT,
      MOVED,
      MOVED_SITE,
      IN_SERIES,
      INVOICED,
      PAID,
      REPORT,
      WITH_REPORT,
    ]
    /** The address typed on Jane Nguyen's booking (`moved`), as the live
     * sheet names a job's site: where the server leaves every job it puts
     * back, a lost tap's included. */
    const TYPED_SITE = {
      addressLine: '12 Wattle St',
      suburb: 'Bayswater',
      postcode: '6053',
    }

    test('offered; one tap after the confirm sends the client typed, exactly, alone; the chain is put back on the phone, the panel says so', async () => {
      const item = moved()
      const backend = await sentBeforeLoad([item])
      const { send, calls } = sheetCall()
      const sheet = hookHarness.mount(() =>
        useBookedOnSheet(B1, { _id: 'job-1' }, { canEdit: true, send }),
      )
      const row = () => sheet.current()?.bookAsNew
      expect(row()).toMatchObject({
        now: { kind: 'button', greyed: false },
        reserve: HELD,
        pending: false,
        failed: null,
        unsure: false,
        booked: null,
        confirm: {
          title: 'Book this job as a new client?',
          confirm: 'Book as a new client',
          cancel: 'Keep it on Jane Nguyen',
        },
      })
      const pressed = row()!.press()
      sheet.rerender()
      expect(row()).toMatchObject({
        pending: true,
        now: { kind: 'button', greyed: true },
      })
      // Got it waits too.
      expect(sheet.current()?.done).toBe(true)
      // A second tap while it is out does nothing.
      expect(await row()!.press()).toBe('gone')
      expect(send).toHaveBeenCalledTimes(1)
      expect(calls[0].newClient).toStrictEqual({
        clientName: 'Jane Nguyen',
        kind: 'person',
        addressLine: '12 Wattle St',
        suburb: 'Bayswater',
        state: 'WA',
        postcode: '6053',
        phone: '0499 888 777',
      })
      calls[0].answer()
      expect(await pressed).toBe('booked')
      await flush()
      sheet.rerender()
      expect(backend.items.get(item.localId)?.putBack).toBe(true)
      expect(sheet.current()).toMatchObject({
        done: true,
        bookAsNew: {
          pending: false,
          now: { kind: 'button', greyed: true },
          booked: {
            heading: 'Booked on a new client instead',
            text: 'This job, and any booked the same way still at the same address, are on a new client: Jane Nguyen, 0499 888 777.',
          },
        },
      })
      // Opened again: nothing, the flag gone.
      const again = hookHarness.mount(() =>
        useBookedOnSheet(B1, { _id: 'job-1' }, { canEdit: true, send }),
      )
      expect(again.current()).toBeNull()
    })

    test('a chain waiting for one booked with it: the line, held as the row’s height, then the button once it is sent, from the phone’s change alone', async () => {
      const parent = atNewSite()
      const child = madeOn(parent, {
        state: 'needsLook',
        sentAt: null,
        result: null,
      })
      const backend = await sentBeforeLoad([parent, child])
      const { send } = sheetCall()
      const sheet = hookHarness.mount(() =>
        useBookedOnSheet(B1, { _id: 'job-1' }, { canEdit: true, send }),
      )
      const waiting =
        'Another job booked with this one is still on this phone, not sent yet. Once it’s sent, both can be booked as a new client instead.'
      expect(sheet.current()?.bookAsNew).toMatchObject({
        now: { kind: 'line', text: waiting },
        reserve: [waiting, ...HELD],
      })
      backend.items.set(child.localId, {
        ...child,
        state: 'sent',
        sentAt: NOW,
        result: { id: 'job-child' },
      })
      await outbox.refresh()
      await flush()
      sheet.rerender()
      expect(sheet.current()?.bookAsNew).toMatchObject({
        now: { kind: 'button', greyed: false },
        reserve: [waiting, ...HELD],
        confirm: {
          body: expect.stringContaining(
            'with any others still at 3 Elm St, Bayswater that were booked on Jane Nguyen the same way.',
          ),
        },
      })
    })

    test('waiting for others of the same caller, booked on their own (New Job tapped again), not sent yet (R7-4): the line says they are other jobs for her, never that they were booked with this one; each line it can turn into as they are sent held as the row’s height from its first drawing, so it never grows; then the button once all are sent', async () => {
      const first = atNewSite()
      const heldOf = () =>
        moved({
          state: 'needsLook',
          sentAt: null,
          result: null,
          booking: bookingFor({
            property: { propertyId: 'p-made' as Id<'properties'> },
          }),
        })
      const held = [heldOf(), heldOf()]
      const backend = await sentBeforeLoad([first, ...held])
      const { send } = sheetCall()
      const sheet = hookHarness.mount(() =>
        useBookedOnSheet(B1, { _id: 'job-1' }, { canEdit: true, send }),
      )
      const row = () => sheet.current()!.bookAsNew!
      expect(row().now).toEqual({
        kind: 'line',
        text: '2 jobs for Jane Nguyen are still on this phone, not sent yet. Once they’re sent, all 3 can be booked as a new client instead.',
      })
      const reserve = row().reserve
      for (const [index, each] of held.entries()) {
        backend.items.set(each.localId, {
          ...each,
          state: 'sent',
          sentAt: NOW,
          result: { id: `job-${index + 2}` },
        })
        await outbox.refresh()
        await flush()
        sheet.rerender()
        if (index === 0) {
          expect(row().now).toEqual({
            kind: 'line',
            text: 'Another job for Jane Nguyen is still on this phone, not sent yet. Once it’s sent, all 3 can be booked as a new client instead.',
          })
          expect(reserve).toContain((row().now as { text: string }).text)
        }
        expect(row().reserve).toEqual(reserve)
      }
      expect(row().now).toEqual({ kind: 'button', greyed: false })
    })

    test('one booked with it saved by a newer PestM8 (another tab’s build), not sent yet: the line, never the button, as this build’s own would be (U7)', async () => {
      const parent = atNewSite()
      const newer = madeOn(parent, {
        v: 2,
        state: 'waiting',
        sentAt: null,
        result: null,
      })
      await sentBeforeLoad([parent, newer])
      const { send } = sheetCall()
      const sheet = hookHarness.mount(() =>
        useBookedOnSheet(B1, { _id: 'job-1' }, { canEdit: true, send }),
      )
      expect(sheet.current()?.bookAsNew?.now).toEqual({
        kind: 'line',
        text: 'Another job booked with this one is still on this phone, not sent yet. Once it’s sent, both can be booked as a new client instead.',
      })
      expect(await sheet.current()!.bookAsNew!.press()).toBe('gone')
      expect(send).not.toHaveBeenCalled()
    })

    test('put back in another tab: seen here through the phone’s change; the button goes', async () => {
      const parent = atNewSite()
      const child = madeOn(parent)
      const backend = await sentBeforeLoad([parent, child])
      const { send } = sheetCall()
      const sheet = hookHarness.mount(() =>
        useBookedOnSheet(B1, { _id: 'job-child' }, { canEdit: true, send }),
      )
      expect(sheet.current()?.bookAsNew?.now).toEqual({
        kind: 'button',
        greyed: false,
      })
      // As its tab's tap writes them: in one transaction, each changed.
      for (const each of [parent, child]) {
        backend.items.set(each.localId, {
          ...each,
          putBack: true,
          updatedAt: each.updatedAt + 1,
        })
      }
      await outbox.refresh()
      await flush()
      sheet.rerender()
      expect(sheet.current()).toMatchObject({
        done: true,
        bookAsNew: {
          now: { kind: 'button', greyed: true },
          booked: { heading: 'Booked on a new client instead' },
        },
      })
      expect(await sheet.current()!.bookAsNew!.press()).toBe('gone')
      expect(send).not.toHaveBeenCalled()
    })

    test('put back in another tab whose sender tidies before this tab reads the phone (sent long ago): still there to read, so the panel says the job is on a new client, not only greyed', async () => {
      const parent = atNewSite({ sentAt: NOW - 5 * 3_600_000 })
      const child = madeOn(parent, { sentAt: NOW - 5 * 3_600_000 })
      const backend = await sentBeforeLoad([parent, child])
      const { send } = sheetCall()
      const sheet = hookHarness.mount(() =>
        useBookedOnSheet(B1, { _id: 'job-child' }, { canEdit: true, send }),
      )
      expect(sheet.current()?.bookAsNew?.now).toEqual({
        kind: 'button',
        greyed: false,
      })
      // The other tab's tap, as `markPutBack` writes it (`updatedAt` now)…
      for (const each of [parent, child]) {
        backend.items.set(each.localId, {
          ...each,
          putBack: true,
          updatedAt: NOW,
        })
      }
      // …then its sender's tidy, which that change wakes, forgetting what
      // isn't kept, as one transaction reads the phone (`forgetSentChange`).
      const forget = forgetSentChange(Date.now())
      for (const each of [parent, child]) {
        const all = [...backend.items.values()]
        if (forget(backend.items.get(each.localId)!, all) === 'delete') {
          backend.items.delete(each.localId)
        }
      }
      await outbox.refresh()
      await flush()
      sheet.rerender()
      expect(sheet.current()).toMatchObject({
        done: true,
        bookAsNew: {
          now: { kind: 'button', greyed: true },
          booked: {
            heading: 'Booked on a new client instead',
            text: expect.stringContaining('are on a new client:'),
          },
        },
      })
    })

    test('refused: why in the button’s place, kept on the chain, the flag kept', async () => {
      const parent = atNewSite()
      const child = madeOn(parent)
      const backend = await sentBeforeLoad([parent, child])
      const { send, calls } = sheetCall()
      const sheet = hookHarness.mount(() =>
        useBookedOnSheet(B1, { _id: 'job-1' }, { canEdit: true, send }),
      )
      const pressed = sheet.current()!.bookAsNew!.press()
      calls[0].answer(new ConvexError('JOB_HAS_FOLLOW_UPS'))
      expect(await pressed).toBe('kept')
      await flush()
      sheet.rerender()
      expect(sheet.current()?.bookAsNew?.now).toEqual({
        kind: 'line',
        text: 'Other jobs at 3 Elm St, Bayswater were booked on Jane Nguyen the same way, so this one can’t move on its own. Sort them out from Jane Nguyen’s sheet.',
      })
      for (const each of [parent, child]) {
        expect(backend.items.get(each.localId)?.putBackRefused).toBe(
          'JOB_HAS_FOLLOW_UPS',
        )
      }
      // The flag stays, until Got it.
      expect(sheet.current()?.done).toBe(false)
    })

    test('refused for the job tapped alone (its report): its own sheet says so; the other booked with it says only that it was booked with one that stays, never that it has a report', async () => {
      const parent = atNewSite()
      const child = madeOn(parent)
      await sentBeforeLoad([parent, child])
      const { send, calls } = sheetCall()
      const tapped = hookHarness.mount(() =>
        useBookedOnSheet(B1, { _id: 'job-child' }, { canEdit: true, send }),
      )
      const pressed = tapped.current()!.bookAsNew!.press()
      calls[0].answer(new ConvexError('JOB_HAS_REPORT'))
      expect(await pressed).toBe('kept')
      await flush()
      tapped.rerender()
      const report =
        'This job has a report written for Jane Nguyen, so it stays on Jane Nguyen.'
      expect(tapped.current()?.bookAsNew?.now).toEqual({
        kind: 'line',
        text: report,
      })
      // The parent's sheet, opened again.
      const other = hookHarness.mount(() =>
        useBookedOnSheet(B1, { _id: 'job-1' }, { canEdit: true, send }),
      )
      expect(other.current()?.bookAsNew?.now).toEqual({
        kind: 'line',
        text: 'Other jobs at 3 Elm St, Bayswater were booked on Jane Nguyen the same way, so this one can’t move on its own. Sort them out from Jane Nguyen’s sheet.',
      })
      expect(send).toHaveBeenCalledTimes(1)
    })

    test('NOT_ALLOWED: that one alone, its flag gone, and its words in the button’s place', async () => {
      const one = moved()
      const alone = await sentBeforeLoad([one])
      const second = sheetCall()
      const other = hookHarness.mount(() =>
        useBookedOnSheet(
          B1,
          { _id: 'job-1' },
          {
            canEdit: true,
            send: second.send,
          },
        ),
      )
      const tapped = other.current()!.bookAsNew!.press()
      second.calls[0].answer(new ConvexError('NOT_ALLOWED'))
      expect(await tapped).toBe('kept')
      await flush()
      other.rerender()
      expect(alone.items.get(one.localId)?.noMove).toBe(true)
      expect(other.current()).toMatchObject({
        done: true,
        bookAsNew: {
          now: {
            kind: 'line',
            text: 'PestM8 can’t book this job as a new client from here, so it stays as it is.',
          },
        },
      })
    })

    test('failed with nothing kept: the button stays, and why; no signal fails before anything is sent', async () => {
      const item = moved()
      const backend = await sentBeforeLoad([item])
      const { send, calls } = sheetCall()
      const sheet = hookHarness.mount(() =>
        useBookedOnSheet(B1, { _id: 'job-1' }, { canEdit: true, send }),
      )
      const pressed = sheet.current()!.bookAsNew!.press()
      calls[0].answer(new ConvexError('INVALID_EMAIL'))
      expect(await pressed).toBe('failed')
      await flush()
      sheet.rerender()
      expect(sheet.current()?.bookAsNew).toMatchObject({
        now: { kind: 'button', greyed: false },
        failed: expect.stringContaining('the email typed isn’t a real address'),
      })
      expect(backend.items.get(item.localId)).toEqual(item)

      // The line down: its line in the button's place, and a tap made
      // before it was drawn says why without sending.
      const stale = sheet.current()!.bookAsNew!
      page.keeper.live = false
      page.keeper.changed()
      sheet.rerender()
      expect(sheet.current()?.bookAsNew).toMatchObject({
        now: { kind: 'line', text: NO_SIGNAL },
        // Held since the button was drawn: the row is as tall as it was.
        reserve: HELD,
      })
      void stale
      expect(await sheet.current()!.bookAsNew!.press()).toBe('failed')
      sheet.rerender()
      expect(sheet.current()?.bookAsNew?.failed).toBe(
        'Could not book it as a new client: this phone has no signal. Try again when you have signal.',
      )
      expect(send).toHaveBeenCalledTimes(1)
    })

    test('a network with no answer from PestM8 (Wi-Fi with no internet): a tap made as the line goes says PestM8 couldn’t be reached, never that the phone has no signal', async () => {
      await sentBeforeLoad([moved()])
      const { send } = sheetCall()
      const sheet = hookHarness.mount(() =>
        useBookedOnSheet(B1, { _id: 'job-1' }, { canEdit: true, send }),
      )
      const real = page.keeper.downReason
      page.keeper.downReason = () => 'unreachable' as never
      try {
        page.keeper.changed()
        sheet.rerender()
        expect(await sheet.current()!.bookAsNew!.press()).toBe('failed')
        sheet.rerender()
        expect(sheet.current()?.bookAsNew?.failed).toBe(
          'Could not book it as a new client: PestM8 couldn’t be reached. Try again in a moment.',
        )
        expect(send).not.toHaveBeenCalled()
      } finally {
        page.keeper.downReason = real
      }
    })

    test('the copy kept on the phone: the no-signal line where the rest passes; the button once the live sheet takes its place', async () => {
      await sentBeforeLoad([moved()])
      const { send } = sheetCall()
      let live: { canEdit: boolean; send: typeof send } | null = null
      const sheet = hookHarness.mount(() =>
        useBookedOnSheet(B1, { _id: 'job-1', clientName: 'Jane Nguyen' }, live),
      )
      expect(sheet.current()?.bookAsNew).toMatchObject({
        now: { kind: 'line', text: NO_SIGNAL },
        reserve: HELD,
      })
      live = { canEdit: true, send }
      sheet.rerender()
      expect(sheet.current()?.bookAsNew?.now).toEqual({
        kind: 'button',
        greyed: false,
      })
    })

    test('the copy kept on the phone, then the live sheet saying the person can’t edit the job: the row drawn stays, its line saying who can, held since it was drawn', async () => {
      await sentBeforeLoad([moved()])
      const { send } = sheetCall()
      let live: { canEdit: boolean; send: typeof send } | null = null
      const sheet = hookHarness.mount(() =>
        useBookedOnSheet(B1, { _id: 'job-1', clientName: 'Jane Nguyen' }, live),
      )
      expect(sheet.current()?.bookAsNew?.now).toEqual({
        kind: 'line',
        text: NO_SIGNAL,
      })
      live = { canEdit: false, send }
      sheet.rerender()
      expect(sheet.current()?.bookAsNew).toMatchObject({
        now: { kind: 'line', text: NO_EDIT },
        reserve: HELD,
      })
      expect(await sheet.current()!.bookAsNew!.press()).toBe('gone')
      expect(send).not.toHaveBeenCalled()
    })

    test('a failure isn’t said once it is asked again, nor once Got it is pressed', async () => {
      const parent = atNewSite()
      const child = madeOn(parent)
      await sentBeforeLoad([parent, child])
      const { send, calls } = sheetCall()
      const sheet = hookHarness.mount(() =>
        useBookedOnSheet(B1, { _id: 'job-1' }, { canEdit: true, send }),
      )
      const failedOnce = async () => {
        const pressed = sheet.current()!.bookAsNew!.press()
        calls.at(-1)!.answer(new Error('Connection lost'))
        expect(await pressed).toBe('failed')
        await flush()
        sheet.rerender()
        expect(sheet.current()?.bookAsNew?.failed).toBe(
          'Could not book it as a new client. Check your signal and try again.',
        )
      }
      // Asked again: the question opens on nothing of the last answer.
      await failedOnce()
      sheet.current()!.bookAsNew!.clear()
      sheet.rerender()
      expect(sheet.current()?.bookAsNew?.failed).toBeNull()

      // Got it, here.
      await failedOnce()
      sheet.current()!.gotIt()
      sheet.rerender()
      expect(sheet.current()?.bookAsNew?.failed).toBeNull()
    })

    test('a failure isn’t said once another tab has put the chain back: the panel says it was, and nothing under it that it couldn’t be', async () => {
      const parent = atNewSite()
      const child = madeOn(parent)
      const backend = await sentBeforeLoad([parent, child])
      const { send, calls } = sheetCall()
      const sheet = hookHarness.mount(() =>
        useBookedOnSheet(B1, { _id: 'job-child' }, { canEdit: true, send }),
      )
      const pressed = sheet.current()!.bookAsNew!.press()
      calls[0].answer(new Error('Connection lost'))
      expect(await pressed).toBe('failed')
      await flush()
      sheet.rerender()
      expect(sheet.current()?.bookAsNew?.failed).not.toBeNull()
      // As the other tab's tap writes them: in one transaction, each changed.
      for (const each of [parent, child]) {
        backend.items.set(each.localId, {
          ...each,
          putBack: true,
          updatedAt: each.updatedAt + 1,
        })
      }
      await outbox.refresh()
      await flush()
      sheet.rerender()
      expect(sheet.current()?.bookAsNew).toMatchObject({
        booked: { heading: 'Booked on a new client instead' },
        failed: null,
      })
    })

    test('answered for in another tab while the call is out (Got it pressed there, or its tap put the chain back), then the call failing: nothing left to say of it, so the press answers `gone` and the confirm closes on what the panel says now, never held up with no reason and a next press that only closes it', async () => {
      for (const there of [{ gotIt: true }, { putBack: true }] as const) {
        const parent = atNewSite()
        const child = madeOn(parent)
        const backend = await sentBeforeLoad([parent, child])
        const { send, calls } = sheetCall()
        const sheet = hookHarness.mount(() =>
          useBookedOnSheet(B1, { _id: 'job-child' }, { canEdit: true, send }),
        )
        const pressed = sheet.current()!.bookAsNew!.press()
        // As the other tab writes them: in one transaction, each changed.
        for (const each of [parent, child]) {
          backend.items.set(each.localId, {
            ...each,
            ...there,
            updatedAt: each.updatedAt + 1,
          })
        }
        await outbox.refresh()
        await flush()
        sheet.rerender()
        calls[0].answer(new Error('Connection lost'))
        expect(await pressed).toBe('gone')
        await flush()
        sheet.rerender()
        expect(sheet.current()).toMatchObject({
          done: true,
          bookAsNew: { pending: false, failed: null },
        })
        expect(await sheet.current()!.bookAsNew!.press()).toBe('gone')
        expect(send).toHaveBeenCalledTimes(1)
      }
    })

    test('the answer not kept by the phone’s storage in time: the panel keeps what PestM8 answered, and says the phone may not have it yet', async () => {
      const item = moved()
      const backend = await sentBeforeLoad([item])
      const { send, calls } = sheetCall()
      const sheet = hookHarness.mount(() =>
        useBookedOnSheet(B1, { _id: 'job-1' }, { canEdit: true, send }),
      )
      const stuck = vi
        .spyOn(backend, 'updateWhere')
        .mockReturnValue(new Promise(() => {}))
      try {
        const pressed = sheet.current()!.bookAsNew!.press()
        calls[0].answer()
        expect(await pressed).toBe('booked')
        sheet.rerender()
        expect(sheet.current()?.bookAsNew).toMatchObject({
          booked: { heading: 'Booked on a new client instead' },
          unsure: false,
        })
        await vi.advanceTimersByTimeAsync(STORE_OP_MS)
        await flush()
        sheet.rerender()
        expect(sheet.current()?.bookAsNew).toMatchObject({
          booked: { heading: 'Booked on a new client instead' },
          now: { kind: 'button', greyed: true },
          failed: null,
          unsure: true,
        })
        expect(backend.items.get(item.localId)).not.toHaveProperty('putBack')
      } finally {
        stuck.mockRestore()
      }
    })

    test('no row: moved onto her own site with others booked there; a Recurring Job; someone who can’t edit the job', async () => {
      const { send } = sheetCall()
      const parent = moved()
      await sentBeforeLoad([parent, madeOn(parent)])
      const shared = hookHarness.mount(() =>
        useBookedOnSheet(B1, { _id: 'job-1' }, { canEdit: true, send }),
      )
      expect(shared.current()?.words.clientId).toBe('c-jane')
      expect(shared.current()?.bookAsNew).toBeNull()

      await sentBeforeLoad([
        moved({
          kind: 'series',
          result: { id: 'r-1', firstJobId: 'job-9' as Id<'jobs'> },
        }),
      ])
      const series = hookHarness.mount(() =>
        useBookedOnSheet(B1, { _id: 'job-9' }, { canEdit: true, send }),
      )
      expect(series.current()?.words.series).toBe('r-1')
      expect(series.current()?.bookAsNew).toBeNull()

      await sentBeforeLoad([moved()])
      const viewer = hookHarness.mount(() =>
        useBookedOnSheet(B1, { _id: 'job-1' }, { canEdit: false, send }),
      )
      expect(viewer.current()?.bookAsNew).toBeNull()
      expect(send).not.toHaveBeenCalled()
    })

    test('the same caller booked again on its own, moved onto her at the same address: the confirm says those still there go too, and a tap that goes through marks them put back, so neither card keeps the flag', async () => {
      const first = atNewSite()
      const second = moved({
        sentAt: NOW - 30_000,
        result: { id: 'job-2' },
        booking: bookingFor({
          property: { propertyId: 'p-made' as Id<'properties'> },
        }),
      })
      const backend = await sentBeforeLoad([first, second])
      const { send, calls } = sheetCall()
      const sheet = hookHarness.mount(() =>
        useBookedOnSheet(B1, { _id: 'job-1' }, { canEdit: true, send }),
      )
      expect(sheet.current()?.bookAsNew?.confirm.body).toContain(
        'moves this job off Jane Nguyen onto the new client, with any others still at 3 Elm St, Bayswater that were booked on Jane Nguyen the same way.',
      )
      const pressed = sheet.current()!.bookAsNew!.press()
      calls[0].answer()
      expect(await pressed).toBe('booked')
      await flush()
      sheet.rerender()
      for (const each of [first, second]) {
        expect(backend.items.get(each.localId)?.putBack).toBe(true)
      }
      expect(sheet.current()?.bookAsNew?.booked?.text).toBe(
        'This job, and any booked the same way still at the same address, are on a new client: Jane Nguyen, 0499 888 777.',
      )
      const cards = hookHarness.mount(() =>
        useBookedOnCards(B1, [
          { _id: 'job-1', clientName: 'Jane Nguyen' },
          { _id: 'job-2', clientName: 'Jane Nguyen' },
        ]),
      )
      expect(cards.current()?.size).toBe(0)
    })

    test('the same caller booked again on its own, moved onto her at the same address, and the tap refused (R7-1): the other keeps that it was booked the same way, its flag kept, so its sheet never offers a tap PestM8 would refuse for the one that stays', async () => {
      const first = atNewSite()
      const second = moved({
        sentAt: NOW - 30_000,
        result: { id: 'job-2' },
        booking: bookingFor({
          property: { propertyId: 'p-made' as Id<'properties'> },
        }),
      })
      const backend = await sentBeforeLoad([first, second])
      const { send, calls } = sheetCall()
      const sheet = hookHarness.mount(() =>
        useBookedOnSheet(B1, { _id: 'job-1' }, { canEdit: true, send }),
      )
      const pressed = sheet.current()!.bookAsNew!.press()
      calls[0].answer(new ConvexError('JOB_INVOICED'))
      expect(await pressed).toBe('kept')
      await flush()
      expect(backend.items.get(first.localId)?.putBackRefused).toBe(
        'JOB_INVOICED',
      )
      expect(backend.items.get(second.localId)?.putBackRefused).toBe(
        'JOB_HAS_FOLLOW_UPS',
      )
      const other = hookHarness.mount(() =>
        useBookedOnSheet(B1, { _id: 'job-2' }, { canEdit: true, send }),
      )
      expect(other.current()?.bookAsNew?.now).toEqual({
        kind: 'line',
        text: 'Other jobs at 12 Wattle St, Bayswater were booked on Jane Nguyen the same way, so this one can’t move on its own. Sort them out from Jane Nguyen’s sheet.',
      })
      // Its flag stays, until Got it.
      expect(other.current()?.done).toBe(false)
      expect(await other.current()!.bookAsNew!.press()).toBe('gone')
      expect(send).toHaveBeenCalledTimes(1)
    })

    test('the live sheet opened on a flagged job now on a client with the name typed (a tap whose answer this phone never kept): no panel, and the flag goes from its chain, its card’s line with it; never from the copy kept on the phone, nor while a panel drawn this opening is up', async () => {
      // The site it made known on the phone, as the one made on it asked
      // for it (sender.ts `siteOf`).
      const parent = atNewSite({
        result: { id: 'job-1', propertyId: 'p-made' as Id<'properties'> },
      })
      const child = madeOn(parent)
      const backend = await sentBeforeLoad([parent, child])
      const { send } = sheetCall()
      // The copy kept on the phone: by name alone, nothing marked.
      const kept = hookHarness.mount(() =>
        useBookedOnSheet(B1, { _id: 'job-1', clientName: 'Jane Nguyen' }),
      )
      expect(kept.current()).not.toBeNull()
      // A panel drawn on her, then the job is put on another client while it
      // is up (another tab's tap): it stays, and nothing is marked from here.
      let clientId = 'c-jane'
      const open = hookHarness.mount(() =>
        useBookedOnSheet(
          B1,
          { _id: 'job-1', clientId },
          { canEdit: true, send },
        ),
      )
      expect(open.current()).not.toBeNull()
      clientId = 'c-new'
      open.rerender()
      await flush()
      expect(open.current()).not.toBeNull()
      expect(backend.items.get(parent.localId)).not.toHaveProperty('putBack')
      // Opened afresh on the job, now on the client made, at the address
      // typed, as the live sheet names its client and its site.
      const sheet = hookHarness.mount(() =>
        useBookedOnSheet(
          B1,
          {
            _id: 'job-child',
            clientId: 'c-new',
            clientName: 'Jane Nguyen',
            propertyId: 'p-made',
            site: TYPED_SITE,
          },
          { canEdit: true, send },
        ),
      )
      expect(sheet.current()).toBeNull()
      await flush()
      for (const each of [parent, child]) {
        expect(backend.items.get(each.localId)?.putBack).toBe(true)
      }
      const cards = hookHarness.mount(() =>
        useBookedOnCards(B1, [
          { _id: 'job-1', clientName: 'Jane Nguyen' },
          { _id: 'job-child', clientName: 'Jane Nguyen' },
        ]),
      )
      expect(cards.current()?.size).toBe(0)
      expect(send).not.toHaveBeenCalled()
    })

    test('the live sheet opened on one job of a flagged chain the office has put on another client since: its flag alone goes (`noMove`); the other, still on her where the move put it, keeps its flag, its card’s line, its panel and its button', async () => {
      for (const which of ['parent', 'child'] as const) {
        const parent = atNewSite()
        const child = madeOn(parent)
        const backend = await sentBeforeLoad([parent, child])
        const { send } = sheetCall()
        const [off, still] =
          which === 'parent' ? [parent, child] : [child, parent]
        const offJob = which === 'parent' ? 'job-1' : 'job-child'
        const stillJob = which === 'parent' ? 'job-child' : 'job-1'
        const sheet = hookHarness.mount(() =>
          useBookedOnSheet(
            B1,
            { _id: offJob, clientId: 'c-bob', clientName: 'Bob Smith' },
            { canEdit: true, send },
          ),
        )
        expect(sheet.current()).toBeNull()
        await flush()
        expect(backend.items.get(off.localId)?.noMove).toBe(true)
        expect(backend.items.get(off.localId)).not.toHaveProperty('putBack')
        expect(backend.items.get(still.localId)).toEqual(still)
        const cards = hookHarness.mount(() =>
          useBookedOnCards(B1, [
            { _id: offJob, clientName: 'Bob Smith' },
            { _id: stillJob, clientName: 'Jane Nguyen' },
          ]),
        )
        expect([...(cards.current()?.keys() ?? [])]).toEqual([stillJob])
        const other = hookHarness.mount(() =>
          useBookedOnSheet(
            B1,
            { _id: stillJob, clientId: 'c-jane', clientName: 'Jane Nguyen' },
            { canEdit: true, send },
          ),
        )
        expect(other.current()?.bookAsNew?.now).toEqual({
          kind: 'button',
          greyed: false,
        })
        expect(send).not.toHaveBeenCalled()
      }
    })

    test('the live sheet showing the job invoiced, paid, a Recurring Job’s visit or with a report: why it stays in the button’s place before any tap, nothing sent; and as the job changes while the row is up, in the row held since it was drawn', async () => {
      for (const [locked, words] of [
        ['JOB_INVOICED', INVOICED],
        ['JOB_PAID', PAID],
        ['JOB_IN_SERIES', IN_SERIES],
        ['JOB_HAS_REPORT', REPORT],
      ] as const) {
        await sentBeforeLoad([moved()])
        const { send } = sheetCall()
        const sheet = hookHarness.mount(() =>
          useBookedOnSheet(
            B1,
            { _id: 'job-1' },
            { canEdit: true, locked, send },
          ),
        )
        expect(sheet.current()?.bookAsNew).toMatchObject({
          now: { kind: 'line', text: words },
          // The first drawn first, then those that can come with no tap.
          reserve: [words, ...HELD.filter((line) => line !== words)],
        })
        expect(await sheet.current()!.bookAsNew!.press()).toBe('gone')
        expect(send).not.toHaveBeenCalled()
        // Never kept: the flag stays, and nothing is marked.
        expect(sheet.current()?.done).toBe(false)
      }
      // The office invoices it while the row is up: its line takes the
      // button's place, held since the row was drawn; un-invoiced, back.
      await sentBeforeLoad([moved()])
      const { send } = sheetCall()
      let locked: 'JOB_INVOICED' | null = null
      const sheet = hookHarness.mount(() =>
        useBookedOnSheet(B1, { _id: 'job-1' }, { canEdit: true, locked, send }),
      )
      expect(sheet.current()?.bookAsNew?.now).toEqual({
        kind: 'button',
        greyed: false,
      })
      locked = 'JOB_INVOICED'
      sheet.rerender()
      expect(sheet.current()?.bookAsNew).toMatchObject({
        now: { kind: 'line', text: INVOICED },
        reserve: HELD,
      })
      locked = null
      sheet.rerender()
      expect(sheet.current()?.bookAsNew?.now).toEqual({
        kind: 'button',
        greyed: false,
      })
    })

    test('a chain waiting for two booked with it: every line it can turn into as they are sent or taken off the phone one by one is held from its first drawing, so the row never grows', async () => {
      const parent = atNewSite()
      const unsent = { state: 'needsLook' as const, sentAt: null, result: null }
      const one = madeOn(parent, unsent)
      const two = madeOn(parent, unsent)
      const backend = await sentBeforeLoad([parent, one, two])
      const { send } = sheetCall()
      const sheet = hookHarness.mount(() =>
        useBookedOnSheet(B1, { _id: 'job-1' }, { canEdit: true, send }),
      )
      const both =
        '2 jobs booked with this one are still on this phone, not sent yet. Once they’re sent, all 3 can be booked as a new client instead.'
      const another = (all: string) =>
        `Another job booked with this one is still on this phone, not sent yet. Once it’s sent, ${all} can be booked as a new client instead.`
      const reserve = sheet.current()?.bookAsNew?.reserve ?? []
      expect(reserve).toEqual([
        both,
        another('both'),
        another('all 3'),
        ...HELD,
      ])
      // One sent: its line is one held.
      backend.items.set(one.localId, {
        ...one,
        state: 'sent',
        sentAt: NOW,
        result: { id: 'job-one' },
      })
      await outbox.refresh()
      await flush()
      sheet.rerender()
      expect(sheet.current()?.bookAsNew?.now).toEqual({
        kind: 'line',
        text: another('all 3'),
      })
      expect(reserve).toContain(another('all 3'))
      expect(sheet.current()?.bookAsNew?.reserve).toEqual(reserve)
    })

    test('the live sheet still asking for the job’s reports: the button greyed out, a tap doing nothing; then the button, or the report’s line in the row held since it was drawn (a report started with the sheet open)', async () => {
      await sentBeforeLoad([moved()])
      const { send } = sheetCall()
      let live: BookedOnLive = {
        canEdit: true,
        asking: true,
        locked: null,
        send,
      }
      const sheet = hookHarness.mount(() =>
        useBookedOnSheet(B1, { _id: 'job-1' }, live),
      )
      expect(sheet.current()?.bookAsNew).toMatchObject({
        now: { kind: 'button', greyed: true },
        reserve: HELD,
      })
      expect(await sheet.current()!.bookAsNew!.press()).toBe('gone')
      expect(send).not.toHaveBeenCalled()
      // Its reports in: none on this job, the button.
      live = { ...live, asking: false }
      sheet.rerender()
      expect(sheet.current()?.bookAsNew?.now).toEqual({
        kind: 'button',
        greyed: false,
      })
      // A report started on it: its line, held since the row was drawn.
      live = { ...live, locked: 'JOB_HAS_REPORT' }
      sheet.rerender()
      expect(sheet.current()?.bookAsNew).toMatchObject({
        now: { kind: 'line', text: REPORT },
        reserve: HELD,
      })
      expect(await sheet.current()!.bookAsNew!.press()).toBe('gone')
      expect(send).not.toHaveBeenCalled()
      expect(sheet.current()?.done).toBe(false)
    })

    test('the copy kept on the phone drew the row, then the live sheet shows the job on another client (the office’s move since): why in the button’s place, in the row held since it was drawn; nothing sent, nothing kept, and the one booked with it, still on her, keeps its button, as a fresh opening leaves it', async () => {
      const parent = atNewSite()
      const child = madeOn(parent)
      const backend = await sentBeforeLoad([parent, child])
      const { send } = sheetCall()
      let job: FlaggedJob = { _id: 'job-1', clientName: 'Jane Nguyen' }
      let live: BookedOnLive | null = null
      const sheet = hookHarness.mount(() => useBookedOnSheet(B1, job, live))
      expect(sheet.current()?.bookAsNew).toMatchObject({
        now: { kind: 'line', text: NO_SIGNAL },
        reserve: HELD,
      })
      job = { _id: 'job-1', clientId: 'c-bob', clientName: 'Bob Smith' }
      live = { canEdit: true, send }
      sheet.rerender()
      expect(sheet.current()?.words.clientName).toBe('Jane Nguyen')
      expect(sheet.current()?.bookAsNew).toMatchObject({
        now: { kind: 'line', text: MOVED },
        reserve: HELD,
      })
      expect(await sheet.current()!.bookAsNew!.press()).toBe('gone')
      await flush()
      expect(send).not.toHaveBeenCalled()
      for (const each of [parent, child]) {
        expect(backend.items.get(each.localId)).toEqual(each)
      }
      // Got it still clears it.
      expect(sheet.current()?.done).toBe(false)
      const other = hookHarness.mount(() =>
        useBookedOnSheet(
          B1,
          { _id: 'job-child', clientId: 'c-jane', clientName: 'Jane Nguyen' },
          { canEdit: true, send },
        ),
      )
      expect(other.current()?.bookAsNew?.now).toEqual({
        kind: 'button',
        greyed: false,
      })
    })

    test('the office moving the job onto another client while the live panel is up: why in the button’s place, nothing sent or kept; moved back onto her, the button again', async () => {
      const parent = atNewSite()
      const child = madeOn(parent)
      const backend = await sentBeforeLoad([parent, child])
      const { send } = sheetCall()
      let job: FlaggedJob = {
        _id: 'job-1',
        clientId: 'c-jane',
        clientName: 'Jane Nguyen',
      }
      const sheet = hookHarness.mount(() =>
        useBookedOnSheet(B1, job, { canEdit: true, send }),
      )
      expect(sheet.current()?.bookAsNew?.now).toEqual({
        kind: 'button',
        greyed: false,
      })
      job = { _id: 'job-1', clientId: 'c-bob', clientName: 'Bob Smith' }
      sheet.rerender()
      expect(sheet.current()?.bookAsNew).toMatchObject({
        now: { kind: 'line', text: MOVED },
        reserve: HELD,
      })
      expect(await sheet.current()!.bookAsNew!.press()).toBe('gone')
      await flush()
      expect(send).not.toHaveBeenCalled()
      for (const each of [parent, child]) {
        expect(backend.items.get(each.localId)).toEqual(each)
      }
      job = { _id: 'job-1', clientId: 'c-jane', clientName: 'Jane Nguyen' }
      sheet.rerender()
      expect(sheet.current()?.bookAsNew?.now).toEqual({
        kind: 'button',
        greyed: false,
      })
    })

    test('the copy kept on the phone drew the row, then the live sheet shows the job on a client with the name typed (a tap whose answer this phone never kept): the button, never that it is on another client, and a tap answered as done puts the chain back', async () => {
      // The site it made known on the phone, as the one made on it asked
      // for it (sender.ts `siteOf`).
      const parent = atNewSite({
        result: { id: 'job-1', propertyId: 'p-made' as Id<'properties'> },
      })
      const child = madeOn(parent)
      const backend = await sentBeforeLoad([parent, child])
      const { send, calls } = sheetCall()
      let job: FlaggedJob = { _id: 'job-1', clientName: 'Jane Nguyen' }
      let live: BookedOnLive | null = null
      const sheet = hookHarness.mount(() => useBookedOnSheet(B1, job, live))
      job = {
        _id: 'job-1',
        clientId: 'c-new',
        clientName: 'Jane Nguyen',
        propertyId: 'p-made',
        site: TYPED_SITE,
      }
      live = { canEdit: true, send }
      sheet.rerender()
      expect(sheet.current()?.bookAsNew?.now).toEqual({
        kind: 'button',
        greyed: false,
      })
      const pressed = sheet.current()!.bookAsNew!.press()
      calls[0].answer()
      expect(await pressed).toBe('booked')
      await flush()
      for (const each of [parent, child]) {
        expect(backend.items.get(each.localId)?.putBack).toBe(true)
      }
    })

    test('a tap PestM8 took whose answer never came (the call failing after): the live sheet, naming the job’s client and site as it does, then shows the job on the client made, at the address typed; the button stays, never that it is on another client, and a second tap, answered as done, puts the whole chain back', async () => {
      // The site it made known on the phone, as the one made on it asked
      // for it (sender.ts `siteOf`).
      const parent = atNewSite({
        result: { id: 'job-1', propertyId: 'p-made' as Id<'properties'> },
      })
      const child = madeOn(parent)
      const backend = await sentBeforeLoad([parent, child])
      const { send, calls } = sheetCall()
      let job: FlaggedJob = {
        _id: 'job-1',
        clientId: 'c-jane',
        clientName: 'Jane Nguyen',
        propertyId: 'p-made',
        site: TYPED_SITE,
      }
      const sheet = hookHarness.mount(() =>
        useBookedOnSheet(B1, job, { canEdit: true, reports: [], send }),
      )
      expect(sheet.current()?.bookAsNew?.now).toEqual({
        kind: 'button',
        greyed: false,
      })
      const first = sheet.current()!.bookAsNew!.press()
      calls[0].answer(new Error('Connection lost while action was in flight'))
      expect(await first).toBe('failed')
      await flush()
      // PestM8 had it: the sheet follows the server, the job on the client
      // made from what was typed, at the address typed.
      job = { ...job, clientId: 'c-new' }
      sheet.rerender()
      expect(sheet.current()?.words.clientName).toBe('Jane Nguyen')
      expect(sheet.current()?.bookAsNew).toMatchObject({
        now: { kind: 'button', greyed: false },
        failed:
          'Could not book it as a new client. Check your signal and try again.',
      })
      for (const each of [parent, child]) {
        expect(backend.items.get(each.localId)).toEqual(each)
      }
      // Tapped again, as the line under it says: answered as done.
      const second = sheet.current()!.bookAsNew!.press()
      expect(calls[1].newClient).toStrictEqual(calls[0].newClient)
      calls[1].answer()
      expect(await second).toBe('booked')
      await flush()
      sheet.rerender()
      for (const each of [parent, child]) {
        expect(backend.items.get(each.localId)?.putBack).toBe(true)
      }
      expect(sheet.current()?.bookAsNew).toMatchObject({
        failed: null,
        booked: { heading: 'Booked on a new client instead' },
      })
      const cards = hookHarness.mount(() =>
        useBookedOnCards(B1, [
          { _id: 'job-1', clientName: 'Jane Nguyen' },
          { _id: 'job-child', clientName: 'Jane Nguyen' },
        ]),
      )
      expect(cards.current()?.size).toBe(0)
    })

    test('the live sheet opened on a flagged job now on another client of the same name at another address (the office’s move since): its flag alone goes (`noMove`), never its chain’s; the other, still on her, keeps its button', async () => {
      const parent = atNewSite()
      const child = madeOn(parent)
      const backend = await sentBeforeLoad([parent, child])
      const { send } = sheetCall()
      const sheet = hookHarness.mount(() =>
        useBookedOnSheet(
          B1,
          {
            _id: 'job-1',
            clientId: 'c-other',
            clientName: 'Jane Nguyen',
            propertyId: 'p-other',
            site: {
              addressLine: '9 Oak Ave',
              suburb: 'Morley',
              postcode: '6062',
            },
          },
          { canEdit: true, send },
        ),
      )
      expect(sheet.current()).toBeNull()
      await flush()
      expect(backend.items.get(parent.localId)?.noMove).toBe(true)
      expect(backend.items.get(parent.localId)).not.toHaveProperty('putBack')
      expect(backend.items.get(child.localId)).toEqual(child)
      const other = hookHarness.mount(() =>
        useBookedOnSheet(
          B1,
          { _id: 'job-child', clientId: 'c-jane', clientName: 'Jane Nguyen' },
          { canEdit: true, send },
        ),
      )
      expect(other.current()?.bookAsNew?.now).toEqual({
        kind: 'button',
        greyed: false,
      })
      expect(send).not.toHaveBeenCalled()
    })

    test('the live sheet opened on one job of a chain at her own site, now on a client the office made by hand with the name typed, at the address typed: its flag alone goes (`noMove`), as no tap could have split the chain; the other, still on her, keeps its flag, its card’s line and its panel', async () => {
      // Her own site, known as the one made on it went there.
      const parent = moved({
        result: { id: 'job-1', propertyId: 'p-jane' as Id<'properties'> },
      })
      const child = madeOn(parent)
      const backend = await sentBeforeLoad([parent, child])
      const { send } = sheetCall()
      const onHer = {
        _id: 'job-1',
        clientId: 'c-jane',
        clientName: 'Jane Nguyen',
      }
      // Never offered on the chain (the server refuses to split the caller).
      const first = hookHarness.mount(() =>
        useBookedOnSheet(B1, onHer, { canEdit: true, send }),
      )
      expect(first.current()).not.toBeNull()
      expect(first.current()?.bookAsNew).toBeNull()
      const sheet = hookHarness.mount(() =>
        useBookedOnSheet(
          B1,
          {
            _id: 'job-child',
            clientId: 'c-office',
            clientName: 'Jane Nguyen',
            propertyId: 'p-office',
            site: TYPED_SITE,
          },
          { canEdit: true, send },
        ),
      )
      expect(sheet.current()).toBeNull()
      await flush()
      expect(backend.items.get(child.localId)?.noMove).toBe(true)
      expect(backend.items.get(child.localId)).not.toHaveProperty('putBack')
      expect(backend.items.get(parent.localId)).toEqual(parent)
      const cards = hookHarness.mount(() =>
        useBookedOnCards(B1, [
          { _id: 'job-1', clientName: 'Jane Nguyen' },
          { _id: 'job-child', clientName: 'Jane Nguyen' },
        ]),
      )
      expect([...(cards.current()?.keys() ?? [])]).toEqual(['job-1'])
      const again = hookHarness.mount(() =>
        useBookedOnSheet(B1, onHer, { canEdit: true, send }),
      )
      expect(again.current()?.words.clientName).toBe('Jane Nguyen')
      expect(again.current()?.done).toBe(false)
      expect(send).not.toHaveBeenCalled()
    })

    test('the same, the other of the chain saved by a newer PestM8 (another tab’s build) and sent: counted in the chain, so its flag alone goes (`noMove`), never put back with its chain, which would take the flag from the other, still on her, in that build', async () => {
      const parent = moved({
        result: { id: 'job-1', propertyId: 'p-jane' as Id<'properties'> },
      })
      const newer = madeOn(parent, { v: 2 })
      const backend = await sentBeforeLoad([parent, newer])
      const { send } = sheetCall()
      const sheet = hookHarness.mount(() =>
        useBookedOnSheet(
          B1,
          {
            _id: 'job-1',
            clientId: 'c-office',
            clientName: 'Jane Nguyen',
            propertyId: 'p-office',
            site: TYPED_SITE,
          },
          { canEdit: true, send },
        ),
      )
      expect(sheet.current()).toBeNull()
      await flush()
      expect(backend.items.get(parent.localId)?.noMove).toBe(true)
      expect(backend.items.get(parent.localId)).not.toHaveProperty('putBack')
      expect(backend.items.get(newer.localId)).toEqual(newer)
      expect(send).not.toHaveBeenCalled()
    })

    test('one job of a chain at a site the move made, put by the office on a client it made by hand with the name typed, at the address typed, at a site of that client’s: opened afresh, its flag alone goes; open while it is moved, why in the button’s place (PestM8 would answer that it was moved), nothing sent; the other, still on her, keeps its button', async () => {
      const parent = atNewSite({
        result: { id: 'job-1', propertyId: 'p-made' as Id<'properties'> },
      })
      const child = madeOn(parent)
      const backend = await sentBeforeLoad([parent, child])
      const { send } = sheetCall()
      const office: FlaggedJob = {
        _id: 'job-1',
        clientId: 'c-office',
        clientName: 'Jane Nguyen',
        propertyId: 'p-office',
        site: TYPED_SITE,
      }
      // Open on her as the office moves it.
      let job: FlaggedJob = {
        ...office,
        clientId: 'c-jane',
        propertyId: 'p-made',
      }
      const open = hookHarness.mount(() =>
        useBookedOnSheet(B1, job, { canEdit: true, reports: [], send }),
      )
      expect(open.current()?.bookAsNew?.now).toEqual({
        kind: 'button',
        greyed: false,
      })
      job = office
      open.rerender()
      expect(open.current()?.bookAsNew?.now).toEqual({
        kind: 'line',
        text: MOVED,
      })
      expect(await open.current()!.bookAsNew!.press()).toBe('gone')
      // Opened afresh there.
      const sheet = hookHarness.mount(() =>
        useBookedOnSheet(B1, office, { canEdit: true, send }),
      )
      expect(sheet.current()).toBeNull()
      await flush()
      expect(backend.items.get(parent.localId)?.noMove).toBe(true)
      expect(backend.items.get(parent.localId)).not.toHaveProperty('putBack')
      expect(backend.items.get(child.localId)).toEqual(child)
      const other = hookHarness.mount(() =>
        useBookedOnSheet(
          B1,
          { _id: 'job-child', clientId: 'c-jane', clientName: 'Jane Nguyen' },
          { canEdit: true, send },
        ),
      )
      expect(other.current()?.bookAsNew?.now).toEqual({
        kind: 'button',
        greyed: false,
      })
      expect(send).not.toHaveBeenCalled()
    })

    test('the office moving the job to another of her sites: why in the button’s place before any tap (PestM8 would answer that it was moved), nothing sent or kept; opened afresh there, the same; back at the site it was booked at, the button again', async () => {
      const item = moved()
      const backend = await sentBeforeLoad([item])
      const { send } = sheetCall()
      const there: FlaggedJob = {
        _id: 'job-1',
        clientId: 'c-jane',
        clientName: 'Jane Nguyen',
        propertyId: 'p-jane',
        site: TYPED_SITE,
      }
      const elsewhere: FlaggedJob = {
        ...there,
        propertyId: 'p-jane-2',
        site: {
          addressLine: '40 Coode St',
          suburb: 'Bayswater',
          postcode: '6053',
        },
      }
      let job = there
      const sheet = hookHarness.mount(() =>
        useBookedOnSheet(B1, job, { canEdit: true, send }),
      )
      expect(sheet.current()?.bookAsNew?.now).toEqual({
        kind: 'button',
        greyed: false,
      })
      job = elsewhere
      sheet.rerender()
      expect(sheet.current()?.bookAsNew).toMatchObject({
        now: { kind: 'line', text: MOVED_SITE },
        reserve: HELD,
      })
      expect(await sheet.current()!.bookAsNew!.press()).toBe('gone')
      await flush()
      expect(send).not.toHaveBeenCalled()
      expect(backend.items.get(item.localId)).toEqual(item)
      expect(sheet.current()?.done).toBe(false)
      job = there
      sheet.rerender()
      expect(sheet.current()?.bookAsNew?.now).toEqual({
        kind: 'button',
        greyed: false,
      })
      const afresh = hookHarness.mount(() =>
        useBookedOnSheet(B1, elsewhere, { canEdit: true, send }),
      )
      expect(afresh.current()?.bookAsNew?.now).toEqual({
        kind: 'line',
        text: MOVED_SITE,
      })
      expect(send).not.toHaveBeenCalled()
    })

    test('a report on another job booked with it there, as the sheet’s Report & photos card lists the site’s: why in the button’s place before any tap (PestM8 hands over no site with a report on it, and never leaves the caller on two clients), nothing sent or kept, in the row held since it was drawn; that job’s own sheet, its own report’s line', async () => {
      const parent = atNewSite()
      const child = madeOn(parent)
      const backend = await sentBeforeLoad([parent, child])
      const { send } = sheetCall()
      let reports: Array<{ jobId?: string }> = []
      const sheet = hookHarness.mount(() =>
        useBookedOnSheet(
          B1,
          { _id: 'job-1', clientId: 'c-jane', clientName: 'Jane Nguyen' },
          { canEdit: true, reports, send },
        ),
      )
      expect(sheet.current()?.bookAsNew?.now).toEqual({
        kind: 'button',
        greyed: false,
      })
      // A report started on the one booked with it, the sheet open.
      reports = [{ jobId: 'job-child' }]
      sheet.rerender()
      expect(sheet.current()?.bookAsNew).toMatchObject({
        now: { kind: 'line', text: WITH_REPORT },
        reserve: HELD,
      })
      expect(await sheet.current()!.bookAsNew!.press()).toBe('gone')
      await flush()
      expect(send).not.toHaveBeenCalled()
      for (const each of [parent, child]) {
        expect(backend.items.get(each.localId)).toEqual(each)
      }
      expect(sheet.current()?.done).toBe(false)
      const childSheet = hookHarness.mount(() =>
        useBookedOnSheet(
          B1,
          { _id: 'job-child', clientId: 'c-jane', clientName: 'Jane Nguyen' },
          {
            canEdit: true,
            locked: 'JOB_HAS_REPORT',
            reports: [{ jobId: 'job-child' }],
            send,
          },
        ),
      )
      expect(childSheet.current()?.bookAsNew?.now).toEqual({
        kind: 'line',
        text: REPORT,
      })
    })

    test('refused as moved since, tapped on one of a chain: its own sheet says so; the other booked with it says only that one booked with it was moved, never that others are at the site with it', async () => {
      const parent = atNewSite()
      const child = madeOn(parent)
      await sentBeforeLoad([parent, child])
      const { send, calls } = sheetCall()
      const tapped = hookHarness.mount(() =>
        useBookedOnSheet(B1, { _id: 'job-1' }, { canEdit: true, send }),
      )
      const pressed = tapped.current()!.bookAsNew!.press()
      calls[0].answer(new ConvexError('JOB_MOVED'))
      expect(await pressed).toBe('kept')
      await flush()
      tapped.rerender()
      expect(tapped.current()?.bookAsNew?.now).toEqual({
        kind: 'line',
        text: 'This job has been moved since it was booked, so it stays where it was put.',
      })
      const other = hookHarness.mount(() =>
        useBookedOnSheet(B1, { _id: 'job-child' }, { canEdit: true, send }),
      )
      expect(other.current()?.bookAsNew?.now).toEqual({
        kind: 'line',
        text: 'A job booked with this one has been moved since, so this one can’t be booked as a new client from here. Sort it out from Jane Nguyen’s sheet.',
      })
      expect(send).toHaveBeenCalledTimes(1)
    })
  })
})
