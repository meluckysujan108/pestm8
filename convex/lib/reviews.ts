import { EXTENSION, checkPhone, nationalDigits } from './phone'

/**
 * Asking a client for a Google review (convex/reviews.ts): the business's
 * link and words, the message they make for one client, and the text that
 * opens on the technician's phone with it written.
 *
 * Shared with the app, which shows Settings → Reviews' preview from the same
 * words the job sheet sends, and checks a link as it is typed the way the
 * server will when it is saved.
 *
 * PestM8 sends nothing itself. The text opens in the phone's own Messages,
 * from the technician's own number, and they press Send. A server-sent text
 * would need a registered sender ID (ACMA's register, from 1 July 2026) and
 * a paid gateway; a text from the person who was just at the door is also
 * the one a client answers.
 */

/** The fill-ins a message may use, as the owner types them. */
export const REVIEW_FILL_INS = [
  'first name',
  'business',
  'technician',
  'phone',
  'link',
] as const

export type ReviewFillIn = (typeof REVIEW_FILL_INS)[number]

/**
 * The standard message. It names the business and how to reach it, and says
 * how to stop more: a review request is likely a commercial message under
 * the Spam Act 2003 even when a person sends it by hand. It asks for an
 * honest review of everyone, never a good one, and offers nothing for it:
 * Google bans both, and the ACCC fined Meriton A$3m for steering review
 * invitations away from unhappy customers.
 */
export const DEFAULT_REVIEW_MESSAGE =
  'Hi {first name}, thanks for choosing {business}. If you have a minute, an honest Google review would really help us: {link} — {technician}, {business} {phone}. Reply STOP to opt out.'

/**
 * The standard message when the link opens the "How did we go?" page
 * (lib/reviewPage.ts) rather than Google: it asks how the job went, of
 * everyone, as the standard above asks for a review.
 */
export const FEEDBACK_REVIEW_MESSAGE =
  'Hi {first name}, thanks for choosing {business}. How did we go today? It takes ten seconds: {link} — {technician}, {business} {phone}. Reply STOP to opt out.'

/** The standard message for where the link goes. */
export function standardReviewMessage(asksFirst: boolean): string {
  return asksFirst ? FEEDBACK_REVIEW_MESSAGE : DEFAULT_REVIEW_MESSAGE
}

/** Long enough for a real link and a few sentences, short enough to read
 * on a lock screen. */
export const MAX_REVIEW_MESSAGE_LENGTH = 600
export const MAX_REVIEW_LINK_LENGTH = 300

/** "{ First Name }" as well as "{first name}": the owner types these. */
const FILL_IN = /\{\s*([^{}]*?)\s*\}/g

/** Hosts a Google review link is served from: the Business Profile's own
 * short link (g.page/r/…/review), a Maps share link, or the long form. */
const GOOGLE_HOSTS = [
  'g.page',
  'g.co',
  'goo.gl',
  'maps.app.goo.gl',
  'google.com',
  'google.com.au',
  'search.google.com',
  'business.google.com',
  'maps.google.com',
  'maps.google.com.au',
]

export type ReviewLinkCheck =
  | { level: 'ok' }
  /** Refused: it can never open. `fix` is the same with https:// in front,
   * where that is all it was missing. */
  | { level: 'error'; reason: 'notLink' | 'tooLong'; fix?: string }
  /** Saved if the owner wants it: it opens, but not on Google. */
  | { level: 'warning'; reason: 'notGoogle' }

/** Whether a link can be texted to a client, and whether it is Google's. */
export function checkReviewLink(raw: string): ReviewLinkCheck {
  const link = raw.trim()
  if (link.length > MAX_REVIEW_LINK_LENGTH) {
    return { level: 'error', reason: 'tooLong' }
  }
  const url = parseWebAddress(link)
  if (url === null) {
    const fixed = /^[a-z0-9-]+(\.[a-z0-9-]+)+(\/\S*)?$/i.test(link)
      ? parseWebAddress(`https://${link}`)
      : null
    return fixed
      ? { level: 'error', reason: 'notLink', fix: fixed.href }
      : { level: 'error', reason: 'notLink' }
  }
  const host = url.hostname.toLowerCase().replace(/^www\./, '')
  const google = GOOGLE_HOSTS.some(
    (known) => host === known || host.endsWith(`.${known}`),
  )
  return google ? { level: 'ok' } : { level: 'warning', reason: 'notGoogle' }
}

/** An http(s) address with a real host, or null. */
function parseWebAddress(text: string): URL | null {
  if (!/^https?:\/\//i.test(text) || /\s/.test(text)) return null
  try {
    const url = new URL(text)
    return url.hostname.includes('.') ? url : null
  } catch {
    return null
  }
}

export type ReviewMessageCheck =
  | { ok: true }
  | { ok: false; reason: 'blank' | 'tooLong' | 'noLink' }
  | { ok: false; reason: 'unknownFillIn'; fillIn: string }

/** Whether a message can be sent: it has the link, and nothing in braces
 * that isn't a fill-in, which would reach the client as typed. */
export function checkReviewMessage(raw: string): ReviewMessageCheck {
  const message = raw.trim()
  if (message === '') return { ok: false, reason: 'blank' }
  if (message.length > MAX_REVIEW_MESSAGE_LENGTH) {
    return { ok: false, reason: 'tooLong' }
  }
  let hasLink = false
  for (const match of message.matchAll(FILL_IN)) {
    const name = fillInName(match[1])
    if (name === null) {
      return { ok: false, reason: 'unknownFillIn', fillIn: match[0] }
    }
    if (name === 'link') hasLink = true
  }
  return hasLink ? { ok: true } : { ok: false, reason: 'noLink' }
}

function fillInName(words: string): ReviewFillIn | null {
  const name = words.toLowerCase().replace(/\s+/g, ' ')
  return (REVIEW_FILL_INS as ReadonlyArray<string>).includes(name)
    ? (name as ReviewFillIn)
    : null
}

/** A message as kept: trimmed, its lines' ends tidied, and absent where it
 * is a standard one, so a later change to the standard reaches it, and the
 * standard follows where the link goes (`standardReviewMessage`). */
export function keptReviewMessage(raw: string): string | undefined {
  const message = raw
    .trim()
    .split('\n')
    .map((line) => line.trimEnd())
    .join('\n')
  return message === DEFAULT_REVIEW_MESSAGE ||
    message === FEEDBACK_REVIEW_MESSAGE
    ? undefined
    : message
}

/**
 * The message for one client: each fill-in replaced, and the spaces and
 * punctuation an empty one leaves tidied away ("Pest M8 ." where the
 * business has no phone).
 */
export function fillReviewMessage(
  template: string,
  values: Record<ReviewFillIn, string>,
): string {
  return template
    .replace(FILL_IN, (whole, words: string) => {
      const name = fillInName(words)
      return name === null ? whole : values[name].trim()
    })
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/[ \t]+([.,!?;:])/g, '$1')
    .split('\n')
    .map((line) => line.trim())
    .join('\n')
    .trim()
}

/** Words that come before a name, never a name to greet someone by. */
const TITLES = /^(mr|mrs|ms|miss|mx|dr|prof)\.?$/i

/**
 * What to call someone after "Hi": their first name ("Jan" for Jan Morris),
 * or the whole name where the first word isn't one ("Mr Smith", "J.
 * Nguyen"), or "there" for a business, which has no first name.
 */
export function greetingName(name: string, isPerson: boolean): string {
  const whole = name.trim().replace(/\s+/g, ' ')
  if (!isPerson || whole === '') return 'there'
  const first = whole.split(' ')[0]
  if (TITLES.test(first) || first.length < 2 || first.endsWith('.')) {
    return whole
  }
  return first
}

/** Whether a number can take a text: a mobile, or one from abroad, which is
 * trusted as typed. A landline or a 13 number can't. */
export function canTakeText(phone: string | undefined): boolean {
  if (phone === undefined || phone.trim() === '') return false
  const kind = checkPhone(phone).kind
  return kind === 'mobile' || kind === 'international'
}

/**
 * The link that opens Messages with the text written and addressed:
 * `sms:0412345678?&body=…`. The `?&` is what both iPhone and Android read
 * as the start of the body. An Australian number is dialled as it would be
 * from here ("+61 (0)412…" and "412 345 678" both become 0412345678, as
 * `checkPhone` reads them); one from abroad as typed; an extension never.
 */
export function smsHref(phone: string, body: string): string {
  return `sms:${textNumber(phone)}?&body=${encodeURIComponent(body)}`
}

function textNumber(phone: string): string {
  const number = phone.replace(EXTENSION, '')
  const national = nationalDigits(number)
  if (national === null) return number.replace(/[^\d+]/g, '')
  return /^4\d{8}$/.test(national) ? `0${national}` : national
}

/**
 * How long after an ask the job sheet warns the client was already asked,
 * for each choice in Settings → Reviews (schema.ts `reviewWarnWithin`).
 * Google takes one review per person, so a second ask of someone who left
 * one gets nothing new; half a year apart is the standard. `null`: no
 * warning, only when they were last asked.
 */
export type ReviewWarnWithin = 'threeMonths' | 'sixMonths' | 'oneYear' | 'never'

export const REVIEW_WARN_WITHIN: ReadonlyArray<ReviewWarnWithin> = [
  'threeMonths',
  'sixMonths',
  'oneYear',
  'never',
]

export const DEFAULT_REVIEW_WARN_WITHIN: ReviewWarnWithin = 'sixMonths'

const DAY_MS = 24 * 60 * 60 * 1000

export const REVIEW_WARN_MS: Record<ReviewWarnWithin, number | null> = {
  threeMonths: 91 * DAY_MS,
  sixMonths: 182 * DAY_MS,
  oneYear: 365 * DAY_MS,
  never: null,
}

/**
 * The short link a review text carries in place of the business's own:
 * `<app>/r/<code>`, one per job (convex/reviews.ts `prepareLink`). A tap
 * on it is counted and goes straight on to the business's Google link
 * (`openLink`, through src/routes/r.$code.ts). Only a Google link is
 * stood in for, so the app's address never forwards anywhere else.
 *
 * The code is the path, never a query string: iPhones strip what they take
 * for tracking from a link's query string in Messages.
 */
export const REVIEW_LINK_CODE = /^[A-Za-z0-9]{8}$/

/** What a code in the preview looks like. */
export const SAMPLE_REVIEW_LINK_CODE = 'Kq7Rm2Xa'

const CODE_CHARS =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'

/** Eight letters and digits, about 2 × 10¹⁴ of them: not one to guess. */
export function newReviewLinkCode(): string {
  let code = ''
  while (code.length < 8) {
    for (const byte of crypto.getRandomValues(new Uint8Array(16))) {
      // 248 is 62 × 4: a byte above it would favour the first letters.
      if (byte < 248 && code.length < 8) code += CODE_CHARS[byte % 62]
    }
  }
  return code
}

/** The address a code is texted as, on the app's own site. */
export function reviewLinkUrl(siteUrl: string, code: string): string {
  return `${siteUrl.replace(/\/+$/, '')}/r/${code}`
}

/** Whether texts can carry a short link in place of this one. */
export function standsInFor(link: string | undefined): link is string {
  return link !== undefined && checkReviewLink(link).level === 'ok'
}

/**
 * Asked for by something other than a person, so not counted as a tap:
 * the preview a phone fetches as the text is sent and again as it arrives
 * (iMessage's names itself after Facebook's and Twitter's), Google
 * Messages' link check, a chat app's or a search engine's fetch. A request
 * that gives no name at all is no browser's either.
 */
const NOT_A_PERSON = [
  /facebookexternalhit|facebot|twitterbot|googlemessages|google-pagerenderer/i,
  /whatsapp|slackbot|telegrambot|discordbot|skypeuripreview|linkedinbot/i,
  /embedly|bingpreview|headlesschrome|\bpreview\b/i,
  // Googlebot/2.1, bingbot/2.0, Applebot/0.1 — never a Cubot phone's model.
  /[a-z](?:bot|spider|crawler)\/\d/i,
  /\b(?:bot|spider|crawler)\b/i,
]

export function isLinkPreview(userAgent: string | undefined): boolean {
  const name = (userAgent ?? '').trim()
  return name === '' || NOT_A_PERSON.some((pattern) => pattern.test(name))
}

/** Set by the app's `/r/<code>` when whoever taps is signed in to PestM8:
 * someone checking the link, not the client, so not counted. */
export const REVIEW_LINK_PEEK_HEADER = 'x-pestm8-peek'
