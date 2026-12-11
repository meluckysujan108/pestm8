import { describe, expect, test } from 'vitest'
import {
  DEFAULT_REVIEW_MESSAGE,
  MAX_REVIEW_MESSAGE_LENGTH,
  canTakeText,
  checkReviewLink,
  checkReviewMessage,
  fillReviewMessage,
  greetingName,
  keptReviewMessage,
  smsHref,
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
