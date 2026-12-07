import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { logConnection } from '#/lib/connectionLog'
import { FakeIndexedDb } from './fakeIndexedDb.fixtures'
import { FakeLockManager } from './fakeLocks.fixtures'
import { OUTBOX_V, flagOf } from './outboxItem'
import { offerLock, takeLock } from './outboxLocks'
import {
  EDIT_LEASE_MS,
  FLAG_KEEP_MS,
  PEEK_RETRY_MS,
  PEEK_TIMEOUT_MS,
  STALE_AFTER_MS,
  STORE_OP_MS,
  isStale,
} from './outboxSet'
import {
  answeredChange,
  beginEditChange,
  beginSendChange,
  changeOutboxItem,
  checkOutboxOwner,
  claimDecision,
  confirmStaleChange,
  discardChange,
  endEditChange,
  forgetGivenUp,
  forgetSentChange,
  giveUpKeep,
  idbOutboxBackend,
  keepOutboxItem,
  localNotesWork,
  markGotIt,
  markPutBack,
  markSessionEnded,
  newRequestIdChange,
  onOutboxChanged,
  onOutboxWiped,
  outboxEpoch,
  outboxReadable,
  peekOutbox,
  preSendChange,
  readOutboxNow,
  renewEditChange,
  unreplaceChange,
  replaceChange,
  resultChange,
  bookAsNewChange,
  bookOnChange,
  sendPastChange,
  retryOutbox,
  rewriteChange,
  sentBeforeThisLoad,
  setOutboxBackendForTests,
  stillKept,
  tombstoned,
  unlockChange,
  wipeOutbox,
  wipeOutboxForBusiness,
  wipeOutboxWhere,
  writeSignOutTombstone,
} from './outboxStore'
import {
  B1,
  B2,
  DISPLAY,
  MemoryOutboxBackend,
  SESSION,
  bookingFor,
  itemFor,
  memoryStorage,
  outboxOf,
  personOf,
} from './outboxStore.fixtures'
import type { Id } from '../../../convex/_generated/dataModel'
import type { CheckRefusal, ItemChecks, OutboxItem } from './outboxItem'
import type { OutboxBackend } from './outboxStore'

/**
 * The bookings kept on the phone. What matters: the database always opens,
 * whatever version a later build left it at, and is never deleted; every
 * change is guarded inside its own transaction, so nothing is sent twice,
 * edited while it may be booked, or brought back once it has gone; storage
 * that fails or hangs is an error, never a refusal; and a sign-out's
 * discard holds from the moment it is asked, whatever the wipe does.
 */

vi.mock('#/lib/connectionLog', () => ({ logConnection: vi.fn() }))

/** Every operation queued so far has run. */
const settled = () => new Promise((resolve) => setTimeout(resolve, 0))

const DB = 'pestm8-outbox'
const NOW = 1_000_000

let storage: Storage

beforeEach(() => {
  storage = memoryStorage()
  vi.stubGlobal('localStorage', storage)
  vi.mocked(logConnection).mockClear()
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

/** A page load whose outbox is `backend`, claimed for `userId`. */
async function pageFor(backend: OutboxBackend, userId: string | null) {
  setOutboxBackendForTests(backend)
  checkOutboxOwner(userId === null ? null : personOf(userId))
  for (let i = 0; i < 5; i++) await settled()
}

function notes(event: string): Array<unknown> {
  return vi
    .mocked(logConnection)
    .mock.calls.filter(([what]) => what === event)
    .map(([, details]) => details)
}

describe('opening the database', () => {
  let fake: FakeIndexedDb

  beforeEach(() => {
    fake = new FakeIndexedDb()
    vi.stubGlobal('indexedDB', fake)
  })

  test('a new one is made at version 1 with both stores, by an open that gives no version', async () => {
    expect(await idbOutboxBackend.peek()).toEqual({ owner: null, items: [] })
    expect(fake.opens).toEqual([undefined])
    const db = fake.databases.get(DB)
    expect(db?.version).toBe(1)
    expect([...(db?.stores.keys() ?? [])].sort()).toEqual(['items', 'owner'])
    expect(db?.stores.get('items')?.keyPath).toBe('localId')
    expect([...(db?.stores.get('items')?.indexes ?? [])]).toEqual([
      'byBusiness',
    ])
    expect(fake.deletes).toEqual([])
  })

  test('an empty version 1, made by an open with no stores, is repaired at version 2, and the next open reads it', async () => {
    fake.seed(DB, 1, {})

    const claimed = await idbOutboxBackend.claim(personOf('u1'), NOW)
    expect(claimed).not.toBe('error')
    expect(fake.opens).toEqual([undefined, 2])
    expect(fake.databases.get(DB)?.version).toBe(2)

    const read = await idbOutboxBackend.peek()
    expect(read !== 'error' && read.owner?.userId).toBe('u1')
    // Opened as it is: no upgrade, and no fixed version.
    expect(fake.opens).toEqual([undefined, 2, undefined])
    expect(fake.databases.get(DB)?.version).toBe(2)
    expect(fake.deletes).toEqual([])
  })

  test('a database a later build left at version 3 opens, and its items show', async () => {
    const item = itemFor('u1')
    fake.seed(DB, 3, {
      owner: {
        keyPath: 'key',
        rows: [
          {
            key: 'owner',
            userId: 'u1',
            firstName: 'Kevin',
            epoch: 'e1',
            lastSeenAt: 1,
            sessionId: 's1',
          },
        ],
      },
      items: { keyPath: 'localId', rows: [item] },
      // A store this build knows nothing of.
      flags: { keyPath: 'localId' },
    })

    const read = await idbOutboxBackend.peek()
    expect(read).toEqual({
      owner: {
        key: 'owner',
        userId: 'u1',
        firstName: 'Kevin',
        epoch: 'e1',
        lastSeenAt: 1,
        sessionId: 's1',
      },
      items: [item],
    })
    expect(fake.opens).toEqual([undefined])
    expect(fake.databases.get(DB)?.version).toBe(3)
    expect(fake.deletes).toEqual([])
  })

  test('which an open at a fixed version could never have done', async () => {
    fake.seed(DB, 3, {})
    const refused = await new Promise<string>((resolve) => {
      const request = fake.open(DB, 1)
      request.onsuccess = () => resolve('opened')
      request.onerror = () => resolve(String((request.error as Error).name))
    })
    expect(refused).toBe('VersionError')
  })

  test('a later build’s layout missing one of this build’s stores gets it at the next version, and keeps what is there', async () => {
    const item = itemFor('u1')
    fake.seed(DB, 3, { items: { keyPath: 'localId', rows: [item] } })

    const read = await idbOutboxBackend.peek()
    expect(read !== 'error' && read.items).toEqual([item])
    expect(fake.opens).toEqual([undefined, 4])
    expect([...(fake.databases.get(DB)?.stores.keys() ?? [])].sort()).toEqual([
      'items',
      'owner',
    ])
    expect(fake.deletes).toEqual([])
  })

  test('a layout with the owner but no items store gets the items store, and keeps the owner', async () => {
    const owner = {
      key: 'owner',
      userId: 'u1',
      firstName: 'Kevin',
      epoch: 'e1',
      lastSeenAt: 1,
      sessionId: 's1',
    }
    fake.seed(DB, 3, { owner: { keyPath: 'key', rows: [owner] } })

    const read = await idbOutboxBackend.peek()
    expect(read).toEqual({ owner, items: [] })
    expect(fake.opens).toEqual([undefined, 4])
  })

  test('an upgrade another tab holds up is an error, and the connection that comes late is closed at once', async () => {
    fake.seed(DB, 1, {})
    fake.blockUpgrades = true
    expect(await idbOutboxBackend.peek()).toBe('error')
    expect(fake.opens).toEqual([undefined, 2])

    fake.unblock()
    await settled()
    expect(fake.openConnections).toBe(0)
    // And the next open finds it repaired.
    expect(await idbOutboxBackend.peek()).toEqual({ owner: null, items: [] })
  })

  test('a commit that fails after the decision (a full disk, say) is an error, and writes nothing', async () => {
    const claimed = await idbOutboxBackend.claim(personOf('u1'), NOW)
    if (claimed === 'error') throw new Error('claim failed')
    fake.failCommits = true
    expect(
      await idbOutboxBackend.keep(claimed.owner.epoch, itemFor('u1')),
    ).toBe('error')
    fake.failCommits = false
    const read = await idbOutboxBackend.peek()
    expect(read !== 'error' && read.items).toEqual([])
  })

  test('a claim for someone else clears rows no build can read, too', async () => {
    fake.seed(DB, 1, {
      owner: {
        keyPath: 'key',
        rows: [
          {
            key: 'owner',
            userId: 'u1',
            firstName: 'Kevin',
            epoch: 'e1',
            lastSeenAt: 1,
            sessionId: 's1',
          },
        ],
      },
      items: {
        keyPath: 'localId',
        rows: [itemFor('u1'), { localId: 'junk', note: 'no envelope' }],
      },
    })
    expect(
      await idbOutboxBackend.claim(personOf('u2', 'Sam'), NOW),
    ).toMatchObject({ dropped: 1 })
    expect(fake.databases.get(DB)?.stores.get('items')?.rows.size).toBe(0)
  })

  test('with no IndexedDB at all, nothing can have been kept', async () => {
    vi.stubGlobal('indexedDB', undefined)
    expect(await idbOutboxBackend.peek()).toEqual({ owner: null, items: [] })
    expect(await idbOutboxBackend.claim(personOf('u1', ''), NOW)).toBe('error')
  })

  test('IndexedDB makes the same decisions as the memory store: keep, a guarded change, a discard with what was booked after it, a wipe', async () => {
    const claimed = await idbOutboxBackend.claim(personOf('u1'), NOW)
    if (claimed === 'error') throw new Error('claim failed')
    const epoch = claimed.owner.epoch
    const parent = itemFor('u1')
    const child = itemFor('u1', { dependsOn: parent.localId })
    const other = itemFor('u1')
    for (const item of [parent, child, other]) {
      expect(await idbOutboxBackend.keep(epoch, item)).toBe('kept')
    }
    expect(await idbOutboxBackend.keep('stale', itemFor('u1'))).toBe('refused')

    const sending = await idbOutboxBackend.update(
      epoch,
      other.localId,
      beginSendChange(NOW),
    )
    expect(sending !== 'error' && sending !== 'gone' && sending).toMatchObject({
      state: 'sending',
      attempts: 1,
    })
    expect(await idbOutboxBackend.keep(epoch, other)).toBe('exists')
    expect(
      await idbOutboxBackend.update(
        epoch,
        other.localId,
        beginEditChange('t', NOW),
      ),
    ).toBe('refused')

    expect(
      await idbOutboxBackend.update(epoch, parent.localId, discardChange()),
    ).toBe('deleted')
    const read = await idbOutboxBackend.peek()
    expect(read !== 'error' && read.items.map((i) => i.localId)).toEqual([
      other.localId,
    ])
    expect(
      await idbOutboxBackend.update(epoch, parent.localId, unlockChange(NOW)),
    ).toBe('gone')

    expect(await idbOutboxBackend.wipe()).toBe(1)
    expect(await idbOutboxBackend.peek()).toEqual({ owner: null, items: [] })
  })

  test('IndexedDB rewrites the bookings made on one with it, in the same transaction (2c-I)', async () => {
    const claimed = await idbOutboxBackend.claim(personOf('u1'), NOW)
    if (claimed === 'error') throw new Error('claim failed')
    const epoch = claimed.owner.epoch
    const parent = itemFor('u1', { editing: { tab: 't1', until: NOW + 5 } })
    const child = itemFor('u1', {
      booking: bookingFor({ property: { local: parent.localId } }),
      dependsOn: parent.localId,
      display: { ...DISPLAY, assigneeName: 'Priya' },
    })
    const elsewhere = { ...DISPLAY, clientName: 'Jane Nguyen-Hall' }
    for (const item of [parent, child]) {
      expect(await idbOutboxBackend.keep(epoch, item)).toBe('kept')
    }
    await idbOutboxBackend.update(
      epoch,
      parent.localId,
      replaceChange('t1', { booking: parent.booking, display: elsewhere }, NOW),
    )
    const read = await idbOutboxBackend.peek()
    const after =
      read === 'error'
        ? undefined
        : read.items.find((item) => item.localId === child.localId)
    expect(after?.display).toEqual({ ...elsewhere, assigneeName: 'Priya' })
  })

  test('a change that throws is an error, and writes nothing', async () => {
    const claimed = await idbOutboxBackend.claim(personOf('u1'), NOW)
    if (claimed === 'error') throw new Error('claim failed')
    const item = itemFor('u1')
    await idbOutboxBackend.keep(claimed.owner.epoch, item)

    const result = await idbOutboxBackend.update(
      claimed.owner.epoch,
      item.localId,
      () => {
        throw new Error('bug')
      },
    )
    expect(result).toBe('error')
    const read = await idbOutboxBackend.peek()
    expect(read !== 'error' && read.items).toEqual([item])
  })
})

describe('claims', () => {
  test('nobody’s yet: a new epoch, and anyone else’s items go', async () => {
    const backend = new MemoryOutboxBackend()
    const mine = itemFor('u1')
    const theirs = itemFor('u2')
    backend.items.set(mine.localId, mine)
    backend.items.set(theirs.localId, theirs)

    const claimed = await backend.claim(personOf('u1'), NOW)
    expect(claimed).toMatchObject({
      owner: { userId: 'u1', firstName: 'Kevin', lastSeenAt: NOW },
      dropped: 1,
    })
    expect([...backend.items.keys()]).toEqual([mine.localId])
  })

  test('theirs already: the same epoch and items, seen again now, with the first name the sign-in gave', async () => {
    const backend = await outboxOf('u1', [itemFor('u1')])
    const before = backend.owner?.epoch

    await backend.claim(personOf('u1', 'Kev'), NOW)
    expect(backend.owner).toEqual({
      key: 'owner',
      userId: 'u1',
      firstName: 'Kev',
      epoch: before,
      lastSeenAt: NOW,
      sessionId: SESSION,
    })
    expect(backend.items.size).toBe(1)

    // A sign-in that didn't say keeps the name the last one did.
    await backend.claim(personOf('u1', ''), NOW + 1)
    expect(backend.owner?.firstName).toBe('Kev')
  })

  test('someone else’s: a new epoch, and every item goes', async () => {
    const backend = await outboxOf('u1', [itemFor('u1'), itemFor('u1')])
    const before = backend.owner?.epoch

    const claimed = await backend.claim(personOf('u2', 'Sam'), NOW)
    expect(claimed).toMatchObject({ dropped: 2 })
    expect(backend.owner?.epoch).not.toBe(before)
    expect(backend.owner?.firstName).toBe('Sam')
    expect(backend.items.size).toBe(0)
  })

  test('theirs, in another session: that one ended with no sign-out here, so their bookings wait for their say-so', async () => {
    const waiting = itemFor('u1')
    const sending = itemFor('u1', { state: 'sending' })
    const sent = itemFor('u1', { state: 'sent' })
    const newer = itemFor('u1', { v: OUTBOX_V + 1 })
    const earlier = itemFor('u1', { sessionEndedAt: 5 })
    const answered = itemFor('u1', { sessionEndedAt: 5, confirmedAt: 6 })
    // Someone else's, left behind: never this person's to mark.
    const theirs = itemFor('u2')
    const backend = await outboxOf('u1', [
      waiting,
      sending,
      sent,
      newer,
      earlier,
      answered,
      theirs,
    ])
    const before = backend.owner?.epoch

    const claimed = await backend.claim(personOf('u1', 'Kevin', 's2'), NOW)
    expect(claimed).toMatchObject({ dropped: 0, marked: 3 })
    expect(backend.owner).toMatchObject({ epoch: before, sessionId: 's2' })
    const at = (item: OutboxItem) =>
      backend.items.get(item.localId)?.sessionEndedAt
    expect(
      [waiting, sending, sent, newer, earlier, answered, theirs].map(at),
    ).toEqual([NOW, NOW, null, null, 5, NOW, null])

    // The same session again marks nothing more.
    expect(
      await backend.claim(personOf('u1', 'Kevin', 's2'), NOW + 1),
    ).toMatchObject({ marked: 0 })
  })

  test('a session nobody said proves nothing, and the one known is kept', async () => {
    const item = itemFor('u1')
    const backend = await outboxOf('u1', [item])
    expect(await backend.claim(personOf('u1', '', ''), NOW)).toMatchObject({
      marked: 0,
    })
    expect(backend.owner?.sessionId).toBe(SESSION)
    expect(backend.items.get(item.localId)?.sessionEndedAt).toBeNull()
  })

  test('IndexedDB marks them as the memory store does', async () => {
    vi.stubGlobal('indexedDB', new FakeIndexedDb())
    const first = await idbOutboxBackend.claim(personOf('u1'), NOW)
    if (first === 'error') throw new Error('claim failed')
    const item = itemFor('u1')
    await idbOutboxBackend.keep(first.owner.epoch, item)
    expect(
      await idbOutboxBackend.claim(personOf('u1', 'Kevin', 's2'), NOW + 1),
    ).toMatchObject({ marked: 1 })
    const read = await idbOutboxBackend.peek()
    expect(read !== 'error' && read.items[0]?.sessionEndedAt).toBe(NOW + 1)
  })

  test('the decision is the same for both stores', () => {
    const owner = {
      key: 'owner' as const,
      userId: 'u1',
      firstName: 'Kevin',
      epoch: 'e1',
      lastSeenAt: 1,
      sessionId: SESSION,
    }
    const items = [itemFor('u1'), itemFor('u2')]
    expect(
      claimDecision(owner, items, personOf('u1', ''), 9, () => 'x').drop,
    ).toEqual([])
    expect(
      claimDecision(owner, items, personOf('u2', ''), 9, () => 'x'),
    ).toEqual({
      owner: {
        key: 'owner',
        userId: 'u2',
        firstName: '',
        epoch: 'x',
        lastSeenAt: 9,
        sessionId: SESSION,
      },
      drop: items.map((item) => item.localId),
      mark: [],
    })
  })
})

describe('keeping a booking', () => {
  test('only under this page load’s claim, for its person', async () => {
    const backend = await outboxOf('u1')
    const epoch = backend.owner?.epoch ?? ''
    expect(await backend.keep('stale', itemFor('u1'))).toBe('refused')
    expect(await backend.keep(epoch, itemFor('u2'))).toBe('refused')
    expect(await backend.keep(epoch, itemFor('u1'))).toBe('kept')
  })

  test('over the same draft’s own while it waits or needs a look, which a retry after a refusal does', async () => {
    const waiting = itemFor('u1')
    const needsLook = itemFor('u1', { state: 'needsLook' })
    const backend = await outboxOf('u1', [waiting, needsLook])
    const epoch = backend.owner?.epoch ?? ''

    const retried = { ...waiting, booking: { ...waiting.booking, price: 1 } }
    expect(await backend.keep(epoch, retried)).toBe('kept')
    expect(backend.items.get(waiting.localId)?.booking.price).toBe(1)
    expect(await backend.keep(epoch, needsLook)).toBe('kept')
  })

  test.each(['sending', 'sent'] as const)(
    'never over one %s: it may be booked',
    async (state) => {
      const item = itemFor('u1', { state })
      const backend = await outboxOf('u1', [item])
      const epoch = backend.owner?.epoch ?? ''
      expect(await backend.keep(epoch, { ...item, state: 'waiting' })).toBe(
        'exists',
      )
      expect(backend.items.get(item.localId)?.state).toBe(state)
    },
  )

  test('made on another booking, only one level deep: never on one gone from the phone, someone else’s, or itself made on another, nor on itself (2c-I)', async () => {
    // Two tabs: New Job open in one with Jane's booking picked, while the
    // other puts Jane's onto Q's client, or discards it. Book there is
    // refused, never kept two levels deep or on nothing.
    const q = itemFor('u1')
    const jane = itemFor('u1', {
      booking: bookingFor({ property: { local: q.localId } }),
      dependsOn: q.localId,
    })
    const sent = itemFor('u1', { state: 'sent', sentAt: NOW })
    const theirs = itemFor('u2')
    const backend = await outboxOf('u1', [q, jane, sent, theirs])
    const epoch = backend.owner?.epoch ?? ''
    const on = (local: string, extra: Partial<OutboxItem> = {}) =>
      itemFor('u1', {
        booking: bookingFor({ property: { local } }),
        dependsOn: local,
        ...extra,
      })

    expect(await backend.keep(epoch, on(jane.localId))).toBe('refused')
    expect(await backend.keep(epoch, on('local-gone'))).toBe('refused')
    expect(await backend.keep(epoch, on(theirs.localId))).toBe('refused')
    const self = on('local-self', { localId: 'local-self' })
    expect(await backend.keep(epoch, self)).toBe('refused')
    expect(backend.items.size).toBe(4)
    // One level: on one not sent yet, or on one sent while the form was
    // open, it is kept.
    const onQ = on(q.localId)
    expect(await backend.keep(epoch, onQ)).toBe('kept')
    expect(await backend.keep(epoch, on(sent.localId))).toBe('kept')
    // The same draft kept again onto another, while one is made on it.
    const onOnQ = on(onQ.localId)
    backend.items.set(onOnQ.localId, structuredClone(onOnQ))
    expect(await backend.keep(epoch, { ...onQ, dependsOn: sent.localId })).toBe(
      'refused',
    )
  })

  test('made on another booking, checked in the keep’s own transaction in IndexedDB too (2c-I)', async () => {
    vi.stubGlobal('indexedDB', new FakeIndexedDb())
    const claimed = await idbOutboxBackend.claim(personOf('u1'), NOW)
    if (claimed === 'error') throw new Error('claim failed')
    const epoch = claimed.owner.epoch
    const q = itemFor('u1')
    const on = (local: string) =>
      itemFor('u1', {
        booking: bookingFor({ property: { local } }),
        dependsOn: local,
      })
    expect(await idbOutboxBackend.keep(epoch, q)).toBe('kept')
    const jane = on(q.localId)
    expect(await idbOutboxBackend.keep(epoch, jane)).toBe('kept')
    expect(await idbOutboxBackend.keep(epoch, on(jane.localId))).toBe('refused')
    expect(await idbOutboxBackend.keep(epoch, on('local-gone'))).toBe('refused')
    const read = await idbOutboxBackend.peek()
    expect(read !== 'error' && read.items.map((i) => i.localId).sort()).toEqual(
      [jane.localId, q.localId].sort(),
    )
  })

  test('never over the same key of someone else’s', async () => {
    const theirs = itemFor('u2')
    const backend = await outboxOf('u1', [theirs])
    const mine = { ...itemFor('u1'), localId: theirs.localId }
    expect(await backend.keep(backend.owner?.epoch ?? '', mine)).toBe('exists')
    expect(backend.items.get(theirs.localId)?.userId).toBe('u2')
  })

  test('a page load with nobody signed in keeps nothing', async () => {
    const backend = await outboxOf('u1')
    await pageFor(backend, null)
    expect(outboxEpoch()).toBeNull()
    expect(await keepOutboxItem(itemFor('u1'))).toBe('refused')
    expect(backend.done).not.toContain('keep')
  })

  test('nor one whose person has signed out since', async () => {
    const backend = await outboxOf('u1')
    await pageFor(backend, 'u1')
    await wipeOutbox('sign-out')
    expect(await keepOutboxItem(itemFor('u1'))).toBe('refused')
  })

  test('a page load’s claim is what it keeps under', async () => {
    const backend = await outboxOf('u1')
    await pageFor(backend, 'u1')
    expect(outboxEpoch()).toBe(backend.owner?.epoch)
    expect(await keepOutboxItem(itemFor('u1'))).toBe('kept')
  })

  test('a keep given up on is refused in its own transaction, however late it gets there, and says so when it does', async () => {
    const backend = await outboxOf('u1')
    await pageFor(backend, 'u1')
    const item = itemFor('u1')
    const real = backend.keep.bind(backend)
    let go: () => void = () => {}
    const reached = new Promise<void>((resolve) => {
      go = resolve
    })
    backend.keep = (epoch, kept, wanted) =>
      reached.then(() => real(epoch, kept, wanted))
    const landed: Array<string> = []
    const keeping = keepOutboxItem(item, (result) => landed.push(result))
    // New Job's straight call answered: the keep still on its way.
    giveUpKeep(item.localId)
    go()
    expect(await keeping).toBe('refused')
    expect(landed).toEqual(['refused'])
    expect(backend.items.has(item.localId)).toBe(false)
    // Another booking's keep is no business of it.
    expect(await keepOutboxItem(itemFor('u1'))).toBe('kept')
  })

  test('a booking given up is noted in localStorage too, at once: nothing shows or sends it until New Job has taken it off, and a keep of it is still refused after', async () => {
    const backend = await outboxOf('u1')
    await pageFor(backend, 'u1')
    const given = itemFor('u1')
    const other = itemFor('u1')
    // Its keep had passed its check before New Job gave it up.
    expect(await keepOutboxItem(given)).toBe('kept')
    expect(await keepOutboxItem(other)).toBe('kept')
    giveUpKeep(given.localId)
    expect(
      JSON.parse(storage.getItem('pestm8-outbox-given-up') ?? '[]'),
    ).toEqual([given.localId])
    expect(stillKept(given)).toBe(false)
    expect(stillKept(other)).toBe(true)
    const read = await readOutboxNow()
    expect(read !== 'error' && read.items.map((i) => i.localId)).toEqual([
      other.localId,
    ])
    // Taken off, or left needing a look where it shows: no longer noted.
    forgetGivenUp(given.localId)
    expect(storage.getItem('pestm8-outbox-given-up')).toBeNull()
    expect(stillKept(given)).toBe(true)
    expect(await keepOutboxItem(given)).toBe('refused')
  })

  test('the next page load deletes a booking given up that the last one never took off, and forgets it; nothing else', async () => {
    const backend = await outboxOf('u1')
    await pageFor(backend, 'u1')
    const given = itemFor('u1')
    const other = itemFor('u1')
    expect(await keepOutboxItem(given)).toBe('kept')
    expect(await keepOutboxItem(other)).toBe('kept')
    giveUpKeep(given.localId)
    // The page closed before its sheet took it off.
    await pageFor(backend, 'u1')
    expect(backend.items.has(given.localId)).toBe(false)
    expect(backend.items.has(other.localId)).toBe(true)
    expect(storage.getItem('pestm8-outbox-given-up')).toBeNull()
  })

  test('whether localStorage takes the page’s notes now: tried with one of its own, never left behind', () => {
    expect(localNotesWork()).toBe(true)
    expect(storage.length).toBe(0)
    const setItem = vi.spyOn(storage, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError')
    })
    expect(localNotesWork()).toBe(false)
    setItem.mockRestore()
    vi.stubGlobal('localStorage', undefined)
    expect(localNotesWork()).toBe(false)
  })

  test('IndexedDB asks the same in the transaction, just before it writes', async () => {
    vi.stubGlobal('indexedDB', new FakeIndexedDb())
    const claimed = await idbOutboxBackend.claim(personOf('u1'), NOW)
    if (claimed === 'error') throw new Error('claim failed')
    const item = itemFor('u1')
    expect(
      await idbOutboxBackend.keep(claimed.owner.epoch, item, () => false),
    ).toBe('refused')
    expect(await idbOutboxBackend.peek()).toMatchObject({ items: [] })
    expect(
      await idbOutboxBackend.keep(claimed.owner.epoch, item, () => true),
    ).toBe('kept')
  })

  test('a keep that answers after STORE_OP_MS is an error then, and what it came to once it lands', async () => {
    const backend = await outboxOf('u1')
    await pageFor(backend, 'u1')
    vi.useFakeTimers()
    const real = backend.keep.bind(backend)
    backend.keep = (epoch, kept, wanted) =>
      new Promise((resolve) => setTimeout(resolve, STORE_OP_MS + 1_000)).then(
        () => real(epoch, kept, wanted),
      )
    const landed: Array<string> = []
    let result: unknown = 'pending'
    void keepOutboxItem(itemFor('u1'), (r) => landed.push(r)).then((r) => {
      result = r
    })
    await vi.advanceTimersByTimeAsync(STORE_OP_MS)
    expect(result).toBe('error')
    expect(landed).toEqual([])
    await vi.advanceTimersByTimeAsync(1_000)
    expect(landed).toEqual(['kept'])
  })
})

describe('a change to an item', () => {
  /** `item` on a phone claimed for u1, and the way to change it. */
  async function phoneWith(item: OutboxItem) {
    const backend = await outboxOf('u1', [item])
    const epoch = backend.owner?.epoch ?? ''
    return {
      backend,
      change: (
        fn: Parameters<typeof backend.update>[2],
        localId = item.localId,
      ) => backend.update(epoch, localId, fn),
      now: () => backend.items.get(item.localId),
    }
  }

  test('never brings back one that has gone: wiped, or discarded', async () => {
    const item = itemFor('u1')
    const phone = await phoneWith(item)
    await phone.backend.wipe()
    // The claim again, as the same person signing back in would.
    const claimed = await phone.backend.claim(personOf('u1', ''), NOW)
    if (claimed === 'error') throw new Error('claim failed')
    expect(
      await phone.backend.update(
        claimed.owner.epoch,
        item.localId,
        unlockChange(NOW),
      ),
    ).toBe('gone')
    expect(phone.backend.items.size).toBe(0)
  })

  test('under another claim is refused', async () => {
    const item = itemFor('u1')
    const backend = await outboxOf('u1', [item])
    expect(await backend.update('stale', item.localId, unlockChange(NOW))).toBe(
      'refused',
    )
  })

  test('under another claim is refused even when the change itself would go: a tab whose claim a sign-out ended sends nothing', async () => {
    const item = itemFor('u1')
    const backend = await outboxOf('u1', [item])
    expect(
      await backend.update('stale', item.localId, beginSendChange(NOW)),
    ).toBe('refused')
    expect(backend.items.get(item.localId)?.state).toBe('waiting')
  })

  test('to someone else’s item, left behind under this person’s claim, is as if it were gone', async () => {
    const theirs = itemFor('u2')
    const backend = await outboxOf('u1', [theirs])
    expect(
      await backend.update(
        backend.owner?.epoch ?? '',
        theirs.localId,
        beginSendChange(NOW),
      ),
    ).toBe('gone')
    expect(backend.items.get(theirs.localId)?.state).toBe('waiting')
  })

  test('never moves an item to another key, or makes it someone else’s', async () => {
    const item = itemFor('u1')
    const backend = await outboxOf('u1', [item])
    const written = await backend.update(
      backend.owner?.epoch ?? '',
      item.localId,
      (row) => ({ ...row, localId: 'elsewhere', userId: 'u2' }),
    )
    expect(written).toMatchObject({ localId: item.localId, userId: 'u1' })
    expect([...backend.items.keys()]).toEqual([item.localId])
    expect(backend.items.get(item.localId)?.userId).toBe('u1')
  })

  describe('beginSend', () => {
    test('a waiting item goes: locked, tried once more, as its kind', async () => {
      const phone = await phoneWith(itemFor('u1'))
      expect(await phone.change(beginSendChange(NOW))).toMatchObject({
        state: 'sending',
        attempts: 1,
        lastAttemptAt: NOW,
        sentKinds: ['job'],
      })
      // Once only.
      expect(await phone.change(beginSendChange(NOW))).toBe('refused')
    })

    test('a kind already tried is listed once', async () => {
      const phone = await phoneWith(
        itemFor('u1', { attempts: 1, sentKinds: ['job'] }),
      )
      expect(await phone.change(beginSendChange(NOW))).toMatchObject({
        attempts: 2,
        sentKinds: ['job'],
      })
    })

    test.each([
      [
        'being edited in another tab',
        { editing: { tab: 't2', until: NOW + 1 } },
      ],
      ['being edited in this one', { editing: { tab: 't1', until: NOW + 1 } }],
      ['already sending', { state: 'sending' as const }],
      ['needing a look', { state: 'needsLook' as const }],
      ['sent', { state: 'sent' as const }],
      ['backing off', { retryAt: NOW + 1 }],
      ['held', { holdUntil: NOW + 1 }],
      ['saved by a newer build', { v: OUTBOX_V + 1 }],
      ['of a kind this build doesn’t know', { kind: 'client' }],
    ])('refused while %s', async (_why, extra) => {
      const phone = await phoneWith(itemFor('u1', extra))
      expect(await phone.change(beginSendChange(NOW))).toBe('refused')
    })

    test('goes once a lease, a backoff and a hold have run out', async () => {
      const phone = await phoneWith(
        itemFor('u1', {
          editing: { tab: 't2', until: NOW },
          retryAt: NOW,
          holdUntil: NOW,
        }),
      )
      expect(await phone.change(beginSendChange(NOW))).toMatchObject({
        state: 'sending',
      })
    })

    test('refused once a sign-out has discarded it', async () => {
      const item = itemFor('u1', {}, 900)
      const phone = await phoneWith(item)
      writeSignOutTombstone('u1', 950)
      expect(await phone.change(beginSendChange(NOW))).toBe('refused')
    })

    test('refused on one that has outlived its session or waited three days, as this read finds it: its Send lets it go (D8)', async () => {
      // A claim's mark can land between the sender's look and this.
      const ended = await phoneWith(itemFor('u1', { sessionEndedAt: NOW - 1 }))
      expect(await ended.change(beginSendChange(NOW))).toBe('refused')
      const old = await phoneWith(itemFor('u1', {}, 900))
      expect(await old.change(beginSendChange(900 + STALE_AFTER_MS + 1))).toBe(
        'refused',
      )
      const sentOn = await phoneWith(
        itemFor('u1', { sessionEndedAt: NOW - 2, confirmedAt: NOW - 1 }),
      )
      expect(await sentOn.change(beginSendChange(NOW))).toMatchObject({
        state: 'sending',
      })
    })

    test('refused on one made on the same booking as another being sent, as this read finds it, whichever tab looked: it goes once that one is answered (2c-J, D7)', async () => {
      const parent = itemFor('u1')
      const first = itemFor('u1', {
        dependsOn: parent.localId,
        state: 'sending',
      })
      const second = itemFor('u1', { dependsOn: parent.localId })
      const onAnother = itemFor('u1', { dependsOn: 'local-elsewhere' })
      const backend = await outboxOf('u1', [parent, first, second, onAnother])
      const epoch = backend.owner?.epoch ?? ''
      const begin = (item: OutboxItem) =>
        backend.update(epoch, item.localId, beginSendChange(NOW))
      expect(await begin(second)).toBe('refused')
      expect(backend.items.get(second.localId)?.state).toBe('waiting')
      // Made on another booking: nothing of these holds it.
      expect(await begin(onAnother)).toMatchObject({ state: 'sending' })
      await backend.update(
        epoch,
        first.localId,
        answeredChange((item) => ({ ...item, state: 'sent' })),
      )
      expect(await begin(second)).toMatchObject({ state: 'sending' })
    })
  })

  test('answered, unlock and a new request id: only on a locked item', async () => {
    const waiting = await phoneWith(itemFor('u1'))
    const sent = (item: OutboxItem) => ({ ...item, state: 'sent' as const })
    expect(await waiting.change(answeredChange(sent))).toBe('refused')
    expect(await waiting.change(unlockChange(NOW))).toBe('refused')
    expect(await waiting.change(newRequestIdChange('x', NOW))).toBe('refused')

    const locked = await phoneWith(itemFor('u1', { state: 'sending' }))
    expect(await locked.change(answeredChange(sent))).toMatchObject({
      state: 'sent',
    })
    const again = await phoneWith(itemFor('u1', { state: 'sending' }))
    expect(await again.change(unlockChange(NOW))).toMatchObject({
      state: 'waiting',
    })
    // A newer build's, never changed, whatever the answer.
    const foreign = await phoneWith(
      itemFor('u1', { state: 'sending', v: OUTBOX_V + 1 }),
    )
    expect(await foreign.change(answeredChange(sent))).toBe('refused')
    expect(await foreign.change(unlockChange(NOW))).toBe('refused')
    const refusedId = await phoneWith(itemFor('u1', { state: 'sending' }))
    const before = refusedId.now()
    const renewed = await refusedId.change(newRequestIdChange('new-id', NOW))
    expect(renewed).toMatchObject({
      state: 'waiting',
      requestId: 'new-id',
      localId: before?.localId,
    })
    expect(refusedId.backend.items.size).toBe(1)
  })

  describe('an Edit', () => {
    test.each(['waiting', 'needsLook'] as const)(
      'opens on an item %s',
      async (state) => {
        const phone = await phoneWith(itemFor('u1', { state }))
        expect(await phone.change(beginEditChange('t1', NOW))).toMatchObject({
          editing: { tab: 't1', until: NOW + EDIT_LEASE_MS },
        })
      },
    )

    test.each(['sending', 'sent'] as const)(
      'never on one %s',
      async (state) => {
        const phone = await phoneWith(itemFor('u1', { state }))
        expect(await phone.change(beginEditChange('t1', NOW))).toBe('refused')
      },
    )

    test('not while another tab’s lease holds; once it has run out, or when it is this tab’s', async () => {
      const held = await phoneWith(
        itemFor('u1', { editing: { tab: 't2', until: NOW + 1 } }),
      )
      expect(await held.change(beginEditChange('t1', NOW))).toBe('refused')
      expect(await held.change(beginEditChange('t2', NOW))).toMatchObject({
        editing: { tab: 't2' },
      })
      const lapsed = await phoneWith(
        itemFor('u1', { editing: { tab: 't2', until: NOW } }),
      )
      expect(await lapsed.change(beginEditChange('t1', NOW))).toMatchObject({
        editing: { tab: 't1' },
      })
    })

    test('never on a newer build’s item', async () => {
      const phone = await phoneWith(itemFor('u1', { v: OUTBOX_V + 1 }))
      expect(await phone.change(beginEditChange('t1', NOW))).toBe('refused')
    })

    test('is renewed and ended only by its own tab', async () => {
      const phone = await phoneWith(
        itemFor('u1', { editing: { tab: 't1', until: NOW } }),
      )
      expect(await phone.change(renewEditChange('t2', NOW))).toBe('refused')
      expect(await phone.change(renewEditChange('t1', NOW))).toMatchObject({
        editing: { tab: 't1', until: NOW + EDIT_LEASE_MS },
      })
      expect(await phone.change(endEditChange('t2', NOW))).toBe('refused')
      expect(await phone.change(endEditChange('t1', NOW))).toMatchObject({
        editing: null,
      })
    })

    test.each(['sending', 'sent'] as const)(
      'is not renewed once %s: another tab sent it while this one slept, and a lease would keep every tab from settling it',
      async (state) => {
        const phone = await phoneWith(
          itemFor('u1', { state, editing: { tab: 't1', until: NOW } }),
        )
        expect(await phone.change(renewEditChange('t1', NOW))).toBe('refused')
      },
    )
  })

  describe('replace (Book, from an Edit)', () => {
    const next = {
      booking: bookingFor({ repeat: { count: 2, unit: 'week' } }),
      display: { ...DISPLAY, assigneeName: 'Sam' },
    }

    test('by the editing tab: the booking as it now is, to go again, under the same ids', async () => {
      const item = itemFor('u1', {
        state: 'needsLook',
        problem: { code: 'INVALID_ASSIGNEE' },
        serverFailures: 2,
        retryAt: NOW + 5,
        holdUntil: NOW + 5,
        editing: { tab: 't1', until: NOW + 5 },
      })
      const phone = await phoneWith(item)
      expect(await phone.change(replaceChange('t1', next, NOW))).toStrictEqual({
        ...item,
        booking: next.booking,
        kind: 'series',
        display: next.display,
        state: 'waiting',
        problem: null,
        serverFailures: 0,
        retryAt: null,
        holdUntil: null,
        editing: null,
        // Not a Send: it hadn't waited too long.
        confirmedAt: null,
        updatedAt: NOW,
      })
    })

    test.each([
      [
        'one that needs a look for waiting too long',
        { state: 'needsLook' as const, problem: { code: 'STALE' } },
        NOW,
      ],
      ['one waiting that has waited too long', {}, NOW + STALE_AFTER_MS + 1],
      ['one whose session ended', { sessionEndedAt: NOW }, NOW + 1],
    ])(
      'on %s, is the person’s Send, for that as it stands now',
      async (_what, extra, at) => {
        const phone = await phoneWith(
          itemFor(
            'u1',
            { ...extra, editing: { tab: 't1', until: at + 5 } },
            NOW,
          ),
        )
        const replaced = await phone.change(replaceChange('t1', next, at))
        expect(replaced).toMatchObject({ state: 'waiting', confirmedAt: at })
        expect(isStale(phone.now() as OutboxItem, at)).toBe(false)
      },
    )

    test('on any other, keeps the Send it had, if any', async () => {
      const phone = await phoneWith(
        itemFor('u1', {
          confirmedAt: NOW - 5,
          editing: { tab: 't1', until: NOW + 5 },
        }),
      )
      expect(await phone.change(replaceChange('t1', next, NOW))).toMatchObject({
        confirmedAt: NOW - 5,
      })
    })

    test('an edit, then the session ends: it waits for the person’s say-so', async () => {
      const item = itemFor(
        'u1',
        { editing: { tab: 't1', until: NOW + 5 } },
        NOW,
      )
      const backend = await outboxOf('u1', [item])
      await backend.update(
        backend.owner?.epoch ?? '',
        item.localId,
        replaceChange('t1', next, NOW + 1),
      )
      setOutboxBackendForTests(backend)
      await markSessionEnded('u1', NOW + 2)
      const after = backend.items.get(item.localId) as OutboxItem
      expect(after.sessionEndedAt).toBe(NOW + 2)
      expect(isStale(after, NOW + 3)).toBe(true)
    })

    test('an edit, then three days unsent: it waits for the person’s say-so', async () => {
      const phone = await phoneWith(
        itemFor('u1', { editing: { tab: 't1', until: NOW + 5 } }, NOW),
      )
      await phone.change(replaceChange('t1', next, NOW + 1))
      const after = phone.now() as OutboxItem
      expect(isStale(after, NOW + STALE_AFTER_MS - 1)).toBe(false)
      expect(isStale(after, NOW + STALE_AFTER_MS + 1)).toBe(true)
    })

    test('never on a newer build’s item', async () => {
      const phone = await phoneWith(
        itemFor('u1', {
          v: OUTBOX_V + 1,
          editing: { tab: 't1', until: NOW + 5 },
        }),
      )
      expect(await phone.change(replaceChange('t1', next, NOW))).toBe('refused')
    })

    test('by any other tab, or with no Edit open, is refused', async () => {
      const phone = await phoneWith(
        itemFor('u1', { editing: { tab: 't2', until: NOW + 5 } }),
      )
      expect(await phone.change(replaceChange('t1', next, NOW))).toBe('refused')
      const none = await phoneWith(itemFor('u1'))
      expect(await none.change(replaceChange('t1', next, NOW))).toBe('refused')
    })

    test('put on a client or site not sent yet, only one level deep: never on one made on another, nor on itself, nor while others are made on it (2c-I)', async () => {
      // Two tabs, each with an Edit open on a new client's booking, each
      // booking it on the other's at once: the first lands, the second is
      // refused, so no ring is left that could never go.
      const lease = { tab: 't1', until: NOW + 5 }
      const first = itemFor('u1', { editing: lease })
      const second = itemFor('u1', { editing: { ...lease, tab: 't2' } })
      const elsewhere = itemFor('u1')
      const backend = await outboxOf('u1', [first, second, elsewhere])
      const epoch = backend.owner?.epoch ?? ''
      const on = (local: string) => ({
        booking: { ...next.booking, property: { local } },
        display: next.display,
      })
      expect(
        await backend.update(
          epoch,
          second.localId,
          replaceChange('t2', on(first.localId), NOW),
        ),
      ).toMatchObject({ dependsOn: first.localId })
      // On the one now made on it, or by the one others are made on.
      expect(
        await backend.update(
          epoch,
          first.localId,
          replaceChange('t1', on(second.localId), NOW),
        ),
      ).toBe('refused')
      expect(
        await backend.update(
          epoch,
          first.localId,
          replaceChange('t1', on(elsewhere.localId), NOW),
        ),
      ).toBe('refused')
      expect(
        await backend.update(
          epoch,
          first.localId,
          replaceChange('t1', on(first.localId), NOW),
        ),
      ).toBe('refused')
      expect(backend.items.get(first.localId)).toEqual(first)
    })

    test.each(['sending', 'sent'] as const)(
      'refused once it is %s: sent while it was being changed',
      async (state) => {
        const phone = await phoneWith(
          itemFor('u1', { state, editing: { tab: 't1', until: NOW + 5 } }),
        )
        expect(await phone.change(replaceChange('t1', next, NOW))).toBe(
          'refused',
        )
      },
    )

    test('a client or site not sent yet is what it then waits on, and nothing else', async () => {
      const phone = await phoneWith(
        itemFor('u1', {
          dependsOn: 'local-0',
          editing: { tab: 't1', until: NOW + 5 },
        }),
      )
      const replaced = await phone.change(replaceChange('t1', next, NOW))
      expect(replaced).not.toHaveProperty('dependsOn')
      const onLocal = await phoneWith(
        itemFor('u1', { editing: { tab: 't1', until: NOW + 5 } }),
      )
      expect(
        await onLocal.change(
          replaceChange(
            't1',
            {
              ...next,
              booking: bookingFor({ property: { local: 'local-9' } }),
            },
            NOW,
          ),
        ),
      ).toMatchObject({ dependsOn: 'local-9' })
    })
  })

  describe('a booking others are made on, changed (2c-I)', () => {
    const parent = itemFor('u1', { editing: { tab: 't1', until: NOW + 5 } })
    const child = itemFor('u1', {
      booking: bookingFor({ property: { local: parent.localId } }),
      dependsOn: parent.localId,
      display: { ...DISPLAY, assigneeName: 'Priya' },
    })
    const elsewhere = {
      ...DISPLAY,
      clientName: 'Jane Nguyen-Hall',
      clientPhone: '0400 111 222',
      addressLine: '9 Coode St',
      suburb: 'Bayswater',
      postcode: '6053',
    }

    test('rewrites their cards’ whose and where in the same transaction, never who is going', async () => {
      const backend = await outboxOf('u1', [parent, child])
      const result = await backend.update(
        backend.owner?.epoch ?? '',
        parent.localId,
        replaceChange(
          't1',
          { booking: parent.booking, display: elsewhere },
          NOW + 1,
        ),
      )
      expect(result).toMatchObject({ display: elsewhere })
      expect(backend.done).toEqual(['update'])
      expect(backend.items.get(child.localId)).toEqual({
        ...child,
        display: { ...elsewhere, assigneeName: 'Priya' },
        updatedAt: NOW + 1,
      })
    })

    test('nothing more when what it shows is the same, nor for one already sent', async () => {
      const sent = itemFor('u1', {
        dependsOn: parent.localId,
        state: 'sent',
      })
      const backend = await outboxOf('u1', [parent, child, sent])
      await backend.update(
        backend.owner?.epoch ?? '',
        parent.localId,
        replaceChange(
          't1',
          {
            booking: parent.booking,
            display: { ...DISPLAY, assigneeName: 'Sam' },
          },
          NOW + 1,
        ),
      )
      expect(backend.items.get(child.localId)).toEqual(child)
      expect(backend.items.get(sent.localId)).toEqual(sent)
    })
  })

  test('Send, on one that waited too long: only one that needs a look for that', async () => {
    const stale = await phoneWith(
      itemFor('u1', { state: 'needsLook', problem: { code: 'STALE' } }),
    )
    expect(await stale.change(confirmStaleChange(NOW))).toMatchObject({
      state: 'waiting',
      problem: null,
      confirmedAt: NOW,
    })
    const other = await phoneWith(
      itemFor('u1', { state: 'needsLook', problem: { code: 'SERVER' } }),
    )
    expect(await other.change(confirmStaleChange(NOW))).toBe('refused')
    // Sent from another tab meanwhile, the old problem still on it.
    const going = await phoneWith(
      itemFor('u1', { state: 'sending', problem: { code: 'STALE' } }),
    )
    expect(await going.change(confirmStaleChange(NOW))).toBe('refused')
  })

  describe('an Edit’s Book put back', () => {
    const before = itemFor('u1', {
      state: 'needsLook',
      problem: { code: 'SERVER' },
      editing: { tab: 't1', until: NOW + 1 },
    })
    const replaced = {
      ...before,
      state: 'waiting' as const,
      problem: null,
      editing: null,
      updatedAt: NOW,
    }

    test('goes back as the form opened on it, its Edit over', async () => {
      const phone = await phoneWith(replaced)
      expect(
        await phone.change(unreplaceChange(before, replaced, NOW + 5)),
      ).toMatchObject({
        state: 'needsLook',
        problem: { code: 'SERVER' },
        editing: null,
        updatedAt: NOW + 5,
      })
    })

    test.each([
      ['anything since that write', { updatedAt: NOW + 1 }],
      ['one no longer waiting', { state: 'sending' as const }],
    ])('refused over %s', async (_, since) => {
      const phone = await phoneWith({ ...replaced, ...since })
      expect(
        await phone.change(unreplaceChange(before, replaced, NOW + 5)),
      ).toBe('refused')
    })
  })

  describe('discard', () => {
    test.each(['waiting', 'needsLook'] as const)(
      'goes while %s',
      async (state) => {
        const phone = await phoneWith(itemFor('u1', { state }))
        expect(await phone.change(discardChange())).toBe('deleted')
        expect(phone.backend.items.size).toBe(0)
      },
    )

    test.each(['sending', 'sent'] as const)(
      'refused while %s',
      async (state) => {
        const phone = await phoneWith(itemFor('u1', { state }))
        expect(await phone.change(discardChange())).toBe('refused')
      },
    )

    test('one sent with no answer goes only when the person says it may already be booked', async () => {
      const phone = await phoneWith(itemFor('u1', { state: 'sending' }))
      expect(await phone.change(discardChange({ mayHaveGone: true }))).toBe(
        'deleted',
      )
      const sent = await phoneWith(itemFor('u1', { state: 'sent' }))
      expect(await sent.change(discardChange({ mayHaveGone: true }))).toBe(
        'refused',
      )
    })

    test('a newer build’s item can be discarded, though never changed', async () => {
      const phone = await phoneWith(itemFor('u1', { v: OUTBOX_V + 1 }))
      expect(await phone.change(discardChange())).toBe('deleted')
      // Whatever a newer build keeps, or doesn't, where a lease goes.
      const bare = await phoneWith({
        ...itemFor('u1', { v: OUTBOX_V + 1 }),
        editing: undefined as never,
      })
      expect(
        await bare.change(discardChange({ from: { tab: 't1', now: NOW } })),
      ).toBe('deleted')
    })

    test('refused while an Edit is open in another tab, until its lease runs out; never for the tab’s own', async () => {
      const editing = { tab: 't2', until: NOW + 1 }
      const phone = await phoneWith(itemFor('u1', { editing }))
      expect(
        await phone.change(discardChange({ from: { tab: 't1', now: NOW } })),
      ).toBe('refused')
      expect(
        await phone.change(discardChange({ from: { tab: 't2', now: NOW } })),
      ).toBe('deleted')
      const lapsed = await phoneWith(itemFor('u1', { editing }))
      expect(
        await lapsed.change(
          discardChange({ from: { tab: 't1', now: NOW + 1 } }),
        ),
      ).toBe('deleted')
    })

    test('takes the bookings made after it on it, and theirs, in one go; nothing else', async () => {
      const parent = itemFor('u1')
      const child = itemFor('u1', { dependsOn: parent.localId })
      const grandchild = itemFor('u1', { dependsOn: child.localId })
      const unrelated = itemFor('u1')
      const backend = await outboxOf('u1', [
        parent,
        child,
        grandchild,
        unrelated,
      ])
      const result = await backend.update(
        backend.owner?.epoch ?? '',
        parent.localId,
        discardChange(),
      )
      expect(result).toBe('deleted')
      expect([...backend.items.keys()]).toEqual([unrelated.localId])
      expect(backend.done).toEqual(['update'])
    })

    test('never takes one of those that is itself sending', async () => {
      const parent = itemFor('u1')
      const child = itemFor('u1', {
        dependsOn: parent.localId,
        state: 'sending',
      })
      const backend = await outboxOf('u1', [parent, child])
      await backend.update(
        backend.owner?.epoch ?? '',
        parent.localId,
        discardChange(),
      )
      expect([...backend.items.keys()]).toEqual([child.localId])
    })
  })

  describe('its checks (2c-J)', () => {
    const P = (id: string) => id as Id<'properties'>
    const C = (id: string) => id as Id<'clients'>
    const R = (id: string) => id as Id<'recurrences'>
    const J = (id: string) => id as Id<'jobs'>
    const DAY = Date.UTC(2026, 9, 27, 1)
    const KEPT: ItemChecks = {
      dismissed: [C('c1')],
      seen: [{ propertyId: P('p1'), at: DAY - 3_600_000, jobId: J('j1') }],
      seenSeries: [R('r1')],
      sentPast: true,
    }
    const PRESS: ItemChecks = {
      dismissed: [C('c2')],
      seen: [{ propertyId: P('p1'), at: DAY + 3_600_000 }],
      seenSeries: [R('r2')],
    }
    const editingOf = (extra: Partial<OutboxItem> = {}) =>
      itemFor('u1', {
        checks: KEPT,
        editing: { tab: 't1', until: NOW + 5 },
        ...extra,
      })
    const edited = (extra: Partial<Parameters<typeof replaceChange>[1]>) => ({
      booking: bookingFor(),
      display: DISPLAY,
      checks: PRESS,
      timezone: 'Australia/Perth',
      ...extra,
    })

    test('an Edit’s Book at the same site on the same day keeps everything it was booked past, with its own', async () => {
      const phone = await phoneWith(editingOf())
      const replaced = await phone.change(
        replaceChange(
          't1',
          // Two hours later, the same day in Perth.
          edited({ booking: bookingFor({ scheduledAt: DAY + 7_200_000 }) }),
          NOW,
        ),
      )
      expect(replaced).toMatchObject({
        checks: {
          dismissed: [C('c2'), C('c1')],
          seen: [PRESS.seen[0], KEPT.seen[0]],
          seenSeries: [R('r2'), R('r1')],
          sentPast: true,
        },
      })
    })

    test.each([
      ['at another site', { property: { propertyId: P('p2') } }],
      [
        'on another day in the business’s zone',
        // 1am UTC is 9am in Perth; a day on is another day there.
        { scheduledAt: DAY + 86_400_000 },
      ],
    ])(
      'an Edit’s Book %s keeps its clients, but none of the work: nothing else was shown for there',
      async (_what, change) => {
        const phone = await phoneWith(editingOf())
        const replaced = await phone.change(
          replaceChange('t1', edited({ booking: bookingFor(change) }), NOW),
        )
        expect(replaced).toMatchObject({
          checks: {
            dismissed: [C('c2'), C('c1')],
            seen: PRESS.seen,
            seenSeries: PRESS.seenSeries,
          },
        })
        expect((replaced as OutboxItem).checks).not.toHaveProperty('sentPast')
      },
    )

    test('a day goes by the business’s zone: the same UTC date can be another day there', async () => {
      // 1am UTC and 5pm UTC the same date: 9am and 1am the next day in Perth.
      const phone = await phoneWith(editingOf())
      const replaced = await phone.change(
        replaceChange(
          't1',
          edited({
            booking: bookingFor({ scheduledAt: DAY + 16 * 3_600_000 }),
          }),
          NOW,
        ),
      )
      expect((replaced as OutboxItem).checks?.seen).toEqual(PRESS.seen)
    })

    test('an Edit’s Book clears a refusal with the problem it made', async () => {
      const phone = await phoneWith(
        editingOf({
          state: 'needsLook',
          problem: { code: 'SITE_BOOKED', refusal: BOOKED },
        }),
      )
      expect(
        await phone.change(replaceChange('t1', edited({}), NOW)),
      ).toMatchObject({ state: 'waiting', problem: null })
    })

    test('an Edit’s Book on one kept with none keeps the press’s; a press with none keeps none', async () => {
      const none = await phoneWith(editingOf({ checks: undefined }))
      expect(
        await none.change(replaceChange('t1', edited({}), NOW)),
      ).toMatchObject({ checks: PRESS })
      const pressed = await phoneWith(editingOf())
      const replaced = await pressed.change(
        replaceChange('t1', edited({ checks: undefined }), NOW),
      )
      expect(replaced).not.toHaveProperty('checks')
    })

    const BOOKED: CheckRefusal = {
      code: 'SITE_BOOKED',
      rows: [
        {
          propertyId: P('p1'),
          at: DAY,
          scheduledAt: DAY,
          series: R('r3'),
          jobId: J('j3'),
          jobNumber: 123,
        },
      ],
      more: [{ propertyId: P('p1'), at: DAY + 60_000 }],
    }
    const MATCHED: CheckRefusal = {
      code: 'MATCHED_CLIENT',
      candidates: [
        {
          clientId: C('c5'),
          name: 'Jane Nguyen',
          evidence: ['mobile'],
          auto: false,
        },
      ],
      more: [C('c6')],
    }
    const refusedFor = (refusal: CheckRefusal, extra = {}) =>
      itemFor('u1', {
        state: 'needsLook',
        problem: { code: refusal.code, refusal },
        checks: { dismissed: [C('c1')], seen: [], seenSeries: [] },
        attempts: 2,
        serverFailures: 1,
        ...extra,
      })

    test('Send past a double booking: it goes again under the same ids, with every row and the rest as seen, and says it was sent past', async () => {
      const item = refusedFor(BOOKED)
      const phone = await phoneWith(item)
      expect(await phone.change(sendPastChange(BOOKED, NOW))).toStrictEqual({
        ...item,
        state: 'waiting',
        problem: null,
        retryAt: null,
        holdUntil: null,
        updatedAt: NOW,
        checks: {
          dismissed: [C('c1')],
          seen: [
            { propertyId: P('p1'), at: DAY, jobId: J('j3') },
            { propertyId: P('p1'), at: DAY + 60_000 },
          ],
          seenSeries: [R('r3')],
          sentPast: true,
        },
      })
    })

    test('Send past a Recurring Job: its series and the rest go as seen', async () => {
      const repeats: CheckRefusal = {
        code: 'SITE_REPEATS',
        series: [{ recurrenceId: R('r4'), propertyId: P('p1') }],
        more: [R('r5')],
      }
      const phone = await phoneWith(refusedFor(repeats))
      expect(await phone.change(sendPastChange(repeats, NOW))).toMatchObject({
        state: 'waiting',
        checks: { seenSeries: [R('r4'), R('r5')], sentPast: true },
      })
    })

    test('a fix goes once: a second tap, or one in another tab on the sheet as it was, changes nothing', async () => {
      const phone = await phoneWith(refusedFor(BOOKED))
      expect(await phone.change(sendPastChange(BOOKED, NOW))).toMatchObject({
        state: 'waiting',
      })
      expect(await phone.change(sendPastChange(BOOKED, NOW + 1))).toBe(
        'refused',
      )
      expect(await phone.change(bookAsNewChange(MATCHED, NOW + 1))).toBe(
        'refused',
      )
    })

    test('a fix is for the refusal shown alone: refused for another since, it changes nothing', async () => {
      const other: CheckRefusal = {
        ...BOOKED,
        rows: [{ ...BOOKED.rows[0], jobNumber: 124 }],
      }
      const phone = await phoneWith(refusedFor(other))
      expect(await phone.change(sendPastChange(BOOKED, NOW))).toBe('refused')
      // Of another class.
      const matched = await phoneWith(refusedFor(MATCHED))
      expect(await matched.change(sendPastChange(MATCHED, NOW))).toBe('refused')
      const booked = await phoneWith(refusedFor(BOOKED))
      expect(await booked.change(bookAsNewChange(BOOKED, NOW))).toBe('refused')
    })

    test('a fix on one that has waited too long counts as the person’s Send', async () => {
      // Kept at 1,000 (`itemFor`), looked at three days and a moment later.
      const late = 1_000 + STALE_AFTER_MS + 1
      const phone = await phoneWith(refusedFor(BOOKED))
      expect(await phone.change(sendPastChange(BOOKED, late))).toMatchObject({
        confirmedAt: late,
      })
    })

    test('Book as a new client: every client the server named, and the rest, go as dismissed', async () => {
      const phone = await phoneWith(refusedFor(MATCHED))
      expect(await phone.change(bookAsNewChange(MATCHED, NOW))).toMatchObject({
        state: 'waiting',
        problem: null,
        checks: { dismissed: [C('c1'), C('c5'), C('c6')] },
      })
    })

    test('Book on a client: the booking and its card as given, under the same ids; nothing more dismissed, so a site of theirs there by then is still found', async () => {
      const item = refusedFor(MATCHED)
      const phone = await phoneWith(item)
      const next = {
        booking: bookingFor({ property: { propertyId: P('p9') } }),
        display: { ...DISPLAY, clientName: 'Jane Nguyen' },
        clientId: C('c5'),
      }
      expect(
        await phone.change(bookOnChange(MATCHED, () => next, NOW)),
      ).toStrictEqual({
        ...item,
        booking: next.booking,
        display: next.display,
        state: 'waiting',
        problem: null,
        retryAt: null,
        holdUntil: null,
        updatedAt: NOW,
      })
      expect(
        await phone.change(bookOnChange(MATCHED, () => next, NOW + 1)),
      ).toBe('refused')
    })

    test('Book on is made of the booking as the phone holds it at the change, never as the sheet drew it: an Edit saved in another tab since, refused the same, is booked on, not undone', async () => {
      const drawn = refusedFor(MATCHED)
      // Changed in another tab since (its notes and time), refused again for
      // the same client, in the same words.
      const saved = {
        ...drawn,
        booking: { ...drawn.booking, notes: 'Dog in yard', scheduledAt: DAY },
        updatedAt: drawn.updatedAt + 5,
      }
      const phone = await phoneWith(saved)
      const made: Array<OutboxItem> = []
      const build = (stored: OutboxItem) => {
        made.push(stored)
        return {
          booking: { ...stored.booking, property: { propertyId: P('p9') } },
          display: { ...stored.display, clientName: 'Jane Nguyen' },
          clientId: C('c5'),
        }
      }
      expect(
        await phone.change(bookOnChange(MATCHED, build, NOW)),
      ).toMatchObject({
        state: 'waiting',
        booking: {
          notes: 'Dog in yard',
          scheduledAt: DAY,
          property: { propertyId: P('p9') },
        },
      })
      expect(made.map((item) => item.booking.notes)).toEqual(['Dog in yard'])
      // Nothing made of it: nothing changes.
      const again = await phoneWith(refusedFor(MATCHED))
      expect(await again.change(bookOnChange(MATCHED, () => null, NOW))).toBe(
        'refused',
      )
    })

    test('Book on rewrites the cards of the bookings made on it', async () => {
      const parent = refusedFor(MATCHED)
      const child = itemFor('u1', {
        dependsOn: parent.localId,
        booking: bookingFor({ property: { local: parent.localId } }),
      })
      const backend = await outboxOf('u1', [parent, child])
      const display = {
        ...DISPLAY,
        clientName: 'Jane Nguyen',
        addressLine: '9 Elm St',
      }
      await backend.update(
        backend.owner?.epoch ?? '',
        parent.localId,
        bookOnChange(
          MATCHED,
          () => ({
            booking: bookingFor({ property: { propertyId: P('p9') } }),
            display,
            clientId: C('c5'),
          }),
          NOW,
        ),
      )
      expect(backend.items.get(child.localId)?.display).toMatchObject({
        clientName: 'Jane Nguyen',
        addressLine: '9 Elm St',
      })
    })
  })
})

describe('a booking the server moved (2c-J J3)', () => {
  const C = (id: string) => id as Id<'clients'>
  const P = (id: string) => id as Id<'properties'>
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
  const LINE = 'Caller’s number: 0499 888 777'
  const APPLIED = {
    clientId: C('c-jane'),
    evidence: ['name' as const, 'email' as const],
  }
  const TYPED = { property: JANE_TYPED, notes: 'Side gate', line: LINE }
  /** Moved onto a new site of Jane's, the caller line first in its notes,
   * then refused for her once more (another phone made her site there). */
  const AGAIN: CheckRefusal = {
    code: 'MATCHED_CLIENT',
    candidates: [
      {
        clientId: C('c-jane'),
        name: 'Jane Nguyen',
        propertyId: P('p-jane'),
        evidence: ['site'],
        auto: true,
      },
    ],
    more: [C('c-more')],
  }
  function moved(extra: Partial<OutboxItem> = {}): OutboxItem {
    return itemFor('u1', {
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
        notes: `${LINE}\nSide gate`,
      }),
      display: { ...DISPLAY, clientName: 'Jane Nguyen', clientPhone: '' },
      applied: APPLIED,
      typed: TYPED,
      state: 'needsLook',
      problem: { code: 'MATCHED_CLIENT', refusal: AGAIN },
      checks: { dismissed: [C('c-ray')], seen: [], seenSeries: [] },
      ...extra,
    })
  }
  async function phoneWith(...items: Array<OutboxItem>) {
    const backend = await outboxOf('u1', items)
    const epoch = backend.owner?.epoch ?? ''
    return {
      backend,
      change: (fn: Parameters<typeof backend.update>[2], localId: string) =>
        backend.update(epoch, localId, fn),
    }
  }

  describe('the move as it lands (`rewriteChange`)', () => {
    const REFUSAL: CheckRefusal = { ...AGAIN, more: undefined }
    delete (REFUSAL as { more?: unknown }).more
    const sending = () =>
      itemFor('u1', {
        booking: bookingFor({ property: JANE_TYPED }),
        state: 'sending',
        attempts: 1,
        updatedAt: NOW,
      })
    const next = {
      booking: bookingFor({ property: { propertyId: P('p-jane') } }),
      display: { ...DISPLAY, clientName: 'Jane Nguyen' },
      applied: APPLIED,
      typed: { property: JANE_TYPED, notes: '' },
    }

    test('unchanged since it was marked: moved, back to waiting, nothing counted', async () => {
      const begun = sending()
      const phone = await phoneWith(begun)
      expect(
        await phone.change(
          rewriteChange(begun, next, REFUSAL, NOW + 5),
          begun.localId,
        ),
      ).toStrictEqual({
        ...begun,
        booking: next.booking,
        display: next.display,
        applied: APPLIED,
        typed: next.typed,
        state: 'waiting',
        problem: null,
        holdUntil: null,
        retryAt: null,
        updatedAt: NOW + 5,
      })
    })

    test('changed since, even in the same millisecond: a look for the refusal instead', async () => {
      const begun = sending()
      const changed = { ...begun, sessionEndedAt: NOW }
      const phone = await phoneWith(changed)
      expect(
        await phone.change(
          rewriteChange(begun, next, REFUSAL, NOW + 5),
          begun.localId,
        ),
      ).toMatchObject({
        state: 'needsLook',
        booking: begun.booking,
        problem: { code: 'MATCHED_CLIENT', refusal: REFUSAL },
        updatedAt: NOW + 5,
      })
    })

    test('no longer this attempt’s: nothing changes', async () => {
      const begun = sending()
      for (const now of [
        { ...begun, state: 'waiting' as const },
        { ...begun, attempts: 2 },
      ]) {
        const phone = await phoneWith(now)
        expect(
          await phone.change(
            rewriteChange(begun, next, REFUSAL, NOW + 5),
            begun.localId,
          ),
        ).toBe('refused')
      }
    })

    test('the cards of those made on it follow, in the same transaction', async () => {
      const begun = sending()
      const child = itemFor('u1', {
        dependsOn: begun.localId,
        booking: bookingFor({ property: { local: begun.localId } }),
      })
      const phone = await phoneWith(begun, child)
      await phone.change(
        rewriteChange(begun, next, REFUSAL, NOW + 5),
        begun.localId,
      )
      expect(phone.backend.items.get(child.localId)?.display).toMatchObject({
        clientName: 'Jane Nguyen',
      })
    })
  })

  test('Book on the client it was moved onto: the move and what was typed stand, and no second caller line', async () => {
    const item = moved()
    const phone = await phoneWith(item)
    const next = {
      booking: {
        ...item.booking,
        property: { propertyId: P('p-jane') },
      },
      display: item.display,
      clientId: C('c-jane'),
    }
    expect(
      await phone.change(
        bookOnChange(AGAIN, () => next, NOW),
        item.localId,
      ),
    ).toMatchObject({
      state: 'waiting',
      applied: APPLIED,
      typed: TYPED,
      booking: { notes: `${LINE}\nSide gate` },
    })
  })

  test('Book on any other client: the move and what was typed go, the caller line stays', async () => {
    const item = moved()
    const phone = await phoneWith(item)
    const next = {
      booking: { ...item.booking, property: { propertyId: P('p-ann') } },
      display: { ...item.display, clientName: 'Ann Bell' },
      clientId: C('c-ann'),
    }
    const after = await phone.change(
      bookOnChange(AGAIN, () => next, NOW),
      item.localId,
    )
    expect(after).toMatchObject({
      state: 'waiting',
      booking: { notes: `${LINE}\nSide gate` },
    })
    expect(after).not.toHaveProperty('applied')
    expect(after).not.toHaveProperty('typed')
  })

  test('Book as a new client: back as typed, its card and notes too, past every client named, the rest and the one it was moved onto', async () => {
    const item = moved()
    const phone = await phoneWith(item)
    const after = await phone.change(bookAsNewChange(AGAIN, NOW), item.localId)
    expect(after).toMatchObject({
      state: 'waiting',
      problem: null,
      booking: { property: JANE_TYPED, notes: 'Side gate' },
      display: {
        clientName: 'Jane Nguyen',
        clientPhone: '0499 888 777',
        addressLine: '12 Wattle St',
        suburb: 'Bayswater',
        assigneeName: DISPLAY.assigneeName,
      },
      checks: { dismissed: [C('c-ray'), C('c-jane'), C('c-more')] },
    })
    expect(after).not.toHaveProperty('applied')
    expect(after).not.toHaveProperty('typed')
  })

  test('Book as a new client leaves a caller line the person has changed since, and notes that were only the line go', async () => {
    const edited = moved({
      booking: { ...moved().booking, notes: `${LINE} (her husband)\nGate` },
    })
    const phone = await phoneWith(edited)
    expect(
      await phone.change(bookAsNewChange(AGAIN, NOW), edited.localId),
    ).toMatchObject({ booking: { notes: `${LINE} (her husband)\nGate` } })
    const only = moved({ booking: { ...moved().booking, notes: LINE } })
    const other = await phoneWith(only)
    const after = await other.change(bookAsNewChange(AGAIN, NOW), only.localId)
    expect(typeof after === 'object' && after.booking).not.toHaveProperty(
      'notes',
    )
  })

  test('Send past a double booking keeps the move', async () => {
    const BOOKED: CheckRefusal = {
      code: 'SITE_BOOKED',
      rows: [{ propertyId: P('p-jane'), at: NOW, scheduledAt: NOW }],
    }
    const item = moved({ problem: { code: 'SITE_BOOKED', refusal: BOOKED } })
    const phone = await phoneWith(item)
    expect(
      await phone.change(sendPastChange(BOOKED, NOW), item.localId),
    ).toMatchObject({ state: 'waiting', applied: APPLIED, typed: TYPED })
  })

  test('an Edit keeping where it goes keeps the move; one putting it elsewhere drops it, and every client booked past stays booked past', async () => {
    const item = moved({ editing: { tab: 'tab-a', until: NOW + 60_000 } })
    const same = await phoneWith(item)
    expect(
      await same.change(
        replaceChange(
          'tab-a',
          {
            booking: { ...item.booking, notes: 'Side gate, dog' },
            display: item.display,
            checks: { dismissed: [], seen: [], seenSeries: [] },
          },
          NOW,
        ),
        item.localId,
      ),
    ).toMatchObject({ applied: APPLIED, typed: TYPED })
    const elsewhere = await phoneWith(item)
    const after = await elsewhere.change(
      replaceChange(
        'tab-a',
        {
          booking: bookingFor({ property: { propertyId: P('p1') } }),
          display: DISPLAY,
          checks: { dismissed: [], seen: [], seenSeries: [] },
        },
        NOW,
      ),
      item.localId,
    )
    expect(after).toMatchObject({ checks: { dismissed: [C('c-ray')] } })
    expect(after).not.toHaveProperty('applied')
    expect(after).not.toHaveProperty('typed')
  })

  describe('its flag', () => {
    // One time for every booking of a test, so a chain's flags end together.
    let at = 0
    beforeEach(() => {
      at = Date.now() - 60_000
    })
    const sentAt = () => at
    const sentMoved = () =>
      itemFor('u1', {
        state: 'sent',
        sentAt: sentAt(),
        result: { id: 'job-jane' },
        booking: bookingFor({ property: { propertyId: P('p-jane') } }),
        applied: APPLIED,
        typed: TYPED,
      })

    test('Got it marks every booking of its chain, and nobody else’s', async () => {
      const parent = sentMoved()
      const child = itemFor('u1', {
        dependsOn: parent.localId,
        state: 'sent',
        sentAt: sentAt(),
        result: { id: 'job-child' },
      })
      const waitingChild = itemFor('u1', { dependsOn: parent.localId })
      const other = sentMoved()
      const backend = await outboxOf('u1', [parent, child, waitingChild, other])
      await pageFor(backend, 'u1')
      const changed = vi.fn()
      const stop = onOutboxChanged(changed)
      expect(await markGotIt(child.localId, 'u1')).toBe(true)
      stop()
      for (const each of [parent, child]) {
        expect(backend.items.get(each.localId)?.gotIt).toBe(true)
      }
      // One not sent yet is left as it was, `updatedAt` too: an Edit's
      // Discard still puts it back, and it carries no Got it to a move of
      // its own. Sent later, it is no more flagged for its parent's move.
      expect(backend.items.get(waitingChild.localId)).toEqual(waitingChild)
      const later = {
        ...waitingChild,
        state: 'sent' as const,
        sentAt: sentAt(),
        result: { id: 'job-later' },
      }
      const all = [...backend.items.values()].map((each) =>
        each.localId === later.localId ? later : each,
      )
      expect(flagOf(later, all, Date.now())).toBeNull()
      expect(backend.items.get(other.localId)).not.toHaveProperty('gotIt')
      expect(changed).toHaveBeenCalled()
      // Someone else's chain: nothing.
      expect(await markGotIt(other.localId, 'u2')).toBe(true)
      expect(backend.items.get(other.localId)).not.toHaveProperty('gotIt')
    })

    test('keeps its chain through the ten minutes’ forget, until Got it, or seven days', async () => {
      const parent = sentMoved()
      const child = itemFor('u1', {
        dependsOn: parent.localId,
        state: 'sent',
        sentAt: sentAt(),
        result: { id: 'job-child' },
      })
      const phone = await phoneWith(parent, child)
      const now = Date.now()
      for (const each of [parent, child]) {
        expect(await phone.change(forgetSentChange(now), each.localId)).toBe(
          'refused',
        )
      }
      expect(
        await phone.change(
          forgetSentChange(parent.sentAt! + FLAG_KEEP_MS),
          child.localId,
        ),
      ).toBe('deleted')
      // Got it marks the chain; one made on it after is never flagged for it.
      const gotIt = await phoneWith({ ...parent, gotIt: true }, child)
      for (const each of [parent, child]) {
        expect(await gotIt.change(forgetSentChange(now), each.localId)).toBe(
          'deleted',
        )
      }
    })

    test('kept by the page load’s sweep with its chain, as sent before this load', async () => {
      const parent = sentMoved()
      const child = itemFor('u1', {
        dependsOn: parent.localId,
        state: 'sent',
        sentAt: sentAt(),
        result: { id: 'job-child' },
      })
      const old = { ...sentMoved(), sentAt: Date.now() - FLAG_KEEP_MS - 1 }
      const done = { ...sentMoved(), gotIt: true as const }
      const backend = await outboxOf('u1', [parent, child, old, done])
      await pageFor(backend, 'u1')
      expect([...backend.items.keys()].sort()).toEqual(
        [parent.localId, child.localId].sort(),
      )
      const read = await peekOutbox()
      expect(
        read !== 'error' && read.items.map((i) => i.localId).sort(),
      ).toEqual([parent.localId, child.localId].sort())
      expect(sentBeforeThisLoad(parent)).toBe(true)
    })

    test('a sign-out, someone else signing in, or a business left still takes it', async () => {
      const item = sentMoved()
      const backend = await outboxOf('u1', [item])
      await pageFor(backend, 'u1')
      await wipeOutboxForBusiness({ businessId: B1 }, 'u1', 'no-access')
      expect(backend.items.size).toBe(0)
      const again = await outboxOf('u1', [sentMoved()])
      await pageFor(again, 'u2')
      expect(again.items.size).toBe(0)
    })
  })

  describe('"Book as a new client instead"’s answer (2c-J J4)', () => {
    let at = 0
    beforeEach(() => {
      at = Date.now() - 60_000
    })
    const sentMoved = (extra: Partial<OutboxItem> = {}) =>
      itemFor('u1', {
        state: 'sent',
        sentAt: at,
        result: { id: 'job-jane' },
        booking: bookingFor({ property: { propertyId: P('p-jane') } }),
        applied: APPLIED,
        typed: TYPED,
        ...extra,
      })
    const chainOn = (parent: OutboxItem) =>
      itemFor('u1', {
        dependsOn: parent.localId,
        state: 'sent',
        sentAt: at,
        result: { id: 'job-child' },
      })

    test('put back (or answered as done): every booking of its chain, sent and the person’s, in one transaction; a refusal kept before goes', async () => {
      const parent = sentMoved({ putBackRefused: 'JOB_MOVED' })
      const child = chainOn(parent)
      const waitingChild = itemFor('u1', { dependsOn: parent.localId })
      const other = sentMoved()
      const backend = await outboxOf('u1', [parent, child, waitingChild, other])
      await pageFor(backend, 'u1')
      const changed = vi.fn()
      const stop = onOutboxChanged(changed)
      const before = backend.done.length
      expect(await markPutBack(child.localId, 'u1', { putBack: true })).toBe(
        true,
      )
      stop()
      expect(backend.done.slice(before)).toEqual(['updateWhere'])
      for (const each of [parent, child]) {
        const now = backend.items.get(each.localId)
        expect(now?.putBack).toBe(true)
        expect(now).not.toHaveProperty('putBackRefused')
        expect(flagOf(now!, [...backend.items.values()], Date.now())).toBeNull()
      }
      // One not sent yet is left as it is, and is never flagged once sent:
      // the booking it was made on was put back.
      expect(backend.items.get(waitingChild.localId)).toEqual(waitingChild)
      const later = {
        ...waitingChild,
        state: 'sent' as const,
        sentAt: at,
        result: { id: 'job-later' },
      }
      const all = [...backend.items.values()].map((each) =>
        each.localId === later.localId ? later : each,
      )
      expect(flagOf(later, all, Date.now())).toBeNull()
      expect(backend.items.get(other.localId)).toEqual(other)
      expect(changed).toHaveBeenCalled()
      // Someone else's: nothing.
      expect(await markPutBack(other.localId, 'u2', { putBack: true })).toBe(
        true,
      )
      expect(backend.items.get(other.localId)).toEqual(other)
    })

    test('put back with the others of the same caller the server carried (`with`): those too, sent and the person’s; never for NOT_ALLOWED, nor for a refusal of the one tapped as moved since (JOB_MOVED: gone from the site, it leaves them free to go)', async () => {
      const tapped = sentMoved()
      const mate = sentMoved({ result: { id: 'job-mate' } })
      const unsent = itemFor('u1', { applied: APPLIED, typed: TYPED })
      const theirs = itemFor('u2', {
        state: 'sent',
        sentAt: at,
        result: { id: 'job-theirs' },
        applied: APPLIED,
        typed: TYPED,
      })
      const backend = await outboxOf('u1', [tapped, mate, unsent, theirs])
      await pageFor(backend, 'u1')
      const all = () => [...backend.items.values()]
      for (const mark of [
        { refused: 'JOB_MOVED' as const, with: [mate.localId] },
        { noMove: true as const, with: [mate.localId] },
      ]) {
        await markPutBack(tapped.localId, 'u1', mark)
        expect(backend.items.get(mate.localId)).toEqual(mate)
      }
      expect(
        await markPutBack(tapped.localId, 'u1', {
          putBack: true,
          with: [mate.localId, unsent.localId, theirs.localId],
        }),
      ).toBe(true)
      for (const each of [tapped, mate]) {
        expect(backend.items.get(each.localId)?.putBack).toBe(true)
        expect(
          flagOf(backend.items.get(each.localId)!, all(), Date.now()),
        ).toBe(null)
      }
      expect(backend.items.get(unsent.localId)).toEqual(unsent)
      expect(backend.items.get(theirs.localId)).toEqual(theirs)
    })

    test('refused, with the others of the same caller the server would have carried (`with`, R7-1): each keeps that it was booked the same way (JOB_HAS_FOLLOW_UPS), whatever the code, as PestM8 refuses them so while the one tapped stays, their flags kept; a refusal of its own kept; never another person’s, nor one not sent', async () => {
      for (const code of [
        'JOB_HAS_FOLLOW_UPS',
        'JOB_IN_SERIES',
        'JOB_HAS_REPORT',
        'JOB_INVOICED',
        'JOB_PAID',
        'NO_ACCESS',
      ] as const) {
        const tapped = sentMoved()
        const mate = sentMoved({ result: { id: 'job-mate' } })
        const madeOnMate = chainOn(mate)
        const ownRefusal = sentMoved({
          result: { id: 'job-own' },
          putBackRefused: 'JOB_PAID',
        })
        const unsent = itemFor('u1', { applied: APPLIED, typed: TYPED })
        const theirs = itemFor('u2', {
          state: 'sent',
          sentAt: at,
          result: { id: 'job-theirs' },
          applied: APPLIED,
          typed: TYPED,
        })
        const backend = await outboxOf('u1', [
          tapped,
          mate,
          madeOnMate,
          ownRefusal,
          unsent,
          theirs,
        ])
        await pageFor(backend, 'u1')
        expect(
          await markPutBack(tapped.localId, 'u1', {
            refused: code,
            with: [
              mate.localId,
              madeOnMate.localId,
              ownRefusal.localId,
              unsent.localId,
              theirs.localId,
            ],
          }),
        ).toBe(true)
        expect(backend.items.get(tapped.localId)?.putBackRefused).toBe(code)
        const all = [...backend.items.values()]
        for (const each of [mate, madeOnMate]) {
          const now = backend.items.get(each.localId)!
          expect(now.putBackRefused).toBe('JOB_HAS_FOLLOW_UPS')
          expect(now.updatedAt).toBeGreaterThan(each.updatedAt)
          expect(flagOf(now, all, Date.now())).not.toBeNull()
        }
        expect(backend.items.get(ownRefusal.localId)).toEqual(ownRefusal)
        expect(backend.items.get(unsent.localId)).toEqual(unsent)
        expect(backend.items.get(theirs.localId)).toEqual(theirs)
      }
    })

    test('NOT_ALLOWED: that booking alone, its flag gone; the rest of its chain still flagged', async () => {
      const parent = sentMoved()
      const child = chainOn(parent)
      const backend = await outboxOf('u1', [parent, child])
      await pageFor(backend, 'u1')
      expect(await markPutBack(child.localId, 'u1', { noMove: true })).toBe(
        true,
      )
      const all = [...backend.items.values()]
      expect(backend.items.get(child.localId)?.noMove).toBe(true)
      expect(backend.items.get(parent.localId)).toEqual(parent)
      expect(flagOf(backend.items.get(child.localId)!, all, Date.now())).toBe(
        null,
      )
      expect(
        flagOf(backend.items.get(parent.localId)!, all, Date.now()),
      ).not.toBeNull()
    })

    test('refused: on every booking of the chain, the flag kept until Got it, and kept through a reload', async () => {
      const parent = sentMoved()
      const child = chainOn(parent)
      const backend = await outboxOf('u1', [parent, child])
      await pageFor(backend, 'u1')
      expect(
        await markPutBack(parent.localId, 'u1', {
          refused: 'JOB_HAS_FOLLOW_UPS',
        }),
      ).toBe(true)
      for (const each of [parent, child]) {
        expect(backend.items.get(each.localId)?.putBackRefused).toBe(
          'JOB_HAS_FOLLOW_UPS',
        )
      }
      const all = [...backend.items.values()]
      expect(flagOf(all[0], all, Date.now())).not.toBeNull()
      // The same again changes nothing, `updatedAt` included.
      const stamped = backend.items.get(parent.localId)!.updatedAt
      const changed = vi.fn()
      const stop = onOutboxChanged(changed)
      await markPutBack(parent.localId, 'u1', { refused: 'JOB_HAS_FOLLOW_UPS' })
      stop()
      expect(changed).not.toHaveBeenCalled()
      expect(backend.items.get(parent.localId)?.updatedAt).toBe(stamped)
      // A page load later: still there, and its chain kept for its flag.
      await pageFor(backend, 'u1')
      const read = await peekOutbox()
      expect(
        read !== 'error' &&
          read.items.map((each) => each.putBackRefused).sort(),
      ).toEqual(['JOB_HAS_FOLLOW_UPS', 'JOB_HAS_FOLLOW_UPS'])
    })

    test('refused for a reason of the job tapped alone (its report, invoice, payment, move or Recurring Job): that code on it; on every other of the chain, that it was booked with one that stays (`JOB_HAS_FOLLOW_UPS`), so none says its own job has what it hasn’t, or, the one tapped moved since, only that one booked with it was (`BOOKED_WITH_MOVED`), never that it is still there; who may edit stands for each', async () => {
      for (const [code, others] of [
        ['JOB_HAS_REPORT', 'JOB_HAS_FOLLOW_UPS'],
        ['JOB_MOVED', 'BOOKED_WITH_MOVED'],
        ['JOB_IN_SERIES', 'JOB_HAS_FOLLOW_UPS'],
        ['JOB_INVOICED', 'JOB_HAS_FOLLOW_UPS'],
        ['JOB_PAID', 'JOB_HAS_FOLLOW_UPS'],
      ] as const) {
        const parent = sentMoved()
        const child = chainOn(parent)
        const backend = await outboxOf('u1', [parent, child])
        await pageFor(backend, 'u1')
        expect(await markPutBack(child.localId, 'u1', { refused: code })).toBe(
          true,
        )
        expect(backend.items.get(child.localId)?.putBackRefused).toBe(code)
        expect(backend.items.get(parent.localId)?.putBackRefused).toBe(others)
      }
      const parent = sentMoved()
      const child = chainOn(parent)
      const backend = await outboxOf('u1', [parent, child])
      await pageFor(backend, 'u1')
      await markPutBack(parent.localId, 'u1', { refused: 'NO_ACCESS' })
      for (const each of [parent, child]) {
        expect(backend.items.get(each.localId)?.putBackRefused).toBe(
          'NO_ACCESS',
        )
      }
    })

    test('storage not answering: noted, and false', async () => {
      const item = sentMoved()
      const backend = await outboxOf('u1', [item])
      await pageFor(backend, 'u1')
      backend.unavailable = true
      expect(await markPutBack(item.localId, 'u1', { putBack: true })).toBe(
        false,
      )
      expect(notes('outbox-store-failed')).toEqual([{ op: 'put-back' }])
    })
  })
})

describe('storage that fails', () => {
  test('is an error, never a refusal', async () => {
    const backend = await outboxOf('u1', [itemFor('u1')])
    await pageFor(backend, 'u1')
    const [item] = [...backend.items.values()]
    backend.unavailable = true

    expect(
      await changeOutboxItem('beginSend', item.localId, beginSendChange(NOW)),
    ).toBe('error')
    expect(await keepOutboxItem(itemFor('u1'))).toBe('error')
    expect(notes('outbox-store-failed')).toEqual([
      { op: 'beginSend' },
      { op: 'keep' },
    ])
  })

  test('a keep that never answers is an error after STORE_OP_MS', async () => {
    const backend = await outboxOf('u1')
    await pageFor(backend, 'u1')
    backend.hung = true
    vi.useFakeTimers()

    let result: unknown = 'pending'
    void keepOutboxItem(itemFor('u1')).then((r) => {
      result = r
    })
    await vi.advanceTimersByTimeAsync(STORE_OP_MS - 1)
    expect(result).toBe('pending')
    await vi.advanceTimersByTimeAsync(1)
    expect(result).toBe('error')
  })

  test('or that never answers, is an error after STORE_OP_MS', async () => {
    const backend = await outboxOf('u1', [itemFor('u1')])
    await pageFor(backend, 'u1')
    const [item] = [...backend.items.values()]
    backend.hung = true
    vi.useFakeTimers()

    let result: unknown = 'pending'
    void changeOutboxItem('beginSend', item.localId, beginSendChange(NOW)).then(
      (r) => {
        result = r
      },
    )
    await vi.advanceTimersByTimeAsync(STORE_OP_MS - 1)
    expect(result).toBe('pending')
    await vi.advanceTimersByTimeAsync(1)
    expect(result).toBe('error')
  })
})

describe('the page load’s read', () => {
  test('is read once, and kept', async () => {
    const backend = await outboxOf('u1', [itemFor('u1')])
    setOutboxBackendForTests(backend)
    expect(outboxReadable()).toBe(false)
    const first = await peekOutbox()
    const second = await peekOutbox()
    expect(first).toEqual(second)
    expect(backend.done).toEqual(['peek'])
    expect(outboxReadable()).toBe(true)
    expect(notes('outbox-peek')).toEqual([
      { ms: expect.any(Number), n: 1, ok: true },
    ])
  })

  test('a failure is never kept: tried again after 1, 5 and 15 s, then when the page wakes', async () => {
    vi.useFakeTimers()
    const backend = await outboxOf('u1', [itemFor('u1')])
    backend.unavailable = true
    setOutboxBackendForTests(backend)

    expect(await peekOutbox()).toBe('error')
    const reads = () => notes('outbox-peek').length
    expect(reads()).toBe(1)
    for (const [i, wait] of PEEK_RETRY_MS.entries()) {
      await vi.advanceTimersByTimeAsync(wait - 1)
      expect(reads()).toBe(i + 1)
      await vi.advanceTimersByTimeAsync(1)
      expect(reads()).toBe(i + 2)
    }
    // No more by itself.
    await vi.advanceTimersByTimeAsync(60_000)
    expect(reads()).toBe(4)
    expect(outboxReadable()).toBe(false)

    backend.unavailable = false
    retryOutbox()
    await vi.advanceTimersByTimeAsync(10)
    expect(outboxReadable()).toBe(true)
    expect(await peekOutbox()).toMatchObject({ items: [expect.anything()] })
  })

  test('a read asked for between the tries, failing too, takes none of their steps', async () => {
    vi.useFakeTimers()
    const backend = await outboxOf('u1', [itemFor('u1')])
    backend.unavailable = true
    setOutboxBackendForTests(backend)
    const reads = () => notes('outbox-peek').length

    expect(await peekOutbox()).toBe('error')
    await vi.advanceTimersByTimeAsync(500)
    // Someone asks in between: it fails too.
    expect(await peekOutbox()).toBe('error')
    expect(reads()).toBe(2)
    await vi.advanceTimersByTimeAsync(500)
    expect(reads()).toBe(3)
    // The 5 s step is still to come, not skipped for the 15 s one.
    await vi.advanceTimersByTimeAsync(PEEK_RETRY_MS[1])
    expect(reads()).toBe(4)
    await vi.advanceTimersByTimeAsync(PEEK_RETRY_MS[2])
    expect(reads()).toBe(5)
  })

  test('once it has succeeded, a wake reads nothing more', async () => {
    const backend = await outboxOf('u1')
    setOutboxBackendForTests(backend)
    await peekOutbox()
    retryOutbox()
    await settled()
    expect(backend.done).toEqual(['peek'])
  })

  test('says whose the outbox is now, once a claim has made it someone else’s', async () => {
    const backend = await outboxOf('u1')
    setOutboxBackendForTests(backend)
    expect(await peekOutbox()).toMatchObject({ owner: { userId: 'u1' } })
    checkOutboxOwner(personOf('u2', 'Sam'))
    for (let i = 0; i < 5; i++) await settled()
    expect(await peekOutbox()).toMatchObject({
      owner: { userId: 'u2', firstName: 'Sam' },
      items: [],
    })
  })

  test('slower than PEEK_TIMEOUT_MS is a failure', async () => {
    vi.useFakeTimers()
    const backend = await outboxOf('u1')
    backend.hung = true
    setOutboxBackendForTests(backend)
    let read: unknown = 'pending'
    void peekOutbox().then((r) => {
      read = r
    })
    await vi.advanceTimersByTimeAsync(PEEK_TIMEOUT_MS)
    expect(read).toBe('error')
  })

  test('hands out nothing a sign-out discarded, or sent before it', async () => {
    const discarded = itemFor('u1', {}, 900)
    const sent = itemFor('u1', { state: 'sent' }, 2_000)
    const foreignSent = itemFor('u1', { state: 'sent', v: OUTBOX_V + 1 }, 2_000)
    const later = itemFor('u1', {}, 2_000)
    setOutboxBackendForTests(
      await outboxOf('u1', [discarded, sent, foreignSent, later]),
    )
    // Another tab's sign-out, after this page read them.
    const read = await peekOutbox()
    expect(read !== 'error' && read.items.length).toBe(3)
    writeSignOutTombstone('u1', 1_000)

    const after = await peekOutbox()
    expect(after !== 'error' && after.items.map((i) => i.localId)).toEqual([
      foreignSent.localId,
      later.localId,
    ])
  })

  test('a wipe while it reads has the last word', async () => {
    const backend = await outboxOf('u1', [itemFor('u1')])
    setOutboxBackendForTests(backend)
    const reading = peekOutbox()
    void wipeOutbox('sign-out')
    expect(await reading).toEqual({ owner: null, items: [] })
  })
})

describe('the sign-out tombstone', () => {
  test('is written at once, and covers what the person had kept until then', () => {
    writeSignOutTombstone('u1', 1_000)
    expect(tombstoned({ userId: 'u1', createdAt: 1_000 })).toBe(true)
    expect(tombstoned({ userId: 'u1', createdAt: 1_001 })).toBe(false)
    expect(tombstoned({ userId: 'u2', createdAt: 1 })).toBe(false)
  })

  test('keeps the last four people’s', () => {
    for (let i = 1; i <= 5; i++) writeSignOutTombstone(`u${i}`, 1_000)
    expect(tombstoned({ userId: 'u1', createdAt: 1 })).toBe(false)
    expect(tombstoned({ userId: 'u5', createdAt: 1 })).toBe(true)
  })

  test('one per person, the latest: one person signing out over and over never pushes out another’s', () => {
    writeSignOutTombstone('kevin', 1_000)
    for (let i = 1; i <= 4; i++) writeSignOutTombstone('sam', 1_000 + i)
    expect(tombstoned({ userId: 'kevin', createdAt: 900 })).toBe(true)
    expect(tombstoned({ userId: 'sam', createdAt: 1_004 })).toBe(true)
    expect(
      JSON.parse(storage.getItem('pestm8-outbox-discarded') ?? '[]'),
    ).toEqual([
      { userId: 'kevin', at: 1_000 },
      { userId: 'sam', at: 1_004 },
    ])
  })

  test('without localStorage, or with one that throws, is skipped', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('SecurityError')
      },
      setItem: () => {
        throw new Error('SecurityError')
      },
    })
    expect(() => writeSignOutTombstone('u1')).not.toThrow()
    expect(tombstoned({ userId: 'u1', createdAt: 1 })).toBe(false)
  })

  test('the next page load deletes what it covers, then lets it go', async () => {
    const discarded = itemFor('u1', {}, 900)
    const later = itemFor('u1', {}, 2_000)
    const backend = await outboxOf('u1', [discarded, later])
    writeSignOutTombstone('u1', 1_000)

    await pageFor(backend, null)
    expect([...backend.items.keys()]).toEqual([later.localId])
    expect(storage.getItem('pestm8-outbox-discarded')).toBeNull()
    expect(notes('outbox-purge')).toEqual([{ why: 'page-load', n: 1 }])
  })

  test('and keeps it while that delete hasn’t landed', async () => {
    const backend = await outboxOf('u1', [itemFor('u1', {}, 900)])
    writeSignOutTombstone('u1', 1_000)
    backend.unavailable = true
    await pageFor(backend, null)
    expect(storage.getItem('pestm8-outbox-discarded')).not.toBeNull()
  })
})

describe('a page load', () => {
  test('with nobody signed in deletes only what a sign-out discarded and what was sent: never a claim', async () => {
    const mine = itemFor('u1', {}, 2_000)
    const sent = itemFor('u1', { state: 'sent' })
    // A newer build's: what its "sent" means is for it to say.
    const newerSent = itemFor('u1', { state: 'sent', v: OUTBOX_V + 1 })
    const backend = await outboxOf('u1', [mine, sent, newerSent])
    const owner = backend.owner

    await pageFor(backend, null)
    expect([...backend.items.keys()].sort()).toEqual(
      [mine.localId, newerSent.localId].sort(),
    )
    expect(backend.owner).toEqual(owner)
    expect(backend.done).not.toContain('claim')
  })

  test('keeps one sent while a booking made on it isn’t yet, for the sender alone (2c-I)', async () => {
    const parent = itemFor('u1', { state: 'sent', result: { id: 'job-1' } })
    const child = itemFor('u1', { dependsOn: parent.localId })
    const done = itemFor('u1', { state: 'sent', result: { id: 'job-2' } })
    const doneChild = itemFor('u1', {
      dependsOn: done.localId,
      state: 'sent',
    })
    const backend = await outboxOf('u1', [parent, child, done, doneChild])
    await pageFor(backend, 'u1')
    expect([...backend.items.keys()].sort()).toEqual(
      [parent.localId, child.localId].sort(),
    )
    // Handed out, for the sender to ask for the site it made…
    const read = await peekOutbox()
    expect(read !== 'error' && read.items.map((i) => i.localId).sort()).toEqual(
      [parent.localId, child.localId].sort(),
    )
    // …and known as sent before this page load, which no screen draws.
    expect(sentBeforeThisLoad(parent)).toBe(true)
    expect(sentBeforeThisLoad(child)).toBe(false)
    // One sent in this page load is drawn as it always was.
    const later = itemFor('u1', { state: 'sent' })
    expect(sentBeforeThisLoad(later)).toBe(false)
  })

  test('keeps one sent made beside another on the same client or site that isn’t yet, for the sender to send its job as seen (2c-J, D7)', async () => {
    const parent = itemFor('u1', { state: 'sent', result: { id: 'job-1' } })
    const beside = itemFor('u1', {
      dependsOn: parent.localId,
      state: 'sent',
      result: { id: 'job-2' },
    })
    const after = itemFor('u1', { dependsOn: parent.localId })
    const backend = await outboxOf('u1', [parent, beside, after])
    await pageFor(backend, 'u1')
    expect([...backend.items.keys()].sort()).toEqual(
      [parent.localId, beside.localId, after.localId].sort(),
    )
    await peekOutbox()
    expect(sentBeforeThisLoad(beside)).toBe(true)
  })

  test('keeps one sent while an open New Job in another tab offers it, and deletes it as before once none does (2c-I)', async () => {
    const newClient = {
      newClient: {
        clientName: 'Jane Nguyen',
        kind: 'person' as const,
        addressLine: '1 Hay St',
        suburb: 'Perth',
        state: 'WA',
        postcode: '6000',
      },
    }
    // Each made a client, as what New Job's picker offers does.
    const offered = itemFor('u1', {
      booking: bookingFor({ property: newClient }),
      state: 'sent',
      result: { id: 'job-1' },
    })
    const other = itemFor('u1', {
      booking: bookingFor({ property: newClient }),
      state: 'sent',
      result: { id: 'job-2' },
    })
    const locks = new FakeLockManager()
    vi.stubGlobal('navigator', { locks: locks.forTab('tab-b') })
    const form = await takeLock(
      locks.forTab('tab-a'),
      offerLock(offered.localId),
      { mode: 'shared' },
    )
    const backend = await outboxOf('u1', [offered, other])
    await pageFor(backend, 'u1')
    expect([...backend.items.keys()]).toEqual([offered.localId])
    // No screen of this page load draws it: it was sent before it.
    await peekOutbox()
    expect(sentBeforeThisLoad(offered)).toBe(true)
    form?.release()
    await settled()
    const next = await outboxOf('u1', [offered])
    await pageFor(next, 'u1')
    expect(next.items.size).toBe(0)
  })

  test('keeps a person’s own, however long they have waited', async () => {
    const old = itemFor('u1', {}, 1)
    const backend = await outboxOf('u1', [old])
    await pageFor(backend, 'u1')
    expect([...backend.items.keys()]).toEqual([old.localId])
    expect(backend.owner?.lastSeenAt).toBeGreaterThan(1)
  })

  test('for someone else drops the last person’s, and hands none of them out meanwhile', async () => {
    const backend = await outboxOf('u1', [itemFor('u1')])
    setOutboxBackendForTests(backend)
    checkOutboxOwner(personOf('u2', 'Sam'))
    // At once: before the claim has landed.
    expect(await peekOutbox()).toMatchObject({ items: [] })
    for (let i = 0; i < 5; i++) await settled()
    expect(backend.items.size).toBe(0)
    expect(backend.owner?.userId).toBe('u2')
    expect(notes('outbox-purge')).toEqual([{ why: 'other-person', n: 1 }])
  })

  test('claims once per person, and again for the next one', async () => {
    const backend = await outboxOf('u1')
    await pageFor(backend, 'u1')
    checkOutboxOwner(personOf('u1'))
    await settled()
    expect(backend.done.filter((op) => op === 'claim')).toHaveLength(1)
    checkOutboxOwner(personOf('u2', 'Sam'))
    for (let i = 0; i < 5; i++) await settled()
    expect(backend.done.filter((op) => op === 'claim')).toHaveLength(2)
    expect(outboxEpoch()).toBe(backend.owner?.epoch)
  })

  test('a claim that failed is tried again at the next check', async () => {
    const backend = await outboxOf('u1')
    backend.unavailable = true
    await pageFor(backend, 'u1')
    expect(outboxEpoch()).toBeNull()
    backend.unavailable = false
    checkOutboxOwner(personOf('u1'))
    for (let i = 0; i < 5; i++) await settled()
    expect(outboxEpoch()).toBe(backend.owner?.epoch)
  })

  test('a claim that failed is tried again by itself, after 1, 5 and 15 s, with no new check', async () => {
    vi.useFakeTimers()
    const backend = await outboxOf('u1')
    backend.unavailable = true
    setOutboxBackendForTests(backend)
    checkOutboxOwner(personOf('u1'))
    await vi.advanceTimersByTimeAsync(10)
    const claims = () => notes('outbox-store-failed').length
    expect(claims()).toBe(2) // the sweep's, and the claim's
    await vi.advanceTimersByTimeAsync(PEEK_RETRY_MS[0])
    expect(claims()).toBe(3)
    expect(outboxEpoch()).toBeNull()

    backend.unavailable = false
    await vi.advanceTimersByTimeAsync(PEEK_RETRY_MS[1])
    expect(outboxEpoch()).toBe(backend.owner?.epoch)
  })

  test('and by any write meanwhile, which is an error while it can’t be made, never a refusal', async () => {
    const backend = await outboxOf('u1', [itemFor('u1')])
    backend.unavailable = true
    await pageFor(backend, 'u1')
    const [item] = [...backend.items.values()]
    expect(await keepOutboxItem(itemFor('u1'))).toBe('error')
    expect(
      await changeOutboxItem('beginSend', item.localId, beginSendChange(NOW)),
    ).toBe('error')

    backend.unavailable = false
    expect(
      await changeOutboxItem('beginSend', item.localId, beginSendChange(NOW)),
    ).toMatchObject({ state: 'sending' })
    expect(outboxEpoch()).toBe(backend.owner?.epoch)
  })

  test('or once a read succeeds, storage answering again', async () => {
    const backend = await outboxOf('u1')
    backend.unavailable = true
    await pageFor(backend, 'u1')
    backend.unavailable = false
    await peekOutbox()
    for (let i = 0; i < 5; i++) await settled()
    expect(outboxEpoch()).toBe(backend.owner?.epoch)
  })

  test('nobody signed in after all: the claim no longer holds', async () => {
    const backend = await outboxOf('u1')
    await pageFor(backend, 'u1')
    expect(outboxEpoch()).not.toBeNull()
    checkOutboxOwner(null)
    expect(outboxEpoch()).toBeNull()
    expect(await keepOutboxItem(itemFor('u1'))).toBe('refused')
  })

  test('the same person in a new session, with no load between: claimed again, and their bookings marked', async () => {
    const item = itemFor('u1')
    const backend = await outboxOf('u1', [item])
    await pageFor(backend, 'u1')
    checkOutboxOwner(personOf('u1', 'Kevin', 's2'))
    for (let i = 0; i < 5; i++) await settled()
    expect(backend.done.filter((op) => op === 'claim')).toHaveLength(2)
    expect(backend.owner?.sessionId).toBe('s2')
    expect(backend.items.get(item.localId)?.sessionEndedAt).toEqual(
      expect.any(Number),
    )
    expect(notes('outbox-session-ended')).toEqual([
      { why: 'new-session', n: 1 },
    ])
  })

  test('or by a wake', async () => {
    const backend = await outboxOf('u1')
    backend.unavailable = true
    await pageFor(backend, 'u1')
    backend.unavailable = false
    retryOutbox()
    for (let i = 0; i < 5; i++) await settled()
    expect(outboxEpoch()).toBe(backend.owner?.epoch)
  })

  test('a claim overtaken by the next person’s never stands for theirs', async () => {
    const backend = await outboxOf('u1')
    const claim = backend.claim.bind(backend)
    backend.claim = (user, now) =>
      user.userId === 'u2' ? Promise.resolve('error') : claim(user, now)
    setOutboxBackendForTests(backend)
    checkOutboxOwner(personOf('u1'))
    checkOutboxOwner(personOf('u2', 'Sam'))
    for (let i = 0; i < 5; i++) await settled()
    // u1's landed first, but the page is u2's now, and theirs failed.
    expect(outboxEpoch()).toBeNull()
    expect(await keepOutboxItem(itemFor('u1'))).toBe('error')
  })
})

describe('wiping', () => {
  test('tells whoever holds the bookings first, then clears both stores, and lets the tombstone go once it has', async () => {
    const backend = await outboxOf('u1', [itemFor('u1'), itemFor('u1')])
    await pageFor(backend, 'u1')
    await peekOutbox()
    writeSignOutTombstone('u1')
    let told = false
    onOutboxWiped(() => {
      told = true
    })

    const wiped = wipeOutbox('sign-out')
    expect(told).toBe(true)
    expect(await peekOutbox()).toEqual({ owner: null, items: [] })
    expect(outboxEpoch()).toBeNull()
    expect(notes('outbox-wipe')).toEqual([
      { why: 'sign-out', n: 2, read: true },
    ])

    await wiped
    expect(backend.owner).toBeNull()
    expect(backend.items.size).toBe(0)
    expect(storage.getItem('pestm8-outbox-discarded')).toBeNull()
  })

  test('without localStorage, hands out nothing from the moment it is asked, the wipe still to land', async () => {
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('SecurityError')
      },
      setItem: () => {
        throw new Error('SecurityError')
      },
      removeItem: () => {
        throw new Error('SecurityError')
      },
    })
    const backend = await outboxOf('u1', [itemFor('u1', {}, 900)])
    await pageFor(backend, 'u1')
    expect(await peekOutbox()).toMatchObject({ items: [expect.anything()] })
    backend.hung = true
    void wipeOutbox('sign-out')
    expect(await peekOutbox()).toEqual({ owner: null, items: [] })
  })

  test('lets go only the tombstones it covered: a sign-out written while it was out stays', async () => {
    const backend = await outboxOf('u1', [itemFor('u1')])
    await pageFor(backend, 'u1')
    writeSignOutTombstone('u1', 1_000)
    const wiped = wipeOutbox('sign-out')
    writeSignOutTombstone('u2', 2_000)
    await wiped
    expect(tombstoned({ userId: 'u1', createdAt: 1 })).toBe(false)
    expect(tombstoned({ userId: 'u2', createdAt: 1 })).toBe(true)
  })

  test('a wipe that fails keeps the tombstone, so the next load still deletes them', async () => {
    const backend = await outboxOf('u1', [itemFor('u1', {}, 900)])
    await pageFor(backend, 'u1')
    writeSignOutTombstone('u1', 1_000)
    backend.unavailable = true
    await wipeOutbox('sign-out')
    expect(storage.getItem('pestm8-outbox-discarded')).not.toBeNull()
    expect(notes('outbox-store-failed')).toEqual([{ op: 'wipe' }])
  })

  test('one business’s, for one person, by its id or its slug, and nothing else', async () => {
    const inB1 = itemFor('u1')
    const inB2 = itemFor('u1', { businessId: B2, slug: 'other-co' })
    const anotherB2 = itemFor('u1', { businessId: B2, slug: 'other-co' })
    const theirsInB1 = itemFor('u2')
    const backend = await outboxOf('u1', [inB1, inB2, anotherB2, theirsInB1])
    setOutboxBackendForTests(backend)
    await peekOutbox()

    await wipeOutboxForBusiness({ businessId: B1 }, 'u1', 'no-access')
    expect([...backend.items.keys()].sort()).toEqual(
      [inB2.localId, anotherB2.localId, theirsInB1.localId].sort(),
    )
    await wipeOutboxForBusiness({ slug: 'other-co' }, 'u1', 'removed')
    expect([...backend.items.keys()]).toEqual([theirsInB1.localId])
    expect(notes('outbox-wipe')).toEqual([
      { why: 'no-access', n: 1, ok: true },
      { why: 'removed', n: 2, ok: true },
    ])
    const read = await peekOutbox()
    expect(read !== 'error' && read.items.map((i) => i.localId)).toEqual([
      theirsInB1.localId,
    ])
  })
})

describe('a session that ended elsewhere', () => {
  test('marks the person’s bookings, so none goes before they say so; keeps the first time it ended', async () => {
    const waiting = itemFor('u1')
    const sending = itemFor('u1', { state: 'sending' })
    const marked = itemFor('u1', { sessionEndedAt: 5 })
    const sent = itemFor('u1', { state: 'sent' })
    const foreign = itemFor('u1', { v: OUTBOX_V + 1 })
    const theirs = itemFor('u2')
    // Sent on by the person after an earlier end: their say-so was for that.
    const answered = itemFor('u1', { sessionEndedAt: 5, confirmedAt: 6 })
    const backend = await outboxOf('u1', [
      waiting,
      sending,
      marked,
      sent,
      foreign,
      theirs,
      answered,
    ])
    setOutboxBackendForTests(backend)

    await markSessionEnded('u1', 100)
    const at = (item: OutboxItem) =>
      backend.items.get(item.localId)?.sessionEndedAt
    expect(
      [waiting, sending, marked, sent, foreign, theirs, answered].map(at),
    ).toEqual([100, 100, 5, null, null, null, 100])
    expect(notes('outbox-session-ended')).toEqual([
      { why: 'session-watch', n: 3 },
    ])
  })

  test('a Send on one stuck, then the session ends again before it goes: asked again', async () => {
    const item = itemFor('u1', {
      state: 'needsLook',
      problem: { code: 'STALE' },
    })
    const backend = await outboxOf('u1', [item])
    await backend.update(
      backend.owner?.epoch ?? '',
      item.localId,
      confirmStaleChange(NOW),
    )
    setOutboxBackendForTests(backend)
    await markSessionEnded('u1', NOW + 1)
    const after = backend.items.get(item.localId) as OutboxItem
    expect(after.sessionEndedAt).toBe(NOW + 1)
    expect(isStale(after, NOW + 2)).toBe(true)
  })
})

describe('what the sender adds', () => {
  async function phoneWith(...items: Array<OutboxItem>) {
    const backend = await outboxOf('u1', items)
    const epoch = backend.owner?.epoch ?? ''
    return {
      backend,
      change: (localId: string, fn: Parameters<typeof backend.update>[2]) =>
        backend.update(epoch, localId, fn),
    }
  }

  test('the phone’s own word that one needs a look: only on one still waiting, with no problem said', async () => {
    const item = itemFor('u1')
    const sending = itemFor('u1', { state: 'sending' })
    const said = itemFor('u1', { problem: { code: 'SERVER' } })
    const foreign = itemFor('u1', { v: OUTBOX_V + 1 })
    const phone = await phoneWith(item, sending, said, foreign)
    expect(
      await phone.change(item.localId, preSendChange('STALE', NOW)),
    ).toMatchObject({ state: 'needsLook', problem: { code: 'STALE' } })
    for (const other of [sending, said, foreign]) {
      expect(
        await phone.change(
          other.localId,
          preSendChange('FIRST_VISIT_PAST', NOW),
        ),
      ).toBe('refused')
    }
  })

  test('what a sent one made, asked for after: only added to one sent, its id kept', async () => {
    const sent = itemFor('u1', {
      state: 'sent',
      result: { id: 'rec-1' },
    })
    const waiting = itemFor('u1')
    const phone = await phoneWith(sent, waiting)
    const found = {
      propertyId: 'p9' as Id<'properties'>,
      firstJobId: 'job-9' as Id<'jobs'>,
    }
    expect(
      await phone.change(sent.localId, resultChange(found, NOW)),
    ).toMatchObject({
      result: { id: 'rec-1', propertyId: 'p9', firstJobId: 'job-9' },
    })
    expect(await phone.change(waiting.localId, resultChange(found, NOW))).toBe(
      'refused',
    )
    // Nor to one that has an id from an earlier answer but is out again.
    const going = itemFor('u1', { state: 'sending', result: { id: 'rec-2' } })
    const again = await phoneWith(going)
    expect(await again.change(going.localId, resultChange(found, NOW))).toBe(
      'refused',
    )
  })

  test('one sent a while ago goes; nothing else does, and no newer build’s', async () => {
    const sent = itemFor('u1', { state: 'sent' })
    const waiting = itemFor('u1')
    const foreign = itemFor('u1', { state: 'sent', v: OUTBOX_V + 1 })
    const phone = await phoneWith(sent, waiting, foreign)
    expect(await phone.change(sent.localId, forgetSentChange())).toBe('deleted')
    expect(await phone.change(waiting.localId, forgetSentChange())).toBe(
      'refused',
    )
    expect(await phone.change(foreign.localId, forgetSentChange())).toBe(
      'refused',
    )
  })

  test('…decided in its own transaction: never while a booking made on it is unsent, kept in another tab since this one read the phone (2c-I)', async () => {
    const sent = itemFor('u1', { state: 'sent', result: { id: 'job-1' } })
    const phone = await phoneWith(sent)
    // Kept elsewhere after the sender looked: its memory has none.
    const made = itemFor('u1', {
      booking: bookingFor({ property: { local: sent.localId } }),
      dependsOn: sent.localId,
    })
    phone.backend.items.set(made.localId, structuredClone(made))
    expect(await phone.change(sent.localId, forgetSentChange())).toBe('refused')
    expect(phone.backend.items.has(sent.localId)).toBe(true)
    // Once that one is sent too, it goes.
    phone.backend.items.set(made.localId, { ...made, state: 'sent' })
    expect(await phone.change(sent.localId, forgetSentChange())).toBe('deleted')
  })

  test('…nor while another made beside it on the same client or site is unsent, which goes with its job as seen (2c-J, D7)', async () => {
    const parent = itemFor('u1', { state: 'sent', result: { id: 'job-1' } })
    const beside = itemFor('u1', {
      booking: bookingFor({ property: { local: parent.localId } }),
      dependsOn: parent.localId,
      state: 'sent',
      result: { id: 'job-2' },
    })
    const after = itemFor('u1', {
      booking: bookingFor({ property: { local: parent.localId } }),
      dependsOn: parent.localId,
    })
    const phone = await phoneWith(parent, beside, after)
    expect(await phone.change(beside.localId, forgetSentChange())).toBe(
      'refused',
    )
    phone.backend.items.set(after.localId, { ...after, state: 'sent' })
    expect(await phone.change(beside.localId, forgetSentChange())).toBe(
      'deleted',
    )
  })

  test('a fresh read has every change since in it, sent ones too, and becomes the page load’s', async () => {
    const item = itemFor('u1')
    const backend = await outboxOf('u1', [item])
    setOutboxBackendForTests(backend)
    await peekOutbox()
    backend.items.set(item.localId, { ...item, state: 'sent' })
    const fresh = await readOutboxNow()
    expect(fresh !== 'error' && fresh.items.map((i) => i.state)).toEqual([
      'sent',
    ])
    // The page load's read is the fresh one now, which hands out no sent.
    const peek = await peekOutbox()
    expect(peek !== 'error' && peek.items).toEqual([])
    expect(outboxReadable()).toBe(true)
  })

  test('a fresh read honours a sign-out, and a wipe in this tab while it reads has the last word', async () => {
    const item = itemFor('u1')
    const backend = await outboxOf('u1', [item])
    setOutboxBackendForTests(backend)
    await peekOutbox()
    const reading = readOutboxNow()
    void wipeOutbox('sign-out')
    const read = await reading
    expect(read !== 'error' && read.items).toEqual([])

    const later = itemFor('u1')
    backend.items.set(later.localId, structuredClone(later))
    writeSignOutTombstone('u1', later.createdAt)
    const again = await readOutboxNow()
    expect(again !== 'error' && again.items).toEqual([])
    expect(stillKept(later)).toBe(false)
  })

  test('a fresh read that fails is an error, and says so', async () => {
    const backend = await outboxOf('u1', [itemFor('u1')])
    setOutboxBackendForTests(backend)
    backend.unavailable = true
    expect(await readOutboxNow()).toBe('error')
    expect(notes('outbox-store-failed')).toContainEqual({ op: 'read' })
  })

  test('some of one person’s, as a match says, and nothing else: handed out by nothing from the moment it is asked', async () => {
    const old = itemFor('u1', {}, 100)
    const recent = itemFor('u1', {}, 5_000)
    const theirs = itemFor('u2', {}, 100)
    const backend = await outboxOf('u1', [old, recent, theirs])
    setOutboxBackendForTests(backend)
    await peekOutbox()
    const wiping = wipeOutboxWhere(
      'u1',
      (item) => item.createdAt < 1_000,
      'earlier-stint',
    )
    expect(stillKept(old)).toBe(false)
    expect(stillKept(recent)).toBe(true)
    await wiping
    expect([...backend.items.keys()].sort()).toEqual(
      [recent.localId, theirs.localId].sort(),
    )
    expect(notes('outbox-wipe')).toEqual([
      { why: 'earlier-stint', n: 1, ok: true },
    ])
  })

  test('whoever holds them in memory is told when someone else’s sign-in drops the last person’s', async () => {
    const backend = await outboxOf('u1', [itemFor('u1')])
    setOutboxBackendForTests(backend)
    const told = vi.fn()
    onOutboxChanged(told)
    checkOutboxOwner(personOf('u2'))
    for (let i = 0; i < 5; i++) await settled()
    expect(backend.items.size).toBe(0)
    expect(told).toHaveBeenCalledTimes(1)
  })

  test('whoever holds them in memory is told of each change in bulk: a removal, a session that ended', async () => {
    const mine = itemFor('u1')
    const backend = await outboxOf('u1', [mine])
    setOutboxBackendForTests(backend)
    const told = vi.fn()
    onOutboxChanged(told)
    checkOutboxOwner(personOf('u1'))
    for (let i = 0; i < 5; i++) await settled()
    // Theirs already: nothing dropped, nothing marked, nothing to read.
    expect(told).not.toHaveBeenCalled()
    await wipeOutboxForBusiness({ businessId: B2 }, 'u1', 'removed')
    // At once, and again only if anything went.
    expect(told).toHaveBeenCalledTimes(1)
    await wipeOutboxForBusiness({ businessId: B1 }, 'u1', 'removed')
    expect(told).toHaveBeenCalledTimes(3)
    told.mockClear()
    backend.items.set(mine.localId, structuredClone(mine))
    await markSessionEnded('u1', NOW)
    expect(told).toHaveBeenCalledTimes(1)
  })

  test('and when storage answers again after a read that failed, with nothing to show till then', async () => {
    vi.useFakeTimers()
    const backend = await outboxOf('u1', [itemFor('u1')])
    backend.unavailable = true
    setOutboxBackendForTests(backend)
    const told = vi.fn()
    onOutboxChanged(told)
    expect(await peekOutbox()).toBe('error')
    expect(told).not.toHaveBeenCalled()
    backend.unavailable = false
    await vi.advanceTimersByTimeAsync(PEEK_RETRY_MS[0])
    expect(told).toHaveBeenCalledTimes(1)
  })

  test('a business someone was removed from takes only what was kept by then: invited back and booking again in the same page load, that stays', async () => {
    vi.useFakeTimers({ now: NOW })
    const before = itemFor('u1', {}, NOW - 1)
    const backend = await outboxOf('u1', [before])
    setOutboxBackendForTests(backend)
    await peekOutbox()
    await wipeOutboxForBusiness({ businessId: B1 }, 'u1', 'no-access')
    vi.setSystemTime(NOW + 60_000)
    const after = itemFor('u1', {}, NOW + 60_000)
    backend.items.set(after.localId, structuredClone(after))
    expect(stillKept(before)).toBe(false)
    expect(stillKept(after)).toBe(true)
    const read = await readOutboxNow()
    expect(read !== 'error' && read.items.map((i) => i.localId)).toEqual([
      after.localId,
    ])
    // Nor does the delete take one kept after it was asked, by another tab
    // whose keep lands first.
    const late = itemFor('u1', {}, NOW + 60_000)
    const slow = await outboxOf('u1', [late])
    setOutboxBackendForTests(slow)
    vi.setSystemTime(NOW)
    await wipeOutboxWhere('u1', () => true, 'earlier-stint')
    expect([...slow.items.keys()]).toEqual([late.localId])
  })

  test('without localStorage, a wipe in this tab while a fresh read is out has the last word, for every read after too', async () => {
    vi.stubGlobal('localStorage', undefined)
    const item = itemFor('u1')
    const backend = await outboxOf('u1', [item])
    setOutboxBackendForTests(backend)
    await peekOutbox()
    // The read answers with the item: the wipe lands after it.
    const reading = readOutboxNow()
    void wipeOutbox('sign-out')
    const read = await reading
    expect(read !== 'error' && read.items).toEqual([])
    const peek = await peekOutbox()
    expect(peek !== 'error' && peek.items).toEqual([])
  })
})
