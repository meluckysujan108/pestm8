import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { Drawer } from 'vaul'
import { X } from 'lucide-react'
import { useBlocker, useRouter } from '@tanstack/react-router'
import { ConfirmDialog } from '#/components/settings/ConfirmDialog'
import { FIX_ARM_MS } from '#/components/forms/saveWarningRules'
import { ReachNotice } from '#/components/shell/ConnectionNotice'
import { KeptPlace, useKeptHere } from '#/lib/offline/keptOnScreen'
import { noticeOverKept, useDrawsNotice, useReachNotice } from '#/lib/reach'
import { useFollowKeyboard } from '#/lib/sheetKeyboard'
import type { ReactNode, Ref, RefObject } from 'react'

/**
 * True inside a sheet. A sheet opened from one — a picker over the New Job
 * form, Make recurring over a job — draws its scrim over the sheet below as
 * well as the page: at the usual layer the one below stayed bright, with its
 * own ✕ showing above the new one's, and it was not clear which was which.
 */
const InSheet = createContext(false)

/** A form in the sheet: whether anything in it has changed, and what it
 * does as "Discard" is confirmed (`useSheetLock`'s `onDiscard`). */
type Lock = { changed: boolean; discarded: () => void }

/**
 * `useSheetLock` as an element, for a sheet whose form state lives in the
 * component that draws the sheet — above the sheet, where the hook would lock
 * the wrong one. Put it inside the sheet's content.
 */
export function SheetLock({
  changed,
  whileUnchanged = true,
}: {
  changed: boolean
  whileUnchanged?: boolean
}) {
  useSheetLock(changed, { whileUnchanged })
  return null
}

/** How a form tells the sheet it is in that it is being edited. */
const LockRegistry = createContext<
  ((id: string, lock: Lock | null) => void) | null
>(null)

/** How something in a sheet closes it (`useSheetClose`). */
const SheetCloser = createContext<((after?: () => void) => void) | null>(null)

/**
 * Closes the sheet this is in, from something inside it, as ✕ does: asking
 * "Discard your changes?" first when a form in it has changed
 * (`useSheetLock`), and closing at once when nothing has. `after` runs once
 * it has closed, and never when the person keeps editing: New Job's "Open
 * #123" opens that job's sheet only once New Job has gone, its draft
 * discarded as the person said. Outside a sheet, `after` runs at once.
 */
export function useSheetClose(): (after?: () => void) => void {
  const close = useContext(SheetCloser)
  return close ?? ((after) => after?.())
}

/**
 * Called by a form inside a sheet: while it is mounted the sheet cannot be
 * swiped away, closed by a tap outside it, or closed by Escape, and its grab
 * handle goes. ✕, Escape and the phone's Back then ask "Discard your
 * changes?" when `changed`, and simply close when nothing has.
 *
 * An edit mode locks the sheet for as long as it is open, changed or not —
 * a swipe is too easy to make by accident with the keyboard up, and it threw
 * the whole edit away. A form that is the sheet itself (New Job) passes
 * `whileUnchanged: false`, so an untouched one still swipes away like any
 * other sheet.
 *
 * A sheet can hold several at once — a client's details and a contact being
 * added — and is locked while any is.
 *
 * In layout effects, so the sheet is locked or not, and asks or not, in the
 * same commit as the form that says so, before a tap can land: New Job's
 * Book decides a close on what the screen showed (lib/outbox/book.ts), and
 * a frame with the form drawn one way and the lock the other was a tap
 * decided against what the screen no longer showed.
 */
export function useSheetLock(
  changed: boolean,
  {
    whileUnchanged = true,
    onDiscard,
  }: {
    whileUnchanged?: boolean
    /** "Discard your changes?" confirmed, as it is: before the sheet
     * closes, which after a Back is only once the move has landed. */
    onDiscard?: () => void
  } = {},
) {
  const register = useContext(LockRegistry)
  const id = useId()
  const active = whileUnchanged || changed
  const discard = useRef(onDiscard)
  useLayoutEffect(() => {
    discard.current = onDiscard
  })
  useLayoutEffect(() => {
    register?.(
      id,
      active ? { changed, discarded: () => discard.current?.() } : null,
    )
  }, [register, id, active, changed])
  useLayoutEffect(() => () => register?.(id, null), [register, id])
}

/**
 * The frame every bottom sheet in the app is drawn in: the dimmed backdrop,
 * the panel, its grab handle and the ✕ in the corner. What goes inside is the
 * sheet's own — `Sheet` below puts a standard title, body and footer there;
 * a sheet with a header of its own (a job's number and Edit, a month's arrows)
 * uses this directly and draws its own `Drawer.Title`.
 *
 * Eighteen screens had each hand-rolled these six elements with the same
 * eight classes, which is eighteen chances for one of them to drift a corner
 * radius, a close button's size or the home-indicator padding — and they had.
 */
export function SheetShell({
  open,
  onClose,
  children,
  className = '',
  returnFocusRef,
  initialFocusRef,
}: {
  open: boolean
  /** Dragged down, tapped outside, or ✕: the one way the sheet closes.
   * While a form in it is being edited (`useSheetLock`) only ✕, Escape and
   * Back close it, and they ask first when something has changed. */
  onClose: () => void
  children: ReactNode
  /** Extra classes on the panel — only for a sheet whose content does not
   * scroll, and so has to clear the home indicator itself. */
  className?: string
  /** Where focus goes when the sheet shuts (see `Sheet`). */
  returnFocusRef?: RefObject<HTMLElement | null>
  /** Where focus goes as it opens (see `Sheet`). */
  initialFocusRef?: RefObject<HTMLElement | null>
}) {
  const overSheet = useContext(InSheet)
  // This sheet's own place for a kept view's line, which its notice gives
  // way to: not the page's, nor a sheet's under it.
  const keptPlace = useId()
  const [locks, setLocks] = useState<ReadonlyMap<string, Lock>>(() => new Map())
  const register = useCallback((id: string, lock: Lock | null) => {
    setLocks((current) => {
      const had = current.get(id)
      if (lock === null ? had === undefined : had?.changed === lock.changed) {
        return current
      }
      const next = new Map(current)
      if (lock === null) next.delete(id)
      else next.set(id, lock)
      return next
    })
  }, [])
  const followKeyboard = useFollowKeyboard()
  const locked = open && locks.size > 0
  const changed = locked && [...locks.values()].some((lock) => lock.changed)
  const [asking, setAsking] = useState(false)
  if (asking && !changed) setAsking(false)
  // Whether the sheet is still open once a Back has gone through: one opened
  // from the address has closed with it; one opened from state has not.
  const openRef = useRef(open)
  useEffect(() => {
    openRef.current = open
  })
  // Nor is one that went with the page Back left. The router says a move has
  // landed only once the page it landed on is drawn, and this sheet's
  // onClose would then act on that page: the schedule's put its own address
  // back over the one Back landed on. A layout effect, so it is false by
  // then: the router hears of the landing from a layout effect of the new
  // page, when a passive effect's cleanup need not have run.
  const onPage = useRef(false)
  useLayoutEffect(() => {
    onPage.current = true
    return () => {
      onPage.current = false
    }
  }, [])

  // What `useSheetClose` asked to happen once the sheet has closed.
  const afterClose = useRef<(() => void) | null>(null)
  // "Discard your changes?" asked by a button inside the sheet
  // (`useSheetClose`): it comes up over the tap that asked, so for
  // FIX_ARM_MS its buttons take no tap, and the second tap of a double tap
  // on New Job's Open #123 never lands on Discard. Only that question: ✕,
  // Escape and Back ask from where none of its buttons are, so the hold
  // goes with the question it came up with (answered, or gone with the
  // change), and theirs is never held, however soon after one that was.
  const [discardHeld, setDiscardHeld] = useState(false)
  useEffect(() => {
    if (!discardHeld) return
    const release = setTimeout(() => setDiscardHeld(false), FIX_ARM_MS)
    return () => clearTimeout(release)
  }, [discardHeld])
  if (discardHeld && !changed) setDiscardHeld(false)

  /** The question answered, or gone with the Back over it. */
  function settled() {
    setAsking(false)
    setDiscardHeld(false)
  }

  /** ✕ or Escape, while a form is open, the question never held; or
   * `useSheetClose`, with what to do once it has closed and the question
   * held a moment (`discardHeld`). */
  function requestClose({
    after,
    held = false,
  }: { after?: () => void; held?: boolean } = {}) {
    afterClose.current = after ?? null
    setDiscardHeld(changed && held)
    if (changed) setAsking(true)
    else closeNow()
  }

  /** `useSheetClose`: as ✕, the question held a moment (`discardHeld`). */
  function closeFromInside(after?: () => void) {
    requestClose({ after, held: true })
  }

  function closeNow() {
    const after = afterClose.current
    afterClose.current = null
    onClose()
    after?.()
  }

  /** "Discard" confirmed: each form in the sheet hears it before it goes. */
  function discarding() {
    for (const lock of locks.values()) lock.discarded()
  }

  return (
    <Drawer.Root
      open={open}
      onOpenChange={(next) => !next && requestClose()}
      // While a form in it is being edited, Vaul refuses the swipe, the tap
      // outside and Escape; the last two are asked about below instead.
      dismissible={!locked}
      // Over another sheet, the body lock stays the first sheet's. Vaul keeps
      // one lock for the page (iOS Safari, outside the installed app), and a
      // sheet not told it is nested undoes it as it closes — the page then
      // scrolled under New Job after every pick.
      nested={overSheet}
      // The sheet follows the keyboard itself (`lib/sheetKeyboard.ts`): from
      // iOS 27 Vaul's own reading of it kept a tall sheet at full height on
      // the keyboard, its top off the screen and nothing scrolling. Off, it
      // also takes Vaul's iOS focus trick with it (`usePreventScroll`, which
      // ran only with it); the page under the sheet stays locked by the
      // scrim's own scroll lock and, in Safari, Vaul's fixed body.
      repositionInputs={false}
    >
      <Drawer.Portal>
        <Drawer.Overlay
          className={`fixed inset-0 bg-scrim ${overSheet ? 'z-50' : 'z-40'}`}
        />
        <Drawer.Content
          ref={followKeyboard}
          className={`group/sheet fixed inset-x-0 bottom-[var(--sheet-lift,0px)] z-50 mx-auto flex max-h-[min(92vh,var(--sheet-room,92vh))] w-full max-w-[460px] flex-col rounded-t-sheet bg-canvas outline-none ${className}`}
          // Vaul holds on to the pointer at every press — for a drag that may
          // follow — so a tap still lands on its button when what is under it
          // moves mid-tap (a field's warning line appearing as it loses
          // focus, pushing Save down). Locked, Vaul does not start a drag,
          // so the sheet holds the pointer itself.
          onPointerDown={(event) => {
            if (!locked || !(event.target instanceof Element)) return
            event.target.setPointerCapture(event.pointerId)
          }}
          // Vaul drops Escape silently while the sheet is locked; ask instead.
          onEscapeKeyDown={(event) => {
            if (!locked) return
            event.preventDefault()
            requestClose()
          }}
          // Locked, a tap outside does nothing — it is how a phone's keyboard
          // gets put away, and must not close an edit or ask about one.
          onPointerDownOutside={(event) => {
            if (locked) event.preventDefault()
          }}
          onOpenAutoFocus={
            initialFocusRef
              ? (event) => {
                  // Vaul keeps focus where it was unless asked, so a phone's
                  // keyboard does not rise over a sheet nobody has typed in
                  // yet. Where there is a keyboard already — a mouse means a
                  // desk — the field is ready to type into. On a phone the
                  // sheet itself takes focus, which raises no keyboard: left
                  // on the field that opened it, focus sat inside a sheet
                  // just hidden from screen readers, which went on reading it.
                  if (window.matchMedia('(pointer: fine)').matches) {
                    initialFocusRef.current?.focus()
                  } else if (event.target instanceof HTMLElement) {
                    event.target.focus()
                  }
                }
              : undefined
          }
          onCloseAutoFocus={
            returnFocusRef
              ? (event) => {
                  // Instead of Radix's own, which is the missing trigger.
                  event.preventDefault()
                  returnFocusRef.current?.focus()
                }
              : undefined
          }
        >
          {/* The grab handle, gone while the sheet cannot be dragged; its
              space stays, so nothing moves. */}
          <div
            aria-hidden
            className={`mx-auto mt-2 h-1 w-9 shrink-0 rounded-full bg-hairline ${locked ? 'invisible' : ''}`}
          />
          <KeptPlace.Provider value={keptPlace}>
            <SheetReachNotice />
            <LockRegistry.Provider value={register}>
              <SheetCloser.Provider value={closeFromInside}>
                <InSheet.Provider value>{children}</InSheet.Provider>
              </SheetCloser.Provider>
            </LockRegistry.Provider>
          </KeptPlace.Provider>
          <SheetCloseButton onClick={() => requestClose()} />
        </Drawer.Content>
      </Drawer.Portal>
      {changed && (
        <DiscardGuard
          asking={asking}
          held={discardHeld}
          onKeep={() => {
            afterClose.current = null
            settled()
          }}
          onDiscard={() => {
            discarding()
            settled()
            closeNow()
          }}
          onLeaving={discarding}
          onLeft={() => {
            // A Back went on with the person's own move: not where
            // `useSheetClose` was going.
            afterClose.current = null
            settled()
            if (onPage.current && openRef.current) onClose()
          }}
        />
      )}
    </Drawer.Root>
  )
}

/**
 * "Discard your changes?", asked when a sheet with unsaved changes is closed
 * with ✕ or Escape (`asking`) — and, where there is a router, when the
 * phone's Back gesture or button tries to leave. Back is caught only as Back:
 * the sheet's own closes and saves navigate too (a job's sheet lives in the
 * address), and those must go through.
 */
function DiscardGuard({
  onLeaving,
  onLeft,
  ...props
}: {
  asking: boolean
  onKeep: () => void
  onDiscard: () => void
  /** Discard confirmed over a Back, which goes on now. */
  onLeaving: () => void
  /** Back went through: close the sheet too if it is still open. */
  onLeft: () => void
  /** Its buttons take no tap yet (`discardHeld`). */
  held: boolean
}) {
  // Sheets are also drawn where there is no router: the UI harness's
  // specimens, and component tests.
  const router = useRouter({ warn: false }) as unknown
  return router ? (
    <BackGuard {...props} onLeaving={onLeaving} onLeft={onLeft} />
  ) : (
    <DiscardDialog {...props} />
  )
}

function blockBack({ action }: { action: string }) {
  return action === 'BACK' || action === 'FORWARD' || action === 'GO'
}

function BackGuard({
  asking,
  held,
  onKeep,
  onDiscard,
  onLeaving,
  onLeft,
}: {
  asking: boolean
  held: boolean
  onKeep: () => void
  onDiscard: () => void
  onLeaving: () => void
  onLeft: () => void
}) {
  const router = useRouter()
  const blocker = useBlocker({
    shouldBlockFn: blockBack,
    withResolver: true,
    // A reload is deliberate, and the browser's own "Leave site?" box is
    // not this app's.
    enableBeforeUnload: false,
  })
  const blocked = blocker.status === 'blocked'
  // A Back still waiting on the dialog when the guard goes, because nothing
  // in the sheet is left to lose (New Job's booking kept on the phone
  // meanwhile, or the sheet closed on its job), goes on: the person asked
  // for it, and the browser has moved already. Left waiting, the router
  // never heard of it, and the next Back skipped a page. One already
  // answered (Keep editing, Discard) is settled, and this changes nothing.
  // Only as the guard goes: a second Back over the first leaves the first
  // as the router has it, or the router and the browser part ways.
  const last = useRef(blocker)
  useLayoutEffect(() => {
    last.current = blocker
  })
  useLayoutEffect(
    () => () => {
      const now = last.current
      if (now.status === 'blocked') now.proceed()
    },
    [],
  )
  return (
    <DiscardDialog
      asking={asking || blocked}
      held={held}
      onKeep={() => {
        if (blocked) blocker.reset()
        onKeep()
      }}
      onDiscard={() => {
        if (!blocked) {
          onDiscard()
          return
        }
        // Back goes on — and a sheet opened from state rather than the
        // address (New Job) is still open on the page Back lands on, with
        // the change in it, so it is closed once the move has landed. The
        // forms in it hear of the discard now, not then.
        onLeaving()
        const stop = router.subscribe('onResolved', () => {
          stop()
          onLeft()
        })
        blocker.proceed()
      }}
    />
  )
}

function DiscardDialog({
  asking,
  held,
  onKeep,
  onDiscard,
}: {
  asking: boolean
  held: boolean
  onKeep: () => void
  onDiscard: () => void
}) {
  return (
    <ConfirmDialog
      open={asking}
      held={held}
      onOpenChange={(open) => !open && onKeep()}
      title="Discard your changes?"
      body="What you changed here hasn’t been saved. Discarding puts it back as it was."
      cancel="Keep editing"
      confirm="Discard"
      onConfirm={onDiscard}
    />
  )
}

/**
 * A sheet's scrolling body when it is the last thing in the sheet: clear of
 * the home indicator by the same 24px every sheet uses, and of iOS's floating
 * keyboard bar while the keyboard is up (`--sheet-bar`, lib/sheetKeyboard.ts).
 * With the keyboard up the sheet sits on it, so the home indicator's inset
 * is 0 then (`--sheet-inset`).
 */
export const SHEET_BODY =
  'min-h-0 flex-1 overflow-y-auto px-4 pb-[calc(24px+var(--sheet-inset,env(safe-area-inset-bottom))+var(--sheet-bar,0px))]'

/** A sheet's scrolling body when a `SHEET_FOOTER` is pinned below it. */
export const SHEET_BODY_ABOVE_FOOTER =
  'min-h-0 flex-1 overflow-y-auto px-4 pb-2'

/**
 * A footer pinned under a sheet's scrolling body — a Done, or an edit form's
 * Cancel and Save — clear of the home indicator, and of iOS's floating
 * keyboard bar while the keyboard is up (`--sheet-bar`; the home indicator's
 * inset is 0 then, `--sheet-inset`). A submit button here sits outside its
 * form, so it names the form with `form=`.
 */
export const SHEET_FOOTER =
  'border-t border-hairline px-4 pb-[calc(12px+var(--sheet-inset,env(safe-area-inset-bottom))+var(--sheet-bar,0px))] pt-3'

/**
 * A bottom sheet with a title, a scrolling body and an optional footer.
 *
 * The content is mounted only while open, and while it slides away: a sheet
 * holding a long searchable list should not keep that list rendered behind
 * every other screen, nor shrink to its title as it leaves.
 */
export function Sheet({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  footerWhileTyping = true,
  returnFocusRef,
  initialFocusRef,
}: {
  open: boolean
  onClose: () => void
  /** Names the sheet for screen readers, and heads it on screen. */
  title: string
  description?: string
  children: ReactNode
  /** Pinned below the scrolling content — a Done button, usually. */
  footer?: ReactNode
  /**
   * False: the footer steps aside while the keyboard is up, for a footer
   * that only does what the ✕ does (a picker's Done). With the keyboard up a
   * phone has room for little more than the title, the search and the
   * footer, and the list being searched is what is wanted then; the
   * keyboard's ✓ puts it away, and Done is back.
   */
  footerWhileTyping?: boolean
  /**
   * Where focus goes when the sheet shuts — the button that opened it.
   * These sheets are opened from state, not a Drawer.Trigger, so without
   * this focus goes back to no trigger at all: the top of the page, for a
   * keyboard or screen reader. Left out, the sheet behaves as it always has.
   */
  returnFocusRef?: RefObject<HTMLElement | null>
  /**
   * A search field to type into as the sheet opens — on a computer only. On
   * a phone focus stays put, as in every sheet: a keyboard that rises on
   * its own covers half of what the person opened the sheet to see.
   */
  initialFocusRef?: RefObject<HTMLElement | null>
}) {
  const [mounted, setMounted] = useState(open)
  if (open && !mounted) setMounted(true)
  useEffect(() => {
    if (open) return
    // Vaul's exit takes half a second. Unmounted at once, a picker closed by
    // a pick collapsed to its title and Done before it slid away.
    const leaving = window.setTimeout(() => setMounted(false), 500)
    return () => window.clearTimeout(leaving)
  }, [open])

  return (
    <SheetShell
      open={open}
      onClose={onClose}
      returnFocusRef={returnFocusRef}
      initialFocusRef={initialFocusRef}
    >
      <div className="px-4 pb-2 pt-3">
        <Drawer.Title className="pr-10 text-sheet-title text-ink">
          {title}
        </Drawer.Title>
        {description ? (
          <Drawer.Description className="mt-0.5 text-caption text-muted">
            {description}
          </Drawer.Description>
        ) : (
          // Radix warns when a dialog has no description; saying nothing is
          // the honest description for a sheet whose title says it all.
          <Drawer.Description className="sr-only">{title}</Drawer.Description>
        )}
      </div>

      {/* Without a footer the content is the last thing in the sheet, so
          it is what has to clear the home indicator. */}
      {mounted && (
        <div
          className={
            !footer
              ? SHEET_BODY
              : footerWhileTyping
                ? SHEET_BODY_ABOVE_FOOTER
                : // The last thing in the sheet while the footer steps aside:
                  // its last rows scroll clear of the keyboard's bar.
                  `${SHEET_BODY_ABOVE_FOOTER} group-data-[keyboard]/sheet:pb-[calc(8px+var(--sheet-bar,0px))]`
          }
        >
          {children}
        </div>
      )}

      {footer && (
        <div
          className={`${SHEET_FOOTER} ${footerWhileTyping ? '' : 'group-data-[keyboard]/sheet:hidden'}`}
        >
          {footer}
        </div>
      )}
    </SheetShell>
  )
}

/**
 * The round ✕ in a sheet's top corner: a 32px circle, as drawn, inside a
 * 44px target — the smallest a thumb (or a glove) hits reliably. Placed so
 * the circle sits 12px from the corner, where every sheet has always had it.
 */
/**
 * "Could not reach PestM8", over a sheet's own content. ConnectionNotice's
 * banner is under every sheet, and a sheet is where most saves are made and
 * left on "Saving…", so it says the same here, with the same Try again and
 * Reload; the sheet's ✕ is its dismiss.
 *
 * It gives way to a job or client shown in this sheet from the copy kept on
 * the phone (KeptJobView, KeptClientView), whose own line already says
 * "No signal — showing the copy kept on this phone…", unless a change is
 * waiting to save (`noticeOverKept`). A note on the page behind the sheet
 * doesn't count: it is not in this sheet. A kept view counts wherever it is
 * in the sheet, scrolled into view or not: this line is in the sheet's flow,
 * and one that came and went with the scroll would move what is under a
 * thumb.
 */
function SheetReachNotice() {
  const notice = noticeOverKept(useReachNotice(), useKeptHere())
  useDrawsNotice(notice !== null)
  return notice && <ReachNotice {...notice} placement="sheet" />
}

export function SheetCloseButton({
  onClick,
  label = 'Close',
  ref,
}: {
  onClick: () => void
  label?: string
  /** For a layer that puts focus on its ✕ as it opens (`SigningScreen`). */
  ref?: Ref<HTMLButtonElement>
}) {
  return (
    <button
      ref={ref}
      type="button"
      aria-label={label}
      onClick={onClick}
      // Over a sticky bar in the sheet's body (z-20, the job sheet's tabs):
      // drawn after it, so the ✕ is always on top.
      className="group absolute right-1.5 top-1.5 z-20 flex size-11 items-center justify-center rounded-full outline-none"
    >
      <span className="flex size-8 items-center justify-center rounded-full bg-surface-2 text-muted group-focus-visible:ring-2 group-focus-visible:ring-blue">
        <X size={16} strokeWidth={2.2} />
      </span>
    </button>
  )
}
