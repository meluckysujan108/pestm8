import { normaliseColour } from './colours'
import { escapeHtml } from './emailTheme'

/**
 * The "How did we go?" page a review text's short link opens
 * (convex/reviews.ts `openLink`), and everything about it a business can
 * change in Settings → Reviews → Feedback page: its words, its colours, its
 * look, which ratings get the thank-you page and which the sorry page, and
 * which see the Review us on Google button.
 *
 * Shared with the app, which shows Settings' live preview from the same
 * HTML the client gets (`renderReviewPage` with `live: false`).
 *
 * The standard offers Google to every rating. A business may hide it from
 * some: that is review gating, which Google's rules ban (merchants may not
 * "selectively solicit positive reviews") and the ACCC has taken to court
 * (Meriton, A$3m, 2018). Settings says so beside the choice; the owner
 * decides (Dec 2026, at the product owner's request).
 */

export type ReviewPageBackground = 'light' | 'dark' | 'phone'

/** Which ratings are emailed to the business. */
export type ReviewPageEmail = 'sorry' | 'all' | 'none'

/** The page's words, each the business's own or the standard. */
export const REVIEW_PAGE_WORDS = {
  startHeading: { standard: 'How did we go, {first name}?', max: 120 },
  startPrompt: { standard: 'Tap a star', max: 60 },
  thanksHeading: { standard: 'Thanks, {first name}!', max: 120 },
  thanksText: {
    standard:
      'Would you share that on Google? It helps families nearby find a pest controller they can trust.',
    max: 400,
  },
  thanksHint: { standard: 'Anything you’d like to add? (optional)', max: 120 },
  thanksCopy: {
    standard: 'We’ll copy your words so you can paste them into Google.',
    max: 200,
  },
  google: { standard: 'Review us on Google', max: 40 },
  thanksSkip: { standard: 'Not now', max: 40 },
  thanksSend: { standard: 'Send', max: 40 },
  sorryHeading: { standard: 'Sorry we didn’t get it right', max: 120 },
  sorryText: {
    standard: 'What happened? This goes to {business}.',
    max: 400,
  },
  sorryHint: { standard: 'What went wrong?', max: 120 },
  callMe: { standard: 'Please call me', max: 80 },
  comeBack: { standard: 'The pests are back. Please come back.', max: 80 },
  sorrySend: { standard: 'Send to {business}', max: 60 },
  sorryGoogle: { standard: 'You can also review us on Google', max: 200 },
  doneHeading: { standard: 'Thank you, {first name}', max: 120 },
  doneThanks: { standard: 'It means a lot to the team.', max: 400 },
  doneSorry: { standard: '{business} has your message.', max: 400 },
} as const

export type ReviewPageWordKey = keyof typeof REVIEW_PAGE_WORDS

export const REVIEW_PAGE_WORD_KEYS = Object.keys(
  REVIEW_PAGE_WORDS,
) as Array<ReviewPageWordKey>

/** The fill-ins the page's words may use. */
export const REVIEW_PAGE_FILL_INS = [
  'first name',
  'business',
  'technician',
] as const

type PageFillIn = (typeof REVIEW_PAGE_FILL_INS)[number]

export const STAR_COUNTS = [1, 2, 3, 4, 5] as const

export type ReviewPage = {
  /** Ask how we went first; off, the link goes straight on to Google. */
  on: boolean
  /** Ratings that get the thank-you page; the rest get the sorry page. */
  thanksFor: Array<number>
  /** Ratings that see Review us on Google. */
  googleFor: Array<number>
  buttonColour: string
  starColour: string
  background: ReviewPageBackground
  showLogo: boolean
  /** The job, its day and its technician, under the heading. */
  showJob: boolean
  /** A box for the client's own words on the thank-you page. */
  thanksBox: boolean
  /** And on the sorry page. */
  sorryBox: boolean
  callMe: boolean
  comeBack: boolean
  emailAbout: ReviewPageEmail
  /** Only the words the business changed; the rest are standard. */
  words: Partial<Record<ReviewPageWordKey, string>>
}

/** As kept on the business: absent fields are standard. */
export type StoredReviewPage = Partial<Omit<ReviewPage, 'words'>> & {
  words?: Record<string, string>
}

export const DEFAULT_REVIEW_PAGE: ReviewPage = {
  on: true,
  thanksFor: [4, 5],
  googleFor: [1, 2, 3, 4, 5],
  buttonColour: '#1A73E8',
  starColour: '#FFB400',
  background: 'phone',
  showLogo: true,
  showJob: true,
  thanksBox: true,
  sorryBox: true,
  callMe: true,
  comeBack: true,
  emailAbout: 'sorry',
  words: {},
}

/** Colours offered beside "Your own" in Settings. */
export const REVIEW_PAGE_COLOURS = [
  { value: '#1A73E8', name: 'Google blue' },
  { value: '#1E8E3E', name: 'Green' },
  { value: '#0F6B3A', name: 'Forest' },
  { value: '#D93025', name: 'Red' },
  { value: '#E8710A', name: 'Orange' },
  { value: '#1C1C1E', name: 'Black' },
] as const

export const STAR_COLOURS = [
  { value: '#FFB400', name: 'Gold' },
  { value: '#FB8C00', name: 'Orange' },
  { value: '#1A73E8', name: 'Blue' },
  { value: '#1E8E3E', name: 'Green' },
] as const

/** The client's own words, at most. */
export const MAX_FEEDBACK_WORDS = 1000

function stars(
  list: ReadonlyArray<number> | undefined,
  fallback: Array<number>,
) {
  if (list === undefined) return fallback
  return [...new Set(list)]
    .filter((n) => Number.isInteger(n) && n >= 1 && n <= 5)
    .sort((a, b) => a - b)
}

/** The page as the business has it: what it changed, the rest standard. */
export function resolveReviewPage(
  stored: StoredReviewPage | undefined,
): ReviewPage {
  const d = DEFAULT_REVIEW_PAGE
  const s = stored ?? {}
  const words: Partial<Record<ReviewPageWordKey, string>> = {}
  for (const key of REVIEW_PAGE_WORD_KEYS) {
    const value = s.words?.[key]
    if (value !== undefined && value.trim() !== '') words[key] = value
  }
  return {
    on: s.on ?? d.on,
    thanksFor: stars(s.thanksFor, d.thanksFor),
    googleFor: stars(s.googleFor, d.googleFor),
    buttonColour: normaliseColour(s.buttonColour ?? '') ?? d.buttonColour,
    starColour: normaliseColour(s.starColour ?? '') ?? d.starColour,
    background: s.background ?? d.background,
    showLogo: s.showLogo ?? d.showLogo,
    showJob: s.showJob ?? d.showJob,
    thanksBox: s.thanksBox ?? d.thanksBox,
    sorryBox: s.sorryBox ?? d.sorryBox,
    callMe: s.callMe ?? d.callMe,
    comeBack: s.comeBack ?? d.comeBack,
    emailAbout: s.emailAbout ?? d.emailAbout,
    words,
  }
}

/** One of the page's words, as the business has it. */
export function pageWord(page: ReviewPage, key: ReviewPageWordKey): string {
  return page.words[key] ?? REVIEW_PAGE_WORDS[key].standard
}

/** Words tidied as kept: one line, single spaces. */
export function tidyPageWord(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim()
}

const FILL_IN = /\{\s*([^{}]*?)\s*\}/g

function fillInName(words: string): PageFillIn | null {
  const name = words.toLowerCase().replace(/\s+/g, ' ')
  return (REVIEW_PAGE_FILL_INS as ReadonlyArray<string>).includes(name)
    ? (name as PageFillIn)
    : null
}

export type PageWordCheck =
  | { ok: true }
  | { ok: false; reason: 'tooLong' }
  | { ok: false; reason: 'unknownFillIn'; fillIn: string }

/** Whether one of the page's words can be kept: within its length, with
 * nothing in braces that isn't a fill-in, which would show as typed. */
export function checkPageWord(
  key: ReviewPageWordKey,
  raw: string,
): PageWordCheck {
  const words = tidyPageWord(raw)
  if (words.length > REVIEW_PAGE_WORDS[key].max) {
    return { ok: false, reason: 'tooLong' }
  }
  for (const match of words.matchAll(FILL_IN)) {
    if (fillInName(match[1]) === null) {
      return { ok: false, reason: 'unknownFillIn', fillIn: match[0] }
    }
  }
  return { ok: true }
}

export type ReviewPageCheck =
  | { ok: true }
  | { ok: false; reason: 'tooLong' | 'unknownFillIn'; key: ReviewPageWordKey }
  | { ok: false; reason: 'colour' }

/** Whether a page can be saved: each word within its length with only
 * known fill-ins, and real colours. */
export function checkReviewPage(page: ReviewPage): ReviewPageCheck {
  for (const key of REVIEW_PAGE_WORD_KEYS) {
    const value = page.words[key]
    if (value === undefined) continue
    const check = checkPageWord(key, value)
    if (!check.ok) return { ok: false, reason: check.reason, key }
  }
  if (
    normaliseColour(page.buttonColour) === null ||
    normaliseColour(page.starColour) === null
  ) {
    return { ok: false, reason: 'colour' }
  }
  return { ok: true }
}

/** The page as kept on the business: only what differs from the standard
 * page, words tidied, so a later change to the standard reaches the rest
 * (absent is the standard, as the schema says). */
export function keptReviewPage(page: ReviewPage): StoredReviewPage {
  const words: Record<string, string> = {}
  for (const key of REVIEW_PAGE_WORD_KEYS) {
    const value = page.words[key]
    if (value === undefined) continue
    const tidy = tidyPageWord(value)
    if (tidy !== '' && tidy !== REVIEW_PAGE_WORDS[key].standard) {
      words[key] = tidy
    }
  }
  const full: Omit<ReviewPage, 'words'> = {
    on: page.on,
    thanksFor: stars(page.thanksFor, []),
    googleFor: stars(page.googleFor, []),
    buttonColour:
      normaliseColour(page.buttonColour) ?? DEFAULT_REVIEW_PAGE.buttonColour,
    starColour:
      normaliseColour(page.starColour) ?? DEFAULT_REVIEW_PAGE.starColour,
    background: page.background,
    showLogo: page.showLogo,
    showJob: page.showJob,
    thanksBox: page.thanksBox,
    sorryBox: page.sorryBox,
    callMe: page.callMe,
    comeBack: page.comeBack,
    emailAbout: page.emailAbout,
  }
  const kept: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(full)) {
    const standard = DEFAULT_REVIEW_PAGE[key as keyof typeof full]
    if (JSON.stringify(value) !== JSON.stringify(standard)) kept[key] = value
  }
  return {
    ...(kept as Partial<Omit<ReviewPage, 'words'>>),
    ...(Object.keys(words).length > 0 ? { words } : {}),
  }
}

/** A rating that gets the sorry page. */
export function isSorry(page: ReviewPage, rating: number): boolean {
  return !page.thanksFor.includes(rating)
}

/** Whether the business hides Google from any rating: review gating. */
export function hidesGoogle(page: ReviewPage): boolean {
  return STAR_COUNTS.some((n) => !page.googleFor.includes(n))
}

/** Whether a rating is emailed to the business. */
export function emailsAbout(page: ReviewPage, rating: number): boolean {
  return (
    page.emailAbout === 'all' ||
    (page.emailAbout === 'sorry' && isSorry(page, rating))
  )
}

export type PageFill = Record<PageFillIn, string>

/**
 * Words for one client, each fill-in replaced. A name the page doesn't
 * have goes with the comma before it: "Thanks, {first name}!" reads
 * "Thanks!" for a business, which has no first name.
 */
export function fillPageWords(template: string, values: PageFill): string {
  return template
    .replace(/,?\s*\{\s*([^{}]*?)\s*\}/g, (whole, words: string) => {
      const name = fillInName(words)
      if (name === null) return whole
      const value = values[name].trim()
      if (value === '') return ''
      // A function, so a "$" in a name is never read as a pattern.
      return whole.replace(/\{[^{}]*\}$/, () => value)
    })
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/[ \t]+([.,!?;:])/g, '$1')
    .trim()
}

/** Ink that reads on a colour: dark on a light one, white on the rest. */
export function inkOn(colour: string): string {
  const hex = normaliseColour(colour) ?? '#000000'
  const channel = (i: number) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }
  const luminance =
    0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5)
  return luminance > 0.45 ? '#1C1C1E' : '#FFFFFF'
}

export type ReviewPageView = {
  businessName: string
  /** The business's logo for a light page and, where it has one, a dark. */
  logo: { light: string | null; dark: string | null }
  /** '' where the client has no first name to greet. */
  firstName: string
  /** The job's technician's first name, or ''. */
  technician: string
  /** "General pest treatment · Tue 9 Dec · Kevin", or null. */
  jobLine: string | null
  googleLink: string
  /** False: Settings' preview, which saves nothing and goes nowhere. */
  live: boolean
  /** Someone signed in to PestM8 is looking: nothing they tap is saved. */
  peek: boolean
  /** For the script, under the page's Content-Security-Policy. */
  nonce: string | null
  /** Settings' preview only: the rating to open on, so an edit doesn't
   * send it back to the stars. */
  startAt?: number
}

const STAR_PATH =
  'M12 2.6l2.8 6 6.5.7-4.9 4.4 1.4 6.4L12 16.9l-5.8 3.2 1.4-6.4L2.7 9.3l6.5-.7z'

const GOOGLE_G = `<svg viewBox="0 0 24 24" aria-hidden="true" class="g"><path fill="#4285F4" d="M22.5 12.2c0-.8-.1-1.5-.2-2.2H12v4.2h5.9a5 5 0 0 1-2.2 3.3v2.7h3.5c2.1-1.9 3.3-4.7 3.3-8z"/><path fill="#34A853" d="M12 23c3 0 5.5-1 7.3-2.7l-3.5-2.7c-1 .7-2.3 1.1-3.8 1.1-2.9 0-5.4-2-6.3-4.7H2.1v2.8A11 11 0 0 0 12 23z"/><path fill="#FBBC05" d="M5.7 14c-.2-.7-.4-1.3-.4-2s.1-1.4.4-2V7.2H2.1a11 11 0 0 0 0 9.6z"/><path fill="#EA4335" d="M12 5.4c1.6 0 3.1.6 4.2 1.7l3.1-3.1A11 11 0 0 0 2.1 7.2L5.7 10c.9-2.7 3.4-4.6 6.3-4.6z"/></svg>`

/** JSON inside a <script>: nothing in it can close the element. */
function scriptJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029')
}

/**
 * The whole page, as one HTML document with its own style and script: no
 * app, no sign-in, nothing to download but the logo, so it opens at once
 * on whatever phone the client has. Every word the business or the client
 * wrote is escaped.
 */
export function renderReviewPage(
  page: ReviewPage,
  view: ReviewPageView,
): string {
  const fill: PageFill = {
    'first name': view.firstName,
    business: view.businessName,
    technician: view.technician,
  }
  const w = (key: ReviewPageWordKey) =>
    escapeHtml(fillPageWords(pageWord(page, key), fill))
  const google = escapeHtml(view.googleLink)
  const nonce = view.nonce ? ` nonce="${escapeHtml(view.nonce)}"` : ''
  const button = page.buttonColour
  const star = page.starColour

  const logo =
    page.showLogo && view.logo.light
      ? `<span class="logo-box ${view.logo.dark ? 'has-dark' : 'no-dark'}"><img class="logo l" src="${escapeHtml(view.logo.light)}" alt="${escapeHtml(view.businessName)}">${view.logo.dark ? `<img class="logo d" src="${escapeHtml(view.logo.dark)}" alt="${escapeHtml(view.businessName)}">` : ''}</span>`
      : `<span class="mark" aria-hidden="true">${escapeHtml(view.businessName.trim().charAt(0).toUpperCase() || '★')}</span><span class="name">${escapeHtml(view.businessName)}</span>`

  const starButtons = STAR_COUNTS.map(
    (n) =>
      `<button type="button" class="star" data-n="${n}" aria-pressed="false" aria-label="${n} ${n === 1 ? 'star' : 'stars'} out of 5"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${STAR_PATH}"/></svg></button>`,
  ).join('')

  const googleButton = `<a class="btn main google" href="${google}" rel="noreferrer">${GOOGLE_G}<span>${w('google')}</span></a>`

  const config = {
    live: view.live,
    startAt: view.live ? 0 : (view.startAt ?? 0),
    thanksFor: page.thanksFor,
    googleFor: page.googleFor,
    doneThanks: fillPageWords(pageWord(page, 'doneThanks'), fill),
    doneSorry: fillPageWords(pageWord(page, 'doneSorry'), fill),
  }

  return `<!doctype html>
<html lang="en-AU" class="bg-${page.background}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<meta name="referrer" content="no-referrer">
<meta name="format-detection" content="telephone=no">
<title>${escapeHtml(view.businessName)}</title>
<meta property="og:title" content="${escapeHtml(view.businessName)}">
<meta property="og:description" content="${w('startHeading')}">
<style>
:root{--btn:${button};--btn-ink:${inkOn(button)};--star:${star};--bg:#f2f2f7;--card:#fff;--ink:#1c1c1e;--muted:#6e6e73;--line:rgba(60,60,67,.18);--field:#f2f2f7;color-scheme:light}
.bg-dark{--bg:#000;--card:#1c1c1e;--ink:#fff;--muted:#a1a1a6;--line:rgba(235,235,245,.22);--field:#2c2c2e;color-scheme:dark}
@media (prefers-color-scheme:dark){.bg-phone{--bg:#000;--card:#1c1c1e;--ink:#fff;--muted:#a1a1a6;--line:rgba(235,235,245,.22);--field:#2c2c2e;color-scheme:dark}}
*{box-sizing:border-box}
[hidden]{display:none!important}
html,body{margin:0;background:var(--bg);color:var(--ink)}
body{font:17px/1.45 -apple-system,BlinkMacSystemFont,"SF Pro Text","Segoe UI",Roboto,system-ui,sans-serif;padding:max(16px,env(safe-area-inset-top)) 16px max(24px,env(safe-area-inset-bottom));-webkit-text-size-adjust:100%}
main{max-width:460px;margin:0 auto;background:var(--card);border-radius:22px;padding:22px 20px 24px}
.brand{display:flex;align-items:center;gap:10px;min-height:40px;margin-bottom:18px}
.logo{display:block;max-height:44px;max-width:200px;width:auto;height:auto}
.logo.d{display:none}
.bg-dark .has-dark .l{display:none}.bg-dark .has-dark .d{display:block}
.bg-dark .no-dark{background:#fff;border-radius:10px;padding:5px 8px}
@media (prefers-color-scheme:dark){.bg-phone .has-dark .l{display:none}.bg-phone .has-dark .d{display:block}.bg-phone .no-dark{background:#fff;border-radius:10px;padding:5px 8px}}
.mark{width:40px;height:40px;border-radius:10px;background:var(--btn);color:var(--btn-ink);display:grid;place-items:center;font-weight:700;font-size:19px;flex:none}
.name{font-weight:600;font-size:17px}
h1{font-size:26px;line-height:1.15;margin:0 0 6px;letter-spacing:-.01em}
h2{font-size:22px;line-height:1.2;margin:18px 0 6px}
p{margin:0 0 12px}
.meta{color:var(--muted);font-size:15px}
.stars{display:flex;justify-content:space-between;gap:4px;margin:18px 0 6px;max-width:330px}
.star{appearance:none;background:none;border:0;padding:4px;width:58px;height:58px;cursor:pointer;-webkit-tap-highlight-color:transparent;touch-action:manipulation}
.star svg{width:100%;height:100%;fill:none;stroke:var(--muted);stroke-width:1.3;stroke-linejoin:round;transition:transform .12s}
.star.on svg{fill:var(--star);stroke:var(--star)}
.star:active svg{transform:scale(.9)}
.star:focus-visible{outline:3px solid var(--btn);outline-offset:2px;border-radius:12px}
.prompt{color:var(--muted);font-size:15px;margin-top:2px}
textarea{display:block;width:100%;font:inherit;font-size:16px;color:var(--ink);background:var(--field);border:1px solid var(--line);border-radius:12px;padding:12px;margin:4px 0 12px;resize:vertical;min-height:92px}
textarea::placeholder{color:var(--muted)}
.tick{display:flex;align-items:center;gap:12px;min-height:44px;font-size:16px;cursor:pointer}
.tick input{width:22px;height:22px;margin:0;accent-color:var(--btn);flex:none}
.btn{display:flex;align-items:center;justify-content:center;gap:10px;width:100%;min-height:50px;border-radius:14px;font:inherit;font-weight:600;font-size:17px;text-decoration:none;border:0;cursor:pointer;margin:10px 0 0;padding:12px 16px;-webkit-tap-highlight-color:transparent}
.main{background:var(--btn);color:var(--btn-ink);box-shadow:inset 0 0 0 1px rgba(127,127,127,.25)}
.quiet{background:transparent;color:var(--muted)}
.btn:focus-visible{outline:3px solid var(--btn);outline-offset:2px}
.btn:disabled{opacity:.6}
.google .g{width:22px;height:22px;flex:none;background:#fff;border-radius:50%;padding:2px}
.note{color:var(--muted);font-size:14px;margin:8px 0 0;text-align:center}
.also{color:var(--muted);font-size:15px;margin:20px 0 0;padding-top:16px;border-top:1px solid var(--line);text-align:center}
.peek{background:#fff3dc;color:#7a4a00;border-radius:12px;padding:10px 12px;font-size:14px;margin:0 0 16px}
.error{color:#c5221f;font-size:15px;margin:12px 0 0}
.bg-dark .error{color:#ff8a80}
@media (prefers-color-scheme:dark){.bg-phone .error{color:#ff8a80}}
@media (prefers-reduced-motion:reduce){.star svg{transition:none}}
</style>
</head>
<body>
<main>
<header class="brand">${logo}</header>
${view.peek ? '<p class="peek">You’re signed in to PestM8, so nothing you tap here is saved. To try it as a client, open the link in a private window.</p>' : ''}
<section id="start">
<h1>${w('startHeading')}</h1>
${page.showJob && view.jobLine ? `<p class="meta">${escapeHtml(view.jobLine)}</p>` : ''}
<div class="stars" role="group" aria-label="Your rating">${starButtons}</div>
<p class="prompt" id="prompt">${w('startPrompt')}</p>
</section>
<section id="thanks" hidden>
<h2>${w('thanksHeading')}</h2>
<p>${w('thanksText')}</p>
${page.thanksBox ? `<textarea id="thanks-words" rows="3" maxlength="${MAX_FEEDBACK_WORDS}" placeholder="${w('thanksHint')}" aria-label="${w('thanksHint')}"></textarea>` : ''}
${googleButton.replace('class="btn main google"', 'class="btn main google" id="thanks-google"')}
${page.thanksBox ? `<p class="note" id="thanks-copy" hidden>${w('thanksCopy')}</p>` : ''}
<button type="button" class="btn main" id="thanks-send" hidden>${w('thanksSend')}</button>
<button type="button" class="btn quiet" id="thanks-skip">${w('thanksSkip')}</button>
</section>
<section id="sorry" hidden>
<h2>${w('sorryHeading')}</h2>
<p>${w('sorryText')}</p>
${page.sorryBox ? `<textarea id="sorry-words" rows="4" maxlength="${MAX_FEEDBACK_WORDS}" placeholder="${w('sorryHint')}" aria-label="${w('sorryHint')}"></textarea>` : ''}
${page.callMe ? `<label class="tick"><input type="checkbox" id="call">${w('callMe')}</label>` : ''}
${page.comeBack ? `<label class="tick"><input type="checkbox" id="back">${w('comeBack')}</label>` : ''}
<button type="button" class="btn main" id="sorry-send">${w('sorrySend')}</button>
<div id="sorry-google"><p class="also">${w('sorryGoogle')}</p>${googleButton}</div>
</section>
<section id="done" hidden>
<h2>${w('doneHeading')}</h2>
<p id="done-words"></p>
<div id="done-google" hidden><p class="also">${w('sorryGoogle')}</p>${googleButton}</div>
</section>
<p class="error" id="error" role="alert" hidden>That didn’t send. Check your connection and try again.</p>
${view.live ? '' : '<p class="note" id="preview-note" hidden>On the real page, this opens your Google review page.</p>'}
</main>
<script type="application/json" id="cfg">${scriptJson(config)}</script>
<script${nonce}>${PAGE_SCRIPT}</script>
</body>
</html>`
}

/**
 * The page's own behaviour, plain ES5 for any phone: a star shows the page
 * for that rating and saves it; Send and Not now save the words and finish;
 * Review us on Google saves, copies the client's words to paste, and lets
 * the link go on as tapped, so it opens the Google Maps app where there is
 * one.
 */
const PAGE_SCRIPT = `(function(){
var cfg=JSON.parse(document.getElementById('cfg').textContent);
var rating=0,busy=false;
function el(id){return document.getElementById(id)}
function has(list,n){return list.indexOf(n)!==-1}
function words(id){var b=el(id);return b?b.value.trim():''}
function ticked(id){var b=el(id);return b?b.checked:false}
function post(body){
try{return fetch(location.pathname,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body),keepalive:true,credentials:'same-origin'}).then(function(r){return r.ok},function(){return false})}catch(e){return Promise.resolve(false)}
}
var chain=Promise.resolve(true);
function save(extra){
if(!cfg.live)return Promise.resolve(true);
var body={rating:rating};
for(var k in extra){if(k==='words'&&!extra[k])continue;if((k==='call'||k==='back')&&!el(k))continue;body[k]=extra[k]}
var mine=chain.then(function(){return post(body)},function(){return post(body)});
chain=mine;return mine;
}
function error(on){el('error').hidden=!on}
function copyNote(){var c=el('thanks-copy');if(c)c.hidden=!has(cfg.googleFor,rating)||words('thanks-words')===''}
var stars=document.querySelectorAll('.star');
function pick(n){
rating=n;
for(var i=0;i<stars.length;i++){if(i<n)stars[i].classList.add('on');else stars[i].classList.remove('on');stars[i].setAttribute('aria-pressed',i===n-1?'true':'false')}
el('prompt').hidden=true;
var thanks=has(cfg.thanksFor,n),google=has(cfg.googleFor,n);
el('thanks').hidden=!thanks;el('sorry').hidden=thanks;
el('thanks-google').hidden=!google;el('thanks-send').hidden=google;el('thanks-skip').hidden=!google;
el('sorry-google').hidden=!google;copyNote();error(false);
var p=el('preview-note');if(p)p.hidden=true;
if(!cfg.live){try{parent.postMessage({pestm8ReviewPreview:n},'*')}catch(x){}}
save({});
}
for(var i=0;i<stars.length;i++)stars[i].addEventListener('click',function(e){pick(Number(e.currentTarget.getAttribute('data-n')))});
var tw=el('thanks-words');if(tw)tw.addEventListener('input',copyNote);
function finish(kind,extra){
if(busy)return;busy=true;
save(extra).then(function(ok){
busy=false;
if(!ok){error(true);return}
el('start').hidden=true;el('thanks').hidden=true;el('sorry').hidden=true;error(false);
el('done-words').textContent=kind==='thanks'?cfg.doneThanks:cfg.doneSorry;
el('done-google').hidden=!(kind==='sorry'&&has(cfg.googleFor,rating));
el('done').hidden=false;
});
}
function thanksDone(){finish('thanks',{words:words('thanks-words'),done:true})}
el('thanks-send').addEventListener('click',thanksDone);
el('thanks-skip').addEventListener('click',thanksDone);
el('sorry-send').addEventListener('click',function(){finish('sorry',{words:words('sorry-words'),call:ticked('call'),back:ticked('back'),done:true})});
if(cfg.startAt>=1&&cfg.startAt<=5)pick(cfg.startAt);
var links=document.querySelectorAll('a.google');
for(var j=0;j<links.length;j++)links[j].addEventListener('click',function(e){
var onThanks=!el('thanks').hidden;
if(!cfg.live){e.preventDefault();var p=el('preview-note');if(p)p.hidden=false;return}
var w=onThanks?words('thanks-words'):words('sorry-words');
if(onThanks&&w&&navigator.clipboard){try{navigator.clipboard.writeText(w).catch(function(){})}catch(x){}}
save(onThanks?{words:w,google:true}:{words:w,call:ticked('call'),back:ticked('back'),google:true});
});
function size(){try{parent.postMessage({pestm8ReviewPreviewHeight:Math.ceil(document.body.getBoundingClientRect().height)},'*')}catch(x){}}
if(!cfg.live){if(window.ResizeObserver)new ResizeObserver(size).observe(document.body);size()}
})();`

export type Feedback = {
  rating: number
  words?: string
  call?: boolean
  back?: boolean
  google?: boolean
  done?: boolean
}

/** What the page sends, or null where it isn't that: a rating of 1 to 5,
 * the client's words within their length, and yes-or-no for the rest. */
export function parseFeedback(body: unknown): Feedback | null {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return null
  }
  const b = body as Record<string, unknown>
  const rating = b.rating
  if (
    typeof rating !== 'number' ||
    !Number.isInteger(rating) ||
    rating < 1 ||
    rating > 5
  ) {
    return null
  }
  const feedback: Feedback = { rating }
  if (b.words !== undefined) {
    if (typeof b.words !== 'string') return null
    feedback.words = b.words.trim().slice(0, MAX_FEEDBACK_WORDS)
  }
  for (const key of ['call', 'back', 'google', 'done'] as const) {
    const value = b[key]
    if (value === undefined) continue
    if (typeof value !== 'boolean') return null
    feedback[key] = value
  }
  return feedback
}
