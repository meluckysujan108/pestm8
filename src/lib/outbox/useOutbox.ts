import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useAccess } from '#/lib/access'
import { cameByHistory } from '#/lib/installPrompt'
import { logConnection } from '#/lib/connectionLog'
import { keeper } from '#/lib/offline/keeper'
import { subscribeLineDown } from '#/lib/offline/useLineDown'
import { lensOf } from '#/lib/offline/keptSet'
import { signedInUserId } from '#/lib/rootState'
import { rq } from '#/lib/routeQueries'
import { hasService, isOnJob } from '#/lib/scheduleFilters'
import { useHydrated } from '#/lib/useHydrated'
import { outbox } from './outbox'
import { BookingSession, canKeepNow } from './book'
import {
  ADD_AFTER_DRAW_MS,
  addRule,
  answeredView,
  latchForeign,
  latchSlots,
} from './latchSlots'
import { browserLocks, offerLock, takeLock } from './outboxLocks'
import { firstDrawOffers, listAddRule } from './outboxList'
import {
  BOOK_AS_NEW_NO_MOVE,
  BOOK_AS_NEW_NO_SIGNAL,
  bookAsNewConfirm,
  bookAsNewFailed,
  bookAsNewLocked,
  bookAsNewWaiting,
  bookedAsNew,
  bookedOnCards,
  bookedOnSheetOf,
  movedOffFlags,
  putBackRefusalWords,
} from './bookedOn'
import {
  LIVE_LOCKS,
  ROW_GATES,
  bookAsNewAnswer,
  bookAsNewClientOf,
  bookAsNewOf,
  liveLockFor,
  siteMatesOf,
} from './bookAsNew'
import { flagOf, newRequestId } from './outboxItem'
import { bookingDay, outboxRow } from './outboxRow'
import { OUTBOX_ENABLED, isReadable } from './outboxSet'
import {
  forgetGivenUp,
  giveUpKeep,
  keptBefore,
  localNotesWork,
  markGotIt,
  markPutBack,
  outboxReadable,
  sentBeforeThisLoad,
} from './outboxStore'
import { countsOf, outboxHeading } from './outboxRules'
import { sender } from './sender'
import { dayKeyOf } from '../../../convex/lib/dates'
import type { Id } from '../../../convex/_generated/dataModel'
import type { JobRow } from '#/components/schedule/JobCard'
import type { BookAsNewRow, BookedOnWords, FlaggedJob } from './bookedOn'
import type { BookAsNewAnswer, BookAsNewState, LiveLock } from './bookAsNew'
import type { NewClientArgs } from '#/components/clients/NewClientFields'
import type { BookingDraft, BookingPath, BookingSheet } from './book'
import type { ItemDeps } from './itemActions'
import type { DayRow } from '#/lib/offline/keeper'
import type { DrawnSlot, ForeignLatch, LatchRow, SlotLatch } from './latchSlots'
import type { BookingCall, KeptRefusal, OutboxItem } from './outboxItem'
import type { HeldLock } from './outboxLocks'
import type { RosterPerson } from './outboxRow'

/**
 * The screens' hooks on the bookings kept on this phone (lib/outbox/):
 * New Job's draft and its Book, and what a day's list shows of them.
 */

// ── New Job ────────────────────────────────────────────────────────────────

function freshDraft(): Omit<BookingDraft, 'stopKeeping' | 'renew'> {
  return { requestId: newRequestId(), localId: newRequestId(), keepable: true }
}

/**
 * A draft's ids (plan §3.1): made as New Job opens, which mounts its form
 * afresh each time, so one per draft. Kept after a refusal, so a retry from
 * the same sheet sends the same request id (the refusal made nothing) and
 * keeps over the same row. `stopKeeping`, once a keep took too long or a
 * press was discarded: the draft goes straight from then on, so no second
 * row ever carries its id, and its key is never kept again while what the
 * phone kept of it may still be coming off.
 * `renew` once the sheet closes on a booking kept or sent, and after one
 * made on a client or site not sent yet that the phone couldn't keep
 * (book.ts `UNSENT_NOT_KEPT`), which went nowhere.
 */
export function useDraftRequestId(): BookingDraft {
  const [ids, setIds] = useState(freshDraft)
  return useMemo(
    () => ({
      ...ids,
      stopKeeping: () => setIds((now) => ({ ...now, keepable: false })),
      renew: () => setIds(freshDraft()),
    }),
    [ids],
  )
}

/**
 * New Job's Book for this opening of the sheet (`BookingSession`), with the
 * page's own parts: the Convex client's call through `call`, the outbox,
 * the sender. `path`: where the booking of the press under way is
 * (`BookingPath`), for the words above Book job; `kept`, whether it is on
 * the phone now, so closing the sheet loses nothing and needs no "Discard
 * your changes?": false again once it isn't (refused, or sent straight
 * after all). Its outcome reaches the sheet only while the sheet is on
 * screen.
 *
 * The session hears `kept` from the commit that draws it (`shown`), so a
 * close is decided on what the screen showed: the sheet's lock goes in the
 * same commit (`useSheetLock`, a layout effect too), before a tap can land.
 */
export function useBooking(
  sheet: { booked?: () => void; close: () => void },
  call: (call: BookingCall) => Promise<unknown>,
): { session: BookingSession; kept: boolean; path: BookingPath } {
  const latest = useRef({ sheet, call })
  latest.current = { sheet, call }
  const [path, setPath] = useState<BookingPath>(null)
  const [session] = useState(() => {
    const on: BookingSheet = {
      booked: () => latest.current.sheet.booked?.(),
      close: () => latest.current.sheet.close(),
      path: setPath,
    }
    return new BookingSession(
      {
        enabled: OUTBOX_ENABLED,
        locks: browserLocks(),
        readable: outboxReadable,
        notes: localNotesWork,
        lineLive: () => keeper.lineLive(),
        call: (made) => latest.current.call(made),
        keep: (item, landed) => outbox.keep(item, landed),
        giveUp: giveUpKeep,
        forgetGivenUp,
        change: (op, localId, change) =>
          outbox.changeLanded(op, localId, change),
        deciding: (localId, deciding) => outbox.deciding(localId, deciding),
        answeredOnScreen: (localId) => outbox.answeredOnScreen(localId),
        sender,
      },
      on,
    )
  })
  // In a layout effect, so the sheet's handle goes in the same commit as
  // the sheet: a refusal heard after that is never the sheet's.
  useLayoutEffect(() => {
    session.revive()
    return () => session.dispose()
  }, [session])
  const kept = path === 'kept'
  useLayoutEffect(() => session.shown(kept), [session, kept])
  return { session, kept, path }
}

/**
 * Whether a booking made now would be kept on the phone (`canKeepNow`),
 * for the words above Book job. Read again as the outbox is first read.
 * Whether localStorage takes the page's notes is tried once as the sheet
 * opens, not at every render; a press tries it afresh.
 */
export function useCanKeep(keepable: boolean): boolean {
  const access = useAccess()
  const readable = useSyncExternalStore(
    outbox.subscribe,
    outboxReadable,
    () => false,
  )
  const [notes] = useState(localNotesWork)
  return canKeepNow({
    enabled: OUTBOX_ENABLED,
    locks: browserLocks() !== null,
    readable,
    notes,
    keepable,
    lens: lensOf(access),
    userId: signedInUserId(),
  })
}

// ── What the screens show ──────────────────────────────────────────────────

const noSubscription = () => () => {}

/**
 * False on a hydrating render (the server's HTML, which knows nothing of
 * the phone), true on every other: as `useFirstDrawOffer` and the install
 * card tell them apart. Not `useHydrated`, which is false on the first
 * render of every mount, so a list mounted long after the page hydrated
 * would draw a placeholder for a frame first.
 */
function useClientRender(): boolean {
  return useSyncExternalStore(
    noSubscription,
    () => true,
    () => false,
  )
}

/**
 * The bookings on this phone that the person may see here: theirs, for
 * this business, that this build reads, and none while they work in
 * someone else's account or look at the business as them (`lensOf`), whose
 * screen it then is. Null on a hydrating render (the server knows nothing
 * of them) and until the outbox has been read; on a later mount, from its
 * first render.
 */
export function useOutboxItems(
  businessId: Id<'businesses'>,
  {
    foreign = false,
    keep = null,
    sentBefore = false,
  }: {
    /** Those saved by a newer build too, which this one can't read
     * (`isReadable`): for their sheet and today's group (plan D13). */
    foreign?: boolean
    /** One booking's key kept whatever has become of it while it is on
     * the phone, sent before this page load included: the one an Edit of a
     * booking made on its client or site opens on (2c-I, D-I4), which New
     * Job's picker offers as that booking's site. */
    keep?: string | null
    /** Every one sent before this page load too: those kept for their
     * "Booked on" flag (2c-J J3, `useBookedOnCards`). */
    sentBefore?: boolean
  } = {},
): ReadonlyArray<OutboxItem> | null {
  const hydrated = useClientRender()
  const revision = useSyncExternalStore(
    outbox.subscribe,
    () => outbox.revision(),
    () => -1,
  )
  const ownLens = lensOf(useAccess()) !== null
  return useMemo(() => {
    if (!hydrated || revision < 0 || !outbox.readable()) return null
    if (!ownLens) return []
    const userId = signedInUserId()
    return outbox.all().filter(
      (item) =>
        item.userId === userId &&
        item.businessId === businessId &&
        (foreign || isReadable(item)) &&
        // Kept only for a booking made on it to be sent (2c-I): its card
        // is the real one by now.
        (sentBefore || !sentBeforeThisLoad(item) || item.localId === keep),
    )
    // `revision` is what says the outbox changed.
  }, [hydrated, revision, ownLens, businessId, foreign, keep, sentBefore])
}

// ── "Booked on {client}" (2c-J J3) ─────────────────────────────────────────

const NO_CARDS: ReadonlyMap<string, string> = new Map()

/**
 * The cards of `rows` (a list's jobs) flagged "Booked on {client}", by the
 * job's id (`bookedOnCards`): undefined while the phone's bookings can't be
 * read (a hydrating render), and none in a build with keeping switched off,
 * which never moves one (sender.ts `rewrite`). A card draws its line only
 * from its first drawing (`useBookedOnShown`).
 */
export function useBookedOnCards(
  businessId: Id<'businesses'>,
  rows: ReadonlyArray<FlaggedJob>,
): ReadonlyMap<string, string> | undefined {
  const items = useOutboxItems(businessId, { sentBefore: true })
  return useMemo(() => {
    if (!OUTBOX_ENABLED) return NO_CARDS
    if (items === null) return undefined
    return bookedOnCards(items, rows, Date.now())
  }, [items, rows])
}

/** A job's sheet's "Booked on" panel (`BookedOnPanel`). */
export type BookedOnSheet = {
  words: BookedOnWords
  /** Got it pressed, here or in another tab, or its seven days up; or
   * nobody signed in to press it for; or put back by "Book as a new client
   * instead" (2c-J J4), or its call out. */
  done: boolean
  /** The last Got it wasn't kept in time: the phone's storage didn't
   * answer within STORE_OP_MS (`markGotIt`), and may still keep it. Till
   * the next press. */
  failed: boolean
  gotIt: () => void
  /** "Book as a new client instead" (2c-J J4): its row, or null where the
   * panel has none (`ROW_GATES`, decided as it is first drawn). */
  bookAsNew: BookAsNewRow | null
}

/** What "Book as a new client instead" (2c-J J4) needs of the live sheet:
 * none on the copy kept on the phone, which has no line to PestM8. */
export type BookedOnLive = {
  /** Whether the person may change the job (the server's `canEdit`). */
  canEdit: boolean
  /** Why the server would refuse it, as the sheet shows the job: a
   * Recurring Job's visit, invoiced, paid, or with a report
   * (lib/outbox/bookAsNew.ts `liveLockOf`); null or absent for none. The
   * job on another client by now the panel reads itself, from the job's
   * client (`liveLockFor`). */
  locked?: LiveLock | null
  /** The job's site's reports, as its Report & photos card lists them
   * (`reports.listByProperty`); undefined while the sheet still asks. One on
   * another job booked with it there the panel reads itself
   * (`liveLockFor`, `BOOKED_WITH_REPORT`). */
  reports?: ReadonlyArray<{ jobId?: string }>
  /** The sheet is still asking PestM8 for what `locked` reads (the job's
   * reports): the button greyed out till it has, never offered on a guess
   * the answer may refuse. */
  asking?: boolean
  /** The job sheet's own call: `jobs.update` with `newClient` alone, for
   * the job the sheet shows, failing fast with no signal; never the
   * outbox's. */
  send: (newClient: NewClientArgs) => Promise<unknown>
}

/** What a tap on "Book as a new client instead" came to, kept for the
 * opening, from this tab's answer or the phone's storage (another tab's):
 * ranked, so a later one only ever says more (`OUTCOME_RANK`). */
type BookAsNewOutcome =
  | { kind: 'put-back' }
  | { kind: 'refused'; code: KeptRefusal }
  | { kind: 'no-move' }

const OUTCOME_RANK = { 'no-move': 1, refused: 2, 'put-back': 3 } as const

const noLine = () => () => {}

/**
 * The "Booked on" panel of the job open (`job`: which it is and whose, once
 * known; null before), decided as the sheet first has both the job and the
 * phone's bookings, and kept for the opening: one flagged while it is open
 * comes the next time, so nothing under the Property card moves. The panel
 * goes in under the card, so it comes only within ADD_AFTER_DRAW_MS of the
 * sheet first having the job, as a card's line does (`useBookedOnShown`):
 * the phone's bookings read later than that (a reload opening on the job,
 * a slow read) leave it out of this opening. After Got it the panel stays,
 * done, until the sheet is opened again. Null with keeping switched off.
 *
 * Its "Book as a new client instead" (2c-J J4): the row decided with the
 * panel, there where the gate is one it can be offered from (`ROW_GATES`),
 * then the button or its line in it as the gate says, asked again on every
 * change to the phone's bookings and to the line (`bookAsNewOf`). `live`:
 * the live sheet's, null on the copy kept on the phone. With a panel drawn,
 * the live sheet showing the job on another client than the one it names
 * (the kept copy drew it, or the office moved the job with the sheet open),
 * at another of that client's sites than it was booked at, or with a report
 * on another job booked with it there, is a refusal the phone can see
 * (`liveLockFor`): its line, nothing sent. Where a tap whose answer the
 * phone never kept leaves it (`putBackWithChain`: on a client with the name
 * typed at the address typed, alone in its chain or still at the site the
 * chain was booked at), the button, as a tap is answered as done.
 *
 * And no panel this opening, the live sheet showing the job on a client
 * other than the one a flagged booking of the phone's moved it onto
 * (`movedOffFlags`): where a tap whose answer the phone never kept leaves
 * it (`putBackWithChain`), that booking and its chain are marked put back;
 * anywhere else (the office since), another client of the same name at
 * another address included, and one of a chain on a client with the name
 * typed at another site than the chain's, that booking alone (`noMove`),
 * the rest of its chain still flagged where the move put them. Either way
 * its card's line goes too.
 */
export function useBookedOnSheet(
  businessId: Id<'businesses'>,
  job: FlaggedJob | null,
  live: BookedOnLive | null = null,
): BookedOnSheet | null {
  const items = useOutboxItems(businessId, { sentBefore: true })
  // The button's gate reads a newer build's bookings too (`foreign`), by
  // what every build keeps of them, so one of the chain saved by it and
  // not sent yet holds the button back as this build's would (U7).
  const every = useOutboxItems(businessId, { sentBefore: true, foreign: true })
  // Why the line to PestM8 is down, for the button (the keeper's: no
  // network, or the socket not back in time), followed as the app's signal
  // captions follow it (`useLineDown`); null while it is up. Nothing
  // followed with keeping switched off.
  const down = useSyncExternalStore(
    OUTBOX_ENABLED ? subscribeLineDown : noLine,
    () => (OUTBOX_ENABLED ? keeper.downReason() : null),
    () => null,
  )
  // `since`: when the sheet first had the job; `words` once decided, with
  // the row (`reserve`: the lines held unseen in it) or null for none.
  const [decided, setDecided] = useState<{
    since: number
    words?: BookedOnWords | null
    row?: { reserve: ReadonlyArray<string> } | null
  } | null>(null)
  const [pressed, setPressed] = useState(false)
  const [failed, setFailed] = useState(false)
  const [outcome, setOutcome] = useState<BookAsNewOutcome | null>(null)
  const [pending, setPending] = useState(false)
  const [tapFailed, setTapFailed] = useState<string | null>(null)
  const [unsure, setUnsure] = useState(false)
  const out = useRef(false)
  // Whether the latest drawing has an answer for the flag (`failed`'s
  // terms), read when a call out fails.
  const answered = useRef(false)
  const gateOf = (words: BookedOnWords) =>
    bookAsNewOf(words.localId, every ?? [], Date.now(), {
      canEdit: live?.canEdit,
      online: live !== null && down === null,
      // The job's client first, as the server asks: on another by now (the
      // panel drawn by the kept copy, or the office moving it with the
      // sheet open), JOB_MOVED, nothing sent and nothing kept; then its
      // site, then the job itself, then a report on another job booked
      // with it there.
      locked:
        live === null || job === null
          ? null
          : liveLockFor(
              words.localId,
              every ?? [],
              words.clientId,
              job,
              live.locked ?? null,
              live.reports,
            ),
    })
  const asking = live?.asking === true
  if (OUTBOX_ENABLED && job !== null && decided?.words === undefined) {
    const now = Date.now()
    const since = decided?.since ?? now
    if (items !== null) {
      const words =
        now - since <= ADD_AFTER_DRAW_MS
          ? bookedOnSheetOf(items, job, now)
          : null
      const first = words === null ? null : gateOf(words)
      setDecided({
        since,
        words,
        row:
          words === null || first === null || !ROW_GATES.has(first.gate)
            ? null
            : { reserve: reserveOf(first, words) },
      })
    } else if (decided === null) {
      setDecided({ since })
    }
  }
  const words = decided?.words ?? null
  const state = words === null || items === null ? null : gateOf(words)
  // The flagged one-offs the live sheet shows on another client by now,
  // where it has no panel for them (`movedOffFlags`), each with how much of
  // its flag goes: its chain (`+`), or it alone (`-`), a newer build's
  // counted in its chain, as the button's gate counts it (`liveLockFor`).
  const movedOff =
    OUTBOX_ENABLED &&
    live !== null &&
    job !== null &&
    decided?.words === null &&
    items !== null &&
    every !== null
      ? movedOffFlags(every, job, Date.now())
          .map((each) => `${each.chain ? '+' : '-'}${each.localId}`)
          .join(' ')
      : ''
  useEffect(() => {
    if (movedOff === '') return
    const userId = signedInUserId()
    if (userId === null) return
    for (const each of movedOff.split(' ')) {
      void markPutBack(
        each.slice(1),
        userId,
        each.startsWith('+') ? { putBack: true } : { noMove: true },
      )
    }
  }, [movedOff])
  // What another tab's tap kept, or this tab's, once the phone has it.
  const seen: BookAsNewOutcome | null =
    state === null
      ? null
      : state.putBack
        ? { kind: 'put-back' }
        : state.refused !== null
          ? { kind: 'refused', code: state.refused }
          : state.noMove
            ? { kind: 'no-move' }
            : null
  if (
    decided?.row &&
    seen !== null &&
    (outcome === null || OUTCOME_RANK[seen.kind] > OUTCOME_RANK[outcome.kind])
  ) {
    setOutcome(seen)
  }
  if (words === null) return null
  const flagged =
    items?.some(
      (item) =>
        item.localId === words.localId &&
        flagOf(item, items, Date.now()) !== null,
    ) ?? false
  // Answered for since: an answer kept (here or in another tab), Got it,
  // or the flag gone. A failure has nothing left to say then.
  const hasAnswer = outcome !== null || pressed || !flagged
  answered.current = hasAnswer
  // Nobody signed in, nobody's flag to clear: greyed out, never a press
  // that does nothing.
  const userId = signedInUserId()
  const booked = outcome?.kind === 'put-back' ? outcome : null
  const row = decided?.row ?? null
  // Kept on the phone for the chain, as Got it is; should its storage not
  // answer in time, the panel says so (`BOOK_AS_NEW_UNSURE`), keeping what
  // the server answered for the opening.
  const keep = (who: string, mark: Parameters<typeof markPutBack>[2]) => {
    void markPutBack(words.localId, who, mark).then((marked) => {
      if (!marked) setUnsure(true)
    })
  }
  return {
    words,
    done: pressed || !flagged || userId === null || pending || booked !== null,
    failed,
    gotIt: () => {
      if (userId === null) return
      setPressed(true)
      setFailed(false)
      // An answer: Book as a new client instead's last failure goes.
      setTapFailed(null)
      // Kept on the phone alone: nothing to wait for but its storage.
      // Should that not answer in time, the buttons come back and the
      // panel says so (`GOT_IT_UNSURE`): it may yet keep it.
      void markGotIt(words.localId, userId).then((marked) => {
        if (marked) return
        setPressed(false)
        setFailed(true)
      })
    },
    bookAsNew:
      row === null
        ? null
        : {
            now: pending
              ? { kind: 'button', greyed: true }
              : outcome !== null
                ? outcome.kind === 'put-back'
                  ? { kind: 'button', greyed: true }
                  : {
                      kind: 'line',
                      text:
                        outcome.kind === 'refused'
                          ? putBackRefusalWords(outcome.code, words)
                          : BOOK_AS_NEW_NO_MOVE,
                    }
                : state === null
                  ? { kind: 'button', greyed: true }
                  : nowOf(state, words, pressed, asking),
            reserve: row.reserve,
            pending,
            // Said till anything answers since (`hasAnswer`), and till it
            // is asked again (`clear`).
            failed: hasAnswer ? null : tapFailed,
            unsure,
            booked: booked === null ? null : bookedAsNew(words),
            confirm: bookAsNewConfirm(words),
            clear: () => setTapFailed(null),
            press: async () => {
              // A second tap while the first is out does nothing.
              if (out.current || items === null) return 'gone'
              const asked = gateOf(words)
              if (asked.gate === 'no-signal') {
                // A network with no answer from PestM8 is not "no signal".
                setTapFailed(
                  bookAsNewFailed(
                    down === 'unreachable' ? 'unreachable' : 'offline',
                  ),
                )
                return 'failed'
              }
              const newClient = bookAsNewClientOf(words.localId, items)
              // Those the server carries with it, as the phone holds them
              // as it goes: marked put back with the chain once it has, or
              // refused with it, as PestM8 then refuses them on their own.
              const carried = siteMatesOf(words.localId, items).map(
                (each) => each.localId,
              )
              if (
                asked.gate !== 'offer' ||
                asking ||
                pressed ||
                newClient === null ||
                live === null ||
                userId === null
              ) {
                return 'gone'
              }
              out.current = true
              setPending(true)
              setTapFailed(null)
              let answer: BookAsNewAnswer
              try {
                await live.send(newClient)
                answer = bookAsNewAnswer(null)
              } catch (error) {
                answer = bookAsNewAnswer(error)
              }
              out.current = false
              setPending(false)
              logConnection('outbox-book-as-new', {
                answer: answer.kind,
                ...('code' in answer && answer.code !== null
                  ? { code: answer.code }
                  : {}),
                n: asked.total,
                ...(carried.length > 0 && { mates: carried.length }),
              })
              // The server has answered whatever the phone's storage does,
              // so this opening says so either way (`keep`).
              switch (answer.kind) {
                case 'put-back':
                  setOutcome({ kind: 'put-back' })
                  keep(userId, { putBack: true, with: carried })
                  return 'booked'
                case 'no-move':
                  setOutcome({ kind: 'no-move' })
                  keep(userId, { noMove: true })
                  return 'kept'
                case 'refused':
                  setOutcome({ kind: 'refused', code: answer.code })
                  keep(userId, { refused: answer.code, with: carried })
                  return 'kept'
                case 'failed':
                  // Answered for while it was out (Got it, or a tap, in
                  // another tab; its seven days up): a failure would go
                  // unsaid, so the confirm closes on what the panel says
                  // now, never held up with no reason.
                  if (answered.current) return 'gone'
                  setTapFailed(bookAsNewFailed(answer.code))
                  return 'failed'
              }
            },
          },
  }
}

/**
 * The lines a row holds unseen from its first drawing (`reserve`), so the
 * row is as tall as the tallest from the start and nothing under the panel
 * moves as they take the button's place: the first line it drew; drawn
 * waiting for bookings not sent yet, each it can turn into as they are sent
 * or taken off the phone one by one (`bookAsNewWaiting`, fewer waiting, and
 * fewer of them all, worded for the same caller's too where those were
 * waiting); and those that can come with no tap here, the line
 * going down (`no-signal`), the live sheet saying the person can't edit the
 * job (`not-editable`), or showing the job as the server would refuse it
 * (`liveLockFor`, `liveLockOf`: on another client by now, at another
 * site, a Recurring Job's visit, invoiced, paid, with a report, or another
 * job booked with it there with one), after the kept copy drew the row, or
 * as the job changes. An answer's line (a refusal,
 * here or in another tab) isn't held here: it follows a tap, as the failed
 * line under the panel's buttons does; but once the question is closed
 * with the call out, when the answer has no tap to follow, the panel holds
 * every answer's room from then on (schedule/BookedOn.tsx,
 * `bookAsNewAnswers`).
 */
function reserveOf(
  first: BookAsNewState,
  words: BookedOnWords,
): ReadonlyArray<string> {
  const waiting: Array<string> = []
  if (first.gate === 'chain-waiting') {
    const all = first.total + first.mates
    // Drawn waiting for others of the same caller too, worded so till the
    // last of them is sent, then as those booked with it.
    const callers =
      first.matesWaiting > 0 ? [undefined, words.clientName] : [undefined]
    for (let left = 1; left <= first.waiting; left++) {
      // One taken off the phone takes one from them all; one sent, none.
      const gone = first.waiting - left
      for (let of = all - gone; of <= all; of++) {
        for (const caller of callers) {
          waiting.push(bookAsNewWaiting(left, of, caller))
        }
      }
    }
  }
  const lines = [
    lineOf(first, words),
    ...waiting,
    BOOK_AS_NEW_NO_SIGNAL,
    putBackRefusalWords('NO_ACCESS', words),
    ...LIVE_LOCKS.map(bookAsNewLocked),
  ]
  return [...new Set(lines.filter((line) => line !== null))]
}

/** The line a gate puts in the button's place, or null for the button. */
function lineOf(state: BookAsNewState, words: BookedOnWords): string | null {
  switch (state.gate) {
    case 'chain-waiting':
      return bookAsNewWaiting(
        state.waiting,
        state.total + state.mates,
        state.matesWaiting > 0 ? words.clientName : undefined,
      )
    case 'no-signal':
      return BOOK_AS_NEW_NO_SIGNAL
    case 'refused':
      return state.refused !== null
        ? putBackRefusalWords(state.refused, words)
        : state.locked !== null
          ? bookAsNewLocked(state.locked)
          : null
    case 'not-editable':
      return putBackRefusalWords('NO_ACCESS', words)
    default:
      return null
  }
}

/** What the row holds by the gate alone: the button, offered or greyed
 * out (Got it pressed, nothing to offer by now, or the sheet still asking
 * for what the gate reads: `asking`), or a line. */
function nowOf(
  state: BookAsNewState,
  words: BookedOnWords,
  gotIt: boolean,
  asking: boolean,
): BookAsNewRow['now'] {
  const line = gotIt ? null : lineOf(state, words)
  return line !== null
    ? { kind: 'line', text: line }
    : { kind: 'button', greyed: gotIt || asking || state.gate !== 'offer' }
}

/**
 * Holds the bookings an open New Job's Property picker offers (`localIds`)
 * on the phone once they are sent, for as long as it offers them: a shared
 * Web Lock on each (`offerLock`), which the sender's ten-minute forget and
 * any tab's page-load sweep pass over (`offeredNow`). So a row sent while
 * the form is open stays in the picker ("Sent just now"), a choice of it
 * stays chosen, and a booking made on it keeps its site. Let go of each as
 * the picker stops offering it, and of all as the form goes, when the
 * sender looks again; taken again on a page back from the back/forward
 * cache, which let them go. Nothing without Web Locks, where nothing can be
 * on the phone.
 */
export function useHoldOffered(localIds: ReadonlyArray<string>): void {
  const held = useRef(new Map<string, Promise<HeldLock | null>>())
  const wanted = [...new Set(localIds)].sort().join('\n')
  useEffect(() => {
    const locks = browserLocks()
    if (locks === null) return
    const want = new Set(wanted === '' ? [] : wanted.split('\n'))
    let letGo = false
    for (const [localId, lock] of held.current) {
      if (want.has(localId)) continue
      held.current.delete(localId)
      void lock.then((taken) => taken?.release())
      letGo = true
    }
    for (const localId of want) {
      if (held.current.has(localId)) continue
      held.current.set(
        localId,
        takeLock(locks, offerLock(localId), { mode: 'shared' }),
      )
    }
    if (letGo) sender.kick()
  }, [wanted])
  useEffect(() => {
    const page = typeof window === 'undefined' ? null : window
    const again = (event: PageTransitionEvent) => {
      const locks = browserLocks()
      if (!event.persisted || locks === null) return
      for (const [localId, lock] of held.current) {
        void lock.then((taken) => taken?.release())
        held.current.set(
          localId,
          takeLock(locks, offerLock(localId), { mode: 'shared' }),
        )
      }
    }
    page?.addEventListener('pageshow', again)
    const holding = held.current
    return () => {
      page?.removeEventListener('pageshow', again)
      if (holding.size === 0) return
      for (const lock of holding.values()) {
        void lock.then((taken) => taken?.release())
      }
      holding.clear()
      sender.kick()
    }
  }, [])
}

/** One booking on this phone, as `useOutboxItems` would show it (one saved
 * by a newer build included, for its Discard): null until the outbox can be
 * read, undefined when it isn't on the phone. */
export function useOutboxItem(
  businessId: Id<'businesses'>,
  localId: string,
): OutboxItem | undefined | null {
  const items = useOutboxItems(businessId, { foreign: true })
  return items === null ? null : items.find((item) => item.localId === localId)
}

/** A slot as a day's group draws it: its card's row too. */
export type OutboxDaySlot = DrawnSlot<JobRow> & { row: JobRow }

export type OutboxDay = {
  slots: Array<OutboxDaySlot>
  /** Bookings saved by a newer build, whose day can't be read: today's
   * group lists them after its slots (plan D13). */
  foreign?: ReadonlyArray<OutboxItem>
  /** The jobs the slots draw, which the day's ordered list leaves out. */
  hidden: ReadonlySet<string>
  heading: string | null
  /** For the "Sending…" chip's spinner. */
  lineLive: boolean
}

/**
 * Whether a day's group (`OutboxGroup`) draws anything: a slot, or one of
 * today's bookings saved by a newer build. A day that does draws no
 * EmptyState or NoMatches, which would be untrue, and keeps WeatherCredit
 * under the group, the last thing on the day (plan §9.3).
 */
export function outboxDrawn(day: OutboxDay): boolean {
  return day.slots.length > 0 || (day.foreign?.length ?? 0) > 0
}

/**
 * A day's bookings not sent yet, slotted (`latchSlots`): those of the day
 * shown, under the status filter "All" only (a booking has no status yet),
 * and, like the jobs, only those the staff and service filters or My
 * jobs would let through (the lead, or someone also going; any of its
 * services). Each as the server's
 * answer has it, the moment it is heard (`answeredView`). Today's group
 * also lists every booking of another day that needs a look, with its date
 * (`JobCard` prints it), kept in its slot until the day is drawn afresh
 * once it no longer does, or until it is sent (plan D13, S18); and, after
 * its slots, every booking saved by a newer build, whose day this build
 * can't read, under the status filter "All" only, coming on and staying as
 * a slot does (`latchForeign`).
 */
export function useOutboxDay(at: {
  businessId: Id<'businesses'>
  dayShown: string
  timezone: string
  /** The day's list, as the server has it. */
  rows: ReadonlyArray<JobRow>
  /** Whether the list draws any cards above the group now. */
  drawsCards: boolean
  /** What starts the day's drawing over: day, view, filters, staff, mode. */
  redrawKey: string
  /** The status filter is "All". */
  allStatuses: boolean
  /** The staff filter's person, or 'all'. */
  staffId: string
  /** The service filter's, or 'all'. */
  service?: string
  /** My jobs: the person's own membership. */
  mineOnly: string | null
  /**
   * The Week View's day (plan §9.3): its own bookings only, as every day of
   * the week is on screen (no other day's needing a look, and none saved by
   * a newer build), and coming on only at the week's first drawing, since
   * the days under it would move (`addRule`'s `movesBelow`).
   */
  inWeek?: boolean
}): OutboxDay {
  const access = useAccess()
  const queryClient = useQueryClient()
  const everything = useOutboxItems(at.businessId, { foreign: true })
  const items = useMemo(
    () => everything?.filter((item) => isReadable(item)) ?? null,
    [everything],
  )
  const dayKey = rq.day(at.businessId, at.dayShown).queryKey
  const dayLive = useSyncExternalStore(
    keeper.subscribe,
    () => keeper.isLive(dayKey),
    () => false,
  )
  const lineLive = useSyncExternalStore(
    keeper.subscribe,
    () => keeper.lineLive(),
    () => false,
  )
  const live = {
    seesPrices: access.caps['prices.see'],
    roster: queryClient.getQueryData<Array<RosterPerson>>(
      rq.roster(at.businessId).queryKey,
    ),
  }
  const hydrated = useHydrated()
  const [latch, setLatch] = useState<SlotLatch | null>(null)
  const [foreignLatch, setForeignLatch] = useState<ForeignLatch | null>(null)
  // Only once drawn in the browser: the phone's clock.
  const today = items === null ? null : dayKeyOf(Date.now(), at.timezone)
  const showsToday = today !== null && at.dayShown === today
  const passes = (item: OutboxItem) => {
    if (bookingDay(item, at.timezone) !== at.dayShown) {
      // Another day's, in today's group: needing a look, or slotted there
      // already until the day is drawn afresh (D13).
      const latched =
        latch?.redrawKey === at.redrawKey &&
        latch.slots.some((slot) => slot.localId === item.localId)
      if (
        at.inWeek === true ||
        !showsToday ||
        (item.state !== 'needsLook' && !latched)
      ) {
        return false
      }
    }
    if (!at.allStatuses) return false
    const row = outboxRow(item, live)
    if (at.staffId !== 'all' && !isOnJob(row, at.staffId)) return false
    if (at.service && at.service !== 'all' && !hasService(row, at.service))
      return false
    if (at.mineOnly !== null && !isOnJob(row, at.mineOnly)) return false
    return true
  }
  const now = Date.now()
  // Not while its sheet is still deciding, nor once it closed on its job
  // (booked with signal, it lands in the list as it always did); then
  // wherever it moves nothing.
  const mayAdd = addRule(outbox, {
    drawsCards: at.drawsCards,
    now,
    movesBelow: at.inWeek === true,
  })
  const result = latchSlots(latch, {
    items:
      items === null
        ? null
        : items
            .filter(passes)
            .map((item) =>
              answeredView(item, outbox.answeredWith(item.localId)),
            ),
    drawing: hydrated,
    rows: at.rows,
    redrawKey: at.redrawKey,
    dayShown: at.dayShown,
    timezone: at.timezone,
    dayLive,
    now,
    mayAdd,
  })
  // Held between renders, as React holds state adjusted while rendering.
  if (result.latch !== latch) setLatch(result.latch)
  // A slot waiting for its job looks again once it has waited long enough.
  const [, setLooked] = useState(0)
  const recheckAt = result.recheckAt
  useEffect(() => {
    if (recheckAt === null) return
    const timer = setTimeout(
      () => setLooked((n) => n + 1),
      Math.max(0, recheckAt - Date.now()),
    )
    return () => clearTimeout(timer)
  }, [recheckAt])
  // Saved by a newer build: today's, under "All" only, whatever the other
  // filters, since nothing of it can be read to filter on.
  const foreignDrawn = latchForeign(foreignLatch, {
    items:
      showsToday && at.allStatuses && at.inWeek !== true && everything !== null
        ? everything.filter(
            (item) => !isReadable(item) && item.state !== 'sent',
          )
        : [],
    redrawKey: at.redrawKey,
    mayAdd: (item, drawn) =>
      drawn > 0 || (result.latch !== null && mayAdd(item, result.latch)),
  })
  if (foreignDrawn.latch !== foreignLatch) setForeignLatch(foreignDrawn.latch)
  const foreign = foreignDrawn.shown
  const heading =
    foreign.length === 0
      ? result.heading
      : outboxHeading(
          countsOf([
            ...result.slots.map((slot) => ({
              state: slot.real !== null ? ('sent' as const) : slot.item.state,
            })),
            ...foreign,
          ]),
        )
  return {
    slots: result.slots.map((slot) => ({
      ...slot,
      row: slot.real ?? outboxRow(slot.item, live),
    })),
    foreign,
    hidden: result.hidden,
    heading,
    lineLive,
  }
}

// ── A list of every day: the Job tab, a client's jobs ─────────────────────

/**
 * Whether the page's list may put the bookings on this phone on screen as
 * it first draws (`firstDrawOffers`): decided on its first render, then
 * kept, as the schedule's install card is (`useInstallCardOffer`). Not on a
 * full page load, whose first render hydrates; nor on a page reached with
 * Back or Forward. `historyKey`: the router's key for this history entry
 * (`location.state.__TSR_key`).
 */
export function useFirstDrawOffer(historyKey: string | undefined): boolean {
  const clientRender = useClientRender()
  const [offered] = useState(() =>
    firstDrawOffers({
      hydrating: !clientRender,
      byHistory: cameByHistory(historyKey),
    }),
  )
  return offered
}

/** A slot as a list of every day draws it (`useOutboxList`). */
export type OutboxListSlot<TRow extends LatchRow> = DrawnSlot<TRow> & {
  /** The booking as its day's list would carry its job (`outboxRow`): what
   * the slot draws until it draws `real`. */
  card: DayRow
}

export type OutboxList<TRow extends LatchRow> = {
  slots: Array<OutboxListSlot<TRow>>
  /** The rows the slots draw, which the list leaves out. */
  hidden: ReadonlySet<string>
  /** "1 job not sent yet", …, "Sent" (`outboxHeading`); null with none. */
  heading: string | null
  /** For the "Sending…" chip's spinner. */
  lineLive: boolean
}

/**
 * The bookings on this phone in a list of every day (lib/outbox/
 * outboxList.ts): the Job tab's group above its list, a client's in their
 * Jobs tab and on their sheet kept on the phone. The person's, for this
 * business, those `shows` lets through by the card each will be, each as
 * the server's answer has it the moment it is heard (`answeredView`), and
 * slotted (`latchSlots`, every day): a slot keeps its place until the next
 * redraw, drawing its job once the list has it, and "Sent" until then. One
 * comes on only as the list first draws (`offered` at the page's first;
 * `listAddRule`) or booked here just now, since what is under the group
 * moves when it does. Nothing is decided until the list `draws`, its window
 * running from then.
 */
export function useOutboxList<TRow extends LatchRow>(at: {
  businessId: Id<'businesses'>
  /** The list as the server has it, as far as it is read: what a sent
   * booking became. */
  rows: ReadonlyArray<TRow>
  /** What starts the list's drawing over: its filters, its site, its view.
   * The account (`lensOf`) is added here. */
  redrawKey: string
  /** Whether the list draws as it will be seen (hydrated, and past its own
   * placeholder): nothing is decided before. */
  draws: boolean
  /** Which bookings it lists, by the card each will be. */
  shows: (item: OutboxItem, card: DayRow) => boolean
  /** Whether they may come on at the page's first drawing
   * (`useFirstDrawOffer`); a later redraw always may. */
  offered?: boolean
}): OutboxList<TRow> {
  const access = useAccess()
  const queryClient = useQueryClient()
  const items = useOutboxItems(at.businessId)
  const lineLive = useSyncExternalStore(
    keeper.subscribe,
    () => keeper.lineLive(),
    () => false,
  )
  const live = {
    seesPrices: access.caps['prices.see'],
    roster: queryClient.getQueryData<Array<RosterPerson>>(
      rq.roster(at.businessId).queryKey,
    ),
  }
  const [latch, setLatch] = useState<SlotLatch | null>(null)
  // The page's first drawing is the one `offered` is for; once redrawn, it
  // no longer holds anything back.
  const [firstKey] = useState(at.redrawKey)
  const [redrawn, setRedrawn] = useState(false)
  if (!redrawn && at.redrawKey !== firstKey) setRedrawn(true)
  const offered = at.offered !== false || redrawn || at.redrawKey !== firstKey
  // Whose screen it is starts the drawing over too, whatever the caller's
  // key (`lensOf`): switched into someone else's account, nothing of the
  // person's is drawn, a slot latched before included (plan D2).
  const redrawKey = `${at.redrawKey}|${lensOf(access) ?? ''}`
  const now = Date.now()
  const result = latchSlots(latch, {
    items:
      items === null || !at.draws
        ? null
        : items
            .filter((item) => at.shows(item, outboxRow(item, live)))
            .map((item) =>
              answeredView(item, outbox.answeredWith(item.localId)),
            ),
    drawing: at.draws,
    rows: at.rows,
    redrawKey,
    dayShown: null,
    timezone: '',
    dayLive: false,
    now,
    mayAdd: listAddRule(outbox, { now, offered }),
  })
  // Held between renders, as React holds state adjusted while rendering.
  if (result.latch !== latch) setLatch(result.latch)
  return {
    slots: result.slots.map((slot) => ({
      ...slot,
      card: outboxRow(slot.item, live),
    })),
    hidden: result.hidden,
    heading: result.heading,
    lineLive,
  }
}

/**
 * Where a day's bookings not sent yet are, whatever the filters: for the
 * day's forecast, asked for with the jobs', so a booking's weather strip is
 * there when its card is, and the phone's list and the desktop's agenda ask
 * for the same days.
 */
export function useOutboxPlaces(
  businessId: Id<'businesses'>,
  dayShown: string,
  timezone: string,
): Array<{ suburb: string; postcode: string; propertyState: string }> {
  const items = useOutboxItems(businessId)
  return useMemo(
    () =>
      (items ?? [])
        .filter((item) => bookingDay(item, timezone) === dayShown)
        .map((item) => ({
          suburb: item.display.suburb,
          postcode: item.display.postcode,
          propertyState: item.display.propertyState,
        })),
    [items, dayShown, timezone],
  )
}

/**
 * Whether the bookings on this phone can be shown: never on a hydrating
 * render (the server knows nothing of them), and once the outbox has been
 * read, so on a later mount from its first render (`useClientRender`). A
 * booking's sheet opens only then, so a reload or an iOS restore of its
 * address never opens a sheet with nothing in it.
 */
export function useOutboxReadable(): boolean {
  const hydrated = useClientRender()
  const readable = useSyncExternalStore(
    outbox.subscribe,
    () => outbox.readable(),
    () => false,
  )
  return hydrated && readable
}

/**
 * Whether the Week View's days have all they will draw of the bookings on
 * this phone as the week first draws (`useOutboxDay`'s `inWeek`, which
 * puts one on only then): the phone has been read, or ADD_AFTER_DRAW_MS
 * has gone by, after which nothing comes on until the week is drawn
 * afresh. Its first scroll to a day waits for it, so the groups of the
 * days above don't push the day off screen as they come. At once where
 * nothing can be on the phone (keeping switched off, on a phone that never
 * kept), as before there was any.
 */
export function useOutboxSettled(): boolean {
  const readable = useOutboxReadable()
  const mayHold = OUTBOX_ENABLED || keptBefore()
  const [waited, setWaited] = useState(false)
  useEffect(() => {
    if (!mayHold) return
    const timer = setTimeout(() => setWaited(true), ADD_AFTER_DRAW_MS)
    return () => clearTimeout(timer)
  }, [mayHold])
  return !mayHold || readable || waited
}

/** What a booking's sheet changes it with (lib/outbox/itemActions.ts): the
 * page's own outbox, its sender, the browser's locks. */
export function pageItemDeps(): ItemDeps {
  return {
    tab: outbox.tab,
    editingHere: outbox.editingHere,
    landingHere: outbox.landingHere,
    get: (localId) => outbox.get(localId),
    refresh: () => outbox.refresh(),
    change: (op, localId, change) => outbox.change(op, localId, change),
    changeLanded: (op, localId, change) =>
      outbox.changeLanded(op, localId, change),
    locks: browserLocks(),
    lineLive: () => keeper.lineLive(),
    sender,
    now: () => Date.now(),
    bookedHere: (localId) => outbox.bookedHere(localId),
  }
}
