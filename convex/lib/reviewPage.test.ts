import { describe, expect, test } from 'vitest'
import {
  DEFAULT_REVIEW_PAGE,
  REVIEW_PAGE_WORDS,
  checkPageWord,
  checkReviewPage,
  emailsAbout,
  fillPageWords,
  hidesGoogle,
  inkOn,
  isSorry,
  keptReviewPage,
  parseFeedback,
  renderReviewPage,
  resolveReviewPage,
} from './reviewPage'
import type { ReviewPage, ReviewPageView } from './reviewPage'

const FILL = {
  'first name': 'Jane',
  business: 'Coastal Pest',
  technician: 'Kevin',
}
const NO_NAME = { ...FILL, 'first name': '' }

describe('fillPageWords', () => {
  test('fills each fill-in, whatever its case and spacing', () => {
    expect(fillPageWords('Thanks, { First  Name }!', FILL)).toBe(
      'Thanks, Jane!',
    )
    expect(fillPageWords('This goes to {business}.', FILL)).toBe(
      'This goes to Coastal Pest.',
    )
  })

  test('a missing first name goes with the comma before it', () => {
    expect(fillPageWords('How did we go, {first name}?', NO_NAME)).toBe(
      'How did we go?',
    )
    expect(fillPageWords('Thank you, {first name}', NO_NAME)).toBe('Thank you')
  })

  test('a "$" in a name is kept as typed', () => {
    expect(
      fillPageWords('Sent to {business}.', { ...FILL, business: 'Pest $& Co' }),
    ).toBe('Sent to Pest $& Co.')
  })

  test('words in braces that aren’t a fill-in stay as typed', () => {
    expect(fillPageWords('Hi {name}', FILL)).toBe('Hi {name}')
  })
})

describe('checkPageWord and checkReviewPage', () => {
  test('the standard words all pass', () => {
    for (const [key, { standard }] of Object.entries(REVIEW_PAGE_WORDS)) {
      expect(
        checkPageWord(key as keyof typeof REVIEW_PAGE_WORDS, standard),
      ).toEqual({
        ok: true,
      })
    }
    expect(checkReviewPage(DEFAULT_REVIEW_PAGE)).toEqual({ ok: true })
  })

  test('too long, an unknown fill-in, and a colour that isn’t one are refused', () => {
    expect(checkPageWord('google', 'x'.repeat(41))).toEqual({
      ok: false,
      reason: 'tooLong',
    })
    expect(checkPageWord('startHeading', 'Hi {name}')).toEqual({
      ok: false,
      reason: 'unknownFillIn',
      fillIn: '{name}',
    })
    expect(
      checkReviewPage({
        ...DEFAULT_REVIEW_PAGE,
        words: { google: 'Hi {name}' },
      }),
    ).toEqual({ ok: false, reason: 'unknownFillIn', key: 'google' })
    expect(
      checkReviewPage({ ...DEFAULT_REVIEW_PAGE, buttonColour: 'blue' }),
    ).toEqual({ ok: false, reason: 'colour' })
  })
})

describe('keptReviewPage and resolveReviewPage', () => {
  test('words equal to the standard, or blank, aren’t kept', () => {
    const kept = keptReviewPage({
      ...DEFAULT_REVIEW_PAGE,
      words: {
        google: REVIEW_PAGE_WORDS.google.standard,
        thanksSkip: '   ',
        doneThanks: '  Cheers,\n  legend  ',
      },
    })
    expect(kept.words).toEqual({ doneThanks: 'Cheers, legend' })
  })

  test('stars are whole, 1 to 5, once each and in order', () => {
    const kept = keptReviewPage({
      ...DEFAULT_REVIEW_PAGE,
      googleFor: [5, 4, 4, 0, 7, 2.5],
    })
    expect(kept.googleFor).toEqual([4, 5])
  })

  test('nothing stored is the standard page; what is stored comes back', () => {
    expect(resolveReviewPage(undefined)).toEqual(DEFAULT_REVIEW_PAGE)
    const page: ReviewPage = {
      ...DEFAULT_REVIEW_PAGE,
      thanksFor: [5],
      googleFor: [4, 5],
      buttonColour: '#0F6B3A',
      background: 'dark',
      emailAbout: 'all',
      words: { thanksHeading: 'Cheers, {first name}!' },
    }
    expect(resolveReviewPage(keptReviewPage(page))).toEqual(page)
  })

  test('an empty list of stars stays empty', () => {
    expect(
      resolveReviewPage(
        keptReviewPage({ ...DEFAULT_REVIEW_PAGE, googleFor: [] }),
      ).googleFor,
    ).toEqual([])
  })
})

describe('what each rating gets', () => {
  test('1 to 3 are sorry, 4 and 5 thanks, all see Google, sorry ones emailed', () => {
    const page = DEFAULT_REVIEW_PAGE
    expect([1, 2, 3, 4, 5].map((n) => isSorry(page, n))).toEqual([
      true,
      true,
      true,
      false,
      false,
    ])
    expect(hidesGoogle(page)).toBe(false)
    expect(emailsAbout(page, 3)).toBe(true)
    expect(emailsAbout(page, 4)).toBe(false)
  })

  test('hiding Google from any rating is gating; emails follow the choice', () => {
    expect(
      hidesGoogle({ ...DEFAULT_REVIEW_PAGE, googleFor: [2, 3, 4, 5] }),
    ).toBe(true)
    expect(emailsAbout({ ...DEFAULT_REVIEW_PAGE, emailAbout: 'all' }, 5)).toBe(
      true,
    )
    expect(emailsAbout({ ...DEFAULT_REVIEW_PAGE, emailAbout: 'none' }, 1)).toBe(
      false,
    )
  })
})

describe('inkOn', () => {
  test('white on a dark colour, dark on a light one', () => {
    expect(inkOn('#1A73E8')).toBe('#FFFFFF')
    expect(inkOn('#0F6B3A')).toBe('#FFFFFF')
    expect(inkOn('#FFB400')).toBe('#1C1C1E')
    expect(inkOn('#FFFFFF')).toBe('#1C1C1E')
  })
})

describe('parseFeedback', () => {
  test('a rating of 1 to 5, with words and yes-or-no answers', () => {
    expect(
      parseFeedback({ rating: 2, words: '  ants  ', call: true, done: true }),
    ).toEqual({ rating: 2, words: 'ants', call: true, done: true })
  })

  test('words are cut to their length', () => {
    expect(
      parseFeedback({ rating: 5, words: 'x'.repeat(5000) })?.words,
    ).toHaveLength(1000)
  })

  test('anything else is refused', () => {
    for (const body of [
      null,
      [],
      'rating=5',
      {},
      { rating: 0 },
      { rating: 6 },
      { rating: 4.5 },
      { rating: '5' },
      { rating: 5, words: 7 },
      { rating: 5, call: 'yes' },
    ]) {
      expect(parseFeedback(body)).toBeNull()
    }
  })
})

describe('renderReviewPage', () => {
  const view: ReviewPageView = {
    businessName: 'Coastal Pest',
    logo: { light: null, dark: null },
    firstName: 'Jane',
    technician: 'Kevin',
    jobLine: 'General pest · Tue 9 Dec · Kevin',
    googleLink: 'https://g.page/r/abc/review',
    live: true,
    peek: false,
    nonce: 'n0nce',
  }

  test('greets the client, and carries the nonce on its one script', () => {
    const html = renderReviewPage(DEFAULT_REVIEW_PAGE, view)
    expect(html).toContain('How did we go, Jane?')
    expect(html).toContain('<script nonce="n0nce">')
    expect(html.match(/<script(?![^>]*application\/json)/g)).toHaveLength(1)
  })

  test('what a business typed can’t close the script holding its settings', () => {
    const html = renderReviewPage(
      {
        ...DEFAULT_REVIEW_PAGE,
        words: { doneThanks: '</script><script>alert(1)</script>' },
      },
      { ...view, businessName: '<b>Pest</b>' },
    )
    expect(html).not.toContain('<script>alert(1)')
    expect(html).not.toContain('<b>Pest</b>')
  })

  test('the job line and logo go when turned off', () => {
    const html = renderReviewPage(
      { ...DEFAULT_REVIEW_PAGE, showJob: false, showLogo: false },
      { ...view, logo: { light: 'https://x.test/logo.png', dark: null } },
    )
    expect(html).not.toContain('General pest · Tue 9 Dec')
    expect(html).not.toContain('https://x.test/logo.png')
  })
})
