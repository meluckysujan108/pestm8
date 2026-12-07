import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
  vi,
} from 'vitest'
import { QueryClient, hashKey } from '@tanstack/react-query'
import { convexQuery } from '@convex-dev/react-query'
import { ConvexError } from 'convex/values'
import { getFunctionName } from 'convex/server'
import { api } from '../../../convex/_generated/api'
import { logConnection } from '#/lib/connectionLog'
import { rq } from '#/lib/routeQueries'
import { flagIfTwoStepNeeded, isTwoStepNeeded } from '#/lib/twoStep'
import { FakeLockManager } from './fakeLocks.fixtures'
import { OutboxModel } from './outbox'
import { bookedForClient } from './outboxList'
import {
  SEND_LOCK,
  holdTabLock,
  itemLock,
  offerLock,
  tabLock,
  takeLock,
} from './outboxLocks'
import {
  ANSWER_WAIT_MS,
  EARLIER_STINT_MARGIN_MS,
  FIND_WAIT_MS,
  FLAG_KEEP_MS,
  OUTBOX_TICK_MS,
  PAUSED_HOLD_MS,
  SENT_KEEP_MS,
  SETTLE_MIN_AGE_MS,
  STALE_AFTER_MS,
  STORE_OP_MS,
  SWITCH_WAIT_MS,
} from './outboxSet'
import {
  beginEditChange,
  bookAsNewChange,
  checkOutboxOwner,
  confirmStaleChange,
  endEditChange,
  markPutBack,
  markSessionEnded,
  replaceChange,
  setOutboxBackendForTests,
  writeSignOutTombstone,
} from './outboxStore'
import {
  B1,
  B2,
  bookingFor,
  itemFor,
  memoryStorage,
  outboxOf,
  personOf,
} from './outboxStore.fixtures'
import { Sender } from './sender'
import { duringSwitchStart, resetSwitchGateForTests } from './switchGate'
import type { QueryKey } from '@tanstack/react-query'
import type * as TwoStep from '#/lib/twoStep'
import type * as OutboxSet from './outboxSet'
import type { Access } from '#/lib/access'
import type { Id } from '../../../convex/_generated/dataModel'
import type { OutboxChannel } from './outbox'
import type { ItemChecks, OutboxItem } from './outboxItem'
import type { MemoryOutboxBackend } from './outboxStore.fixtures'
import type { SendOutcome, SenderDeps } from './sender'

/**
 * The sender: what goes, when, from which tab, and what each answer does.
 *
 * Against the outbox in memory (the same decisions IndexedDB makes), Web
 * Locks in memory shared by every tab of the phone, a real QueryClient for
 * access:me and the business list, and a Convex client and keeper faked:
 * each call and each find answered by hand.
 */

vi.mock('#/lib/initialState', () => ({ getInitialState: vi.fn() }))
const who = vi.hoisted((): { id: string | null } => ({ id: 'u1' }))
const signedOutAfterAll = vi.hoisted(() => vi.fn(async () => false))
vi.mock('#/lib/rootState', () => ({
  signedInUserId: () => who.id,
  signedOutAfterAll,
}))
vi.mock('#/lib/connectionLog', () => ({ logConnection: vi.fn() }))
// Keeping switched on or off (a build's VITE_PESTM8_OUTBOX): as this run's
// build has it unless a test says. The server's automatic move (2c-J J3)
// happens only with it on.
const build = vi.hoisted(() => ({ keeping: null as boolean | null }))
vi.mock('./outboxSet', async (importOriginal) => {
  const real = await importOriginal<typeof OutboxSet>()
  return {
    ...real,
    get OUTBOX_ENABLED() {
      return build.keeping ?? real.OUTBOX_ENABLED
    },
  }
})
vi.mock('#/lib/twoStep', async (importOriginal) => ({
  ...(await importOriginal<typeof TwoStep>()),
  flagIfTwoStepNeeded: vi.fn(),
  isTwoStepNeeded: vi.fn(() => false),
}))

/** Tuesday 27 Oct 2026, 8am in Perth. */
const NOW = Date.UTC(2026, 9, 27, 0)
const M1 = 'm-u1' as Id<'memberships'>
const BUSINESS = { _id: B1, slug: 'pest-co', timezone: 'Australia/Perth' }

const own: Access = {
  membershipId: M1,
  role: 'subcontractor',
  caps: {} as Access['caps'],
  actingAs: null,
  expiresAt: null,
  degraded: null,
  lastRemovedAt: null,
}

const accessKey = (b: Id<'businesses'> = B1) =>
  rq.access(b).queryKey as QueryKey
const LIST_KEY = convexQuery(api.businesses.listForUser, {})
  .queryKey as QueryKey

type Call = {
  fn: string
  args: Record<string, unknown>
  /** The booking as the phone's storage had it when the call was made. */
  stored: OutboxItem | undefined
  resolve: (value: unknown) => void
  reject: (error: unknown) => void
}
type Watch = {
  fn: string
  args: Record<string, unknown>
  listeners: Set<() => void>
  value: unknown
  error: unknown
  stops: number
}

/** The Convex client: each call and each watch answered by hand. */
class FakeConvex {
  readonly calls: Array<Call> = []
  readonly watches: Array<Watch> = []
  readonly query = vi.fn(() => {
    throw new Error('the sender never asks query()')
  })

  constructor(private readonly backend: () => MemoryOutboxBackend) {}

  mutation(fn: Parameters<typeof getFunctionName>[0], args: object) {
    return new Promise((resolve, reject) => {
      const stored = [...this.backend().items.values()].find(
        (item) =>
          item.requestId ===
          (args as { clientRequestId?: string }).clientRequestId,
      )
      this.calls.push({
        fn: getFunctionName(fn),
        args: args as Record<string, unknown>,
        stored: stored && structuredClone(stored),
        resolve,
        reject,
      })
    })
  }

  watchQuery(fn: Parameters<typeof getFunctionName>[0], args: object) {
    const watch: Watch = {
      fn: getFunctionName(fn),
      args: args as Record<string, unknown>,
      listeners: new Set(),
      value: undefined,
      error: undefined,
      stops: 0,
    }
    this.watches.push(watch)
    return {
      onUpdate: (cb: () => void) => {
        watch.listeners.add(cb)
        return () => {
          watch.listeners.delete(cb)
          watch.stops++
        }
      },
      localQueryResult: () => {
        if (watch.error !== undefined) throw watch.error
        return watch.value
      },
    }
  }

  /** The finds still watching, for a kind. */
  open(kind?: string): Array<Watch> {
    return this.watches.filter(
      (w) =>
        w.listeners.size > 0 && (kind === undefined || w.args.kind === kind),
    )
  }

  answerFind(kind: string, value: unknown) {
    for (const watch of this.open(kind)) {
      watch.value = value
      for (const cb of [...watch.listeners]) cb()
    }
  }

  refuseFind(kind: string, error: unknown) {
    for (const watch of this.open(kind)) {
      watch.error = error
      for (const cb of [...watch.listeners]) cb()
    }
  }
}

/** The keeper, as far as the sender reads it. */
class FakeKeeper {
  live = true
  entered: typeof BUSINESS | null = BUSINESS
  socket: string | null = 'u1'
  conn = 1
  readonly liveKeys = new Set<string>()
  private readonly listeners = new Set<() => void>()
  lineLive = () => this.live
  isLive = (key: QueryKey) => this.liveKeys.has(hashKey(key))
  enteredBusiness = () => this.entered
  socketUserId = () => this.socket
  connection = () => this.conn
  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }
  notify() {
    for (const listener of [...this.listeners]) listener()
  }
}

/** Another tab's BroadcastChannel messages, by hand. */
function channel() {
  const made: { current: OutboxChannel | null } = { current: null }
  return {
    make: (): OutboxChannel => {
      made.current = {
        postMessage: vi.fn(),
        close: vi.fn(),
        onmessage: null,
      }
      return made.current
    },
    /** Another tab says it changed something. */
    fromAnotherTab: () =>
      made.current?.onmessage?.({ data: { changed: true } } as MessageEvent),
    get posted() {
      return vi.mocked(made.current?.postMessage ?? vi.fn()).mock.calls.length
    },
  }
}

const stops: Array<() => void> = []

/** Everything queued has run: the store, the locks, the kicks. */
async function flush(rounds = 12) {
  for (let i = 0; i < rounds; i++) await vi.advanceTimersByTimeAsync(0)
}

/** A phone signed in as u1, in B1, with access:me live and `items` kept. */
async function phone(
  items: Array<OutboxItem> = [],
  opts: { locks?: FakeLockManager; tab?: string; access?: Access } = {},
) {
  const backend = await outboxOf('u1', items)
  setOutboxBackendForTests(backend)
  checkOutboxOwner(personOf('u1'))
  await flush(3)
  const locks = opts.locks ?? new FakeLockManager()
  const convex = new FakeConvex(() => backend)
  const keeper = new FakeKeeper()
  // As the app's: what something on screen shows is never dropped from
  // memory under it, as access:me and the business list never are.
  const qc = new QueryClient({
    defaultOptions: { queries: { gcTime: Infinity } },
  })
  qc.setQueryData(accessKey(), opts.access ?? own)
  keeper.liveKeys.add(hashKey(accessKey()))
  const model = new OutboxModel()
  const broadcast = channel()
  stops.push(model.start(broadcast.make))
  const sender = new Sender()
  stops.push(
    sender.attach({
      convex: convex as unknown as SenderDeps['convex'],
      qc,
      keeper,
      locks: locks.forTab(opts.tab ?? 'tab-a'),
      outbox: model,
    }),
  )
  await flush()
  return { backend, locks, convex, keeper, qc, model, sender, broadcast }
}

type Phone = Awaited<ReturnType<typeof phone>>

/** One of u1's, waiting, saved a minute ago. */
function waiting(extra: Partial<OutboxItem> = {}): OutboxItem {
  return itemFor('u1', extra, NOW - 60_000)
}

/** A Recurring Job of u1's, saved a minute ago, starting at `scheduledAt`. */
function series(scheduledAt: number, extra: Partial<OutboxItem> = {}) {
  return waiting({
    kind: 'series',
    booking: bookingFor({ scheduledAt, repeat: { count: 3, unit: 'month' } }),
    ...extra,
  })
}

/** One of u1's for a new client, saved a minute ago. */
function newClientBooking(extra: Partial<OutboxItem> = {}): OutboxItem {
  return waiting({
    booking: bookingFor({
      property: {
        newClient: {
          clientName: 'Priya Shah',
          kind: 'person',
          addressLine: '88 Marine Parade',
          suburb: 'Cottesloe',
          state: 'WA',
          postcode: '6011',
          phone: '0412 345 678',
        },
      },
    }),
    ...extra,
  })
}

/** One of u1's made on `parent`'s client, not sent yet (2c-I). */
function dependantOf(parent: OutboxItem, createdAt = NOW - 60_000) {
  return itemFor(
    'u1',
    {
      booking: bookingFor({ property: { local: parent.localId } }),
      dependsOn: parent.localId,
    },
    createdAt,
  )
}

/** One sent with no answer heard, `ago` ms back, as `kinds`. */
function unanswered(
  ago: number,
  kinds: Array<'job' | 'series'> = ['job'],
  extra: Partial<OutboxItem> = {},
): OutboxItem {
  return waiting({
    state: 'sending',
    attempts: 1,
    lastAttemptAt: Date.now() - ago,
    sentKinds: kinds,
    ...extra,
  })
}

const stored = (p: Phone, item: OutboxItem) => p.backend.items.get(item.localId)

function notes(event: string): Array<unknown> {
  return vi
    .mocked(logConnection)
    .mock.calls.filter(([what]) => what === event)
    .map(([, details]) => details)
}

/** access:me refused for this socket's person. */
function refuseAccess(p: Phone, code: string) {
  const query = p.qc.getQueryCache().build(p.qc, { queryKey: accessKey() })
  query.setState({
    ...query.state,
    status: 'error',
    error: new ConvexError(code),
    fetchStatus: 'idle',
  })
  p.keeper.liveKeys.delete(hashKey(accessKey()))
}

/** access:me pushed again on this connection, as `access`. */
function pushAccess(p: Phone, access: Access = own) {
  p.qc.setQueryData(accessKey(), { ...access })
  p.keeper.liveKeys.add(hashKey(accessKey()))
  p.keeper.notify()
}

beforeEach(() => {
  vi.useFakeTimers({ now: NOW })
  vi.stubGlobal('localStorage', memoryStorage())
  who.id = 'u1'
  vi.mocked(logConnection).mockClear()
  vi.mocked(flagIfTwoStepNeeded).mockClear()
  vi.mocked(isTwoStepNeeded).mockReturnValue(false)
  signedOutAfterAll.mockClear()
})

afterEach(() => {
  for (const stop of stops.splice(0)) stop()
  // One test's switch left starting never holds the next one's sends.
  resetSwitchGateForTests()
  // Keeping as this build has it, whatever a test forced.
  build.keeping = null
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('with nothing kept', () => {
  test('reads nothing more, calls nothing, watches nothing and sets no timer, whatever wakes it', async () => {
    const p = await phone()
    const done = [...p.backend.done]
    p.keeper.notify()
    p.keeper.conn++
    p.keeper.notify()
    p.sender.kick()
    await flush()
    await vi.advanceTimersByTimeAsync(5 * 60_000)
    expect(p.convex.calls).toEqual([])
    expect(p.convex.watches).toEqual([])
    expect(p.convex.query).not.toHaveBeenCalled()
    // Nothing but reads, and nothing written.
    expect(p.backend.done.slice(done.length)).not.toContain('update')
    expect(p.backend.done).not.toContain('keep')
    expect(p.sender.inflight()).toBe(0)
    expect(p.sender.notice()).toBeNull()
  })
})

describe('a send', () => {
  test('marks it as going before the call, with its key and whose it is, and is sent once answered', async () => {
    const item = waiting()
    const p = await phone([item])
    expect(p.convex.calls).toHaveLength(1)
    const [call] = p.convex.calls
    expect(call.fn).toBe('jobs:create')
    expect(call.stored?.state).toBe('sending')
    expect(call.stored?.attempts).toBe(1)
    expect(call.args).toMatchObject({
      businessId: B1,
      propertyId: 'p1',
      clientRequestId: item.requestId,
      asMembership: M1,
    })
    expect(call.args).not.toHaveProperty('refuseBackfill')
    expect(p.sender.inflight()).toBe(1)

    call.resolve('job-1')
    await flush()
    expect(stored(p, item)).toMatchObject({
      state: 'sent',
      result: { id: 'job-1' },
      sentAt: NOW,
    })
    expect(p.sender.inflight()).toBe(0)
    expect(notes('outbox-sent')).toEqual([{ ms: 60_000, repeat: false }])
  })

  test('one call at a time in a tab: the next goes once the first is answered', async () => {
    const first = waiting()
    const second = itemFor('u1', {}, NOW - 30_000)
    const p = await phone([second, first])
    expect(p.convex.calls.map((c) => c.args.clientRequestId)).toEqual([
      first.requestId,
    ])
    p.convex.calls[0].resolve('job-1')
    await flush()
    expect(p.convex.calls.map((c) => c.args.clientRequestId)).toEqual([
      first.requestId,
      second.requestId,
    ])
  })

  test('a mark that fails makes no call, and says the storage isn’t answering', async () => {
    const item = waiting()
    const p = await phone()
    p.backend.update = () => Promise.resolve('error')
    p.backend.items.set(item.localId, structuredClone(item))
    p.broadcast.fromAnotherTab()
    await flush()
    await vi.advanceTimersByTimeAsync(2 * OUTBOX_TICK_MS)
    expect(p.convex.calls).toEqual([])
    expect(notes('outbox-store-failed')).toContainEqual({ op: 'beginSend' })
    expect(p.sender.storageNotAnswering()).toBe(true)
  })

  test(`nor one that never lands, given up after ${STORE_OP_MS / 1000} s`, async () => {
    const item = waiting()
    const p = await phone()
    p.backend.update = () => new Promise(() => {})
    p.backend.items.set(item.localId, structuredClone(item))
    p.broadcast.fromAnotherTab()
    await flush()
    await vi.advanceTimersByTimeAsync(STORE_OP_MS)
    expect(notes('outbox-store-failed')).toContainEqual({ op: 'beginSend' })
    await vi.advanceTimersByTimeAsync(2 * OUTBOX_TICK_MS)
    expect(p.convex.calls).toEqual([])
  })

  test('never called twice for one booking while its call is out, across reconnects included', async () => {
    const item = waiting()
    const p = await phone([item])
    for (let i = 0; i < 4; i++) {
      p.keeper.conn++
      p.keeper.notify()
      await vi.advanceTimersByTimeAsync(OUTBOX_TICK_MS)
    }
    expect(p.convex.calls).toHaveLength(1)
  })

  test('a Recurring Job carries refuseBackfill only when its first visit was meant to be booked', async () => {
    // Saved a minute ago for an hour ago: its first visit is meant.
    const meant = series(NOW - 3_600_000)
    // Saved when it had already started three days before: booked as
    // online books it, from its next visit.
    const backdated = series(NOW - 3 * 86_400_000)
    const p = await phone([meant])
    expect(p.convex.calls[0].fn).toBe('recurrences:create')
    expect(p.convex.calls[0].args.refuseBackfill).toBe(true)
    expect(p.convex.calls[0].args).not.toHaveProperty('alsoGoing')

    const q = await phone([backdated])
    expect(q.convex.calls[0].args).not.toHaveProperty('refuseBackfill')
  })

  test('the booking as its mark read it goes: an Edit landed in another tab since the step read it', async () => {
    const item = waiting()
    const p = await phone()
    p.backend.items.set(item.localId, structuredClone(item))
    const realUpdate = p.backend.update.bind(p.backend)
    let edited = false
    p.backend.update = (epoch, localId, change) => {
      if (!edited) {
        edited = true
        // Another tab's Edit, booked just before this tab's mark.
        const row = p.backend.items.get(localId)
        if (row) row.booking = { ...row.booking, price: 25_000 }
      }
      return realUpdate(epoch, localId, change)
    }
    p.broadcast.fromAnotherTab()
    await flush()
    expect(p.convex.calls[0].args.price).toBe(25_000)
  })

  test('the send lock is let go as the call is answered: a switch starting never waits on the ask that follows a Recurring Job, which holds the booking’s own lock alone', async () => {
    const item = series(NOW + 86_400_000)
    const p = await phone([item])
    expect(p.locks.isHeld(SEND_LOCK)).toBe(true)
    p.convex.calls[0].resolve('rec-1')
    await flush()
    // Asking what it made, and no call out.
    expect(p.convex.open('series')).toHaveLength(1)
    expect(p.sender.inflight()).toBe(0)
    expect(p.locks.isHeld(SEND_LOCK)).toBe(false)
    expect(p.locks.isHeld(itemLock(item.localId))).toBe(true)
    const switching = await takeLock(p.locks.forTab('tab-b'), SEND_LOCK, {
      mode: 'exclusive',
      ifAvailable: true,
    })
    expect(switching).not.toBeNull()
    switching?.release()
    p.convex.answerFind('series', {
      kind: 'series',
      id: 'rec-1',
      firstJobId: 'job-9',
    })
    await flush()
    expect(p.locks.isHeld(itemLock(item.localId))).toBe(false)
  })

  test('the line gone as the answer comes: nothing is asked of a line that isn’t live', async () => {
    const item = series(NOW + 86_400_000)
    const p = await phone([item])
    p.keeper.live = false
    p.convex.calls[0].resolve('rec-1')
    await flush()
    expect(stored(p, item)?.state).toBe('sent')
    expect(p.convex.watches).toEqual([])
  })
})

describe('locks', () => {
  test('a booking another tab holds is passed over, and the others still go: a frozen tab blocks only its own', async () => {
    const frozen = waiting()
    const other = itemFor('u1', {}, NOW - 30_000)
    const locks = new FakeLockManager()
    // Another tab sent `frozen` and has been frozen with its call out.
    await takeLock(locks.forTab('tab-frozen'), itemLock(frozen.localId))
    const p = await phone([frozen, other], { locks })
    expect(p.convex.calls.map((c) => c.args.clientRequestId)).toEqual([
      other.requestId,
    ])
    expect(p.sender.sendingElsewhere(frozen.localId)).toBe(true)
    p.convex.calls[0].resolve('job-2')
    await vi.advanceTimersByTimeAsync(5 * OUTBOX_TICK_MS)
    expect(p.convex.calls).toHaveLength(1)
  })

  test('its lock held by this tab, for a write still landing, is never said to be another tab’s sending', async () => {
    const item = unanswered(SETTLE_MIN_AGE_MS + 1_000)
    const locks = new FakeLockManager()
    // The Discard's, in this tab: the sender can't have it either.
    await takeLock(locks.forTab('tab-a'), itemLock(item.localId))
    const p = await phone([item], { locks })
    expect(p.sender.sendingElsewhere(item.localId)).toBe(true)
    p.model.landingHere.add(item.localId)
    expect(p.sender.sendingElsewhere(item.localId)).toBe(false)
  })

  test('a booking is settled only by the tab holding its lock: never while another tab has it', async () => {
    const item = unanswered(SETTLE_MIN_AGE_MS + 1_000)
    const locks = new FakeLockManager()
    const elsewhere = await takeLock(
      locks.forTab('tab-b'),
      itemLock(item.localId),
    )
    const p = await phone([item], { locks })
    expect(p.convex.watches).toEqual([])
    elsewhere?.release()
    await vi.advanceTimersByTimeAsync(OUTBOX_TICK_MS)
    expect(p.convex.open('job')).toHaveLength(1)
  })

  test('an account switch starting in another tab stops new sends while it waits for the send lock, and while it holds it', async () => {
    const item = waiting()
    const locks = new FakeLockManager()
    // Another tab's send is out, and a switch in a third is waiting for it
    // (switchGate.ts asks for the send lock just so).
    const sending = await takeLock(locks.forTab('tab-b'), SEND_LOCK, {
      mode: 'shared',
    })
    const switching = takeLock(locks.forTab('tab-c'), SEND_LOCK, {
      mode: 'exclusive',
    })
    const p = await phone([item], { locks, tab: 'tab-a' })
    expect(p.convex.calls).toEqual([])
    expect(stored(p, item)?.state).toBe('waiting')
    // The other send done, the switch has the lock while it starts.
    sending?.release()
    const started = await switching
    await vi.advanceTimersByTimeAsync(SWITCH_WAIT_MS)
    expect(p.convex.calls).toEqual([])
    started?.release()
    await vi.advanceTimersByTimeAsync(SWITCH_WAIT_MS)
    expect(p.convex.calls).toHaveLength(1)
  })

  test('a switch starting in this tab between the check and the call: nothing goes, and it waits again', async () => {
    const item = waiting()
    const p = await phone()
    p.backend.items.set(item.localId, structuredClone(item))
    const realUpdate = p.backend.update.bind(p.backend)
    let finish: () => void = () => {}
    let starting: Promise<void> | null = null
    p.backend.update = (epoch, localId, change) => {
      // The switch is tapped while the mark is being written.
      starting ??= duringSwitchStart(
        () =>
          new Promise<void>((resolve) => {
            finish = resolve
          }),
        null,
      )
      return realUpdate(epoch, localId, change)
    }
    p.broadcast.fromAnotherTab()
    await flush()
    expect(p.convex.calls).toEqual([])
    expect(stored(p, item)?.state).toBe('waiting')
    finish()
    await starting
    await flush()
    expect(p.convex.calls).toHaveLength(1)
  })
})

describe('from the sheet', () => {
  test('sendHeld goes under the sheet’s lock, answers as soon as the server does, and lets the lock go only when the call has settled', async () => {
    const item = waiting()
    const p = await phone()
    // As the sheet does: its lock taken, then the booking kept.
    const lock = await takeLock(p.locks.forTab('tab-a'), itemLock(item.localId))
    p.backend.items.set(item.localId, structuredClone(item))
    await p.model.refresh()
    const outcome = p.sender.sendHeld(item.localId, lock!)
    await flush()
    expect(p.convex.calls).toHaveLength(1)
    expect(p.locks.isHeld(itemLock(item.localId))).toBe(true)
    p.convex.calls[0].resolve('job-1')
    expect(await outcome).toEqual({ outcome: 'sent', id: 'job-1' })
    await flush()
    expect(p.locks.isHeld(itemLock(item.localId))).toBe(false)
    expect(stored(p, item)?.state).toBe('sent')
  })

  test('a refusal that made nothing, with the sheet still open: the sheet’s to show, the booking needing a look until the sheet takes it off the phone', async () => {
    const item = waiting()
    const p = await phone()
    const lock = await takeLock(p.locks.forTab('tab-a'), itemLock(item.localId))
    p.backend.items.set(item.localId, structuredClone(item))
    await p.model.refresh()
    const handle = p.sender.watchAnswer(item.localId)
    const outcome = p.sender.sendHeld(item.localId, lock!)
    await flush()
    const refusal = new ConvexError('INVALID_ASSIGNEE')
    p.convex.calls[0].reject(refusal)
    const heard = await outcome
    // Never deleted here: safe whatever the sheet does next (book.ts).
    const left = stored(p, item)
    expect(left).toMatchObject({
      state: 'needsLook',
      problem: { code: 'INVALID_ASSIGNEE' },
    })
    expect(heard).toEqual({ outcome: 'refused', error: refusal, left })
    handle.release()
  })

  test('the sheet closed, then a refusal: it needs a look, and is never deleted (F1)', async () => {
    const item = waiting()
    const p = await phone()
    const lock = await takeLock(p.locks.forTab('tab-a'), itemLock(item.localId))
    p.backend.items.set(item.localId, structuredClone(item))
    await p.model.refresh()
    const handle = p.sender.watchAnswer(item.localId)
    const outcome = p.sender.sendHeld(item.localId, lock!)
    await flush()
    handle.release()
    p.convex.calls[0].reject(new ConvexError('INVALID_ASSIGNEE'))
    expect(await outcome).toEqual({ outcome: 'kept' })
    expect(stored(p, item)).toMatchObject({
      state: 'needsLook',
      problem: { code: 'INVALID_ASSIGNEE' },
    })
  })

  test('OUTBOX_PAUSED with the sheet open: held on the phone, for the sheet to take off it and send straight', async () => {
    const item = waiting()
    const p = await phone()
    const lock = await takeLock(p.locks.forTab('tab-a'), itemLock(item.localId))
    p.backend.items.set(item.localId, structuredClone(item))
    await p.model.refresh()
    const handle = p.sender.watchAnswer(item.localId)
    const outcome = p.sender.sendHeld(item.localId, lock!)
    await flush()
    const paused = new ConvexError('OUTBOX_PAUSED')
    p.convex.calls[0].reject(paused)
    const heard = await outcome
    const left = stored(p, item)
    expect(left).toMatchObject({
      state: 'waiting',
      holdUntil: NOW + PAUSED_HOLD_MS,
    })
    expect(heard).toEqual({ outcome: 'paused', error: paused, left })
    handle.release()
  })

  test('kept at once when a gate doesn’t hold, and the lock let go', async () => {
    const item = waiting()
    const p = await phone()
    p.keeper.live = false
    const lock = await takeLock(p.locks.forTab('tab-a'), itemLock(item.localId))
    p.backend.items.set(item.localId, structuredClone(item))
    await p.model.refresh()
    const outcome: SendOutcome = await p.sender.sendHeld(item.localId, lock!)
    expect(outcome).toEqual({ outcome: 'kept' })
    await flush()
    expect(p.convex.calls).toEqual([])
    expect(p.locks.isHeld(itemLock(item.localId))).toBe(false)
  })

  test.each([
    [
      'INVALID_ASSIGNEE',
      { state: 'needsLook', problem: { code: 'INVALID_ASSIGNEE' } },
    ],
    ['OUTBOX_PAUSED', { state: 'waiting', holdUntil: NOW + PAUSED_HOLD_MS }],
  ])(
    'the sender’s own send of one whose sheet still has its handle: %s keeps it, since nobody would hear of a delete',
    async (code, after) => {
      const item = waiting()
      const p = await phone([item])
      // The sheet kept it with no line, handed it to the sender, and is
      // still closing.
      const handle = p.sender.watchAnswer(item.localId)
      expect(p.convex.calls).toHaveLength(1)
      p.convex.calls[0].reject(new ConvexError(code))
      await flush()
      expect(stored(p, item)).toMatchObject(after)
      handle.release()
    },
  )

  test(`answers kept once ${ANSWER_WAIT_MS / 1000} s are up; a refusal after that needs a look, though the sheet has yet to let its handle go`, async () => {
    const item = waiting()
    const p = await phone()
    const lock = await takeLock(p.locks.forTab('tab-a'), itemLock(item.localId))
    p.backend.items.set(item.localId, structuredClone(item))
    await p.model.refresh()
    const handle = p.sender.watchAnswer(item.localId)
    const outcome = p.sender.sendHeld(item.localId, lock!)
    await flush()
    await vi.advanceTimersByTimeAsync(ANSWER_WAIT_MS)
    expect(await outcome).toEqual({ outcome: 'kept' })
    // The call is still out, under the sheet's lock.
    expect(p.locks.isHeld(itemLock(item.localId))).toBe(true)
    p.convex.calls[0].reject(new ConvexError('INVALID_ASSIGNEE'))
    await flush()
    expect(stored(p, item)).toMatchObject({
      state: 'needsLook',
      problem: { code: 'INVALID_ASSIGNEE' },
    })
    expect(p.locks.isHeld(itemLock(item.localId))).toBe(false)
    handle.release()
  })

  test('a refusal in time is waited for until the phone has it as needing a look, however close to the end it came', async () => {
    const item = waiting()
    const p = await phone()
    const lock = await takeLock(p.locks.forTab('tab-a'), itemLock(item.localId))
    p.backend.items.set(item.localId, structuredClone(item))
    await p.model.refresh()
    const handle = p.sender.watchAnswer(item.localId)
    const outcome = p.sender.sendHeld(item.localId, lock!)
    let answered: SendOutcome | null = null
    void outcome.then((o) => {
      answered = o
    })
    await flush()
    await vi.advanceTimersByTimeAsync(ANSWER_WAIT_MS - 100)
    // Storage slow to write it.
    const realUpdate = p.backend.update.bind(p.backend)
    p.backend.update = (epoch, localId, change) =>
      new Promise((resolve) => setTimeout(resolve, 2_000)).then(() =>
        realUpdate(epoch, localId, change),
      )
    const refusal = new ConvexError('INVALID_ASSIGNEE')
    p.convex.calls[0].reject(refusal)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(answered).toBeNull()
    await vi.advanceTimersByTimeAsync(1_000)
    await flush()
    const left = stored(p, item)
    expect(left).toMatchObject({ state: 'needsLook' })
    expect(answered).toEqual({ outcome: 'refused', error: refusal, left })
    handle.release()
  })
})

describe('its checks (2c-J)', () => {
  const P = (id: string) => id as Id<'properties'>
  const C = (id: string) => id as Id<'clients'>
  const J = (id: string) => id as Id<'jobs'>
  const R = (id: string) => id as Id<'recurrences'>
  const CHECKS: ItemChecks = {
    dismissed: [C('c-ray')],
    seen: [{ propertyId: P('p1'), at: NOW + 3_600_000, jobId: J('j-1') }],
    seenSeries: [R('r-1')],
  }
  const MATCHED = new ConvexError({
    code: 'MATCHED_CLIENT',
    candidates: [
      {
        clientId: 'c-jane',
        name: 'Jane Nguyen',
        evidence: ['mobile'],
        auto: true,
        propertyId: 'p-jane',
      },
    ],
  })
  const BOOKED = new ConvexError({
    code: 'SITE_BOOKED',
    rows: [
      {
        propertyId: 'p1',
        at: NOW + 86_400_000,
        scheduledAt: NOW + 86_400_000,
        jobId: 'j-9',
        jobNumber: 123,
      },
    ],
  })

  /** As the sheet does it: its lock, the booking kept, sent held, its
   * answer watched for. */
  async function fromTheSheet(item: OutboxItem, watch = true) {
    const p = await phone()
    const lock = await takeLock(p.locks.forTab('tab-a'), itemLock(item.localId))
    p.backend.items.set(item.localId, structuredClone(item))
    await p.model.refresh()
    const handle = watch ? p.sender.watchAnswer(item.localId) : null
    const outcome = p.sender.sendHeld(item.localId, lock!)
    await flush()
    return { p, outcome, release: () => handle?.release() }
  }

  test('goes with what the press found, at once, with nothing to wait for: by the outbox when nobody waits on it', async () => {
    const item = newClientBooking({ checks: CHECKS })
    const p = await phone([item])
    expect(p.convex.calls).toHaveLength(1)
    expect(p.convex.calls[0].args).toMatchObject({
      matchCheck: { by: 'outbox', dismissed: [C('c-ray')] },
      siteCheck: { seen: CHECKS.seen, seenSeries: CHECKS.seenSeries },
    })
  })

  test('at a site that exists, the site’s check alone; one kept with none goes with neither, as before', async () => {
    const at = waiting({ checks: CHECKS })
    const none = waiting()
    const p = await phone([at, none])
    expect(p.convex.calls[0].args).not.toHaveProperty('matchCheck')
    expect(p.convex.calls[0].args.siteCheck).toEqual({
      seen: CHECKS.seen,
      seenSeries: CHECKS.seenSeries,
    })
    p.convex.calls[0].resolve('job-1')
    await flush()
    expect(p.convex.calls[1].args).not.toHaveProperty('matchCheck')
    expect(p.convex.calls[1].args).not.toHaveProperty('siteCheck')
  })

  test('by the sheet while the sheet that kept it waits on its answer; an Edit’s Book, which watches for none, by the outbox', async () => {
    const kept = await fromTheSheet(newClientBooking({ checks: CHECKS }))
    expect(kept.p.convex.calls[0].args.matchCheck).toEqual({
      by: 'sheet',
      dismissed: [C('c-ray')],
    })
    kept.release()
    const edited = await fromTheSheet(
      newClientBooking({ checks: CHECKS }),
      false,
    )
    expect(edited.p.convex.calls[0].args.matchCheck).toEqual({
      by: 'outbox',
      dismissed: [C('c-ray')],
    })
  })

  test.each([
    ['a client the caller may be', MATCHED],
    ['work already at the site', BOOKED],
  ])(
    'refused for %s with the sheet waiting: the sheet’s to show, as a field it refused is, never moved (keeping on, as the build that moves one)',
    async (_what, refusal) => {
      // Keeping on whatever this build's flag, so the server's automatic
      // move (2c-J J3, sender.ts `rewrite`) is there to be passed over:
      // the sheet's answer is never one.
      build.keeping = true
      const item = newClientBooking({ checks: CHECKS })
      const { p, outcome, release } = await fromTheSheet(item)
      p.convex.calls[0].reject(refusal)
      const heard = await outcome
      const left = stored(p, item)
      expect(left).toMatchObject({
        state: 'needsLook',
        problem: { code: refusal.data.code, refusal: refusal.data },
      })
      expect(heard).toEqual({ outcome: 'refused', error: refusal, left })
      release()
    },
  )

  test('refused after the sheet stopped waiting, though sent as the sheet’s: held for a look, with what the server named, never moved', async () => {
    // Keeping on whatever this build's flag, as above.
    build.keeping = true
    const item = newClientBooking({ checks: CHECKS })
    const { p, outcome, release } = await fromTheSheet(item)
    expect(p.convex.calls[0].args.matchCheck).toMatchObject({ by: 'sheet' })
    await vi.advanceTimersByTimeAsync(ANSWER_WAIT_MS)
    expect(await outcome).toEqual({ outcome: 'kept' })
    // An `auto` candidate: still nobody's to move but the person's.
    p.convex.calls[0].reject(MATCHED)
    await flush()
    expect(stored(p, item)).toMatchObject({
      state: 'needsLook',
      booking: item.booking,
      problem: { code: 'MATCHED_CLIENT', refusal: MATCHED.data },
      attempts: 1,
      serverFailures: 0,
    })
    await vi.advanceTimersByTimeAsync(OUTBOX_TICK_MS)
    expect(p.convex.calls).toHaveLength(1)
    expect(stored(p, item)).not.toHaveProperty('applied')
    expect(notes('outbox-rewrite')).toEqual([])
    release()
  })

  test('sent by the outbox and refused: held for a look with what the server named', async () => {
    const item = waiting({ checks: CHECKS })
    const p = await phone([item])
    p.convex.calls[0].reject(BOOKED)
    await flush()
    expect(stored(p, item)).toMatchObject({
      state: 'needsLook',
      problem: { code: 'SITE_BOOKED', refusal: BOOKED.data },
    })
  })

  test('a refusal whose details can’t be read says its code alone', async () => {
    const item = waiting({ checks: CHECKS })
    const p = await phone([item])
    p.convex.calls[0].reject(new ConvexError({ code: 'SITE_REPEATS' }))
    await flush()
    expect(stored(p, item)?.problem).toStrictEqual({ code: 'SITE_REPEATS' })
  })

  test('never one of the phone’s own keys', async () => {
    const other = waiting({ state: 'needsLook', problem: { code: 'X' } })
    const item = newClientBooking({
      checks: {
        dismissed: [C('c-ray'), C(other.localId)],
        seen: [{ propertyId: P(other.localId), at: 1 }],
        seenSeries: [R(other.localId)],
      },
    })
    const p = await phone([item, other])
    const call = p.convex.calls.find(
      (c) => c.args.clientRequestId === item.requestId,
    )
    expect(call?.args).toMatchObject({
      matchCheck: { dismissed: [C('c-ray')] },
      siteCheck: { seen: [], seenSeries: [] },
    })
  })

  test('one made on another’s client or site: what that one was booked past, the job it made, and the jobs made on it since, there; never a match', async () => {
    const day = NOW + 2 * 86_400_000
    const parent = newClientBooking({
      state: 'sent',
      sentAt: NOW - 1_000,
      result: { id: 'job-parent' },
      booking: { ...newClientBooking().booking, scheduledAt: day },
      checks: {
        dismissed: [C('c-ray')],
        seen: [{ propertyId: P('p-next-door'), at: day }],
        seenSeries: [R('r-street')],
      },
    })
    // Sent this page load, before it: one sent in an earlier one has gone
    // from the phone (`sentBeforeThisLoad`), and its job is the server's to
    // name.
    const sibling = {
      ...dependantOf(parent, NOW - 50_000),
      booking: bookingFor({
        property: { local: parent.localId },
        scheduledAt: day + 86_400_000,
      }),
    }
    const child = {
      ...dependantOf(parent, NOW - 30_000),
      booking: bookingFor({
        property: { local: parent.localId },
        scheduledAt: day + 3 * 86_400_000,
      }),
      checks: {
        dismissed: [],
        seen: [{ propertyId: P('p-across'), at: day }],
        seenSeries: [],
      },
    }
    const p = await phone([parent, sibling, child])
    p.convex.answerFind('site', {
      kind: 'site',
      id: 'p-new',
      propertyId: 'p-new',
    })
    await flush()
    const first = p.convex.calls.find(
      (c) => c.args.clientRequestId === sibling.requestId,
    )
    first?.resolve('job-sibling')
    await flush()
    const call = p.convex.calls.find(
      (c) => c.args.clientRequestId === child.requestId,
    )
    expect(call?.args.propertyId).toBe('p-new')
    expect(call?.args).not.toHaveProperty('matchCheck')
    expect(call?.args.siteCheck).toEqual({
      seen: [
        { propertyId: 'p-across', at: day },
        { propertyId: 'p-next-door', at: day },
        { propertyId: 'p-new', at: day, jobId: 'job-parent' },
        { propertyId: 'p-new', at: day + 86_400_000, jobId: 'job-sibling' },
      ],
      seenSeries: ['r-street'],
    })
  })

  test('one made on a Recurring Job’s client: that Recurring Job is seen', async () => {
    const parent = newClientBooking({
      kind: 'series',
      state: 'sent',
      sentAt: NOW - 1_000,
      result: { id: 'r-parent' },
      booking: {
        ...newClientBooking().booking,
        repeat: { count: 3, unit: 'month' },
      },
    })
    const child = { ...dependantOf(parent), checks: CHECKS }
    const p = await phone([parent, child])
    p.convex.answerFind('site', {
      kind: 'site',
      id: 'p-new',
      propertyId: 'p-new',
    })
    await flush()
    expect(p.convex.calls.at(-1)?.args.siteCheck).toEqual({
      seen: CHECKS.seen,
      seenSeries: ['r-1', 'r-parent'],
    })
  })

  test('one made beside another left sending (a reload mid-answer): it waits for that one to be settled, then goes with its job as seen, never refused for it', async () => {
    const day = NOW + 2 * 86_400_000
    const parent = newClientBooking({
      state: 'sent',
      sentAt: NOW - 1_000,
      result: { id: 'job-parent' },
      booking: { ...newClientBooking().booking, scheduledAt: day },
    })
    // Its call went 2 s ago and the page reloaded before the answer: its
    // job may be booked already.
    const left = {
      ...dependantOf(parent, NOW - 50_000),
      booking: bookingFor({
        property: { local: parent.localId },
        scheduledAt: day + 86_400_000,
      }),
      state: 'sending' as const,
      attempts: 1,
      lastAttemptAt: NOW - 2_000,
      sentKinds: ['job' as const],
    }
    const child = {
      ...dependantOf(parent, NOW - 30_000),
      booking: bookingFor({
        property: { local: parent.localId },
        scheduledAt: day + 2 * 86_400_000,
      }),
      checks: { dismissed: [], seen: [], seenSeries: [] },
    }
    const SITE = { kind: 'site', id: 'p-new', propertyId: 'p-new' } as const
    const p = await phone([parent, left, child])
    p.convex.answerFind('site', SITE)
    await flush()
    expect(p.convex.calls).toEqual([])
    // Settled: its job was booked.
    await vi.advanceTimersByTimeAsync(SETTLE_MIN_AGE_MS)
    await flush()
    p.convex.answerFind('job', {
      kind: 'job',
      id: 'job-left',
      propertyId: 'p-new',
    })
    await flush()
    expect(stored(p, left)).toMatchObject({ state: 'sent' })
    p.convex.answerFind('site', SITE)
    await flush()
    expect(p.convex.calls).toHaveLength(1)
    expect(p.convex.calls[0].args.clientRequestId).toBe(child.requestId)
    expect(p.convex.calls[0].args.siteCheck).toEqual({
      seen: [
        { propertyId: 'p-new', at: day, jobId: 'job-parent' },
        { propertyId: 'p-new', at: day + 86_400_000, jobId: 'job-left' },
      ],
      seenSeries: [],
    })
  })

  describe('two made on the same one, not sent yet (D7)', () => {
    const day = NOW + 2 * 86_400_000
    const SITE = { kind: 'site', id: 'p-new', propertyId: 'p-new' } as const
    const parent = newClientBooking({
      state: 'sent',
      sentAt: NOW - 1_000,
      result: { id: 'job-parent' },
      booking: { ...newClientBooking().booking, scheduledAt: day },
    })
    const parentSlot = { propertyId: 'p-new', at: day, jobId: 'job-parent' }
    /** One made on `parent`'s client, `days` after it, saved `createdAt`. */
    const madeOn = (createdAt: number, days: number, extra = {}) => ({
      ...dependantOf(parent, createdAt),
      booking: bookingFor({
        property: { local: parent.localId },
        scheduledAt: day + days * 86_400_000,
      }),
      checks: { dismissed: [], seen: [], seenSeries: [] },
      ...extra,
    })
    /** Answers the find asking what `item`'s request id made. */
    const answerJobFind = (p: Phone, item: OutboxItem, id: string) => {
      for (const watch of p.convex.open('job')) {
        if (watch.args.clientRequestId !== item.requestId) continue
        watch.value = { kind: 'job', id, propertyId: 'p-new' }
        for (const cb of [...watch.listeners]) cb()
      }
    }

    test('both left sending (a reload mid-answer): each is settled, neither waiting on the other', async () => {
      const left = {
        state: 'sending' as const,
        attempts: 1,
        lastAttemptAt: NOW - 2_000,
        sentKinds: ['job' as const],
      }
      const first = madeOn(NOW - 50_000, 1, left)
      const second = madeOn(NOW - 40_000, 2, left)
      const p = await phone([parent, first, second])
      await vi.advanceTimersByTimeAsync(SETTLE_MIN_AGE_MS)
      await flush()
      answerJobFind(p, first, 'job-first')
      await flush()
      answerJobFind(p, second, 'job-second')
      await flush()
      expect(stored(p, first)).toMatchObject({
        state: 'sent',
        result: { id: 'job-first' },
      })
      expect(stored(p, second)).toMatchObject({
        state: 'sent',
        result: { id: 'job-second' },
      })
      // Settling makes no call.
      expect(p.convex.calls).toEqual([])
    })

    test('sent from two tabs: one goes at a time, and the other then goes with its job as seen', async () => {
      const first = madeOn(NOW - 50_000, 1)
      const second = madeOn(NOW - 40_000, 2)
      const locks = new FakeLockManager()
      const p = await phone([parent, first, second], { locks })
      // Another tab of the same phone, sending as this one does: each
      // looks before the other marks one as going.
      const other = new OutboxModel()
      stops.push(other.start(() => null))
      stops.push(
        new Sender().attach({
          convex: p.convex as unknown as SenderDeps['convex'],
          qc: p.qc,
          keeper: p.keeper,
          locks: locks.forTab('tab-b'),
          outbox: other,
        }),
      )
      await flush()
      p.convex.answerFind('site', SITE)
      await flush()
      expect(p.convex.calls).toHaveLength(1)
      const went = p.convex.calls[0].args.clientRequestId === first.requestId
      const [was, next] = went ? [first, second] : [second, first]
      expect(stored(p, next)?.state).toBe('waiting')
      p.convex.calls[0].resolve('job-was')
      await flush()
      p.convex.answerFind('site', SITE)
      await flush()
      expect(p.convex.calls).toHaveLength(2)
      expect(p.convex.calls[1].args.clientRequestId).toBe(next.requestId)
      expect(p.convex.calls[1].args.siteCheck).toEqual({
        seen: [
          parentSlot,
          {
            propertyId: 'p-new',
            at: was.booking.scheduledAt,
            jobId: 'job-was',
          },
        ],
        seenSeries: [],
      })
    })

    test('the other booked from another tab after this tab last read them, just before this one is marked as going: its job goes as seen, as the mark’s own transaction read it', async () => {
      const locks = new FakeLockManager()
      const first = madeOn(NOW - 50_000, 1)
      const second = madeOn(NOW - 40_000, 2)
      // Its site written on it already: nothing reads the outbox again
      // between this tab's look and the mark.
      const settled = {
        ...parent,
        result: { id: 'job-parent', propertyId: P('p-new') },
      }
      // Another tab holds the first, sending it.
      await takeLock(locks.forTab('tab-b'), itemLock(first.localId))
      const p = await phone([settled, first, second], { locks })
      // Booked there: its answer lands on the phone after this tab last
      // read the outbox, just before this tab marks the second as going,
      // and nothing has told this tab yet.
      const update = p.backend.update.bind(p.backend)
      let firstHere: string | undefined
      p.backend.update = (epoch, localId, change) => {
        if (localId === second.localId && firstHere === undefined) {
          firstHere = p.model.get(first.localId)?.state
          p.backend.items.set(first.localId, {
            ...structuredClone(first),
            state: 'sent',
            attempts: 1,
            lastAttemptAt: NOW,
            sentKinds: ['job'],
            sentAt: NOW,
            result: { id: 'job-first' },
          })
        }
        return update(epoch, localId, change)
      }
      p.convex.answerFind('site', SITE)
      await flush()
      // This tab still had it waiting.
      expect(firstHere).toBe('waiting')
      expect(p.convex.calls).toHaveLength(1)
      expect(p.convex.calls[0].args.clientRequestId).toBe(second.requestId)
      expect(p.convex.calls[0].args.siteCheck).toEqual({
        seen: [
          parentSlot,
          { propertyId: 'p-new', at: day + 86_400_000, jobId: 'job-first' },
        ],
        seenSeries: [],
      })
    })

    test('beside one sent and never answered, with no call out for it: its sheet says it waits on that one, never “in a moment”, and the phone’s notes say so; it goes once that one is settled', async () => {
      // Its call went with a page since closed, too new to settle yet.
      const first = madeOn(NOW - 50_000, 1, {
        state: 'sending' as const,
        attempts: 1,
        lastAttemptAt: NOW - 1_000,
        sentKinds: ['job' as const],
      })
      const second = madeOn(NOW - 40_000, 2)
      const p = await phone([parent, first, second])
      expect(p.sender.sendingHere(first.localId)).toBe(false)
      expect(p.sender.sendingElsewhere(first.localId)).toBe(false)
      expect(p.sender.heldReason(second.localId)).toBe('sibling')
      expect(notes('outbox-held')).toContainEqual(
        expect.objectContaining({ why: 'sibling' }),
      )
      expect(p.convex.calls).toEqual([])
      // Settled: it was booked. This one goes, with nothing holding it.
      await vi.advanceTimersByTimeAsync(SETTLE_MIN_AGE_MS)
      await flush()
      answerJobFind(p, first, 'job-first')
      await flush()
      expect(stored(p, first)?.state).toBe('sent')
      expect(p.sender.heldReason(second.localId)).toBeNull()
      p.convex.answerFind('site', SITE)
      await flush()
      expect(p.convex.calls).toHaveLength(1)
      expect(p.convex.calls[0].args.clientRequestId).toBe(second.requestId)
    })

    test('the sheet’s own send beside another whose call is out: told it is kept at once, and sent once that one is answered, with its job as seen', async () => {
      const first = madeOn(NOW - 50_000, 1)
      const p = await phone([parent, first])
      p.convex.answerFind('site', SITE)
      await flush()
      expect(p.convex.calls).toHaveLength(1)
      // Booked on the same client from New Job while that call is out.
      const second = madeOn(NOW - 1_000, 2)
      const lock = await takeLock(
        p.locks.forTab('tab-a'),
        itemLock(second.localId),
      )
      p.backend.items.set(second.localId, structuredClone(second))
      await p.model.refresh()
      const handle = p.sender.watchAnswer(second.localId)
      let heard: SendOutcome | null = null
      void p.sender.sendHeld(second.localId, lock!).then((outcome) => {
        heard = outcome
      })
      await flush()
      expect(heard).toEqual({ outcome: 'kept' })
      expect(p.convex.calls).toHaveLength(1)
      expect(stored(p, second)?.state).toBe('waiting')
      // That one's call is out here: this one goes in a moment.
      expect(p.sender.heldReason(second.localId)).toBeNull()
      p.convex.calls[0].resolve('job-first')
      await flush()
      p.convex.answerFind('site', SITE)
      await flush()
      expect(p.convex.calls).toHaveLength(2)
      expect(p.convex.calls[1].args.clientRequestId).toBe(second.requestId)
      expect(p.convex.calls[1].args.siteCheck).toEqual({
        seen: [
          parentSlot,
          { propertyId: 'p-new', at: day + 86_400_000, jobId: 'job-first' },
        ],
        seenSeries: [],
      })
      handle.release()
    })

    test('the sheet’s own send while another made on the same one is out from another tab: told it is kept at once, asking nothing, and sent once that one is answered there', async () => {
      const locks = new FakeLockManager()
      const first = madeOn(NOW - 50_000, 1, {
        state: 'sending' as const,
        attempts: 1,
        lastAttemptAt: NOW,
        sentKinds: ['job' as const],
      })
      // Its call is out from another tab, which holds it.
      await takeLock(locks.forTab('tab-b'), itemLock(first.localId))
      const p = await phone([parent, first], { locks })
      const second = madeOn(NOW - 1_000, 2)
      const lock = await takeLock(
        p.locks.forTab('tab-a'),
        itemLock(second.localId),
      )
      p.backend.items.set(second.localId, structuredClone(second))
      await p.model.refresh()
      const handle = p.sender.watchAnswer(second.localId)
      let heard: SendOutcome | null = null
      void p.sender.sendHeld(second.localId, lock!).then((outcome) => {
        heard = outcome
      })
      await flush()
      expect(heard).toEqual({ outcome: 'kept' })
      expect(p.convex.open('site')).toEqual([])
      expect(p.convex.calls).toEqual([])
      // Answered there.
      p.backend.items.set(first.localId, {
        ...structuredClone(first),
        state: 'sent',
        sentAt: NOW,
        result: { id: 'job-first' },
      })
      p.broadcast.fromAnotherTab()
      await flush()
      p.convex.answerFind('site', SITE)
      await flush()
      expect(p.convex.calls).toHaveLength(1)
      expect(p.convex.calls[0].args.clientRequestId).toBe(second.requestId)
      expect(p.convex.calls[0].args.siteCheck).toEqual({
        seen: [
          parentSlot,
          { propertyId: 'p-new', at: day + 86_400_000, jobId: 'job-first' },
        ],
        seenSeries: [],
      })
      handle.release()
    })
  })

  describe('one made beside another already sent there, going long after it (D7)', () => {
    const day = NOW + 2 * 86_400_000
    const sentLongAgo = NOW - SENT_KEEP_MS - 1
    const parent = newClientBooking({
      state: 'sent',
      sentAt: sentLongAgo,
      result: { id: 'job-parent' },
      booking: { ...newClientBooking().booking, scheduledAt: day },
    })
    const sibling = {
      ...dependantOf(parent, NOW - 50_000),
      booking: bookingFor({
        property: { local: parent.localId },
        scheduledAt: day + 86_400_000,
      }),
      state: 'sent' as const,
      sentAt: sentLongAgo,
      result: { id: 'job-sibling' },
      checks: {
        dismissed: [],
        seen: [{ propertyId: P('p-new'), at: day + 7_200_000 }],
        seenSeries: [R('r-sibling')],
      },
    }
    const child = {
      ...dependantOf(parent, NOW - 30_000),
      booking: bookingFor({
        property: { local: parent.localId },
        scheduledAt: day + 2 * 86_400_000,
      }),
      checks: { dismissed: [], seen: [], seenSeries: [] },
    }
    const SITE = { kind: 'site', id: 'p-new', propertyId: 'p-new' } as const
    /** What the one still to go goes with: the parent's job, and the
     * sibling's job and what it was sent past. */
    const goesWith = {
      seen: [
        { propertyId: 'p-new', at: day, jobId: 'job-parent' },
        { propertyId: 'p-new', at: day + 7_200_000 },
        { propertyId: 'p-new', at: day + 86_400_000, jobId: 'job-sibling' },
      ],
      seenSeries: ['r-sibling'],
    }

    test(`more than ${SENT_KEEP_MS / 60_000} min after it went: still on the phone, so its job, and what it was sent past, go as seen`, async () => {
      const p = await phone()
      const held = { ...child, holdUntil: NOW + 30 * 60_000 }
      // Sent in this page load, as the sweep at a page load deletes any sent.
      for (const item of [parent, sibling, held]) {
        p.backend.items.set(item.localId, structuredClone(item))
      }
      p.broadcast.fromAnotherTab()
      await flush()
      await vi.advanceTimersByTimeAsync(OUTBOX_TICK_MS)
      expect(stored(p, sibling)).toBeDefined()
      expect(p.convex.calls).toHaveLength(0)
      await vi.advanceTimersByTimeAsync(30 * 60_000)
      p.sender.kick()
      await flush()
      p.convex.answerFind('site', SITE)
      await flush()
      expect(p.convex.calls).toHaveLength(1)
      expect(p.convex.calls[0].args.siteCheck).toEqual(goesWith)
      // Once that one is sent too, neither is needed: both go.
      p.convex.calls[0].resolve('job-child')
      await flush()
      await vi.advanceTimersByTimeAsync(SENT_KEEP_MS + OUTBOX_TICK_MS)
      expect(stored(p, sibling)).toBeUndefined()
      expect(stored(p, parent)).toBeUndefined()
    })

    test('what it was sent past goes too, as the parent’s does, however soon after', async () => {
      const p = await phone()
      const just = { ...sibling, sentAt: NOW - 1_000 }
      for (const item of [parent, just, child]) {
        p.backend.items.set(item.localId, structuredClone(item))
      }
      p.broadcast.fromAnotherTab()
      await flush()
      p.convex.answerFind('site', SITE)
      await flush()
      expect(p.convex.calls).toHaveLength(1)
      expect(p.convex.calls[0].args.siteCheck).toEqual(goesWith)
    })

    test('…and after a reload: the page load’s sweep keeps it while another made beside it waits', async () => {
      const p = await phone([parent, sibling, child])
      p.convex.answerFind('site', SITE)
      await flush()
      expect(p.convex.calls).toHaveLength(1)
      expect(p.convex.calls[0].args.siteCheck).toEqual(goesWith)
    })
  })
})

describe('the server’s automatic move (2c-J J3)', () => {
  // The move's builder is loaded as it is needed (sender.ts `rewrite`):
  // loaded once here, so each test's own load is a cached one, inside the
  // turns `flush` waits.
  beforeAll(async () => {
    await import('./bookOn')
  })
  // Only a build with keeping on moves one: the one that flags it.
  beforeEach(() => {
    build.keeping = true
  })
  afterEach(() => {
    build.keeping = null
  })
  const C = (id: string) => id as Id<'clients'>
  const P = (id: string) => id as Id<'properties'>
  const NONE: ItemChecks = { dismissed: [], seen: [], seenSeries: [] }
  const JANE_TYPED = {
    newClient: {
      clientName: 'Jane Nguyen',
      kind: 'person' as const,
      addressLine: '12 Wattle St',
      suburb: 'Bayswater',
      state: 'WA',
      postcode: '6053',
      phone: '0499 888 777',
    },
  }
  /** Jane Nguyen, typed again as a new client, kept with the press's
   * checks (none found on the phone). */
  function janeTyped(extra: Partial<OutboxItem> = {}): OutboxItem {
    return waiting({
      booking: bookingFor({ property: JANE_TYPED, notes: 'Side gate' }),
      display: {
        ...waiting().display,
        clientName: 'Jane Nguyen',
        addressLine: '12 Wattle St',
        suburb: 'Bayswater',
      },
      checks: NONE,
      ...extra,
    })
  }
  /** The server's refusal for Jane, under the automatic rule. */
  function matched(
    candidates: Array<Record<string, string | boolean | Array<string>>> = [
      {
        clientId: 'c-jane',
        name: 'Jane Nguyen',
        kind: 'person',
        suburb: 'Bayswater',
        propertyId: 'p-jane',
        evidence: ['name', 'mobile', 'site'],
        auto: true,
      },
    ],
    more?: Array<string>,
  ) {
    return new ConvexError({
      code: 'MATCHED_CLIENT',
      candidates,
      ...(more && { more }),
    })
  }

  test('with keeping switched off, never moved: a look, as before, since nothing there would flag it', async () => {
    build.keeping = false
    const item = janeTyped()
    const p = await phone([item])
    p.convex.calls[0].reject(matched())
    await flush()
    expect(p.convex.calls).toHaveLength(1)
    expect(stored(p, item)).toMatchObject({
      state: 'needsLook',
      problem: { code: 'MATCHED_CLIENT' },
      booking: { property: JANE_TYPED },
    })
    expect(stored(p, item)).not.toHaveProperty('applied')
    expect(notes('outbox-rewrite')).toEqual([])
  })

  test('moved onto her site once, under the same request id, with what was typed kept; the second refusal needs a look, never a loop', async () => {
    const item = janeTyped()
    const p = await phone([item])
    expect(p.convex.calls).toHaveLength(1)
    expect(p.convex.calls[0].args.matchCheck).toEqual({
      by: 'outbox',
      dismissed: [],
    })
    p.convex.calls[0].reject(matched())
    await flush()
    // Sent again at once, at her site, as moved.
    expect(p.convex.calls).toHaveLength(2)
    const again = p.convex.calls[1]
    expect(again.args).toMatchObject({
      clientRequestId: item.requestId,
      propertyId: 'p-jane',
      matchCheck: {
        by: 'outbox',
        dismissed: [],
        applied: { clientId: 'c-jane', evidence: ['name', 'mobile', 'site'] },
      },
      siteCheck: { seen: [], seenSeries: [] },
    })
    expect(again.args).not.toHaveProperty('newClient')
    expect(again.stored).toMatchObject({
      state: 'sending',
      attempts: 2,
      serverFailures: 0,
      booking: { property: { propertyId: 'p-jane' }, notes: 'Side gate' },
      display: {
        clientName: 'Jane Nguyen',
        addressLine: '12 Wattle St',
        suburb: 'Bayswater',
      },
      applied: { clientId: 'c-jane', evidence: ['name', 'mobile', 'site'] },
      // Her name and mobile are hers: nothing differed, so no caller line.
      typed: { property: JANE_TYPED, notes: 'Side gate' },
    })
    expect(again.stored?.typed).not.toHaveProperty('line')
    expect(notes('outbox-rewrite')).toEqual([
      { kind: 'job', to: 'site', moved: true, line: false, dependants: 0 },
    ])
    // Refused for a client once more: a look, never a second move.
    again.reject(matched())
    await flush()
    expect(stored(p, item)).toMatchObject({
      state: 'needsLook',
      problem: { code: 'MATCHED_CLIENT' },
      applied: { clientId: 'c-jane' },
    })
    await vi.advanceTimersByTimeAsync(OUTBOX_TICK_MS)
    expect(p.convex.calls).toHaveLength(2)
    expect(notes('outbox-rewrite')).toHaveLength(1)
  })

  test('a Recurring Job moved and sent whose first visit was never named (its follow-up lost, on an earlier page): asked once this page load, for its card; one named already, never', async () => {
    const moved = series(NOW - 40 * 86_400_000, {
      state: 'sent',
      sentAt: NOW - 60_000,
      result: { id: 'rec-1' },
      applied: { clientId: C('c-jane'), evidence: ['name', 'site'] },
    })
    const named = series(NOW - 40 * 86_400_000, {
      state: 'sent',
      sentAt: NOW - 60_000,
      result: { id: 'rec-2', firstJobId: 'job-2' as Id<'jobs'> },
      applied: { clientId: C('c-amy'), evidence: ['name', 'site'] },
    })
    const p = await phone([moved, named])
    expect(p.convex.open('series')).toHaveLength(1)
    p.convex.answerFind('series', {
      kind: 'series',
      id: 'rec-1',
      propertyId: 'p-jane',
      firstJobId: 'job-9',
    })
    await flush()
    expect(stored(p, moved)?.result).toEqual({
      id: 'rec-1',
      propertyId: 'p-jane',
      firstJobId: 'job-9',
    })
    expect(stored(p, named)?.result).toEqual(named.result)
    // Once a page load: not again, whatever wakes it.
    p.sender.kick()
    await vi.advanceTimersByTimeAsync(OUTBOX_TICK_MS)
    await flush()
    expect(p.convex.watches).toHaveLength(1)
  })

  test('sent, it is flagged “Booked on” for seven days, and kept that long', async () => {
    const item = janeTyped()
    const p = await phone([item])
    p.convex.calls[0].reject(matched())
    await flush()
    p.convex.calls[1].resolve('job-jane')
    await flush()
    expect(stored(p, item)).toMatchObject({
      state: 'sent',
      result: { id: 'job-jane' },
      applied: { clientId: 'c-jane' },
    })
    await vi.advanceTimersByTimeAsync(SENT_KEEP_MS + OUTBOX_TICK_MS)
    p.sender.kick()
    await flush()
    expect(stored(p, item)).toBeDefined()
    await vi.advanceTimersByTimeAsync(FLAG_KEEP_MS)
    p.sender.kick()
    await flush()
    expect(stored(p, item)).toBeUndefined()
  })

  test('put back by "Book as a new client instead" (2c-J J4): kept ten minutes from the mark, through the tidy the mark itself wakes, for another tab with its sheet open to read it; then let go, with nothing else to wake the sender', async () => {
    const item = janeTyped()
    const p = await phone([item])
    p.convex.calls[0].reject(matched())
    await flush()
    p.convex.calls[1].resolve('job-jane')
    await flush()
    // An hour on: well past the ten minutes a sent one is kept, its flag
    // keeping it.
    await vi.advanceTimersByTimeAsync(60 * 60_000)
    p.sender.kick()
    await flush()
    expect(stored(p, item)).toBeDefined()
    // The tap's answer, kept on the phone; its change wakes the sender.
    expect(await markPutBack(item.localId, 'u1', { putBack: true })).toBe(true)
    await p.model.refresh()
    p.sender.kick()
    await flush()
    expect(stored(p, item)?.putBack).toBe(true)
    await vi.advanceTimersByTimeAsync(SENT_KEEP_MS - 1_000)
    expect(stored(p, item)).toBeDefined()
    // Ten minutes from the mark: the sender's own wake lets it go.
    await vi.advanceTimersByTimeAsync(1_000)
    await flush()
    expect(stored(p, item)).toBeUndefined()
  })

  test('at a new site of hers where she has none at the address: the address typed, and the caller line where it fits', async () => {
    const item = janeTyped()
    const p = await phone([item])
    p.convex.calls[0].reject(
      matched([
        {
          clientId: 'c-jane',
          name: 'Jane Nguyen',
          kind: 'person',
          suburb: 'Morley',
          evidence: ['name', 'email'],
          auto: true,
        },
      ]),
    )
    await flush()
    const again = p.convex.calls[1]
    expect(again.args).toMatchObject({
      newProperty: {
        clientId: 'c-jane',
        addressLine: '12 Wattle St',
        suburb: 'Bayswater',
        state: 'WA',
        postcode: '6053',
      },
      notes: 'Caller’s number: 0499 888 777\nSide gate',
      matchCheck: { by: 'outbox', applied: { clientId: 'c-jane' } },
    })
    expect(again.stored?.typed).toEqual({
      property: JANE_TYPED,
      notes: 'Side gate',
      line: 'Caller’s number: 0499 888 777',
    })
    expect(again.stored?.display).toMatchObject({
      clientName: 'Jane Nguyen',
      addressLine: '12 Wattle St',
      suburb: 'Bayswater',
    })
    expect(notes('outbox-rewrite')).toEqual([
      { kind: 'job', to: 'new-site', moved: true, line: true, dependants: 0 },
    ])
  })

  test('the client list on the phone: her card from it, her own number, email and client number, and the card of one made on it with it', async () => {
    const item = janeTyped()
    const child = { ...dependantOf(item), checks: NONE }
    const p = await phone([item, child])
    p.qc.setQueryData(rq.directory(B1).queryKey, {
      clients: [
        {
          _id: C('c-jane'),
          _creationTime: 1,
          name: 'Jane Nguyen',
          kind: 'person',
          phone: '0400 111 222',
          email: 'jane@example.com',
          clientNumber: 7,
          createdAt: 1,
        },
      ],
      sites: [
        {
          _id: P('p-jane'),
          clientId: C('c-jane'),
          addressLine: '12 Wattle St',
          suburb: 'Bayswater',
          postcode: '6053',
          createdAt: 1,
        },
      ],
      capped: false,
    })
    p.convex.calls[0].reject(matched())
    await flush()
    const mine = {
      clientName: 'Jane Nguyen',
      clientPhone: '0400 111 222',
      clientEmail: 'jane@example.com',
      clientNumber: 7,
      addressLine: '12 Wattle St',
    }
    expect(p.convex.calls[1].stored?.display).toMatchObject(mine)
    expect(stored(p, child)?.display).toMatchObject(mine)
  })

  test('no client list on the phone: the mobile and email typed stay on her card where the server found her by them', async () => {
    const item = janeTyped({
      booking: bookingFor({
        property: {
          newClient: { ...JANE_TYPED.newClient, email: 'jane@example.com' },
        },
      }),
    })
    const p = await phone([item])
    p.convex.calls[0].reject(
      matched([
        {
          clientId: 'c-jane',
          name: 'Jane Nguyen',
          kind: 'person',
          propertyId: 'p-jane',
          evidence: ['name', 'mobile', 'email', 'site'],
          auto: true,
        },
      ]),
    )
    await flush()
    expect(p.convex.calls[1].stored?.display).toMatchObject({
      clientName: 'Jane Nguyen',
      clientPhone: '0499 888 777',
      clientEmail: 'jane@example.com',
    })
  })

  test('a caller line that won’t fit in the notes is left out, and nothing says it went in', async () => {
    const full = 'x'.repeat(990)
    const item = janeTyped({
      booking: bookingFor({ property: JANE_TYPED, notes: full }),
    })
    const p = await phone([item])
    p.convex.calls[0].reject(
      matched([
        {
          clientId: 'c-jane',
          name: 'Jane Nguyen',
          propertyId: 'p-jane',
          evidence: ['name', 'site'],
          auto: true,
        },
      ]),
    )
    await flush()
    expect(p.convex.calls[1].args.notes).toBe(full)
    expect(p.convex.calls[1].stored?.typed).toEqual({
      property: JANE_TYPED,
      notes: full,
    })
  })

  test('a business moved onto: who rang is the new site’s contact, not a line in the notes', async () => {
    const item = janeTyped()
    const p = await phone([item])
    p.convex.calls[0].reject(
      matched([
        {
          clientId: 'c-ray',
          name: 'Jane Nguyen',
          kind: 'business',
          evidence: ['name', 'email'],
          auto: true,
        },
      ]),
    )
    await flush()
    const again = p.convex.calls[1]
    expect(again.args).toMatchObject({
      newProperty: { clientId: 'c-ray', siteContactPhone: '0499 888 777' },
      notes: 'Side gate',
    })
    expect(again.stored?.typed).not.toHaveProperty('line')
  })

  test('typed as a new site of hers (New site for): booked at her own site there, with no move, no line and no flag', async () => {
    const item = waiting({
      booking: bookingFor({
        property: {
          newProperty: {
            clientId: C('c-jane'),
            addressLine: '12 Wattle St',
            suburb: 'Bayswater',
            state: 'WA',
            postcode: '6053',
          },
        },
        notes: 'Side gate',
      }),
      checks: NONE,
    })
    const p = await phone([item])
    p.convex.calls[0].reject(
      matched([
        {
          clientId: 'c-jane',
          name: 'Jane Nguyen',
          propertyId: 'p-jane',
          evidence: ['site'],
          auto: true,
        },
      ]),
    )
    await flush()
    const again = p.convex.calls[1]
    expect(again.args).toMatchObject({
      propertyId: 'p-jane',
      notes: 'Side gate',
    })
    // At a site that exists nothing is matched: no `matchCheck` at all.
    expect(again.args).not.toHaveProperty('matchCheck')
    expect(again.stored).not.toHaveProperty('applied')
    expect(again.stored).not.toHaveProperty('typed')
    expect(again.stored?.display).toEqual(item.display)
    again.resolve('job-1')
    await flush()
    expect(stored(p, item)).toMatchObject({ state: 'sent' })
    expect(notes('outbox-rewrite')).toEqual([
      { kind: 'job', to: 'site', moved: false, line: false, dependants: 0 },
    ])
  })

  test('a New site for refused for another client’s site, or with no site named: a look', async () => {
    const newSite = () =>
      waiting({
        booking: bookingFor({
          property: {
            newProperty: {
              clientId: C('c-jane'),
              addressLine: '12 Wattle St',
              suburb: 'Bayswater',
              state: 'WA',
              postcode: '6053',
            },
          },
        }),
        checks: NONE,
      })
    for (const candidate of [
      { clientId: 'c-other', name: 'Ann Bell', propertyId: 'p-ann' },
      { clientId: 'c-jane', name: 'Jane Nguyen' } as Record<string, string>,
    ]) {
      const item = newSite()
      const p = await phone([item])
      p.convex.calls[0].reject(
        matched([{ ...candidate, evidence: ['site'], auto: true }]),
      )
      await flush()
      expect(stored(p, item)).toMatchObject({ state: 'needsLook' })
      expect(p.convex.calls).toHaveLength(1)
      for (const stop of stops.splice(0)) stop()
    }
  })

  test.each([
    [
      'no candidate under the rule',
      [{ clientId: 'c-jane', name: 'Jane Nguyen', evidence: [], auto: false }],
      undefined,
    ],
    [
      'two',
      [
        { clientId: 'c-jane', name: 'Jane Nguyen', evidence: [], auto: true },
        { clientId: 'c-jan', name: 'Jane Nguyen', evidence: [], auto: true },
      ],
      undefined,
    ],
    [
      'one named and more counted',
      [{ clientId: 'c-jane', name: 'Jane Nguyen', evidence: [], auto: true }],
      ['c-more'],
    ],
  ])(
    'refused for %s: it needs a look, unmoved',
    async (_what, candidates, more) => {
      const item = janeTyped()
      const p = await phone([item])
      p.convex.calls[0].reject(matched(candidates, more))
      await flush()
      expect(stored(p, item)).toMatchObject({
        state: 'needsLook',
        booking: item.booking,
        problem: { code: 'MATCHED_CLIENT' },
      })
      expect(stored(p, item)).not.toHaveProperty('applied')
      expect(p.convex.calls).toHaveLength(1)
      expect(notes('outbox-rewrite')).toEqual([])
    },
  )

  test('a client the person booked past is never moved onto, whatever the server says', async () => {
    const item = janeTyped({
      checks: { ...NONE, dismissed: [C('c-jane')] },
    })
    const p = await phone([item])
    p.convex.calls[0].reject(matched())
    await flush()
    expect(stored(p, item)).toMatchObject({ state: 'needsLook' })
    expect(stored(p, item)).not.toHaveProperty('applied')
    expect(p.convex.calls).toHaveLength(1)
  })

  test('Book as a new client after a move, then an Edit, then the rule again for her: a look, never moved back', async () => {
    const item = janeTyped()
    const p = await phone([item])
    p.convex.calls[0].reject(matched())
    await flush()
    // A second phone made her site meanwhile: refused again, now moved.
    p.convex.calls[1].reject(matched())
    await flush()
    const held = stored(p, item)!
    expect(held.state).toBe('needsLook')
    await p.model.change(
      'book-as-new',
      item.localId,
      bookAsNewChange(held.problem!.refusal!, Date.now()),
    )
    expect(stored(p, item)).toMatchObject({
      state: 'waiting',
      booking: { property: JANE_TYPED, notes: 'Side gate' },
      checks: { dismissed: [C('c-jane')] },
    })
    expect(stored(p, item)).not.toHaveProperty('applied')
    expect(stored(p, item)).not.toHaveProperty('typed')
    await flush()
    // Sent as a new client, past her; refused for her once more (it can't
    // be, but the phone holds to it): a look.
    const third = p.convex.calls[2]
    expect(third.args).toMatchObject({
      newClient: { clientName: 'Jane Nguyen' },
      matchCheck: { by: 'outbox', dismissed: ['c-jane'] },
    })
    expect(third.args.matchCheck).not.toHaveProperty('applied')
    third.reject(matched())
    await flush()
    expect(stored(p, item)).toMatchObject({ state: 'needsLook' })
    // An Edit of it, with a press that found nobody: she stays booked past.
    await p.model.change(
      'begin-edit',
      item.localId,
      beginEditChange('tab-a', Date.now()),
    )
    await p.model.change(
      'replace',
      item.localId,
      replaceChange(
        'tab-a',
        {
          booking: stored(p, item)!.booking,
          display: stored(p, item)!.display,
          checks: NONE,
        },
        Date.now(),
      ),
    )
    await flush()
    const fourth = p.convex.calls[3]
    expect(fourth.args.matchCheck).toEqual({
      by: 'outbox',
      dismissed: ['c-jane'],
    })
    fourth.reject(matched())
    await flush()
    expect(stored(p, item)).toMatchObject({ state: 'needsLook' })
    expect(stored(p, item)).not.toHaveProperty('applied')
    expect(notes('outbox-rewrite')).toHaveLength(1)
  })

  test.each([
    [
      'its session ended on the server',
      async () => {
        await markSessionEnded('u1')
      },
    ],
    [
      'an Edit’s close, left from a lease run out, landing late',
      async (p: Phone, item: OutboxItem) => {
        await p.model.change(
          'end-edit',
          item.localId,
          endEditChange('tab-b', Date.now()),
        )
      },
    ],
  ])(
    'changed while the send was out (%s): a look for the refusal, not a move',
    async (_what, meanwhile) => {
      const item = janeTyped({
        // An Edit in another tab, its lease run out before the send.
        editing: { tab: 'tab-b', until: NOW - 1_000 },
      })
      const p = await phone([item])
      expect(p.convex.calls).toHaveLength(1)
      await vi.advanceTimersByTimeAsync(1_000)
      await meanwhile(p, stored(p, item)!)
      await flush()
      p.convex.calls[0].reject(matched())
      await flush()
      expect(stored(p, item)).toMatchObject({
        state: 'needsLook',
        booking: item.booking,
        problem: { code: 'MATCHED_CLIENT', refusal: matched().data },
      })
      expect(stored(p, item)).not.toHaveProperty('applied')
      expect(p.convex.calls).toHaveLength(1)
      expect(notes('outbox-rewrite')).toEqual([])
    },
  )

  test('a Recurring Job moved the same way: its first visit on her site', async () => {
    const item = janeTyped({
      kind: 'series',
      booking: bookingFor({
        property: JANE_TYPED,
        repeat: { count: 3, unit: 'month' },
      }),
    })
    const p = await phone([item])
    expect(p.convex.calls[0].fn).toBe('recurrences:create')
    p.convex.calls[0].reject(matched())
    await flush()
    const again = p.convex.calls[1]
    expect(again.fn).toBe('recurrences:create')
    expect(again.args).toMatchObject({
      propertyId: 'p-jane',
      clientRequestId: item.requestId,
      matchCheck: { by: 'outbox', applied: { clientId: 'c-jane' } },
    })
    expect(notes('outbox-rewrite')).toEqual([
      { kind: 'series', to: 'site', moved: true, line: false, dependants: 0 },
    ])
  })

  test('one made on a moved booking: at its job’s site, going as that move with nothing dismissed, and flagged with it once sent', async () => {
    const parent = janeTyped({
      state: 'sent',
      sentAt: NOW - 1_000,
      result: { id: 'job-jane' },
      sentKinds: ['job'],
      booking: bookingFor({ property: { propertyId: P('p-jane') } }),
      applied: { clientId: C('c-jane'), evidence: ['name', 'mobile', 'site'] },
      typed: { property: JANE_TYPED, notes: '' },
    })
    const child = { ...dependantOf(parent), checks: NONE }
    const p = await phone([parent, child])
    // Moved onto a site that exists, it made none: where its job is.
    p.convex.answerFind('site', null)
    await flush()
    p.convex.answerFind('job', {
      kind: 'job',
      id: 'job-jane',
      propertyId: 'p-jane',
    })
    await flush()
    expect(p.convex.calls).toHaveLength(1)
    expect(p.convex.calls[0].args).toMatchObject({
      propertyId: 'p-jane',
      matchCheck: {
        by: 'outbox',
        dismissed: [],
        applied: { clientId: 'c-jane', evidence: ['name', 'mobile', 'site'] },
      },
    })
    expect(notes('outbox-site')).toEqual([{ made: false, via: 'job' }])
    p.convex.calls[0].resolve('job-child')
    await flush()
    // Never written on it: worked out from the one it was made on.
    expect(stored(p, child)).not.toHaveProperty('applied')
    expect(stored(p, child)).not.toHaveProperty('typed')
    await vi.advanceTimersByTimeAsync(SENT_KEEP_MS + OUTBOX_TICK_MS)
    p.sender.kick()
    await flush()
    expect(stored(p, parent)).toBeDefined()
    expect(stored(p, child)).toBeDefined()
  })

  test('one made on a moved booking whose caller line is still first in its notes: the line goes first in its own call’s notes too, where it fits, and is never kept on it', async () => {
    const line = 'Caller’s number: 0499 888 777'
    const movedWith = (first: string) =>
      janeTyped({
        state: 'sent',
        sentAt: NOW - 1_000,
        result: { id: 'job-jane' },
        sentKinds: ['job'],
        booking: bookingFor({
          property: { propertyId: P('p-jane') },
          notes: first,
        }),
        applied: { clientId: C('c-jane'), evidence: ['name', 'site'] },
        typed: { property: JANE_TYPED, notes: 'Side gate', line },
      })
    const sentFor = async (parent: OutboxItem, its: string | undefined) => {
      const made = dependantOf(parent)
      const child = {
        ...made,
        booking: { ...made.booking, notes: its },
        checks: NONE,
      }
      const p = await phone([parent, child])
      p.convex.answerFind('site', null)
      await flush()
      p.convex.answerFind('job', {
        kind: 'job',
        id: 'job-jane',
        propertyId: 'p-jane',
      })
      await flush()
      const call = p.convex.calls[0]
      expect(stored(p, child)?.booking.notes).toBe(its)
      for (const stop of stops.splice(0)) stop()
      return call.args.notes
    }
    expect(await sentFor(movedWith(`${line}\nSide gate`), 'Back door')).toBe(
      `${line}\nBack door`,
    )
    expect(await sentFor(movedWith(`${line}\nSide gate`), undefined)).toBe(line)
    // Too long to take it: its own notes, as they are.
    const full = 'x'.repeat(990)
    expect(await sentFor(movedWith(`${line}\nSide gate`), full)).toBe(full)
    // Taken out of the first's notes by an Edit before it went: the
    // person's choice, so not put in this one's either.
    expect(await sentFor(movedWith('Side gate'), 'Back door')).toBe('Back door')
  })

  test('one made on a booking not moved goes with no match check, as before', async () => {
    const parent = newClientBooking({
      state: 'sent',
      sentAt: NOW - 1_000,
      result: { id: 'job-1' },
    })
    const child = { ...dependantOf(parent), checks: NONE }
    const p = await phone([parent, child])
    p.convex.answerFind('site', {
      kind: 'site',
      id: 'p-new',
      propertyId: 'p-new',
    })
    await flush()
    expect(p.convex.calls[0].args).not.toHaveProperty('matchCheck')
  })
  test('the move’s builder not loaded within FIND_WAIT_MS (a stalled fetch on a poor line): it needs a look, and the bookings after it still go', async () => {
    vi.doMock('./bookOn', () => new Promise(() => {}))
    try {
      const item = janeTyped()
      const other = waiting()
      const p = await phone([item, other])
      p.convex.calls[0].reject(matched())
      await flush()
      expect(stored(p, item)?.state).toBe('sending')
      expect(p.convex.calls).toHaveLength(1)
      await vi.advanceTimersByTimeAsync(FIND_WAIT_MS)
      await flush()
      expect(stored(p, item)).toMatchObject({
        state: 'needsLook',
        problem: { code: 'MATCHED_CLIENT' },
        booking: item.booking,
      })
      expect(stored(p, item)).not.toHaveProperty('applied')
      expect(p.convex.calls).toHaveLength(2)
      expect(p.convex.calls[1].args.clientRequestId).toBe(other.requestId)
    } finally {
      vi.doUnmock('./bookOn')
    }
  })
})

describe('the gates', () => {
  const held = async (
    set: (p: Phone) => void | Promise<unknown>,
    item = waiting(),
  ) => {
    const p = await phone()
    await set(p)
    p.backend.items.set(item.localId, structuredClone(item))
    p.broadcast.fromAnotherTab()
    await flush()
    await vi.advanceTimersByTimeAsync(OUTBOX_TICK_MS)
    return { p, item }
  }

  test('G0: a booking a sign-out discarded never goes', async () => {
    const { p } = await held(() => writeSignOutTombstone('u1'))
    expect(p.convex.calls).toEqual([])
  })

  test('G1: only while its person is signed in on this page', async () => {
    const { p } = await held(() => {
      who.id = null
    })
    expect(p.convex.calls).toEqual([])
  })

  test('G2: never while the socket has someone else’s token; no token yet is no one else’s', async () => {
    const { p } = await held((q) => {
      q.keeper.socket = 'u2'
    })
    expect(p.convex.calls).toEqual([])
    p.keeper.socket = null
    p.keeper.notify()
    await flush()
    expect(p.convex.calls).toHaveLength(1)
  })

  test('G3: only in its own business; one for another waits until the person is back in it', async () => {
    const { p } = await held((q) => {
      q.keeper.entered = { ...BUSINESS, _id: B2 }
    })
    expect(p.convex.calls).toEqual([])
    p.keeper.entered = BUSINESS
    p.keeper.notify()
    await flush()
    expect(p.convex.calls).toHaveLength(1)
  })

  test('G4: only on a live line, which the 30 s tick finds came up quietly', async () => {
    const { p } = await held((q) => {
      q.keeper.live = false
    })
    expect(p.convex.calls).toEqual([])
    // Nothing says when a connected line goes quiet, or comes back.
    p.keeper.live = true
    await vi.advanceTimersByTimeAsync(OUTBOX_TICK_MS)
    expect(p.convex.calls).toHaveLength(1)
  })

  test.each([
    ['access:me not live', (p: Phone) => p.keeper.liveKeys.clear()],
    [
      'working in someone else’s account',
      (p: Phone) =>
        pushAccess(p, {
          ...own,
          actingAs: { membershipId: 'm-u2' as Id<'memberships'>, name: 'Jo' },
        }),
    ],
    [
      'a switch that ended for another reason than time (S7)',
      (p: Phone) => pushAccess(p, { ...own, degraded: 'SWITCH_REVOKED' }),
    ],
    [
      'the owner’s account view',
      (p: Phone) => pushAccess(p, { ...own, view: { mode: 'account' } }),
    ],
  ])('G5: never with %s', async (_what, set) => {
    const { p } = await held(set)
    expect(p.convex.calls).toEqual([])
  })

  test('G6: never while an account switch is starting in this tab', async () => {
    let finish: () => void = () => {}
    let start: Promise<void> | null = null
    const { p } = await held(() => {
      start = duringSwitchStart(
        () =>
          new Promise<void>((resolve) => {
            finish = resolve
          }),
        null,
      )
    })
    expect(p.convex.calls).toEqual([])
    finish()
    await start
    await flush()
    expect(p.convex.calls).toHaveLength(1)
  })

  test('G7: a newer build’s booking is never sent', async () => {
    const { p } = await held(() => {}, waiting({ v: 2 }))
    expect(p.convex.calls).toEqual([])
  })

  test.each([
    ['backing off', { retryAt: NOW + 60_000 }],
    ['held', { holdUntil: NOW + 60_000 }],
    [
      'being edited in another tab',
      { editing: { tab: 'tab-b', until: NOW + 600_000 } },
    ],
  ])('G8: never while %s', async (_what, extra) => {
    // The other tab is still open: it holds its own lock.
    const { p } = await held(
      (made) => takeLock(made.locks.forTab('tab-b'), tabLock('tab-b')),
      waiting(extra),
    )
    expect(p.convex.calls).toEqual([])
  })

  test('G8: an Edit left open by a page that has gone holds nothing: it goes now, not once its lease runs out', async () => {
    const { p, item } = await held(
      () => {},
      waiting({ editing: { tab: 'tab-gone', until: NOW + 600_000 } }),
    )
    expect(p.convex.calls).toHaveLength(1)
    expect(p.convex.calls[0].args.clientRequestId).toBe(item.requestId)
    expect(p.convex.calls[0].stored?.editing).toBeNull()
  })

  test('G8: one made on a booking not sent yet waits for it', async () => {
    const parent = waiting({ state: 'needsLook', problem: { code: 'X' } })
    const child = dependantOf(parent)
    const p = await phone([parent, child])
    await vi.advanceTimersByTimeAsync(OUTBOX_TICK_MS)
    expect(p.convex.calls).toEqual([])
  })

  test('G8: behind one waiting or being sent, it says what holds that one; held behind one needing a look', async () => {
    const parent = newClientBooking()
    const child = dependantOf(parent, NOW - 30_000)
    const p = await phone()
    p.keeper.live = false
    for (const item of [parent, child]) {
      p.backend.items.set(item.localId, structuredClone(item))
    }
    p.broadcast.fromAnotherTab()
    await flush()
    // Whatever holds the first holds this one: here, the line.
    expect(p.sender.heldReason(parent.localId)).toBe('line')
    expect(p.sender.heldReason(child.localId)).toBe('line')

    // The first being sent: this one waits behind it, and goes in a moment.
    p.keeper.live = true
    p.keeper.notify()
    await flush()
    expect(p.convex.calls).toHaveLength(1)
    expect(stored(p, parent)?.state).toBe('sending')
    expect(p.sender.heldReason(child.localId)).toBeNull()
    await vi.advanceTimersByTimeAsync(OUTBOX_TICK_MS)
    expect(p.convex.calls).toHaveLength(1)

    // Refused: it needs a look, and this one is held behind it.
    p.convex.calls[0].reject(new ConvexError('INVALID_ASSIGNEE'))
    await flush()
    expect(stored(p, parent)?.state).toBe('needsLook')
    expect(p.sender.heldReason(child.localId)).toBe('parent')
    expect(stored(p, child)?.state).toBe('waiting')
    await vi.advanceTimersByTimeAsync(OUTBOX_TICK_MS)
    expect(p.convex.calls).toHaveLength(1)
    expect(p.convex.watches).toEqual([])
    // Counted with those needing a look, never as going once there’s signal.
    expect(p.sender.notice()).toMatchObject({ count: 0, needsLook: 2 })
  })

  test('G8: behind one sent and never answered, it goes after that one, never “in a moment”: that one may take a while to settle', async () => {
    // Its call went with a page since closed: no call out for it here or in
    // another tab, and too new to settle yet. Its own sheet says it may
    // already be booked.
    const parent = unanswered(1_000, ['job'], {
      booking: newClientBooking().booking,
    })
    const child = dependantOf(parent)
    const p = await phone([parent, child])
    expect(p.sender.sendingHere(parent.localId)).toBe(false)
    expect(p.sender.sendingElsewhere(parent.localId)).toBe(false)
    expect(p.sender.heldReason(parent.localId)).toBeNull()
    expect(p.sender.heldReason(child.localId)).toBe('parent')
    expect(p.convex.calls).toEqual([])
  })

  test('the site it goes to is written on the first too: a client’s sheet, the kept one with no signal included, lists it there, never where the first’s job is now (2c-I)', async () => {
    const parent = newClientBooking()
    const child = dependantOf(parent, NOW - 30_000)
    const p = await phone([parent, child])
    p.convex.calls[0].resolve('job-1')
    await flush()
    // Heard as it went: a one-off has no site of its own on the phone.
    expect(stored(p, parent)?.result).toEqual({ id: 'job-1' })
    p.convex.answerFind('site', {
      kind: 'site',
      id: 'p-new',
      propertyId: 'p-new',
    })
    await flush()
    expect(stored(p, parent)?.result).toEqual({
      id: 'job-1',
      propertyId: 'p-new',
    })
    // Refused, it stays on the phone, needing a look.
    p.convex.calls[1].reject(new ConvexError('INVALID_ASSIGNEE'))
    await flush()
    const still = stored(p, child) as OutboxItem
    expect(still.state).toBe('needsLook')
    const parentOf = (localId: string) => p.backend.items.get(localId)
    // Priya's kept sheet, which has no `madeAt`: listed.
    expect(
      bookedForClient(still, {
        clientId: 'c-priya',
        propertyIds: new Set(['p-new']),
        parentOf,
      }),
    ).toBe(true)
    // The first moved by the office to Jane's site since: her jobs say it
    // is there, but this one goes to Priya's, and is listed on hers alone.
    expect(
      bookedForClient(still, {
        clientId: 'c-jane',
        propertyIds: new Set(['p-jane']),
        parentOf,
        madeAt: new Map([[parent.requestId, 'p-jane']]),
      }),
    ).toBe(false)
  })

  test('once that one is sent, the site it made is asked for by its id, and it goes there', async () => {
    const parent = newClientBooking()
    const child = dependantOf(parent, NOW - 30_000)
    const p = await phone([parent, child])
    expect(p.convex.calls).toHaveLength(1)
    p.convex.calls[0].resolve('job-1')
    await flush()
    // Asked as the next one goes, before it does: the site the first made,
    // under the first one's own request id.
    expect(p.convex.calls).toHaveLength(1)
    const [ask] = p.convex.open('site')
    expect(ask.args).toEqual({
      businessId: B1,
      clientRequestId: parent.requestId,
      kind: 'site',
    })
    p.convex.answerFind('site', {
      kind: 'site',
      id: 'p-new',
      propertyId: 'p-new',
    })
    await flush()
    expect(p.convex.calls).toHaveLength(2)
    expect(p.convex.calls[1].args).toMatchObject({
      propertyId: 'p-new',
      clientRequestId: child.requestId,
    })
    expect(p.convex.calls[1].args).not.toHaveProperty('local')
    expect(p.convex.calls[1].stored?.booking.property).toEqual({
      local: parent.localId,
    })
    // Never the booking's own: where it is now may not be the site it made.
    expect(p.convex.watches.filter((w) => w.args.kind === 'job')).toEqual([])
    expect(notes('outbox-site')).toEqual([{ made: true, via: 'stamp' }])
  })

  test('no site under its id (sent to a backend from before): where the first booking is now', async () => {
    const parent = newClientBooking({
      state: 'sent',
      sentAt: NOW - 1_000,
      result: { id: 'job-1' },
      sentKinds: ['job'],
    })
    const child = dependantOf(parent)
    const p = await phone()
    for (const item of [parent, child]) {
      p.backend.items.set(item.localId, structuredClone(item))
    }
    p.broadcast.fromAnotherTab()
    await flush()
    p.convex.answerFind('site', null)
    await flush()
    expect(p.convex.open('job')).toHaveLength(1)
    p.convex.answerFind('job', { kind: 'job', id: 'job-1', propertyId: 'p7' })
    await flush()
    expect(p.convex.calls).toHaveLength(1)
    expect(p.convex.calls[0].args).toMatchObject({ propertyId: 'p7' })
    expect(notes('outbox-site')).toEqual([{ made: false, via: 'job' }])
  })

  test('what the first made wiped for good since, or the first gone from the phone: it needs a look (NOT_FOUND)', async () => {
    const parent = newClientBooking({
      state: 'sent',
      sentAt: NOW - 5 * 60_000,
      result: { id: 'job-1' },
    })
    const child = dependantOf(parent)
    const p = await phone()
    for (const item of [parent, child]) {
      p.backend.items.set(item.localId, structuredClone(item))
    }
    p.broadcast.fromAnotherTab()
    await flush()
    // Made, and only its id left.
    p.convex.answerFind('site', { kind: 'site', id: 'p-new' })
    await flush()
    expect(p.convex.calls).toEqual([])
    expect(stored(p, child)).toMatchObject({
      state: 'needsLook',
      problem: { code: 'NOT_FOUND' },
    })

    const lost = newClientBooking({ state: 'sent', result: { id: 'job-2' } })
    const orphan = dependantOf(lost)
    const q = await phone([orphan])
    expect(q.convex.calls).toEqual([])
    expect(q.convex.watches).toEqual([])
    expect(stored(q, orphan)?.problem).toEqual({ code: 'NOT_FOUND' })
  })

  test('its answer came in with the line down: the site is asked for once there is signal, and never given up on for that (D-I3)', async () => {
    const parent = newClientBooking()
    const child = dependantOf(parent, NOW - 30_000)
    const p = await phone([parent, child])
    p.keeper.live = false
    p.convex.calls[0].resolve('job-1')
    await flush()
    expect(stored(p, parent)?.state).toBe('sent')
    await vi.advanceTimersByTimeAsync(2 * OUTBOX_TICK_MS)
    expect(p.convex.watches).toEqual([])
    expect(stored(p, child)?.state).toBe('waiting')

    // Back, and the ask runs out unanswered: asked again on a later run.
    p.keeper.live = true
    p.keeper.conn++
    p.keeper.notify()
    await flush()
    expect(p.convex.open('site')).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(FIND_WAIT_MS)
    expect(p.convex.open('site')).toEqual([])
    expect(stored(p, child)?.state).toBe('waiting')
    await vi.advanceTimersByTimeAsync(OUTBOX_TICK_MS)
    expect(p.convex.open('site')).toHaveLength(1)
    p.convex.answerFind('site', {
      kind: 'site',
      id: 'p-new',
      propertyId: 'p-new',
    })
    await flush()
    expect(p.convex.calls).toHaveLength(2)
    expect(p.convex.calls[1].args).toMatchObject({ propertyId: 'p-new' })
  })

  test('behind one held for reasons of its own (its retry, a hold the server put on it, an Edit of it): said to go after that one, never in that one’s words', async () => {
    // Those are worded from the booking's own fields (its retry's time, its
    // hold), which this one doesn't have: its sheet would tell the time now
    // as the retry's, or a pause as a sign-in check.
    const parent = newClientBooking({ retryAt: NOW + 5 * 60_000 })
    const child = dependantOf(parent, NOW - 30_000)
    const p = await phone([parent, child])
    expect(p.sender.heldReason(parent.localId)).toBe('retry')
    expect(p.sender.heldReason(child.localId)).toBe('parent')

    p.backend.items.set(parent.localId, {
      ...structuredClone(parent),
      retryAt: null,
      holdUntil: NOW + 15 * 60_000,
    })
    p.broadcast.fromAnotherTab()
    await flush()
    expect(p.sender.heldReason(parent.localId)).toBe('hold')
    expect(p.sender.heldReason(child.localId)).toBe('parent')

    p.backend.items.set(parent.localId, structuredClone(parent))
    p.model.editingHere.add(parent.localId)
    p.broadcast.fromAnotherTab()
    await flush()
    expect(p.sender.heldReason(parent.localId)).toBe('editing')
    expect(p.sender.heldReason(child.localId)).toBe('parent')
    expect(p.convex.calls).toEqual([])
  })

  test('two made on each other, by two tabs at once: each says it waits on the other, and the sheet opens (asked once, never further)', async () => {
    const first = newClientBooking()
    const second = newClientBooking({ createdAt: NOW - 30_000 })
    const p = await phone([
      {
        ...first,
        booking: bookingFor({ property: { local: second.localId } }),
        dependsOn: second.localId,
      },
      {
        ...second,
        booking: bookingFor({ property: { local: first.localId } }),
        dependsOn: first.localId,
      },
    ])
    expect(p.sender.heldReason(first.localId)).toBe('parent')
    expect(p.sender.heldReason(second.localId)).toBe('parent')
    await vi.advanceTimersByTimeAsync(OUTBOX_TICK_MS)
    expect(p.convex.calls).toEqual([])
  })

  test('its site ask refused: it waits and is asked again next run, two-step owed is said, and the refusal noted once per change of its code', async () => {
    const parent = newClientBooking({
      state: 'sent',
      sentAt: NOW - 1_000,
      result: { id: 'job-1' },
    })
    const child = dependantOf(parent)
    const p = await phone()
    for (const item of [parent, child]) {
      p.backend.items.set(item.localId, structuredClone(item))
    }
    p.broadcast.fromAnotherTab()
    await flush()
    const broken = new ConvexError('SERVER_BROKE')
    p.convex.refuseFind('site', broken)
    await flush()
    expect(stored(p, child)?.state).toBe('waiting')
    expect(p.convex.calls).toEqual([])
    expect(vi.mocked(flagIfTwoStepNeeded)).toHaveBeenCalledWith(broken)
    expect(notes('outbox-site')).toEqual([{ refused: 'SERVER_BROKE' }])

    // The same again: asked, and nothing more noted.
    await vi.advanceTimersByTimeAsync(OUTBOX_TICK_MS)
    expect(p.convex.open('site')).toHaveLength(1)
    p.convex.refuseFind('site', new ConvexError('SERVER_BROKE'))
    await flush()
    expect(notes('outbox-site')).toEqual([{ refused: 'SERVER_BROKE' }])

    // Another: noted. Then had, and it goes.
    await vi.advanceTimersByTimeAsync(OUTBOX_TICK_MS)
    p.convex.refuseFind('site', new Error('Server Error'))
    await flush()
    await vi.advanceTimersByTimeAsync(OUTBOX_TICK_MS)
    p.convex.answerFind('site', {
      kind: 'site',
      id: 'p-new',
      propertyId: 'p-new',
    })
    await flush()
    expect(p.convex.calls).toHaveLength(1)
    expect(notes('outbox-site')).toEqual([
      { refused: 'SERVER_BROKE' },
      { refused: 'none' },
      { made: true, via: 'stamp' },
    ])
  })

  test('two made on one sent: its site not had for the older this run, the younger waits for the next too, and they go in the order booked', async () => {
    const parent = newClientBooking({
      state: 'sent',
      sentAt: NOW - 1_000,
      result: { id: 'job-1' },
    })
    const older = dependantOf(parent, NOW - 50_000)
    const younger = dependantOf(parent, NOW - 40_000)
    const p = await phone()
    for (const item of [parent, older, younger]) {
      p.backend.items.set(item.localId, structuredClone(item))
    }
    p.broadcast.fromAnotherTab()
    await flush()
    expect(p.convex.open('site')).toHaveLength(1)
    // The older one's ask runs out: nothing more is asked this run, so the
    // younger can't be answered first and go first.
    await vi.advanceTimersByTimeAsync(FIND_WAIT_MS)
    await flush()
    expect(p.convex.open('site')).toEqual([])
    expect(p.convex.calls).toEqual([])

    await vi.advanceTimersByTimeAsync(OUTBOX_TICK_MS)
    p.convex.answerFind('site', {
      kind: 'site',
      id: 'p-new',
      propertyId: 'p-new',
    })
    await flush()
    expect(p.convex.calls).toHaveLength(1)
    expect(p.convex.calls[0].args).toMatchObject({
      clientRequestId: older.requestId,
      propertyId: 'p-new',
    })
    p.convex.calls[0].resolve('job-2')
    await flush()
    expect(p.convex.calls).toHaveLength(2)
    expect(p.convex.calls[1].args).toMatchObject({
      clientRequestId: younger.requestId,
      propertyId: 'p-new',
    })
  })

  test('the one it was made on sent from another tab: asked for here, and it goes', async () => {
    const parent = newClientBooking({
      state: 'sent',
      sentAt: NOW - 1_000,
      result: { id: 'job-1' },
    })
    const child = dependantOf(parent)
    const p = await phone()
    p.backend.items.set(parent.localId, structuredClone(parent))
    p.backend.items.set(child.localId, structuredClone(child))
    p.broadcast.fromAnotherTab()
    await flush()
    p.convex.answerFind('site', {
      kind: 'site',
      id: 'p-new',
      propertyId: 'p-new',
    })
    await flush()
    expect(p.convex.calls).toHaveLength(1)
    expect(p.convex.calls[0].args).toMatchObject({ propertyId: 'p-new' })
    p.convex.calls[0].resolve('job-2')
    await flush()
    expect(stored(p, child)?.state).toBe('sent')
  })

  test(`one sent ${SENT_KEEP_MS / 60_000} min ago goes from the phone, but not while another made on it is still there`, async () => {
    const parent = waiting({
      state: 'sent',
      sentAt: NOW - SENT_KEEP_MS - 1,
      result: { id: 'job-1', propertyId: 'p-new' as Id<'properties'> },
    })
    const child = waiting({
      booking: bookingFor({ property: { local: parent.localId } }),
      dependsOn: parent.localId,
      holdUntil: NOW + 10 * 60_000,
    })
    const alone = waiting({
      state: 'sent',
      sentAt: NOW - SENT_KEEP_MS - 1,
      result: { id: 'job-2' },
    })
    const p = await phone()
    // Sent in this page load, as the sweep at a page load deletes any sent.
    for (const item of [parent, child, alone]) {
      p.backend.items.set(item.localId, structuredClone(item))
    }
    p.broadcast.fromAnotherTab()
    await flush()
    await vi.advanceTimersByTimeAsync(OUTBOX_TICK_MS)
    expect(stored(p, alone)).toBeUndefined()
    expect(stored(p, parent)).toBeDefined()
    expect(stored(p, child)).toBeDefined()
  })

  test('…asked in the forget’s own transaction: one made on it, kept in another tab whose word hasn’t come yet, keeps it, and goes to the site it made (2c-I)', async () => {
    const parent = newClientBooking({
      state: 'sent',
      sentAt: NOW - SENT_KEEP_MS + 1_000,
      result: { id: 'job-1' },
    })
    const p = await phone()
    p.backend.items.set(parent.localId, structuredClone(parent))
    p.broadcast.fromAnotherTab()
    await flush()
    expect(p.model.get(parent.localId)).toBeDefined()
    // Kept in another tab on it; its message not here yet.
    const child = dependantOf(parent)
    p.backend.items.set(child.localId, structuredClone(child))
    // Its ten minutes are up.
    await vi.advanceTimersByTimeAsync(1_000)
    await flush()
    expect(stored(p, parent)).toBeDefined()
    p.convex.answerFind('site', {
      kind: 'site',
      id: 'p-new',
      propertyId: 'p-new',
    })
    await flush()
    expect(stored(p, child)?.problem).toBeNull()
    expect(p.convex.calls).toHaveLength(1)
    expect(p.convex.calls[0].args).toMatchObject({ propertyId: 'p-new' })
  })

  test('one sent ten minutes ago stays while an open New Job in any tab offers it, and goes once none does (2c-I)', async () => {
    const sent = newClientBooking({
      state: 'sent',
      sentAt: NOW - SENT_KEEP_MS - 1,
      result: { id: 'job-1' },
    })
    const locks = new FakeLockManager()
    const form = await takeLock(
      locks.forTab('tab-b'),
      offerLock(sent.localId),
      { mode: 'shared' },
    )
    const p = await phone([], { locks })
    p.backend.items.set(sent.localId, structuredClone(sent))
    p.broadcast.fromAnotherTab()
    await flush()
    await vi.advanceTimersByTimeAsync(OUTBOX_TICK_MS * 3)
    expect(stored(p, sent)).toBeDefined()
    expect(p.model.get(sent.localId)).toBeDefined()
    // The form closed: looked at again within a tick, with nothing else
    // to wake the sender.
    form?.release()
    await vi.advanceTimersByTimeAsync(OUTBOX_TICK_MS)
    expect(stored(p, sent)).toBeUndefined()
  })

  test('G9: never while two-step sign-in is asked for', async () => {
    const { p } = await held(() => {
      vi.mocked(isTwoStepNeeded).mockReturnValue(true)
    })
    expect(p.convex.calls).toEqual([])
  })

  test('an Edit open in this tab holds it even once its lease has run out (S11)', async () => {
    const item = waiting({ editing: { tab: 'x', until: NOW - 1 } })
    const p = await phone()
    p.model.editingHere.add(item.localId)
    p.backend.items.set(item.localId, structuredClone(item))
    p.broadcast.fromAnotherTab()
    await vi.advanceTimersByTimeAsync(OUTBOX_TICK_MS * 3)
    expect(p.convex.calls).toEqual([])
    p.model.editingHere.delete(item.localId)
    p.sender.kick()
    await flush()
    expect(p.convex.calls).toHaveLength(1)
  })
})

describe('removed and invited back (the same membership again)', () => {
  test('a booking saved before the last removal goes, as the removal would have taken it; one saved since is sent', async () => {
    const removedAt = NOW - 10 * 60_000
    const before = itemFor('u1', {}, removedAt - EARLIER_STINT_MARGIN_MS - 1)
    const since = itemFor('u1', {}, removedAt + 60_000)
    const p = await phone([before, since], {
      access: { ...own, lastRemovedAt: removedAt },
    })
    expect(stored(p, before)).toBeUndefined()
    expect(notes('outbox-wipe')).toContainEqual(
      expect.objectContaining({ why: 'earlier-stint', n: 1 }),
    )
    expect(p.convex.calls.map((c) => c.args.clientRequestId)).toEqual([
      since.requestId,
    ])
  })

  test('a booking saved just before it, within a slow clock’s margin, is kept rather than lost', async () => {
    const removedAt = NOW - 10 * 60_000
    const close = itemFor('u1', {}, removedAt - EARLIER_STINT_MARGIN_MS + 1)
    const p = await phone([close], {
      access: { ...own, lastRemovedAt: removedAt },
    })
    expect(p.convex.calls).toHaveLength(1)
  })

  test('one from before in any state goes too, though nothing of that stint is waiting: never sent once the person sends it on', async () => {
    const removedAt = NOW - 10 * 60_000
    const before = removedAt - EARLIER_STINT_MARGIN_MS - 1
    const looked = itemFor(
      'u1',
      { state: 'needsLook', problem: { code: 'INVALID_PHONE' } },
      before,
    )
    const held = itemFor('u1', { holdUntil: NOW + 60_000 }, before)
    const stale = itemFor(
      'u1',
      { state: 'needsLook', problem: { code: 'STALE' } },
      before,
    )
    const p = await phone([looked, held, stale], {
      access: { ...own, lastRemovedAt: removedAt },
    })
    expect(p.backend.items.size).toBe(0)
    expect(p.model.all()).toEqual([])
    expect(p.convex.calls).toEqual([])
  })

  test('an answer naming another membership is someone else’s: held, never forgotten', async () => {
    // A person has one membership in a business, which a rejoin makes
    // active again: it is never another one of theirs.
    const item = waiting()
    const p = await phone([item], {
      access: { ...own, membershipId: 'm-u2' as Id<'memberships'> },
    })
    await vi.advanceTimersByTimeAsync(OUTBOX_TICK_MS)
    expect(stored(p, item)?.state).toBe('waiting')
    expect(p.convex.calls).toEqual([])
    expect(notes('outbox-wipe')).toEqual([])
  })

  test('only while the socket is the booking’s person: an answer for no one or someone else proves nothing', async () => {
    const removedAt = NOW - 10 * 60_000
    const before = itemFor('u1', {}, removedAt - EARLIER_STINT_MARGIN_MS - 1)
    const p = await phone()
    p.keeper.socket = null
    p.qc.setQueryData(accessKey(), { ...own, lastRemovedAt: removedAt })
    p.backend.items.set(before.localId, structuredClone(before))
    p.broadcast.fromAnotherTab()
    await vi.advanceTimersByTimeAsync(OUTBOX_TICK_MS)
    expect(stored(p, before)).toBeDefined()
    expect(p.convex.calls).toEqual([])
  })

  test('a backend from before the field tells nothing apart: nothing goes for it', async () => {
    const { lastRemovedAt: _absent, ...older } = own
    const item = waiting()
    const p = await phone([item], { access: older })
    expect(stored(p, item)).toBeDefined()
    expect(p.convex.calls).toHaveLength(1)
  })
})

describe('purges', () => {
  const M1_B2 = 'm-u1-b2' as Id<'memberships'>

  /** u1's bookings in B1 and B2, the line down so none goes meanwhile. */
  async function inTwo() {
    const inB1 = waiting()
    const inB2 = waiting({ businessId: B2, membershipId: M1_B2 })
    const p = await phone()
    p.keeper.live = false
    p.backend.items.set(inB1.localId, structuredClone(inB1))
    p.backend.items.set(inB2.localId, structuredClone(inB2))
    p.broadcast.fromAnotherTab()
    await flush()
    return { p, inB1, inB2 }
  }

  function listLive(p: Phone, listed: Array<Record<string, unknown>>) {
    p.qc.setQueryData(LIST_KEY, listed)
    p.keeper.liveKeys.add(hashKey(LIST_KEY))
    p.keeper.notify()
  }

  test('the person’s business list, live, no longer listing a business: its bookings go (F9)', async () => {
    const { p, inB1, inB2 } = await inTwo()
    // Theirs for certain: it lists the membership their B2 booking has.
    listLive(p, [{ businessId: B2, membershipId: M1_B2 }])
    await flush()
    expect(stored(p, inB1)).toBeUndefined()
    expect(stored(p, inB2)).toBeDefined()
    expect(notes('outbox-wipe')).toEqual([
      expect.objectContaining({ why: 'not-listed', n: 1 }),
    ])
  })

  test('a list that shows nothing of theirs forgets nothing: it may be someone else’s', async () => {
    const mine = waiting()
    const p = await phone()
    p.keeper.live = false
    p.backend.items.set(mine.localId, structuredClone(mine))
    p.broadcast.fromAnotherTab()
    await flush()
    listLive(p, [{ businessId: B2, membershipId: 'm-u2-b2' }])
    await vi.advanceTimersByTimeAsync(OUTBOX_TICK_MS)
    expect(stored(p, mine)).toBeDefined()
  })

  test('a list of no business forgets nothing, whosever it is: a hand-over can show the last person’s empty list on the socket that carries the next one’s token (D-I2)', async () => {
    const { p, inB1, inB2 } = await inTwo()
    listLive(p, [])
    await vi.advanceTimersByTimeAsync(OUTBOX_TICK_MS)
    expect(stored(p, inB1)).toBeDefined()
    expect(stored(p, inB2)).toBeDefined()
    expect(notes('outbox-wipe')).toEqual([])
  })

  test('a list whose rows name them forgets a business it doesn’t list, though it shares no membership with their bookings (D-I2)', async () => {
    // Taken off their last business, then joined another: the list shows
    // only the new one, under a membership none of their bookings has.
    const mine = waiting()
    const p = await phone()
    p.keeper.live = false
    p.backend.items.set(mine.localId, structuredClone(mine))
    p.broadcast.fromAnotherTab()
    await flush()
    listLive(p, [{ businessId: B2, membershipId: 'm-u1-new', userId: 'u1' }])
    await flush()
    expect(stored(p, mine)).toBeUndefined()
    expect(notes('outbox-wipe')).toEqual([
      expect.objectContaining({ why: 'not-listed', n: 1 }),
    ])
  })

  test('a list naming anyone else is never theirs, whatever membership it lists (D-I2)', async () => {
    const { p, inB1, inB2 } = await inTwo()
    // The last person’s, still live on this socket a moment after a
    // hand-over: it can't take anything of u1's.
    listLive(p, [{ businessId: B2, membershipId: M1_B2, userId: 'u2' }])
    await vi.advanceTimersByTimeAsync(OUTBOX_TICK_MS)
    expect(stored(p, inB1)).toBeDefined()
    expect(stored(p, inB2)).toBeDefined()
    // Nor one some of whose rows name nobody.
    listLive(p, [
      { businessId: B2, membershipId: M1_B2, userId: 'u1' },
      { businessId: B1, membershipId: 'm-x' },
    ])
    await vi.advanceTimersByTimeAsync(OUTBOX_TICK_MS)
    expect(stored(p, inB1)).toBeDefined()
  })

  test('not when the socket is someone else’s, nor before the list is live on this connection', async () => {
    const { p, inB1 } = await inTwo()
    p.qc.setQueryData(LIST_KEY, [{ businessId: B2, membershipId: M1_B2 }])
    p.keeper.notify()
    await flush()
    expect(stored(p, inB1)).toBeDefined()
    p.keeper.socket = 'u2'
    listLive(p, [{ businessId: B2, membershipId: M1_B2 }])
    await flush()
    expect(stored(p, inB1)).toBeDefined()
  })
})

describe('whose an answer is: a sign-in handed over on this socket', () => {
  // A shared tablet: Jo signs in in another tab and this socket takes her
  // token, then Kevin (u1) signs in again in a third. The socket has his
  // token as soon as it is fetched, before the server has run anything with
  // it, so for that moment what is live on it is still Jo's.
  const JO_B1 = 'm-u2' as Id<'memberships'>

  test('access:me still hers: nothing of his forgotten or sent, until the server answers for him', async () => {
    const removedAt = NOW - 10 * 60_000
    const before = itemFor('u1', {}, removedAt - EARLIER_STINT_MARGIN_MS - 1)
    const since = waiting()
    const p = await phone()
    p.keeper.socket = 'u2'
    pushAccess(p, { ...own, membershipId: JO_B1, lastRemovedAt: removedAt })
    p.backend.items.set(before.localId, structuredClone(before))
    p.backend.items.set(since.localId, structuredClone(since))
    p.broadcast.fromAnotherTab()
    await flush()
    // His token, and no push yet.
    p.keeper.socket = 'u1'
    p.keeper.notify()
    await vi.advanceTimersByTimeAsync(OUTBOX_TICK_MS)
    expect(stored(p, before)).toBeDefined()
    expect(stored(p, since)?.state).toBe('waiting')
    expect(p.convex.calls).toEqual([])
    expect(notes('outbox-wipe')).toEqual([])
    // The server's answer for him.
    pushAccess(p, { ...own, lastRemovedAt: removedAt })
    await flush()
    expect(stored(p, before)).toBeUndefined()
    expect(p.convex.calls.map((c) => c.args.clientRequestId)).toEqual([
      since.requestId,
    ])
  })

  test('the business list still hers: nothing of his forgotten', async () => {
    const mine = waiting()
    const other = waiting({
      businessId: B2,
      membershipId: 'm-u1-b2' as Id<'memberships'>,
    })
    const p = await phone()
    p.keeper.live = false
    p.keeper.socket = 'u2'
    p.qc.setQueryData(LIST_KEY, [{ businessId: B2, membershipId: 'm-u2-b2' }])
    p.keeper.liveKeys.add(hashKey(LIST_KEY))
    p.backend.items.set(mine.localId, structuredClone(mine))
    p.backend.items.set(other.localId, structuredClone(other))
    p.broadcast.fromAnotherTab()
    await flush()
    p.keeper.socket = 'u1'
    p.keeper.notify()
    await vi.advanceTimersByTimeAsync(OUTBOX_TICK_MS)
    expect(stored(p, mine)).toBeDefined()
    expect(stored(p, other)).toBeDefined()
    expect(notes('outbox-wipe')).toEqual([])
  })
})

describe('answers', () => {
  async function answeredWith(error: unknown, item = waiting(), p?: Phone) {
    const phoneNow = p ?? (await phone([item]))
    phoneNow.convex.calls.at(-1)?.reject(error)
    await flush()
    return { p: phoneNow, item }
  }

  test.each([
    ['INVALID_ASSIGNEE'],
    ['TOO_MANY_PEOPLE'],
    ['NOT_FOUND'],
    ['MISSING_PROPERTY'],
    ['INVALID_PHONE'],
    ['FIRST_VISIT_PAST'],
    ['SOMETHING_NEW'],
  ])('%s needs a look, with its code', async (code) => {
    const { p, item } = await answeredWith(new ConvexError(code))
    expect(stored(p, item)).toMatchObject({
      state: 'needsLook',
      problem: { code },
    })
  })

  test('NO_ACCESS: needs a look while access:me is live and theirs; held while it isn’t known; forgotten once they are out', async () => {
    const live = await answeredWith(new ConvexError('NO_ACCESS'))
    expect(stored(live.p, live.item)).toMatchObject({ state: 'needsLook' })

    const unknownItem = waiting()
    const unknown = await phone([unknownItem])
    unknown.keeper.liveKeys.clear()
    await answeredWith(new ConvexError('NO_ACCESS'), unknownItem, unknown)
    expect(stored(unknown, unknownItem)).toMatchObject({
      state: 'waiting',
      holdUntil: NOW + 30_000,
    })

    const goneItem = waiting()
    const gone = await phone([goneItem])
    refuseAccess(gone, 'NO_ACCESS')
    await answeredWith(new ConvexError('NO_ACCESS'), goneItem, gone)
    expect(stored(gone, goneItem)).toBeUndefined()
  })

  test.each([
    ['no token', null],
    ['someone else’s token', 'u2'],
  ])(
    'NO_ACCESS while access:me is refused NO_ACCESS, the socket having %s: held, never forgotten',
    async (_what, socket) => {
      const item = waiting()
      const p = await phone([item])
      refuseAccess(p, 'NO_ACCESS')
      p.keeper.socket = socket
      await answeredWith(new ConvexError('NO_ACCESS'), item, p)
      expect(stored(p, item)).toMatchObject({
        state: 'waiting',
        holdUntil: NOW + 30_000,
      })
      expect(notes('outbox-wipe')).toEqual([])
    },
  )

  test('Unauthenticated three in a row asks nothing more while the line isn’t live', async () => {
    const item = waiting()
    const p = await phone([item])
    for (let i = 0; i < 3; i++) {
      if (i === 2) p.keeper.live = false
      p.convex.calls.at(-1)?.reject(new ConvexError('Unauthenticated'))
      await flush()
      const hold = stored(p, item)?.holdUntil ?? Date.now()
      await vi.advanceTimersByTimeAsync(hold - Date.now())
      await flush()
    }
    expect(p.convex.calls).toHaveLength(3)
    expect(signedOutAfterAll).not.toHaveBeenCalled()
  })

  test('Unauthenticated holds 5 s, 30 s, then 2 min, and asks whether they are signed in after 3 in a row (S14)', async () => {
    const item = waiting()
    const p = await phone([item])
    const holds: Array<number | null | undefined> = []
    for (let i = 0; i < 3; i++) {
      p.convex.calls.at(-1)?.reject(new ConvexError('Unauthenticated'))
      await flush()
      const hold = stored(p, item)?.holdUntil
      holds.push(hold === null || hold === undefined ? hold : hold - Date.now())
      expect(p.convex.calls).toHaveLength(i + 1)
      await vi.advanceTimersByTimeAsync((hold ?? Date.now()) - Date.now())
      await flush()
    }
    expect(holds).toEqual([5_000, 30_000, 120_000])
    expect(signedOutAfterAll).toHaveBeenCalledTimes(1)
  })

  test('NOT_OWN_ACCOUNT holds at least 30 s and until access:me is pushed again, and is no progress: the loop ends (S7, F7)', async () => {
    const item = waiting()
    const p = await phone([item])
    p.convex.calls[0].reject(new ConvexError('NOT_OWN_ACCOUNT'))
    await flush()
    expect(stored(p, item)).toMatchObject({
      state: 'waiting',
      holdUntil: NOW + 30_000,
    })
    // 30 s on, access:me hasn't been pushed again: still held.
    await vi.advanceTimersByTimeAsync(2 * OUTBOX_TICK_MS)
    expect(p.convex.calls).toHaveLength(1)
    // Pushed again (the switch shown, then gone): it goes.
    pushAccess(p)
    await flush()
    expect(p.convex.calls).toHaveLength(2)
    // A second refusal holds longer.
    p.convex.calls[1].reject(new ConvexError('SWITCH_EXPIRED'))
    await flush()
    expect((stored(p, item)?.holdUntil ?? 0) - Date.now()).toBe(120_000)
  })

  test('OUTBOX_PAUSED holds it 15 min', async () => {
    const { p, item } = await answeredWith(new ConvexError('OUTBOX_PAUSED'))
    expect(stored(p, item)).toMatchObject({
      state: 'waiting',
      holdUntil: NOW + PAUSED_HOLD_MS,
    })
    await vi.advanceTimersByTimeAsync(PAUSED_HOLD_MS - 1_000)
    expect(p.convex.calls).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(1_000)
    await flush()
    expect(p.convex.calls).toHaveLength(2)
  })

  test('INVALID_REQUEST_ID: a new id in place, the same booking, sent again; a second needs a look (F17)', async () => {
    const item = waiting()
    const p = await phone([item])
    p.convex.calls[0].reject(new ConvexError('INVALID_REQUEST_ID'))
    await flush()
    const renewed = stored(p, item)
    expect(renewed?.localId).toBe(item.localId)
    expect(renewed?.requestId).not.toBe(item.requestId)
    expect(renewed?.requestId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    )
    expect(p.convex.calls).toHaveLength(2)
    expect(p.convex.calls[1].args.clientRequestId).toBe(renewed?.requestId)
    expect(p.backend.items.size).toBe(1)

    p.convex.calls[1].reject(new ConvexError('INVALID_REQUEST_ID'))
    await flush()
    expect(stored(p, item)).toMatchObject({
      state: 'needsLook',
      problem: { code: 'INVALID_REQUEST_ID' },
    })
  })

  test('MFA: two-step sign-in is asked for, and it waits for it (G9)', async () => {
    vi.mocked(flagIfTwoStepNeeded).mockImplementation(() => {
      vi.mocked(isTwoStepNeeded).mockReturnValue(true)
    })
    const refusal = new ConvexError('MFA_ENROLMENT_REQUIRED')
    const { p, item } = await answeredWith(refusal)
    expect(flagIfTwoStepNeeded).toHaveBeenCalledWith(refusal)
    await vi.advanceTimersByTimeAsync(2 * OUTBOX_TICK_MS)
    expect(stored(p, item)?.state).toBe('waiting')
    expect(p.convex.calls).toHaveLength(1)
    vi.mocked(flagIfTwoStepNeeded).mockReset()
  })

  test('an error that isn’t a refusal backs off 1, 5 and 15 min, then needs a look, with its request id noted', async () => {
    const item = waiting()
    const p = await phone([item])
    const waits: Array<number> = []
    for (let i = 0; i < 3; i++) {
      const sentAt = Date.now()
      p.convex.calls
        .at(-1)
        ?.reject(new Error('[Request ID: abc123] Server Error'))
      await flush()
      const at = stored(p, item)?.retryAt ?? 0
      waits.push(at - sentAt)
      await vi.advanceTimersByTimeAsync(at - Date.now())
      await flush()
    }
    expect(waits).toEqual([60_000, 300_000, 900_000])
    p.convex.calls.at(-1)?.reject(new Error('Server Error'))
    await flush()
    expect(stored(p, item)).toMatchObject({
      state: 'needsLook',
      problem: { code: 'SERVER' },
      serverFailures: 4,
    })
    expect(notes('outbox-refused')).toContainEqual({
      code: 'none',
      cls: 'SERVER',
      requestId: 'abc123',
    })
  })

  test('an error heard across a reconnect leaves it locked, to be settled by asking', async () => {
    const item = waiting()
    const p = await phone([item])
    p.keeper.conn++
    p.convex.calls[0].reject(new ConvexError('INVALID_ASSIGNEE'))
    await flush()
    expect(stored(p, item)?.state).toBe('sending')
    expect(p.convex.watches).toEqual([])
    await vi.advanceTimersByTimeAsync(SETTLE_MIN_AGE_MS)
    await flush()
    expect(p.convex.open('job')).toHaveLength(1)
  })

  test('a Recurring Job sent: its first visit and site asked for once, for its card', async () => {
    const item = series(NOW + 86_400_000)
    const p = await phone([item])
    p.convex.calls[0].resolve('rec-1')
    await flush()
    expect(p.convex.open('series')).toHaveLength(1)
    p.convex.answerFind('series', {
      kind: 'series',
      id: 'rec-1',
      propertyId: 'p1',
      firstJobId: 'job-9',
    })
    await flush()
    expect(stored(p, item)?.result).toEqual({
      id: 'rec-1',
      propertyId: 'p1',
      firstJobId: 'job-9',
    })
    expect(p.convex.watches[0].stops).toBe(1)
  })
})

describe('settling one sent with no answer', () => {
  test(`not before ${SETTLE_MIN_AGE_MS / 1000} s after it went, and only on a live line`, async () => {
    const item = unanswered(10_000)
    const p = await phone([item])
    expect(p.convex.watches).toEqual([])
    p.keeper.live = false
    await vi.advanceTimersByTimeAsync(20_000)
    expect(p.convex.watches).toEqual([])
    p.keeper.live = true
    p.keeper.notify()
    await flush()
    expect(p.convex.open('job')).toHaveLength(1)
    expect(p.convex.query).not.toHaveBeenCalled()
  })

  test('nothing made under its id: unlocked, and sent again with the same id', async () => {
    const item = unanswered(SETTLE_MIN_AGE_MS)
    const p = await phone([item])
    p.convex.answerFind('job', null)
    await flush()
    expect(p.convex.watches[0].stops).toBe(1)
    expect(p.convex.calls).toHaveLength(1)
    expect(p.convex.calls[0].args.clientRequestId).toBe(item.requestId)
    expect(notes('outbox-settle')).toEqual([
      expect.objectContaining({ found: false }),
    ])
  })

  test('a record: sent, with its site and first visit', async () => {
    const item = unanswered(SETTLE_MIN_AGE_MS, ['series'], { kind: 'series' })
    const p = await phone([item])
    p.convex.answerFind('series', {
      kind: 'series',
      id: 'rec-1',
      propertyId: 'p1',
      firstJobId: 'job-2',
    })
    await flush()
    expect(stored(p, item)).toMatchObject({
      state: 'sent',
      result: { id: 'rec-1', propertyId: 'p1', firstJobId: 'job-2' },
    })
    expect(p.convex.calls).toEqual([])
  })

  test('both kinds asked when it has gone as both, and a record of either settles it (S17)', async () => {
    const item = unanswered(SETTLE_MIN_AGE_MS, ['job', 'series'])
    const p = await phone([item])
    expect(p.convex.open('job')).toHaveLength(1)
    expect(p.convex.open('series')).toHaveLength(1)
    p.convex.answerFind('series', { kind: 'series', id: 'rec-1' })
    await flush()
    // The other is given its time, then let go.
    await vi.advanceTimersByTimeAsync(FIND_WAIT_MS)
    await flush()
    expect(stored(p, item)).toMatchObject({
      state: 'sent',
      result: { id: 'rec-1' },
    })
    expect(p.convex.watches.every((w) => w.stops === 1)).toBe(true)
  })

  test('gone as both kinds, one saying nothing was made and the other not answering, or refused: still locked, never sent again (S17)', async () => {
    const item = unanswered(SETTLE_MIN_AGE_MS, ['job', 'series'])
    const p = await phone([item])
    p.convex.answerFind('job', null)
    await vi.advanceTimersByTimeAsync(FIND_WAIT_MS)
    await flush()
    expect(stored(p, item)?.state).toBe('sending')

    await vi.advanceTimersByTimeAsync(OUTBOX_TICK_MS)
    await flush()
    expect(p.convex.open('series')).toHaveLength(1)
    p.convex.answerFind('job', null)
    p.convex.refuseFind('series', new ConvexError('Unauthenticated'))
    await flush()
    expect(stored(p, item)?.state).toBe('sending')
    expect(p.convex.calls).toEqual([])
  })

  test(`no answer in ${FIND_WAIT_MS / 1000} s, or a refusal: still locked, and the watch stopped`, async () => {
    const item = unanswered(SETTLE_MIN_AGE_MS)
    const p = await phone([item])
    await vi.advanceTimersByTimeAsync(FIND_WAIT_MS)
    await flush()
    expect(p.convex.watches[0].stops).toBe(1)
    expect(stored(p, item)?.state).toBe('sending')

    await vi.advanceTimersByTimeAsync(OUTBOX_TICK_MS)
    await flush()
    p.convex.refuseFind('job', new ConvexError('Unauthenticated'))
    await flush()
    expect(p.convex.watches.every((w) => w.stops === 1)).toBe(true)
    expect(stored(p, item)?.state).toBe('sending')
    expect(p.convex.calls).toEqual([])
  })

  test('a find refused because the phone is signed out or owes two-step is a hold, not a refusal: it counts for nothing towards “may already be booked” (§6.2)', async () => {
    const item = unanswered(SETTLE_MIN_AGE_MS)
    const p = await phone([item])
    const refusals = [
      new ConvexError('Unauthenticated'),
      new ConvexError('Unauthenticated'),
      new ConvexError('MFA_ENROLMENT_REQUIRED'),
    ]
    for (const [i, error] of refusals.entries()) {
      if (i > 0) {
        await vi.advanceTimersByTimeAsync(OUTBOX_TICK_MS)
        await flush()
      }
      p.convex.refuseFind('job', error)
      await flush()
    }
    expect(p.sender.refusedFinds(item.localId)).toBe(0)
    expect(stored(p, item)?.state).toBe('sending')
    // A refusal for good still counts.
    await vi.advanceTimersByTimeAsync(OUTBOX_TICK_MS)
    await flush()
    p.convex.refuseFind('job', new Error('Server Error'))
    await flush()
    expect(p.sender.refusedFinds(item.localId)).toBe(1)
  })

  test('refusals before a find that answered count for nothing: sent again after three, the count starts again (§6.3)', async () => {
    const item = unanswered(SETTLE_MIN_AGE_MS)
    const p = await phone([item])
    for (let i = 0; i < 3; i++) {
      if (i > 0) {
        await vi.advanceTimersByTimeAsync(OUTBOX_TICK_MS)
        await flush()
      }
      p.convex.refuseFind('job', new Error('Server Error'))
      await flush()
    }
    expect(p.sender.refusedFinds(item.localId)).toBe(3)
    await vi.advanceTimersByTimeAsync(OUTBOX_TICK_MS)
    await flush()
    p.convex.answerFind('job', null)
    await flush()
    // Nothing made under its id: unlocked and sent again, a new attempt
    // whose answer may yet come.
    expect(p.convex.calls).toHaveLength(1)
    expect(p.sender.refusedFinds(item.localId)).toBe(0)
  })

  test('refusals for one attempt say nothing of a newer one another tab made: the count starts again for it (§6.3)', async () => {
    const item = unanswered(SETTLE_MIN_AGE_MS)
    const p = await phone([item])
    for (let i = 0; i < 3; i++) {
      if (i > 0) {
        await vi.advanceTimersByTimeAsync(OUTBOX_TICK_MS)
        await flush()
      }
      p.convex.refuseFind('job', new Error('Server Error'))
      await flush()
    }
    expect(p.sender.refusedFinds(item.localId)).toBe(3)
    // Another tab's find answered null: it unlocked it and sent it again,
    // and that answer was lost.
    p.backend.items.set(item.localId, {
      ...stored(p, item)!,
      lastAttemptAt: Date.now(),
      updatedAt: Date.now(),
    })
    p.broadcast.fromAnotherTab()
    await flush()
    expect(p.sender.refusedFinds(item.localId)).toBe(0)
    await vi.advanceTimersByTimeAsync(SETTLE_MIN_AGE_MS)
    await flush()
    p.convex.refuseFind('job', new Error('Server Error'))
    await flush()
    expect(p.sender.refusedFinds(item.localId)).toBe(1)
  })

  test('the line coming up wakes one waiting only to be settled (S3)', async () => {
    const item = unanswered(SETTLE_MIN_AGE_MS)
    const p = await phone()
    p.keeper.live = false
    p.backend.items.set(item.localId, structuredClone(item))
    p.broadcast.fromAnotherTab()
    await flush()
    expect(p.convex.watches).toEqual([])
    p.keeper.live = true
    p.keeper.notify()
    await flush()
    expect(p.convex.open('job')).toHaveLength(1)
  })
})

describe('before a send', () => {
  test(`one unsent for ${STALE_AFTER_MS / 86_400_000} days needs a look before anything goes; Send lets it go`, async () => {
    const old = itemFor('u1', {}, NOW - STALE_AFTER_MS - 1)
    const fresh = itemFor('u1', {}, NOW - STALE_AFTER_MS + 60_000)
    const p = await phone([old, fresh])
    expect(stored(p, old)).toMatchObject({
      state: 'needsLook',
      problem: { code: 'STALE' },
    })
    expect(p.convex.calls.map((c) => c.args.clientRequestId)).toEqual([
      fresh.requestId,
    ])
    p.convex.calls[0].resolve('job-1')
    await flush()
    await p.model.change('send', old.localId, confirmStaleChange(Date.now()))
    await flush()
    expect(p.convex.calls.map((c) => c.args.clientRequestId)).toEqual([
      fresh.requestId,
      old.requestId,
    ])
  })

  test('one whose session ended on the server needs a look, however new', async () => {
    const item = waiting({ sessionEndedAt: NOW - 1_000 })
    const p = await phone([item])
    expect(stored(p, item)?.problem).toEqual({ code: 'STALE' })
    expect(p.convex.calls).toEqual([])
  })

  test('a claim marking it as having outlived its session between the look and the mark: nothing goes, and it needs a look (D8)', async () => {
    const item = waiting()
    const p = await phone()
    p.backend.items.set(item.localId, structuredClone(item))
    const realUpdate = p.backend.update.bind(p.backend)
    let marked = false
    p.backend.update = (epoch, localId, change) => {
      if (!marked) {
        marked = true
        // The same person signed in again in a new session: the claim
        // that marks their bookings lands first, and the mark reads it.
        const row = p.backend.items.get(localId)
        if (row) Object.assign(row, { sessionEndedAt: NOW, updatedAt: NOW })
      }
      return realUpdate(epoch, localId, change)
    }
    p.broadcast.fromAnotherTab()
    await flush()
    expect(p.convex.calls).toEqual([])
    expect(stored(p, item)).toMatchObject({
      state: 'needsLook',
      problem: { code: 'STALE' },
      sessionEndedAt: NOW,
    })
  })

  test('a Recurring Job whose first visit has gone by while it waited needs a look', async () => {
    const item = series(NOW - 23 * 3_600_000 - 60_000, {
      createdAt: NOW - 24 * 3_600_000,
    })
    const p = await phone([item])
    expect(stored(p, item)?.problem).toEqual({ code: 'FIRST_VISIT_PAST' })
    expect(p.convex.calls).toEqual([])
  })
})

describe('wakes', () => {
  test('another tab’s change on the channel', async () => {
    const item = waiting()
    const p = await phone()
    p.backend.items.set(item.localId, structuredClone(item))
    await vi.advanceTimersByTimeAsync(OUTBOX_TICK_MS)
    expect(p.convex.calls).toEqual([])
    p.broadcast.fromAnotherTab()
    await flush()
    expect(p.convex.calls).toHaveLength(1)
  })

  test('coming back on screen renews this tab’s Edits before it looks (S11)', async () => {
    const doc = Object.assign(new EventTarget(), {
      visibilityState: 'visible',
    })
    vi.stubGlobal('document', doc)
    const item = waiting({ editing: { tab: '', until: NOW + 60_000 } })
    const p = await phone()
    const edited = {
      ...item,
      editing: { tab: p.model.tab, until: NOW + 60_000 },
    }
    p.backend.items.set(item.localId, structuredClone(edited))
    p.model.editingHere.add(item.localId)
    p.broadcast.fromAnotherTab()
    await flush()
    await vi.advanceTimersByTimeAsync(30_000)
    doc.dispatchEvent(new Event('visibilitychange'))
    await flush()
    expect(stored(p, item)?.editing).toEqual({
      tab: p.model.tab,
      until: Date.now() + 10 * 60_000,
    })
    expect(p.convex.calls).toEqual([])
  })
})

describe('a page back from the back/forward cache', () => {
  /** A page with an Edit open, whose tab's lock it took. */
  async function editing() {
    const page = new EventTarget()
    vi.stubGlobal('window', page)
    const locks = new FakeLockManager()
    const p = await phone([], { locks })
    await holdTabLock(locks.forTab('tab-a'), p.model.tab)
    const item = waiting({ editing: { tab: p.model.tab, until: NOW + 60_000 } })
    p.backend.items.set(item.localId, structuredClone(item))
    p.model.editingHere.add(item.localId)
    p.broadcast.fromAnotherTab()
    await flush()
    return { page, locks, p, item }
  }

  const shown = (persisted: boolean) =>
    Object.assign(new Event('pageshow'), { persisted })

  test('takes its tab’s lock again and renews its Edits: Safari let go of the lock as it went in, and another tab would take the lease as left', async () => {
    const { page, locks, p, item } = await editing()
    expect(locks.isHeld(tabLock(p.model.tab))).toBe(true)
    locks.closeTab('tab-a')
    await vi.advanceTimersByTimeAsync(30_000)
    page.dispatchEvent(shown(true))
    await flush()
    expect(locks.isHeld(tabLock(p.model.tab), 'tab-a')).toBe(true)
    expect(stored(p, item)?.editing).toEqual({
      tab: p.model.tab,
      until: Date.now() + 10 * 60_000,
    })
  })

  test('shown the ordinary way, takes nothing again', async () => {
    const { page, locks, p } = await editing()
    locks.closeTab('tab-a')
    page.dispatchEvent(shown(false))
    await flush()
    expect(locks.isHeld(tabLock(p.model.tab))).toBe(false)
  })
})

describe('the notes it leaves', () => {
  test('why a booking is held, once per change of reason, with how many looks found the last (F20)', async () => {
    const item = waiting()
    const p = await phone()
    p.keeper.live = false
    p.backend.items.set(item.localId, structuredClone(item))
    p.broadcast.fromAnotherTab()
    await flush()
    for (let i = 0; i < 3; i++)
      await vi.advanceTimersByTimeAsync(OUTBOX_TICK_MS)
    p.keeper.liveKeys.clear()
    p.keeper.live = true
    p.keeper.notify()
    await flush()
    const held = notes('outbox-held') as Array<{ why: string; n: number }>
    expect(held.map((h) => h.why)).toEqual(['line', 'access'])
    expect(held[1].n).toBeGreaterThan(1)
  })

  test('what goes is codes and times, never what was booked', async () => {
    const item = waiting({
      booking: bookingFor({ notes: 'Gate code 4417', workOrder: 'WO-77' }),
    })
    const p = await phone([item])
    p.convex.calls[0].resolve('job-1')
    await flush()
    const all = JSON.stringify(vi.mocked(logConnection).mock.calls)
    expect(all).not.toContain('4417')
    expect(all).not.toContain('WO-77')
    expect(all).not.toContain('Jane')
  })
})

describe('for ConnectionNotice', () => {
  test('counts the person’s bookings waiting or out for the business on screen, and says when they wait on their own account', async () => {
    const p = await phone([waiting(), waiting({ businessId: B2 })])
    expect(p.sender.inflight()).toBe(1)
    expect(p.sender.notice()).toEqual({ count: 1, held: null, needsLook: 0 })
    pushAccess(p, {
      ...own,
      actingAs: { membershipId: 'm-u2' as Id<'memberships'>, name: 'Jo' },
    })
    expect(p.sender.notice()).toEqual({
      count: 1,
      held: 'switched',
      needsLook: 0,
    })
    pushAccess(p, { ...own, view: { mode: 'account' } })
    expect(p.sender.notice()).toEqual({
      count: 1,
      held: 'switched',
      needsLook: 0,
    })
  })

  test('a switch that ended by itself holds them until its close lands, but never says they wait on being back: SwitchBanner says they are', async () => {
    const item = waiting()
    const p = await phone([item], {
      access: { ...own, degraded: 'SWITCH_EXPIRED' },
    })
    await vi.advanceTimersByTimeAsync(OUTBOX_TICK_MS)
    // Held (G5)…
    expect(p.convex.calls).toEqual([])
    // …but said as going when PestM8 answers, in the notice and the sheet.
    expect(p.sender.notice()).toEqual({ count: 1, held: null, needsLook: 0 })
    expect(p.sender.heldReason(item.localId)).toBeNull()
    // Working in someone else's account, it is "back in your own account".
    pushAccess(p, {
      ...own,
      actingAs: { membershipId: 'm-u2' as Id<'memberships'>, name: 'Jo' },
    })
    await flush()
    expect(p.convex.calls).toEqual([])
    expect(p.sender.notice()?.held).toBe('switched')
    expect(p.sender.heldReason(item.localId)).toBe('switched')
    // The close landed: it goes.
    pushAccess(p, own)
    await flush()
    expect(p.convex.calls).toHaveLength(1)
  })

  test('counts those that need a look apart, whatever their day: no day’s list may have drawn one yet (2c-E’s note)', async () => {
    const lastWeek = waiting({
      state: 'needsLook',
      problem: { code: 'STALE' },
      booking: bookingFor({ scheduledAt: NOW - 7 * 24 * 60 * 60_000 }),
    })
    const p = await phone([lastWeek, waiting({ businessId: B2 })])
    expect(p.sender.notice()).toEqual({ count: 0, held: null, needsLook: 1 })
  })

  test('counts one still waiting with the line down, but kept too long to go by itself, as needing a look: it isn’t sent once there’s signal', async () => {
    // Booked offline on Monday at nine; no signal since, so the line gate
    // stops the sender before it can say it needs a look (D23).
    const monday = waiting()
    const p = await phone()
    p.keeper.live = false
    p.backend.items.set(monday.localId, structuredClone(monday))
    p.broadcast.fromAnotherTab()
    await flush()
    expect(p.sender.notice()).toEqual({ count: 1, held: null, needsLook: 0 })
    // Thursday, a minute past three days: still waiting on the phone…
    vi.setSystemTime(Date.now() + STALE_AFTER_MS)
    await vi.advanceTimersByTimeAsync(OUTBOX_TICK_MS)
    await flush()
    expect(stored(p, monday)?.state).toBe('waiting')
    // …and said as needing a look, not as going when there's signal.
    expect(p.sender.notice()).toEqual({ count: 0, held: null, needsLook: 1 })
    // Signal back: the sender says the same, and sends nothing.
    p.keeper.live = true
    p.keeper.notify()
    await flush()
    expect(stored(p, monday)).toMatchObject({
      state: 'needsLook',
      problem: { code: 'STALE' },
    })
    expect(p.convex.calls).toEqual([])
    expect(p.sender.notice()).toEqual({ count: 0, held: null, needsLook: 1 })
  })
})
