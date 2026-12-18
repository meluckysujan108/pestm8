import { dateTimeFormat } from './dates'
import {
  EMAIL_COLOURS,
  accentRule,
  emailBody,
  emailHead,
  escapeHtml,
} from './emailTheme'

/**
 * The emails PestM8 sends about someone's own account — a password reset,
 * a changed password, a Xero organisation connected — as the subject, an
 * HTML body and a plain-text one (a text part keeps them out of spam folders,
 * and is what a watch or a screen reader shows).
 *
 * Styled like the report email (lib/reportEmail.ts): a table, inline styles,
 * nothing clever, dark where the mail app allows it (lib/emailTheme.ts). From
 * `noreply@`, so each one says replies aren't read. And like the report
 * email, none asks anyone to write in: until 29 Sept 2026 they ended "Need
 * help? Email info@pestm8.com.au". Each says what to do next itself.
 *
 * Headed with PestM8's own mark, not a business's logo: the app sends these,
 * and one login can belong to more than one business.
 */

/**
 * The app's icon (public/, drawn by `pnpm icons`), which heads these emails:
 * the ant on its own dark square, so it reads the same in light and in dark
 * and needs no card. Served from the app's own address (`SITE_URL`).
 */
export const APP_MARK_PATH = '/icon-192.png'

const C = EMAIL_COLOURS

const FOOTER = 'This email was sent by PestM8 and replies to it aren’t read.'

/** How long a reset link works, in seconds (Better Auth's
 * `resetPasswordTokenExpiresIn`), and as the email says it. */
export const RESET_LINK_SECONDS = 60 * 60
const RESET_LINK_WORDS = '1 hour'

export type AccountEmail = { subject: string; html: string; text: string }

/** "Hi Jo," from a name, or "Hi," without one. */
function greeting(name: string | undefined): string {
  const first = name?.trim().split(/\s+/)[0]
  return first ? `Hi ${first},` : 'Hi,'
}

function layout({
  heading,
  paragraphs,
  button,
  markUrl,
}: {
  heading: string
  paragraphs: Array<string>
  button?: { label: string; url: string }
  /** The app's mark, as an absolute address; left out without one. */
  markUrl?: string
}): string {
  const body = paragraphs
    .map(
      (p) =>
        `<p class="pm-ink" style="margin:0 0 12px 0;color:${C.ink};font-size:15px;line-height:1.5;">${p}</p>`,
    )
    .join('')
  const action = button
    ? `<p style="margin:8px 0 20px 0;"><a href="${escapeHtml(button.url)}" style="display:inline-block;background:${C.red};color:#FFFFFF;text-decoration:none;font-weight:600;font-size:15px;padding:12px 20px;border-radius:12px;">${escapeHtml(button.label)}</a></p>
       <p class="pm-muted" style="margin:0 0 12px 0;color:${C.muted};font-size:13px;line-height:1.5;word-break:break-all;">Or copy this link into your browser:<br>${escapeHtml(button.url)}</p>`
    : ''
  const mark = markUrl
    ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 20px 0;">
                  <tr>
                    <td style="padding:0 10px 0 0;vertical-align:middle;"><img src="${escapeHtml(markUrl)}" width="36" height="36" alt="" style="display:block;border:0;outline:none;width:36px;height:36px;border-radius:8px;" /></td>
                    <td class="pm-ink" style="vertical-align:middle;color:${C.ink};font-size:17px;font-weight:600;">PestM8</td>
                  </tr>
                </table>`
    : ''
  const rows = `
            <tr>
              <td style="padding:24px;">
                ${mark}
                ${accentRule()}
                <h1 class="pm-ink" style="margin:16px 0 16px 0;font-size:20px;line-height:1.3;color:${C.ink};font-weight:600;">${escapeHtml(heading)}</h1>
                ${body}
                ${action}
                <p class="pm-muted pm-rule" style="margin:16px 0 0 0;padding-top:16px;border-top:1px solid ${C.hairline};color:${C.muted};font-size:13px;line-height:1.5;">
                  ${escapeHtml(FOOTER)}
                </p>
              </td>
            </tr>`
  return `<!doctype html>
<html lang="en-AU">
  <head>${emailHead({ swapsLogo: false })}
    <title>${escapeHtml(heading)}</title>
  </head>${emailBody({ rows })}
</html>`
}

export function passwordResetEmail({
  name,
  url,
  markUrl,
}: {
  name?: string
  url: string
  markUrl?: string
}): AccountEmail {
  const hi = greeting(name)
  const lines = [
    'Someone asked to reset the password for your PestM8 account. If it was you, choose a new password with the link below.',
    `The link works once, for ${RESET_LINK_WORDS}.`,
    'If you didn’t ask, you can ignore this email — your password stays as it is.',
  ]
  return {
    subject: 'Reset your PestM8 password',
    html: layout({
      heading: 'Reset your password',
      paragraphs: [escapeHtml(hi), ...lines.map(escapeHtml)],
      button: { label: 'Choose a new password', url },
      markUrl,
    }),
    text: [hi, '', lines[0], '', url, '', lines[1], lines[2], '', FOOTER].join(
      '\n',
    ),
  }
}

export function passwordChangedEmail({
  name,
  signInUrl,
  markUrl,
}: {
  name?: string
  signInUrl: string
  markUrl?: string
}): AccountEmail {
  const hi = greeting(name)
  const lines = [
    'The password for your PestM8 account has just been changed, and every device was signed out. Sign in again with the new password.',
    // What to do, not who to write to: a new password signs every device
    // out again, whoever was on them.
    'If you didn’t change it, choose a new password straight away with “Forgot password?” on the sign-in page.',
  ]
  return {
    subject: 'Your PestM8 password was changed',
    html: layout({
      heading: 'Your password was changed',
      paragraphs: [escapeHtml(hi), ...lines.map(escapeHtml)],
      button: { label: 'Sign in', url: signInUrl },
      markUrl,
    }),
    text: [hi, '', lines[0], '', signInUrl, '', lines[1], '', FOOTER].join(
      '\n',
    ),
  }
}

/**
 * "Sun 1 Nov, 4:12pm" in the business's time zone: the app's own way of
 * saying when (src/lib/format.ts `formatWhen`), which an email can't import.
 * A time zone Intl doesn't know falls back to Perth's rather than throwing:
 * an email about a connect never stops the connect.
 */
export function emailWhen(ts: number, timezone: string): string {
  const options: Intl.DateTimeFormatOptions = {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }
  let format: Intl.DateTimeFormat
  try {
    format = dateTimeFormat('en-AU', { ...options, timeZone: timezone })
  } catch {
    format = dateTimeFormat('en-AU', {
      ...options,
      timeZone: 'Australia/Perth',
    })
  }
  const parts = format.formatToParts(new Date(ts))
  const get = (type: string) =>
    parts.find((part) => part.type === type)?.value ?? ''
  const period = get('dayPeriod')
    .toLowerCase()
    .replace(/[^a-z]/g, '')
  return `${get('weekday')} ${get('day')} ${get('month')}, ${get('hour')}:${get('minute')}${period}`
}

/** What a "Xero connected" email says, whoever it goes to. */
export type XeroConnectedFacts = {
  /** The organisation, as Xero named it when it was connected. */
  orgName: string
  businessName: string
  /** `emailWhen` of the connect. */
  when: string
  /** A member's own organisation (My Xero), not the business's. */
  mine: boolean
}

/**
 * To whoever's account connected a Xero organisation, every time one is
 * connected (convex/xero.ts `finish`). Connecting needs no two-step sign-in
 * (lib/xeroConfig.ts `xeroTwoStepRequired`), so this is how someone whose
 * password was taken learns that it was used to send the client book
 * somewhere — as "your password was changed" is for the password itself —
 * and what to do: a new password signs every device out.
 */
export function xeroConnectedEmail({
  name,
  facts,
  settingsUrl,
  markUrl,
}: {
  name?: string
  facts: XeroConnectedFacts
  /** Settings → Xero, or Settings → My Xero. */
  settingsUrl: string
  markUrl?: string
}): AccountEmail {
  const hi = greeting(name)
  const page = facts.mine ? 'My Xero' : 'Xero'
  const lines = [
    `Your PestM8 account connected the Xero organisation “${facts.orgName}” to ${facts.businessName} on ${facts.when}.`,
    `Nothing is sent to it until Start syncing is pressed on Match your clients. From then on, every client in ${facts.businessName} is copied into it, with every change after that${facts.mine ? `, and the copies stay in your Xero if you leave ${facts.businessName}` : ''}.`,
    `If you didn’t connect it, choose a new password straight away with “Forgot password?” on the sign-in page, then disconnect it in Settings → ${page}.`,
  ]
  return {
    subject: `Xero is connected to ${facts.businessName} in PestM8`,
    html: layout({
      heading: 'Xero is connected',
      paragraphs: [escapeHtml(hi), ...lines.map(escapeHtml)],
      button: { label: `Open Settings → ${page}`, url: settingsUrl },
      markUrl,
    }),
    text: [
      hi,
      '',
      ...lines.flatMap((line) => [line, '']),
      settingsUrl,
      '',
      FOOTER,
    ].join('\n'),
  }
}

/**
 * To the owner, when a member connects their own Xero organisation (My
 * Xero): every client in the business goes there, and stays there if they
 * leave — the owner should hear of it from PestM8, not find it later on the
 * Team screen. Not sent for the business's own organisation, which only the
 * owner connects.
 */
export function memberXeroConnectedEmail({
  name,
  memberName,
  facts,
  teamUrl,
  markUrl,
}: {
  /** The owner's. */
  name?: string
  /** Who connected it, as the Team screen names them. */
  memberName: string
  facts: XeroConnectedFacts
  /** Settings → Team. */
  teamUrl: string
  markUrl?: string
}): AccountEmail {
  const hi = greeting(name)
  const lines = [
    `${memberName} connected their own Xero organisation “${facts.orgName}” to ${facts.businessName} on ${facts.when}.`,
    `Once they press Start syncing, every client in ${facts.businessName} is copied into it, with every change after that, and the copies stay there if they leave.`,
    `If that isn’t right, remove ${memberName} from the team in Settings → Team — that disconnects their Xero. Anything already copied stays in their Xero.`,
  ]
  return {
    subject: `${memberName} connected their Xero to ${facts.businessName}`,
    html: layout({
      heading: `${memberName} connected their Xero`,
      paragraphs: [escapeHtml(hi), ...lines.map(escapeHtml)],
      button: { label: 'Open Settings → Team', url: teamUrl },
      markUrl,
    }),
    text: [
      hi,
      '',
      ...lines.flatMap((line) => [line, '']),
      teamUrl,
      '',
      FOOTER,
    ].join('\n'),
  }
}

export type ReviewAlertFacts = {
  /** An email about this rating has gone before, and this one updates it. */
  update: boolean
  businessName: string
  /** Who was asked, as the job sheet names them. */
  clientName: string
  /** Their number, to call back; '' where none. */
  phone: string
  rating: number
  /** Whether the business shows this rating its sorry page. */
  sorry: boolean
  words: string
  wantsCall: boolean
  wantsVisit: boolean
  /** "Job #142 · General pest treatment · Tue 9 Dec, 10:30am", or less. */
  jobLine: string
  /** When they rated, in the business's time zone. */
  when: string
  /** The job in the app. */
  url: string
}

/**
 * To the business, when a client rates a job on the "How did we go?" page
 * (convex/reviews.ts `sendAlert`): the stars, their words, whether they
 * want a call or a return visit, and the job. From `noreply@`, to the
 * business's own copy address; a low rating's email says so up top, so it
 * is read first.
 */
export function reviewAlertEmail(
  facts: ReviewAlertFacts,
  markUrl?: string,
): AccountEmail {
  const stars = `${facts.rating} of 5`
  const subject = `${facts.clientName} rated you ${stars}`
  const wants = [
    facts.wantsCall ? 'They’d like a call.' : null,
    facts.wantsVisit ? 'They say the pests are back.' : null,
  ].filter((line): line is string => line !== null)
  const lines = [
    `${facts.clientName} rated ${facts.businessName} ${stars} on ${facts.when}.`,
    ...(facts.update
      ? ['They’ve changed or added to what they said since the last email.']
      : []),
    facts.jobLine,
    ...(facts.words === '' ? [] : [`“${facts.words}”`]),
    ...wants,
    ...(facts.phone === '' ? [] : [`Their number: ${facts.phone}`]),
  ]
  return {
    subject: facts.sorry ? `${subject} — worth a call` : subject,
    html: layout({
      heading: subject,
      paragraphs: lines.map(escapeHtml),
      button: { label: 'Open the job', url: facts.url },
      markUrl,
    }),
    text: [...lines, facts.url, FOOTER].join('\n\n'),
  }
}

/** What a "phone added" email says. */
export type PhoneContactsAddedFacts = {
  businessName: string
  /** "iPhone or iPad, iOS 27.2" (convex/phoneContacts.ts `deviceLabel`). */
  device: string
  /** `emailWhen` of the install. */
  when: string
}

/**
 * To whoever's account added a phone to phone contacts, when the phone first
 * signs in (convex/phoneContacts.ts `signIn`). The phone gets every client in
 * the business, so as with a Xero connect, someone whose password was taken
 * learns of it within minutes, and what to do: a password reset signs every
 * phone out as well as every session.
 */
export function phoneContactsAddedEmail({
  name,
  facts,
  settingsUrl,
  markUrl,
}: {
  name?: string
  facts: PhoneContactsAddedFacts
  settingsUrl: string
  markUrl?: string
}): AccountEmail {
  const hi = greeting(name)
  const lines = [
    `Your PestM8 account added a device to ${facts.businessName}’s phone contacts on ${facts.when}: ${facts.device}.`,
    `It now has every client in ${facts.businessName} as a contact, and gets every change after that.`,
    `If you didn’t add it, choose a new password straight away with “Forgot password?” on the sign-in page. That signs every phone out too.`,
  ]
  return {
    subject: `A device now has ${facts.businessName}’s clients as contacts`,
    html: layout({
      heading: 'A device was added to phone contacts',
      paragraphs: [escapeHtml(hi), ...lines.map(escapeHtml)],
      button: { label: 'Open Settings', url: settingsUrl },
      markUrl,
    }),
    text: [
      hi,
      '',
      ...lines.flatMap((line) => [line, '']),
      settingsUrl,
      '',
      FOOTER,
    ].join('\n'),
  }
}

/**
 * "Tue 22 Dec" for a `YYYY-MM-DD` day, with its year where that differs from
 * `thisYear`: src/lib/format.ts `formatJobDate`'s way, which an email can't
 * import. A day key names a calendar day, so it is read as UTC: no zone can
 * move it.
 */
export function emailDay(dayKey: string, thisYear: string): string {
  const [y, m, d] = dayKey.split('-').map(Number)
  const date = new Date(Date.UTC(y, m - 1, d))
  const parts = dateTimeFormat('en-AU', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  }).formatToParts(date)
  const get = (type: string) =>
    parts.find((part) => part.type === type)?.value ?? ''
  const year = dayKey.slice(0, 4)
  return `${get('weekday')} ${get('day')} ${get('month')}${year === thisYear ? '' : ` ${year}`}`
}

/** "Tue 22 Dec – Sat 2 Jan 2027", or one day alone. */
export function emailDays(
  firstDay: string,
  lastDay: string,
  thisYear: string,
): string {
  return firstDay === lastDay
    ? emailDay(firstDay, thisYear)
    : `${emailDay(firstDay, thisYear)} – ${emailDay(lastDay, thisYear)}`
}

/** What a "leave set" email says (convex/leave.ts `add`, R6b). */
export type LeaveSetFacts = {
  businessName: string
  /** Who is on leave, as the Team screen names them. */
  personName: string
  /** Who set it, when that is not the person themselves. */
  setByName?: string
  /** This email goes to the person on leave: someone else set it. */
  mine: boolean
  /** Whether it has begun: "is on leave" rather than "will be". */
  begun: boolean
  /** `emailDays` of it. */
  days: string
  /** Holiday, Sick or Other: only to the person and the owner (D11). */
  kind?: string
  /** Their jobs still to do in those days, only to whoever can see them. */
  jobs?: number
}

/** Someone's leave was just set: to everyone else in the business. Like
 * every account email it asks for nothing back. */
export function leaveSetEmail({
  name,
  facts,
  scheduleUrl,
  markUrl,
}: {
  name?: string
  facts: LeaveSetFacts
  scheduleUrl: string
  markUrl?: string
}): AccountEmail {
  const hi = greeting(name)
  const kind = facts.kind ? ` (${facts.kind})` : ''
  const whose = facts.mine ? 'your' : `${facts.personName}’s`
  const heading = facts.mine
    ? facts.begun
      ? 'You’re on leave'
      : 'You’ll be on leave'
    : facts.begun
      ? `${facts.personName} is on leave`
      : `${facts.personName} will be on leave`
  const lines = [
    facts.mine
      ? `${facts.setByName ?? 'Someone'} has put you on leave for ${facts.days}${kind}.`
      : `${facts.personName} ${facts.begun ? 'is' : 'will be'} on leave ${facts.days}${kind}.`,
    ...(facts.jobs === undefined
      ? []
      : facts.jobs === 0
        ? [`None of ${whose} jobs are booked in those days.`]
        : [
            `${facts.jobs} of ${whose} jobs ${facts.jobs === 1 ? 'is' : 'are'} booked in those days. Nothing moves on its own: they stay booked until someone changes them.`,
          ]),
    facts.mine
      ? `Everyone at ${facts.businessName} sees you’re away on the Schedule.`
      : `It’s on the Schedule in PestM8 for everyone at ${facts.businessName}.`,
  ]
  return {
    subject: `${heading}: ${facts.days}`,
    html: layout({
      heading,
      paragraphs: [escapeHtml(hi), ...lines.map(escapeHtml)],
      button: { label: 'Open the Schedule', url: scheduleUrl },
      markUrl,
    }),
    text: [
      hi,
      '',
      ...lines.flatMap((line) => [line, '']),
      scheduleUrl,
      '',
      FOOTER,
    ].join('\n'),
  }
}
