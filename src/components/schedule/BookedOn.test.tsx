import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, test, vi } from 'vitest'
import { BookedOnLine, BookedOnPanel } from './BookedOn'
import type { ReactNode } from 'react'
import type { BookedOnWords } from '#/lib/outbox/bookedOn'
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
 * the words, and the two buttons, never "Book as a new client instead"
 * (that is J4's).
 */

const WORDS: BookedOnWords = {
  localId: 'local-1',
  clientId: 'c-jane' as Id<'clients'>,
  clientName: 'Jane Nguyen',
  series: null,
  why: '12 Wattle St, Bayswater was already Jane Nguyen’s, so this job was booked on Jane Nguyen, not on a new client.',
  typed: 'What was typed: Jane Nguyen, 0499 888 777.',
  inNotes: true,
}

const text = (html: string) =>
  html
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
    more: { failed?: boolean; kept?: boolean } = {},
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
})
