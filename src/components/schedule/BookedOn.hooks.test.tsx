import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { hookHarness } from '#/lib/offline/hooks.fixtures'
import { ConfirmDialog } from '#/components/settings/ConfirmDialog'
import {
  BOOKING_AS_NEW,
  BOOK_AS_NEW,
  BOOK_AS_NEW_ALERTS,
  BOOK_AS_NEW_NO_MOVE,
  BOOK_AS_NEW_NO_SIGNAL,
  bookAsNewAnswers,
  bookAsNewConfirm,
  bookAsNewFailed,
} from '#/lib/outbox/bookedOn'
import { ADD_AFTER_DRAW_MS } from '#/lib/outbox/latchSlots'
import { BookedOnPanel, useBookedOnShown } from './BookedOn'
import type * as React from 'react'
import type { ReactElement, ReactNode } from 'react'
import type { BookAsNewRow, BookedOnWords } from '#/lib/outbox/bookedOn'
import type { Id } from '../../../convex/_generated/dataModel'

/**
 * When a card draws its "Booked on" line (2c-J J3): a line in a card moves
 * every card under it, so it comes only with the card's first drawing.
 * And the sheet's "Book as a new client instead" (2c-J J4) over time: its
 * question, what closes it, and where focus goes after, as the panel hands
 * them to `ConfirmDialog` (there is no document to render into).
 */

vi.mock('react', async (importOriginal) => {
  const { hookHarness: harness } = await import('#/lib/offline/hooks.fixtures')
  return {
    ...(await importOriginal<typeof React>()),
    ...harness.hooks,
    useId: () => 'booked-on',
  }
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

describe('“Book as a new client instead”’s question (2c-J J4)', () => {
  const WORDS: BookedOnWords = {
    localId: 'local-1',
    clientId: 'c-jane' as Id<'clients'>,
    clientName: 'Jane Nguyen',
    series: null,
    why: '12 Wattle St, Bayswater was already Jane Nguyen’s, so this job was booked on Jane Nguyen, not on a new client.',
    typed: 'What was typed: Jane Nguyen, 0499 888 777.',
    typedAs: 'Jane Nguyen, 0499 888 777',
    site: '12 Wattle St, Bayswater',
    inNotes: true,
  }

  type Element = ReactElement<Record<string, any>>

  /** The first element in `node` that `match` takes, depth first. */
  function find(
    node: ReactNode,
    match: (element: Element) => boolean,
  ): Element | undefined {
    if (Array.isArray(node)) {
      for (const each of node) {
        const found = find(each as ReactNode, match)
        if (found) return found
      }
      return undefined
    }
    if (node === null || typeof node !== 'object' || !('props' in node)) {
      return undefined
    }
    const element = node as Element
    if (match(element)) return element
    return find(element.props.children as ReactNode, match)
  }

  /** Every element in `node` that `match` takes, depth first. */
  function findAll(
    node: ReactNode,
    match: (element: Element) => boolean,
  ): Array<Element> {
    if (Array.isArray(node)) {
      return node.flatMap((each) => findAll(each as ReactNode, match))
    }
    if (node === null || typeof node !== 'object' || !('props' in node)) {
      return []
    }
    const element = node as Element
    return [
      ...(match(element) ? [element] : []),
      ...findAll(element.props.children as ReactNode, match),
    ]
  }

  /** The words of the lines `node` holds unseen. */
  const unseen = (node: ReactNode) =>
    findAll(
      node,
      (each) => each.type === 'p' && each.props['aria-hidden'] === true,
    ).map((each) => each.props.children as string)

  /** The panel with `start`'s row, its row's own component run in turn as
   * React would run it, and what it hands its question. */
  function sheet(start: BookAsNewRow) {
    let row = start
    const hook = hookHarness.mount(() => {
      const panel = BookedOnPanel({
        words: WORDS,
        done: row.pending,
        businessSlug: 'demo',
        onGotIt: () => {},
        onOpenClient: () => {},
        bookAsNew: row,
      })
      const inner = find(
        panel,
        (each) =>
          typeof each.type === 'function' && each.type.name === 'BookAsNew',
      )!
      const drawn = (inner.type as (props: unknown) => ReactNode)(inner.props)
      return { said: inner.props.said as { current: unknown }, drawn, panel }
    })
    const drawn = () => hook.current().drawn
    return {
      /** The lines the row holds unseen. */
      rowHeld: () => unseen(drawn()),
      /** The amber lines held unseen under the panel's buttons. */
      alertsHeld: () => unseen(hook.current().panel),
      /** The amber lines said under the panel's buttons. */
      alerts: () =>
        findAll(
          hook.current().panel,
          (each) => each.type === 'p' && each.props.role === 'alert',
        ),
      set(next: Partial<BookAsNewRow>) {
        row = { ...row, ...next }
        hook.rerender()
      },
      said: () => hook.current().said,
      dialog: () =>
        find(drawn(), (each) => each.type === ConfirmDialog)!.props as {
          open: boolean
          onOpenChange: (open: boolean) => void
          onConfirm: () => void
          returnFocus: () => unknown
          error: unknown
          pending: boolean
          pendingLabel: string
          cancel: string
        },
      /** The row's button, its own words or, while the call is out,
       * "Booking…". */
      button: () =>
        find(
          drawn(),
          (each) =>
            each.type === 'button' &&
            [BOOK_AS_NEW, BOOKING_AS_NEW].includes(each.props.children),
        ),
      line: () =>
        find(
          drawn(),
          (each) => each.type === 'p' && each.props.tabIndex === -1,
        ),
    }
  }

  const ROW: BookAsNewRow = {
    now: { kind: 'button', greyed: false },
    reserve: [BOOK_AS_NEW_NO_SIGNAL],
    pending: false,
    failed: null,
    unsure: false,
    booked: null,
    confirm: bookAsNewConfirm(WORDS),
    clear: () => {},
    press: async () => 'booked',
  }

  test('closed while the call is out, by its way out or Escape: it goes, the call goes on, and the answer lands in the panel with focus on its words', async () => {
    let answer: (result: 'failed') => void = () => {}
    const press = vi.fn(
      () =>
        new Promise<'booked' | 'kept' | 'failed' | 'gone'>((resolve) => {
          answer = resolve
        }),
    )
    const it = sheet({ ...ROW, press })
    const words = { focus: vi.fn(), isConnected: true }
    it.said().current = words
    it.button()!.props.onClick()
    expect(it.dialog().open).toBe(true)
    expect(it.dialog().cancel).toBe('Keep it on Jane Nguyen')
    vi.advanceTimersByTime(400)
    it.dialog().onConfirm()
    expect(press).toHaveBeenCalledTimes(1)
    it.set({ pending: true, now: { kind: 'button', greyed: true } })
    expect(it.dialog().pending).toBe(true)
    expect(it.dialog().pendingLabel).toBe('Booking…')
    // Closing it now doesn't stop the call, so its way out never says it
    // keeps the job on Jane Nguyen, which the answer may yet undo.
    expect(it.dialog().cancel).toBe('Close')
    // The row's button says the call is out, under the dialog and after.
    expect(it.button()!.props.children).toBe('Booking…')
    // The signal holds the call up: "Close" (Escape is the same to Radix)
    // closes it.
    it.dialog().onOpenChange(false)
    expect(it.dialog().open).toBe(false)
    expect(it.dialog().returnFocus()).toBe(words)
    // The greyed button asks nothing while it is out.
    it.button()!.props.onClick()
    expect(it.dialog().open).toBe(false)
    // Its answer, late: nothing opens again; the panel says it.
    answer('failed')
    await Promise.resolve()
    it.set({
      pending: false,
      now: { kind: 'button', greyed: false },
      failed: bookAsNewFailed(null),
    })
    expect(it.dialog().open).toBe(false)
    expect(press).toHaveBeenCalledTimes(1)
    // Nothing out: its own words again, and a way out that keeps the job.
    expect(it.button()!.props.children).toBe(BOOK_AS_NEW)
    expect(it.dialog().cancel).toBe('Keep it on Jane Nguyen')
  })

  test('closed while the call is out: from then on, the room any answer needs held unseen, each line an answer can put in the button’s place in the row and each amber line it can bring under the buttons, so the answer, landing with no tap to follow, moves nothing under the panel; not while the question is up, where the answer follows the tap (R7)', async () => {
    let answer: (result: 'kept' | 'failed') => void = () => {}
    const press = vi.fn(
      () =>
        new Promise<'booked' | 'kept' | 'failed' | 'gone'>((resolve) => {
          answer = resolve
        }),
    )
    const it = sheet({ ...ROW, press })
    it.said().current = {
      focus: vi.fn(),
      isConnected: true,
      ownerDocument: { activeElement: null },
    }
    it.button()!.props.onClick()
    vi.advanceTimersByTime(400)
    it.dialog().onConfirm()
    it.set({ pending: true, now: { kind: 'button', greyed: true } })
    // The question up: only what the row held from its first drawing.
    expect(it.rowHeld()).toEqual(ROW.reserve)
    expect(it.alertsHeld()).toEqual([])
    it.dialog().onOpenChange(false)
    const answers = bookAsNewAnswers(WORDS)
    expect(it.rowHeld()).toEqual([...ROW.reserve, ...answers])
    expect(answers).toEqual(
      expect.arrayContaining([
        BOOK_AS_NEW_NO_MOVE,
        'Other jobs at 12 Wattle St, Bayswater were booked on Jane Nguyen the same way, so this one can’t move on its own. Sort them out from Jane Nguyen’s sheet.',
        'A job booked with this one has been moved since, so this one can’t be booked as a new client from here. Sort it out from Jane Nguyen’s sheet.',
        REFUSED,
      ]),
    )
    expect(it.alertsHeld()).toEqual(BOOK_AS_NEW_ALERTS)
    expect(it.alerts()).toEqual([])
    // Refused, late: its line is one already held.
    answer('kept')
    await Promise.resolve()
    it.set({ pending: false, now: { kind: 'line', text: REFUSED } })
    expect(it.rowHeld()).toContain(REFUSED)
    // A failure, late (asked again, then closed with it out): its line in
    // the room held for it under the buttons, over the lines held there.
    const failed = bookAsNewFailed('INVALID_EMAIL')
    it.set({ now: { kind: 'button', greyed: false }, failed })
    const [said] = it.alerts()
    expect(said.props.children).toBe(failed)
    expect(said.props.className).toContain('col-start-1 row-start-1')
    expect(BOOK_AS_NEW_ALERTS).toContain(failed)
    expect(it.alertsHeld()).toEqual(BOOK_AS_NEW_ALERTS)
    // The storage not keeping an answer, late: the same room.
    it.set({ failed: null, unsure: true })
    expect(it.alerts().map((each) => each.props.children)).toEqual([
      BOOK_AS_NEW_ALERTS.at(-1),
    ])
  })

  /** A refusal's line, as it takes the button's place. */
  const REFUSED =
    'This job has a report written for Jane Nguyen, so it stays on Jane Nguyen.'

  test('nothing left to send by the confirm, a refusal kept in another tab meanwhile: focus to the line that has taken the button’s place, which says why, never only the words above it', async () => {
    const it = sheet({ ...ROW, press: async () => 'gone' })
    const words = { focus: vi.fn(), isConnected: true }
    it.said().current = words
    it.button()!.props.onClick()
    vi.advanceTimersByTime(400)
    // Another tab's refusal lands while the question is up.
    it.set({ now: { kind: 'line', text: REFUSED } })
    const line = { focus: vi.fn(), isConnected: true }
    it.line()!.props.ref.current = line
    it.dialog().onConfirm()
    await Promise.resolve()
    await Promise.resolve()
    expect(it.dialog().open).toBe(false)
    expect(it.dialog().returnFocus()).toBe(line)
    // Nothing took its place (put back in another tab): the words.
    const again = sheet({ ...ROW, press: async () => 'gone' })
    again.said().current = words
    again.button()!.props.onClick()
    vi.advanceTimersByTime(400)
    again.set({ now: { kind: 'button', greyed: true } })
    again.dialog().onConfirm()
    await Promise.resolve()
    await Promise.resolve()
    expect(again.dialog().returnFocus()).toBe(words)
  })

  test('closed with the call out, then refused: focus goes on from the words to the line that says why, only while it is still on the words', async () => {
    for (const stayed of [true, false]) {
      let answer: (result: 'kept') => void = () => {}
      const press = vi.fn(
        () =>
          new Promise<'booked' | 'kept' | 'failed' | 'gone'>((resolve) => {
            answer = resolve
          }),
      )
      const it = sheet({ ...ROW, press })
      const page = { activeElement: null as unknown }
      const words = {
        focus: vi.fn(() => {
          page.activeElement = words
        }),
        isConnected: true,
        ownerDocument: page,
      }
      it.said().current = words
      it.button()!.props.onClick()
      vi.advanceTimersByTime(400)
      it.dialog().onConfirm()
      it.set({ pending: true, now: { kind: 'button', greyed: true } })
      it.dialog().onOpenChange(false)
      expect(it.dialog().returnFocus()).toBe(words)
      // As the dialog puts it there; then, or not, the person moves on.
      words.focus()
      if (!stayed) page.activeElement = { elsewhere: true }
      // The refusal lands: its line takes the button's place.
      it.set({ pending: false, now: { kind: 'line', text: REFUSED } })
      const line = { focus: vi.fn(), isConnected: true }
      it.line()!.props.ref.current = line
      answer('kept')
      await Promise.resolve()
      await Promise.resolve()
      expect(line.focus).toHaveBeenCalledTimes(stayed ? 1 : 0)
      expect(it.dialog().open).toBe(false)
    }
  })

  test('its body, what was typed an email included, breaks anywhere rather than spilling past the dialog’s edge (an address of 346px at 15px, in a dialog 313px across at 375), as the panel’s own words do', () => {
    const email = 'accounts.payable@leedervillenoodlehouse.com.au'
    const confirm = bookAsNewConfirm({
      ...WORDS,
      typedAs: `Leederville Noodle House, 0412 345 678, ${email}`,
    })
    const it = sheet({ ...ROW, confirm })
    it.button()!.props.onClick()
    const body = (it.dialog() as unknown as { body: ReactNode }).body
    const wrap = find(body, (each) => each.props.children === confirm.body)
    expect(wrap?.props.className).toContain('[overflow-wrap:anywhere]')
    expect(confirm.body).toContain(email)
  })

  test('asked again after a failure: the last one’s reason forgotten as the question opens, never shown as this one’s', () => {
    const clear = vi.fn()
    const it = sheet({ ...ROW, failed: bookAsNewFailed('offline'), clear })
    it.button()!.props.onClick()
    expect(clear).toHaveBeenCalledTimes(1)
    expect(it.dialog().open).toBe(true)
  })

  test('closed after a failure, the button gone meanwhile (the line went down): focus to the line in its place, never the top of the page', async () => {
    const it = sheet({ ...ROW, press: async () => 'failed' })
    const words = { focus: vi.fn(), isConnected: true }
    it.said().current = words
    it.button()!.props.onClick()
    vi.advanceTimersByTime(400)
    it.dialog().onConfirm()
    await Promise.resolve()
    await Promise.resolve()
    // Failed: the question stays, with its reason.
    expect(it.dialog().open).toBe(true)
    it.set({
      now: { kind: 'line', text: BOOK_AS_NEW_NO_SIGNAL },
      failed: bookAsNewFailed('offline'),
    })
    expect(it.button()).toBeUndefined()
    const line = { focus: vi.fn(), isConnected: true }
    it.line()!.props.ref.current = line
    it.dialog().onOpenChange(false)
    expect(it.dialog().returnFocus()).toBe(line)
    // The button still there: back to it.
    const again = sheet({ ...ROW })
    const button = { focus: vi.fn(), isConnected: true }
    again.button()!.props.ref.current = button
    again.button()!.props.onClick()
    again.dialog().onOpenChange(false)
    expect(again.dialog().returnFocus()).toBe(button)
  })
})
