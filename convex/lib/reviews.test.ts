import { describe, expect, test } from 'vitest'
import {
  DEFAULT_REVIEW_MESSAGE,
  MAX_REVIEW_MESSAGE_LENGTH,
  REVIEW_LINK_CODE,
  canTakeText,
  checkReviewLink,
  checkReviewMessage,
  fillReviewMessage,
  greetingName,
  isLinkPreview,
  keptReviewMessage,
  newReviewLinkCode,
  reviewLinkUrl,
  smsHref,
  standsInFor,
} from './reviews'

describe('a review link', () => {
  test.each([
    'https://g.page/r/CdEfGh12345/review',
    'https://search.google.com/local/writereview?placeid=ChIJ123',
    'https://www.google.com/maps/place/Pest+M8',
    'https://maps.app.goo.gl/AbCdEf',
    'https://www.google.com.au/search?q=pest+m8',
  ])('from Google is taken: %s', (link) => {
    expect(checkReviewLink(link)).toEqual({ level: 'ok' })
  })

  test('elsewhere is a warning, not a refusal', () => {
    expect(checkReviewLink('https://www.productreview.com.au/pest-m8')).toEqual(
      { level: 'warning', reason: 'notGoogle' },
    )
  })

  test('without https:// is refused, with the fix', () => {
    expect(checkReviewLink('g.page/r/CdEfGh12345/review')).toEqual({
      level: 'error',
      reason: 'notLink',
      fix: 'https://g.page/r/CdEfGh12345/review',
    })
  })

  test('that is no address at all is refused, with nothing to offer', () => {
    expect(checkReviewLink('my google page')).toEqual({
      level: 'error',
      reason: 'notLink',
    })
    expect(checkReviewLink('https://localhost/review')).toMatchObject({
      level: 'error',
    })
  })

  test('too long to text is refused', () => {
    expect(
      checkReviewLink(`https://g.page/r/${'a'.repeat(400)}/review`),
    ).toEqual({ level: 'error', reason: 'tooLong' })
  })
})

describe('a review message', () => {
  test('the standard one can be sent', () => {
    expect(checkReviewMessage(DEFAULT_REVIEW_MESSAGE)).toEqual({ ok: true })
  })

  test('must carry the link', () => {
    expect(checkReviewMessage('Hi {first name}, please review us')).toEqual({
      ok: false,
      reason: 'noLink',
    })
  })

  test('reads a fill-in typed in capitals or with spaces', () => {
    expect(checkReviewMessage('Hi { First Name }: {LINK}')).toEqual({
      ok: true,
    })
  })

  test('names a fill-in that is not one', () => {
    expect(checkReviewMessage('Hi {name}: {link}')).toEqual({
      ok: false,
      reason: 'unknownFillIn',
      fillIn: '{name}',
    })
  })

  test('is refused blank or too long', () => {
    expect(checkReviewMessage('   ')).toEqual({ ok: false, reason: 'blank' })
    expect(
      checkReviewMessage(`{link} ${'a'.repeat(MAX_REVIEW_MESSAGE_LENGTH)}`),
    ).toEqual({ ok: false, reason: 'tooLong' })
  })

  test('is kept as absent when it is the standard one', () => {
    expect(keptReviewMessage(`  ${DEFAULT_REVIEW_MESSAGE}\n`)).toBeUndefined()
    expect(keptReviewMessage('Thanks! {link}  \n  ')).toBe('Thanks! {link}')
  })
})

describe('the text for one client', () => {
  const values = {
    'first name': 'Jan',
    business: 'Pest M8 Pest Control',
    technician: 'Kevin',
    phone: '0412 345 678',
    link: 'https://g.page/r/Cd/review',
  }

  test('fills in the standard message', () => {
    expect(fillReviewMessage(DEFAULT_REVIEW_MESSAGE, values)).toBe(
      'Hi Jan, thanks for choosing Pest M8 Pest Control. If you have a minute, an honest Google review would really help us: https://g.page/r/Cd/review — Kevin, Pest M8 Pest Control 0412 345 678. Reply STOP to opt out.',
    )
  })

  test('tidies away what an empty fill-in leaves', () => {
    expect(
      fillReviewMessage(DEFAULT_REVIEW_MESSAGE, { ...values, phone: '' }),
    ).toContain('— Kevin, Pest M8 Pest Control. Reply STOP')
  })

  test('greets a person by their first name, and a business as “there”', () => {
    expect(greetingName('Jan Morris', true)).toBe('Jan')
    expect(greetingName('  Jan   Morris ', true)).toBe('Jan')
    expect(greetingName('Mr Smith', true)).toBe('Mr Smith')
    expect(greetingName('J. Nguyen', true)).toBe('J. Nguyen')
    expect(greetingName('Acme Strata Pty Ltd', false)).toBe('there')
    expect(greetingName('', true)).toBe('there')
  })
})

describe('the text itself', () => {
  test('goes only to a number that takes one', () => {
    expect(canTakeText('0412 345 678')).toBe(true)
    expect(canTakeText('+61 412 345 678')).toBe(true)
    expect(canTakeText('+44 7700 900123')).toBe(true)
    expect(canTakeText('08 9123 4567')).toBe(false)
    expect(canTakeText('13 12 34')).toBe(false)
    expect(canTakeText('')).toBe(false)
    expect(canTakeText(undefined)).toBe(false)
  })

  test('opens Messages addressed and written', () => {
    expect(smsHref('0412 345 678', 'Hi Jan & co: https://g.page/r/x')).toBe(
      'sms:0412345678?&body=Hi%20Jan%20%26%20co%3A%20https%3A%2F%2Fg.page%2Fr%2Fx',
    )
    // Dialled as from here, whichever way it was saved.
    expect(smsHref('+61 412 345 678 ext 2', 'Hi')).toBe(
      'sms:0412345678?&body=Hi',
    )
    expect(smsHref('+61 (0)412 345 678', 'Hi')).toBe('sms:0412345678?&body=Hi')
    expect(smsHref('412 345 678', 'Hi')).toBe('sms:0412345678?&body=Hi')
    expect(smsHref('+44 7700 900123', 'Hi')).toBe('sms:+447700900123?&body=Hi')
  })
})

describe('a review text’s short link', () => {
  test('is eight letters and digits, on the app’s own address', () => {
    const codes = new Set(Array.from({ length: 200 }, newReviewLinkCode))
    expect(codes.size).toBe(200)
    for (const code of codes) expect(code).toMatch(REVIEW_LINK_CODE)
    expect(reviewLinkUrl('https://pestm8.vercel.app/', 'Kq7Rm2Xa')).toBe(
      'https://pestm8.vercel.app/r/Kq7Rm2Xa',
    )
  })

  test('stands in only for a Google link', () => {
    expect(standsInFor('https://g.page/r/CdEfGh12345/review')).toBe(true)
    expect(standsInFor('https://coastalpest.example/review')).toBe(false)
    expect(standsInFor(undefined)).toBe(false)
  })

  test.each([
    // iMessage's preview, as the text is sent and as it arrives
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_11_1) AppleWebKit/601.2.4 (KHTML, like Gecko) Version/9.0.1 Safari/601.2.4 facebookexternalhit/1.1 Facebot Twitterbot/1.0',
    'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 GoogleMessages/20',
    'Mozilla/5.0 (compatible; Google-PageRenderer; +https://developers.google.com/)',
    'WhatsApp/2.23.20.0 A',
    'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
    'Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)',
    '',
  ])('is not counted from %s', (userAgent) => {
    expect(isLinkPreview(userAgent)).toBe(true)
  })

  test.each([
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
    'Mozilla/5.0 (Linux; Android 13; SM-S911B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/23.0 Chrome/115.0.0.0 Mobile Safari/537.36',
    // A Cubot phone's model is no bot's name.
    'Mozilla/5.0 (Linux; Android 12; CUBOT P50) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36',
  ])('is counted from a person’s browser: %s', (userAgent) => {
    expect(isLinkPreview(userAgent)).toBe(false)
  })
})
