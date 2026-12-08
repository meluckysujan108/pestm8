import { useEffect, useId, useRef, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { Check, Info } from 'lucide-react'
import {
  LINK_BUTTON_COMPACT,
  SECONDARY_BUTTON_COMPACT,
} from '#/components/primitives/buttons'
import { FIX_ARM_MS } from '#/components/forms/saveWarningRules'
import { ConfirmDialog } from '#/components/settings/ConfirmDialog'
import {
  BOOKING_AS_NEW,
  BOOK_AS_NEW,
  BOOK_AS_NEW_ALERTS,
  BOOK_AS_NEW_CLOSE,
  BOOK_AS_NEW_UNSURE,
  GOT_IT_UNSURE,
  bookAsNewAnswers,
  bookedOnLine,
} from '#/lib/outbox/bookedOn'
import { ADD_AFTER_DRAW_MS } from '#/lib/outbox/latchSlots'
import type { RefObject } from 'react'
import type { BookAsNewRow, BookedOnWords } from '#/lib/outbox/bookedOn'

/**
 * "Booked on {client}" (2c-J J3, lib/outbox/bookedOn.ts): a booking sent
 * from this phone that the server moved onto a client the business already
 * had, rather than make the new one typed. Said on its job's card for seven
 * days, or until Got it on its job's sheet; only on the phone that kept it,
 * for the person who booked it.
 */

/** Room for a long name to wrap rather than spill out of 44px, as a held
 * booking's choices have (`CHOICE_FIT`); a link laid out as the button. */
const FIT =
  'flex h-auto min-h-11 items-center justify-center px-3 py-2 text-center'

/**
 * Whether a card draws its flag line (`flagged`: undefined while the
 * phone's bookings aren't read, as on a hydrating render). The line moves
 * every card under it, so it comes on only with the card's first drawing,
 * or within ADD_AFTER_DRAW_MS of it, as the Week View's bookings do: the
 * window runs from the card's first drawing on this page, whether or not
 * the phone's bookings have been read by then, so a slow read adds no
 * line under the person's thumb. A booking flagged while its card is on
 * screen waits for the card to be drawn afresh (another day, a filter,
 * coming back to the page). It goes at once, with Got it or its seven
 * days. A card never flagged writes nothing as it draws: most never are.
 */
export function useBookedOnShown(flagged: boolean | undefined): boolean {
  // The card's first drawing here: on the server too, but kept only from
  // the browser's, the hydrating render included.
  const [since] = useState(() => Date.now())
  const [held, setHeld] = useState(false)
  const shown =
    flagged === true && (held || Date.now() - since <= ADD_AFTER_DRAW_MS)
  if (shown !== held) setHeld(shown)
  return shown
}

/**
 * The flag on a job's card (`JobCard`, the Week View's block): under the
 * suburb, one line, an amber sentence in the caption's size with the
 * `Info` glyph, never a pill ("Booked" is a status's word). Inside the
 * name block, so the corner Map, laid over the card level with that
 * block's top, stays where it is. On a technician's tint (`onTint`, the
 * Week View's block), the words are `text-ink-2`, as the block's other
 * lines, and only the glyph amber: amber text falls under 4.5:1 there on
 * some colours in the light theme.
 */
export function BookedOnLine({
  clientName,
  onTint = false,
}: {
  clientName: string
  onTint?: boolean
}) {
  return (
    <span
      className={`mt-0.5 flex min-w-0 items-center gap-1 text-caption font-semibold ${onTint ? 'text-ink-2' : 'text-amber-ink'}`}
    >
      <Info
        size={13}
        strokeWidth={2}
        aria-hidden
        className={onTint ? 'shrink-0 text-amber-ink' : 'shrink-0'}
      />
      <span className="truncate">{bookedOnLine(clientName)}</span>
    </span>
  )
}

/**
 * What the job's sheet says of the move, under the Property card (the live
 * sheet's and the copy kept on the phone's alike, so it is where it was as
 * one takes the other's place): a grey inset headed as the card's line,
 * "Booked on Jane Nguyen" in amber, then why, what was typed, and whether
 * who rang is in the job's notes; then **Got it**, which
 * clears the flag from the booking and those booked on it, and **Open Jane
 * Nguyen** (their sheet), or **Open the Recurring Job** for one: the
 * Recurring Job view, that one's card first and opened (`?series=`).
 *
 * Got it keeps the panel while the sheet is open, its buttons greyed and
 * focus on its words, so nothing under it moves; it is gone the next time
 * the job is opened. `done`: Got it pressed, here or in another tab.
 * `failed`: the last press wasn't kept in time, said under the buttons
 * (`GOT_IT_UNSURE`) as a failed control's amber line is, till the next.
 * `kept`: the copy kept on the phone, with the line down, where the
 * Recurring Job view, never kept, would be "Not on this phone": its way
 * there says it opens with signal instead.
 *
 * `bookAsNew` (2c-J J4): **Book as a new client instead**, in a row of its
 * own under the two, or a line in its place (`BookAsNewRow`), asked first
 * in `ConfirmDialog`. Once it has gone through the panel stays, its buttons
 * greyed and focus on its words, which now say the job is on a new client:
 * the move's words held unseen under them (`bookedAsNew`'s are shorter by
 * how they are made), so the panel keeps the height it was drawn at and
 * nothing under it moves, here or in another tab. Its words are a polite
 * live region, so the change is read out where focus is already on them
 * (the question closed with the call out) or the answer is another tab's.
 * Its question closed with the call out, the panel takes at once, and keeps
 * for the opening, the room any answer needs (`bookAsNewAnswers`, in the
 * row; `BOOK_AS_NEW_ALERTS`, under the buttons), so the answer, landing
 * whenever the signal lets it with no tap to follow, moves nothing.
 */
export function BookedOnPanel({
  words,
  done,
  failed = false,
  kept = false,
  businessSlug,
  onGotIt,
  onOpenClient,
  bookAsNew = null,
  className = '',
}: {
  words: BookedOnWords
  done: boolean
  failed?: boolean
  kept?: boolean
  businessSlug: string
  onGotIt: () => void
  /** Opens the client's sheet over this one. */
  onOpenClient: () => void
  /** Book as a new client instead's row, or null for none. */
  bookAsNew?: BookAsNewRow | null
  className?: string
}) {
  const titleId = useId()
  const said = useRef<HTMLDivElement>(null)
  // Book as a new client instead's question closed with the call out: the
  // room any answer needs, from then on.
  const [late, setLate] = useState(false)
  const name = words.clientName || 'the client'
  const booked = bookAsNew?.booked ?? null
  const alert =
    bookAsNew?.failed ?? (bookAsNew?.unsure ? BOOK_AS_NEW_UNSURE : null)
  const moved = [
    words.why,
    words.typed,
    words.inNotes ? 'It’s in the job’s notes.' : null,
  ]
    .filter((part) => part !== null)
    .join(' ')
  return (
    <section
      aria-labelledby={titleId}
      className={`mt-3 rounded-xl bg-surface-2 px-3 py-2.5 ${className}`}
    >
      <div
        ref={said}
        tabIndex={-1}
        // Changed only as the move is put back (`booked`).
        aria-live="polite"
        className={`${booked ? 'grid ' : ''}rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-blue`}
      >
        {booked ? (
          <>
            {/* The move's words, held unseen under these (a one-cell
                grid), so the panel stays as tall as it was drawn. */}
            <div aria-hidden className="invisible col-start-1 row-start-1">
              <p className="flex items-center gap-1.5 text-caption font-semibold">
                <Info
                  size={13}
                  strokeWidth={2}
                  aria-hidden
                  className="shrink-0"
                />
                {bookedOnLine(words.clientName)}
              </p>
              <p className="mt-1 text-caption [overflow-wrap:anywhere]">
                {moved}
              </p>
            </div>
            <div className="col-start-1 row-start-1">
              <h4
                id={titleId}
                className="flex items-center gap-1.5 text-caption font-semibold text-ink"
              >
                <Check
                  size={13}
                  strokeWidth={2.2}
                  aria-hidden
                  className="shrink-0 text-green-ink"
                />
                {booked.heading}
              </h4>
              <p className="mt-1 text-caption text-ink-2 [overflow-wrap:anywhere]">
                {booked.text}
              </p>
            </div>
          </>
        ) : (
          <>
            <h4
              id={titleId}
              className="flex items-center gap-1.5 text-caption font-semibold text-amber-ink"
            >
              <Info
                size={13}
                strokeWidth={2}
                aria-hidden
                className="shrink-0"
              />
              {bookedOnLine(words.clientName)}
            </h4>
            <p className="mt-1 text-caption text-ink-2 [overflow-wrap:anywhere]">
              {moved}
            </p>
          </>
        )}
      </div>
      <div role="group" aria-labelledby={titleId} className="mt-2 flex gap-2">
        <button
          type="button"
          disabled={done}
          onClick={() => {
            onGotIt()
            // Its buttons grey out: focus to its words, not the page.
            said.current?.focus()
          }}
          className={`${SECONDARY_BUTTON_COMPACT} ${FIT} flex-1`}
        >
          Got it
        </button>
        {words.series !== null && kept ? (
          <p className={`${FIT} flex-1 text-caption text-ink-2`}>
            The Recurring Job opens when you have signal.
          </p>
        ) : words.series !== null ? (
          <Link
            to="/$businessSlug/job/recurring"
            params={{ businessSlug }}
            search={{ series: words.series }}
            className={`${LINK_BUTTON_COMPACT} ${FIT} flex-1`}
          >
            Open the Recurring Job
          </Link>
        ) : (
          <button
            type="button"
            aria-haspopup="dialog"
            // Put back, the job is no longer theirs.
            disabled={booked !== null}
            onClick={onOpenClient}
            className={`${LINK_BUTTON_COMPACT} ${FIT} flex-1 [overflow-wrap:anywhere]`}
          >
            Open {name}
          </button>
        )}
      </div>
      {bookAsNew && (
        <BookAsNew
          row={bookAsNew}
          said={said}
          answers={late ? bookAsNewAnswers(words) : NO_ANSWERS}
          onLate={() => setLate(true)}
        />
      )}
      {failed && (
        <p role="alert" className="mt-2 text-caption text-amber-ink">
          {GOT_IT_UNSURE}
        </p>
      )}
      {bookAsNew && late ? (
        // Each amber line an answer can bring, held unseen, the one it
        // brought over them (a one-cell grid).
        <div className="mt-2 grid">
          {BOOK_AS_NEW_ALERTS.map((line) => (
            <p key={line} aria-hidden className={`${ALERT_LINE} invisible`}>
              {line}
            </p>
          ))}
          {alert !== null && (
            <p role="alert" className={ALERT_LINE}>
              {alert}
            </p>
          )}
        </div>
      ) : (
        <>
          {bookAsNew?.failed && (
            <p
              role="alert"
              className="mt-2 text-caption text-amber-ink [overflow-wrap:anywhere]"
            >
              {bookAsNew.failed}
            </p>
          )}
          {bookAsNew?.unsure && (
            <p role="alert" className="mt-2 text-caption text-amber-ink">
              {BOOK_AS_NEW_UNSURE}
            </p>
          )}
        </>
      )}
    </section>
  )
}

/** None held for an answer: its question not closed with the call out. */
const NO_ANSWERS: ReadonlyArray<string> = []

/** An answer's amber line under the panel's buttons, in its held room. */
const ALERT_LINE =
  'col-start-1 row-start-1 text-caption text-amber-ink [overflow-wrap:anywhere]'

/** A line in the button's place: as tall as the button at least, so the
 * two take each other's place without a jump. */
const ROW_LINE =
  'col-start-1 row-start-1 flex min-h-11 items-center rounded-sm py-2 text-caption text-ink-2 outline-none [overflow-wrap:anywhere] focus-visible:ring-2 focus-visible:ring-blue'

/**
 * Book as a new client instead's row (2c-J J4): the button, full width,
 * grey (`SECONDARY_BUTTON_COMPACT`: never red, the commit is the confirm's,
 * and no button is filled blue), or the line the panel's `row.now` puts in
 * its place; the lines that can take its place with no tap held unseen
 * under either (`reserve`), so the row keeps its height as they take each
 * other's place and nothing under the panel moves. The button asks first
 * (`ConfirmDialog`, held for FIX_ARM_MS as it comes up over the tap, the
 * last failure forgotten), says "Booking…" while the call is out, and keeps
 * the question up with the reason when it fails. Its way out and Escape
 * close it while the call is out too: a call the signal holds up never
 * holds the app behind it, and its answer lands in the panel all the same.
 * Meanwhile the way out says "Close", never that it keeps the job on the
 * client, which closing doesn't stop; and the button, greyed, says
 * "Booking…" too (one line, as its own words are, so nothing moves), so
 * the panel says the call is out once the question is closed. Closed so,
 * the row holds unseen every line an answer can put in the button's place
 * too (`answers`, from the panel, told by `onLate`), so the answer lands
 * moving nothing: the room follows the tap that closed it. Focus
 * after: the panel's words once it went through, or it was closed with
 * the call out (a refusal landing after that takes focus on to its line,
 * while it is still on the words; the words say a put back themselves,
 * `aria-live`); the line once refused, or
 * once nothing was left to send and a line has taken the button's place
 * (a refusal kept in another tab, the job no longer the person's to
 * edit), else the words; else the button, or what took its place.
 */
function BookAsNew({
  row,
  said,
  answers,
  onLate,
}: {
  row: BookAsNewRow
  said: RefObject<HTMLDivElement | null>
  /** The lines an answer can put in the button's place, held unseen once
   * the question was closed with the call out (`bookAsNewAnswers`). */
  answers: ReadonlyArray<string>
  /** The question closed with the call out. */
  onLate: () => void
}) {
  const [asking, setAsking] = useState(false)
  const [held, setHeld] = useState(false)
  // A refusal answered after the question was closed with the call out:
  // its line has taken the button's place, under the words focus was put on.
  const [follow, setFollow] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const line = useRef<HTMLParagraphElement>(null)
  const came = useRef<'booked' | 'kept' | 'failed' | 'gone' | null>(null)
  const closedOut = useRef(false)
  useEffect(() => {
    if (!held) return
    const release = setTimeout(() => setHeld(false), FIX_ARM_MS)
    return () => clearTimeout(release)
  }, [held])
  useEffect(() => {
    if (!follow) return
    setFollow(false)
    // Only from where closing it put focus: never from where the person
    // has gone since.
    const words = said.current
    if (words !== null && words.ownerDocument.activeElement === words) {
      line.current?.focus()
    }
  }, [follow, said])
  const greyed = row.now.kind === 'button' && row.now.greyed
  const reserve = [...new Set([...row.reserve, ...answers])]
  return (
    <div className="mt-2 grid">
      {reserve.map((reserved) => (
        <p key={reserved} aria-hidden className={`${ROW_LINE} invisible`}>
          {reserved}
        </p>
      ))}
      {row.now.kind === 'button' ? (
        <button
          ref={button}
          type="button"
          aria-haspopup="dialog"
          aria-disabled={greyed || undefined}
          onClick={() => {
            if (greyed) return
            came.current = null
            closedOut.current = false
            // A new ask never opens on the last one's answer.
            row.clear()
            setAsking(true)
            setHeld(true)
          }}
          className={`${SECONDARY_BUTTON_COMPACT} ${FIT} col-start-1 row-start-1 w-full self-start aria-disabled:opacity-50`}
        >
          {row.pending ? BOOKING_AS_NEW : BOOK_AS_NEW}
        </button>
      ) : (
        <p ref={line} tabIndex={-1} className={ROW_LINE}>
          {row.now.text}
        </p>
      )}
      <ConfirmDialog
        open={asking}
        onOpenChange={(next) => {
          // Closed while the call is out too: the call goes on, and its
          // answer lands in the panel.
          if (next) return
          if (row.pending) {
            closedOut.current = true
            onLate()
          }
          setAsking(false)
          setHeld(false)
        }}
        title={row.confirm.title}
        // What was typed, an email included, broken anywhere rather than
        // spilling past the dialog's edge, as the panel's own words are.
        body={
          <span className="block [overflow-wrap:anywhere]">
            {row.confirm.body}
          </span>
        }
        confirm={row.confirm.confirm}
        // Closing it doesn't stop the call: never "Keep it on Jane Nguyen"
        // while it is out.
        cancel={row.pending ? BOOK_AS_NEW_CLOSE : row.confirm.cancel}
        held={held}
        labelInset
        pending={row.pending}
        pendingLabel={BOOKING_AS_NEW}
        error={row.failed}
        closeOnConfirm={false}
        onConfirm={() => {
          void row.press().then((result) => {
            came.current = result
            if (closedOut.current) {
              closedOut.current = false
              if (result === 'kept') setFollow(true)
              return
            }
            if (result !== 'failed') setAsking(false)
          })
        }}
        returnFocus={() => {
          if (came.current === 'booked') return said.current
          // Refused; or nothing left to send, where a line may have taken
          // the button's place meanwhile (a refusal kept in another tab,
          // the job no longer the person's to edit): the line, which says
          // why, else the words.
          if (came.current === 'kept' || came.current === 'gone') {
            return line.current ?? said.current
          }
          // Closed with the call out: the words, which stay whatever it
          // answers, where the button may yet give way to a line.
          if (row.pending) return said.current
          // Not confirmed, or failed: the button, or what has taken its
          // place meanwhile (the line going down, say).
          return button.current?.isConnected
            ? button.current
            : (line.current ?? said.current)
        }}
      />
    </div>
  )
}
