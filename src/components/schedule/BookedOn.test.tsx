import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, test, vi } from 'vitest'
import { BookedOnLine, BookedOnPanel } from './BookedOn'
import type { ReactNode } from 'react'
import {
  BOOK_AS_NEW_NO_SIGNAL,
  BOOK_AS_NEW_UNSURE,
  bookAsNewConfirm,
  bookAsNewFailed,
  bookAsNewWaiting,
  bookedAsNew,
  putBackRefusalWords,
} from '#/lib/outbox/bookedOn'
import type { BookAsNewRow, BookedOnWords } from '#/lib/outbox/bookedOn'
import type { Id } from '../../../convex/_generated/dataModel'

// The Recurring Job's link as a plain one: there's no router here.
vi.mock('@tanstack/react-router', () => ({
  Link: ({
    children,
    className,
    to,
    params,
    search,
  }: {
    children: ReactNode
    className: string
    to: string
    params: { businessSlug: string }
    search?: Record<string, string>
  }) => (
    <a
      href={`${to.replace('$businessSlug', params.businessSlug)}${search ? `?${new URLSearchParams(search)}` : ''}`}
      className={className}
    >
      {children}
    </a>
  ),
}))

/**
 * "Booked on {client}" (2c-J J3) as the card and the job's sheet draw it:
 * the words, and the two buttons; and "Book as a new client instead" (2c-J
 * J4) in its own row under them, or the line in its place, only where the
 * sheet's hook gives the panel a row.
 */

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

/** The row with the button offered (useOutbox.ts `useBookedOnSheet`). */
const ROW: BookAsNewRow = {
  now: { kind: 'button', greyed: false },
  reserve: [],
  pending: false,
  failed: null,
  unsure: false,
  booked: null,
  confirm: bookAsNewConfirm(WORDS),
  clear: () => {},
  press: async () => 'booked',
}

const text = (html: string) =>
  html
    // What is held unseen (`invisible`) isn't read: its elements hold no
    // element of their own kind, so the first close ends them.
    .replace(
      /<(p|div) aria-hidden="true" class="[^"]*invisible[^"]*">.*?<\/\1>/g,
      '',
    )
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

describe('the card’s line', () => {
  test('“Booked on Jane Nguyen”, one line, its glyph hidden from a screen reader', () => {
    const html = renderToStaticMarkup(<BookedOnLine clientName="Jane Nguyen" />)
    expect(text(html)).toBe('Booked on Jane Nguyen')
    expect(html).toContain('truncate')
    expect(html).toContain('aria-hidden="true"')
    expect(html).toContain('text-amber-ink')
  })

  test('on a technician’s tint (the Week View’s block): its words ink, as the block’s other lines, only the glyph amber', () => {
    const html = renderToStaticMarkup(
      <BookedOnLine clientName="Jane Nguyen" onTint />,
    )
    expect(text(html)).toBe('Booked on Jane Nguyen')
    const [line] = html.split('<svg')
    expect(line).toContain('text-ink-2')
    expect(line).not.toContain('text-amber-ink')
    expect(html).toMatch(/<svg[^>]*class="[^"]*text-amber-ink/)
  })
})

describe('the sheet’s panel', () => {
  const panel = (
    words: BookedOnWords,
    done = false,
    more: {
      failed?: boolean
      kept?: boolean
      bookAsNew?: BookAsNewRow | null
    } = {},
  ) =>
    renderToStaticMarkup(
      <BookedOnPanel
        words={words}
        done={done}
        {...more}
        businessSlug="demo"
        onGotIt={() => {}}
        onOpenClient={() => {}}
      />,
    )

  test('why, what was typed, and that who rang is in the notes; Got it and Open Jane Nguyen', () => {
    expect(text(panel(WORDS))).toBe(
      'Booked on Jane Nguyen 12 Wattle St, Bayswater was already Jane Nguyen’s, so this job was booked on Jane Nguyen, not on a new client. What was typed: Jane Nguyen, 0499 888 777. It’s in the job’s notes. Got it Open Jane Nguyen',
    )
    expect(panel(WORDS)).not.toContain('new client instead')
  })

  test('nothing of the notes where who rang isn’t in them, nor what was typed where nothing was', () => {
    expect(text(panel({ ...WORDS, inNotes: false, typed: null }))).toBe(
      'Booked on Jane Nguyen 12 Wattle St, Bayswater was already Jane Nguyen’s, so this job was booked on Jane Nguyen, not on a new client. Got it Open Jane Nguyen',
    )
  })

  test('a Recurring Job’s opens the Recurring Job, not the client: the Recurring Job view on that one, never the whole list', () => {
    const html = panel({ ...WORDS, series: 'r-1' })
    expect(text(html)).toMatch(/Got it Open the Recurring Job$/)
    expect(html).toContain('href="/demo/job/recurring?series=r-1"')
  })

  test('in the copy kept on the phone, a Recurring Job’s way there says it opens with signal: the view is never kept', () => {
    const html = panel({ ...WORDS, series: 'r-1' }, false, { kept: true })
    expect(text(html)).toMatch(
      /Got it The Recurring Job opens when you have signal\.$/,
    )
    expect(html).not.toContain('<a ')
    // A one-off's client opens kept too (their sheet kept on the phone).
    expect(text(panel(WORDS, false, { kept: true }))).toMatch(
      /Open Jane Nguyen$/,
    )
  })

  test('Got it not kept in time: said under the buttons, amber, as a failed control is; nothing said otherwise', () => {
    const html = panel(WORDS, false, { failed: true })
    expect(html).toMatch(
      /<p role="alert" class="[^"]*text-amber-ink[^"]*">This phone’s storage isn’t answering, so PestM8 can’t tell yet whether that was kept\. Press Got it again, or reload PestM8\.<\/p><\/section>$/,
    )
    expect(panel(WORDS)).not.toContain('role="alert"')
  })

  test('done: Got it greyed out, Open still there; the words stay', () => {
    const html = panel(WORDS, true)
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Got it<\/button>/)
    expect(text(html)).toContain('Open Jane Nguyen')
  })

  describe('Book as a new client instead (2c-J J4)', () => {
    const BUTTON = /<button[^>]*>Book as a new client instead<\/button>/

    test('offered: its own full-width row under Got it and Open Jane Nguyen, grey, asking first; never red, never filled blue', () => {
      const html = panel(WORDS, false, { bookAsNew: ROW })
      expect(text(html)).toMatch(
        /Got it Open Jane Nguyen Book as a new client instead$/,
      )
      const [button] = html.match(BUTTON) ?? ['']
      expect(button).toContain('aria-haspopup="dialog"')
      expect(button).not.toContain('aria-disabled="')
      expect(button).not.toContain('disabled=""')
      expect(button).toContain('w-full')
      expect(button).toContain('min-h-11')
      expect(button).not.toMatch(/bg-red|bg-blue/)
      // Under the group of two, in a row of its own.
      expect(html).toMatch(
        /Open Jane Nguyen<\/button><\/div><div class="mt-2 grid"><button/,
      )
      // No confirm until it is tapped, and nothing said under it.
      expect(html).not.toContain('Book this job as a new client?')
      expect(html).not.toContain('role="alert"')
    })

    test('the call out: greyed out with aria-disabled, never disabled, so a second tap does nothing and focus stays; and it says so, "Booking…", so the panel says the call is out once its question is closed', () => {
      const html = panel(WORDS, true, {
        bookAsNew: {
          ...ROW,
          now: { kind: 'button', greyed: true },
          pending: true,
        },
      })
      expect(html).not.toMatch(BUTTON)
      const [button] = html.match(/<button[^>]*>Booking…<\/button>/) ?? ['']
      expect(button).toContain('aria-haspopup="dialog"')
      expect(button).toContain('aria-disabled="true"')
      expect(button).toContain('aria-disabled:opacity-50')
      expect(button).not.toContain('disabled=""')
      // In the same place, the row's lines still held under it.
      expect(button).toContain('w-full')
      expect(button).toContain('self-start')
      // Answered, its own words again.
      expect(
        panel(WORDS, false, {
          bookAsNew: { ...ROW, failed: bookAsNewFailed(null) },
        }),
      ).toMatch(BUTTON)
    })

    test('a line in its place: as tall as the button at least, and the first line drawn held unseen under what is there now', () => {
      const waiting = bookAsNewWaiting(1, 2)
      const html = panel(WORDS, false, {
        bookAsNew: {
          ...ROW,
          now: { kind: 'line', text: waiting },
          reserve: [waiting, BOOK_AS_NEW_NO_SIGNAL],
        },
      })
      expect(html).not.toMatch(BUTTON)
      expect(text(html)).toMatch(
        /Open Jane Nguyen Another job booked with this one is still on this phone, not sent yet\. Once it’s sent, both can be booked as a new client instead\.$/,
      )
      // Each line held, in the one cell.
      expect(html).toMatch(
        /<p aria-hidden="true" class="[^"]*col-start-1 row-start-1[^"]*invisible">Booking it as a new client needs signal\.<\/p>/,
      )
      expect(html).toMatch(
        /<p aria-hidden="true" class="[^"]*min-h-11[^"]*invisible">Another job/,
      )
      expect(html).toMatch(
        /<p tabindex="-1" class="[^"]*min-h-11[^"]*">Another job/,
      )
      // The button back in the line's place, the line still held under it.
      const back = panel(WORDS, false, {
        bookAsNew: { ...ROW, reserve: [waiting, BOOK_AS_NEW_NO_SIGNAL] },
      })
      expect(back).toMatch(BUTTON)
      expect(back).toMatch(/<p aria-hidden="true"[^>]*invisible">Another/)
      expect(back).toContain('self-start')
    })

    test('no signal, and the copy kept on the phone: the line says it comes with signal', () => {
      const html = panel(WORDS, false, {
        kept: true,
        bookAsNew: {
          ...ROW,
          now: { kind: 'line', text: BOOK_AS_NEW_NO_SIGNAL },
          reserve: [BOOK_AS_NEW_NO_SIGNAL],
        },
      })
      expect(text(html)).toContain(
        'Open Jane Nguyen Booking it as a new client needs signal.',
      )
      expect(html).not.toMatch(BUTTON)
    })

    test('refused: why it stays, in the button’s place, in the panel’s grey, never an alert', () => {
      const why = putBackRefusalWords('JOB_HAS_FOLLOW_UPS', WORDS)
      expect(why).toBe(
        'Other jobs at 12 Wattle St, Bayswater were booked on Jane Nguyen the same way, so this one can’t move on its own. Sort them out from Jane Nguyen’s sheet.',
      )
      const html = panel(WORDS, false, {
        bookAsNew: { ...ROW, now: { kind: 'line', text: why } },
      })
      expect(html).not.toMatch(BUTTON)
      expect(html).toMatch(
        /<p tabindex="-1" class="[^"]*text-ink-2[^"]*">Other/,
      )
      expect(html).not.toContain('role="alert"')
    })

    test('failed with nothing kept: the button stays, and why under the buttons, amber, as an alert', () => {
      const html = panel(WORDS, false, {
        bookAsNew: { ...ROW, failed: bookAsNewFailed('offline') },
      })
      expect(html).toMatch(BUTTON)
      expect(html).toMatch(
        /<p role="alert" class="[^"]*text-amber-ink[^"]*">Could not book it as a new client: this phone has no signal\. Try again when you have signal\.<\/p><\/section>$/,
      )
    })

    test('gone through: the panel says the job is on a new client, its buttons greyed out; nothing says it is on Jane Nguyen', () => {
      const html = panel(WORDS, true, {
        bookAsNew: {
          ...ROW,
          now: { kind: 'button', greyed: true },
          booked: bookedAsNew(WORDS),
        },
      })
      expect(text(html)).toMatch(
        /^Booked on a new client instead This job, and any booked the same way still at the same address, are on a new client: Jane Nguyen, 0499 888 777\. Got it Open Jane Nguyen Book as a new client instead$/,
      )
      expect(html).toMatch(/<h4[^>]*class="[^"]*text-ink[" ]/)
      expect(html).toMatch(/<svg[^>]*class="[^"]*text-green-ink/)
      expect(html).not.toContain('text-amber-ink')
      expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Got it<\/button>/)
      expect(html).toMatch(
        /<button[^>]*disabled=""[^>]*>Open Jane Nguyen<\/button>/,
      )
      expect(html.match(BUTTON)?.[0]).toContain('aria-disabled="true"')
      // Focus lands on its words: still the panel's tab stop of -1, the
      // heading the region's name; a polite live region, so where focus is
      // on them already (the question closed with the call out) or the
      // answer is another tab's, the change is read out.
      expect(html).toMatch(
        /<div tabindex="-1" aria-live="polite" class="grid [^"]*">/,
      )
      expect(panel(WORDS, false)).toMatch(
        /<div tabindex="-1" aria-live="polite" class="rounded-sm [^"]*">/,
      )
      expect(html).toMatch(/<h4 id="[^"]+"[^>]*>.*Booked on a new client/)
      // The move's words held unseen in the same cell, so the panel keeps
      // the height it was drawn at: nothing under it moves, here or in
      // another tab.
      expect(html).toMatch(
        /<div aria-hidden="true" class="invisible col-start-1 row-start-1"><p class="[^"]*font-semibold">.*Booked on Jane Nguyen<\/p><p [^>]*>12 Wattle St, Bayswater was already Jane Nguyen’s, so this job was booked on Jane Nguyen, not on a new client\. What was typed: Jane Nguyen, 0499 888 777\. It’s in the job’s notes\.<\/p><\/div><div class="col-start-1 row-start-1"><h4/,
      )
    })

    test('its answer not kept on the phone in time: said under the buttons, amber, as Got it’s is', () => {
      const html = panel(WORDS, true, {
        bookAsNew: {
          ...ROW,
          now: { kind: 'button', greyed: true },
          booked: bookedAsNew(WORDS),
          unsure: true,
        },
      })
      expect(BOOK_AS_NEW_UNSURE).toBe(
        'This phone’s storage isn’t answering, so PestM8 can’t tell yet whether this phone kept that. Reload PestM8 to see where it is.',
      )
      expect(html).toMatch(
        /<p role="alert" class="[^"]*text-amber-ink[^"]*">This phone’s storage isn’t answering, so PestM8 can’t tell yet whether this phone kept that\. Reload PestM8 to see where it is\.<\/p><\/section>$/,
      )
      expect(
        panel(WORDS, true, {
          bookAsNew: { ...ROW, booked: bookedAsNew(WORDS) },
        }),
      ).not.toContain('role="alert"')
    })

    test('no row: nothing of it, as J3 drew the panel', () => {
      expect(panel(WORDS, false, { bookAsNew: null })).toBe(panel(WORDS))
      expect(panel(WORDS)).not.toContain('new client instead')
    })
  })
})
