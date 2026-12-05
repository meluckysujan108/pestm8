import { useId, useRef, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { Info } from 'lucide-react'
import {
  LINK_BUTTON_COMPACT,
  SECONDARY_BUTTON_COMPACT,
} from '#/components/primitives/buttons'
import { GOT_IT_UNSURE, bookedOnLine } from '#/lib/outbox/bookedOn'
import { ADD_AFTER_DRAW_MS } from '#/lib/outbox/latchSlots'
import type { BookedOnWords } from '#/lib/outbox/bookedOn'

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
 */
export function BookedOnPanel({
  words,
  done,
  failed = false,
  kept = false,
  businessSlug,
  onGotIt,
  onOpenClient,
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
  className?: string
}) {
  const titleId = useId()
  const said = useRef<HTMLDivElement>(null)
  const name = words.clientName || 'the client'
  return (
    <section
      aria-labelledby={titleId}
      className={`mt-3 rounded-xl bg-surface-2 px-3 py-2.5 ${className}`}
    >
      <div
        ref={said}
        tabIndex={-1}
        className="rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-blue"
      >
        <h4
          id={titleId}
          className="flex items-center gap-1.5 text-caption font-semibold text-amber-ink"
        >
          <Info size={13} strokeWidth={2} aria-hidden className="shrink-0" />
          {bookedOnLine(words.clientName)}
        </h4>
        <p className="mt-1 text-caption text-ink-2 [overflow-wrap:anywhere]">
          {[
            words.why,
            words.typed,
            words.inNotes ? 'It’s in the job’s notes.' : null,
          ]
            .filter((part) => part !== null)
            .join(' ')}
        </p>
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
            onClick={onOpenClient}
            className={`${LINK_BUTTON_COMPACT} ${FIT} flex-1 [overflow-wrap:anywhere]`}
          >
            Open {name}
          </button>
        )}
      </div>
      {failed && (
        <p role="alert" className="mt-2 text-caption text-amber-ink">
          {GOT_IT_UNSURE}
        </p>
      )}
    </section>
  )
}
