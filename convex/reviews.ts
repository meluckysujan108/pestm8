import { ConvexError, v } from 'convex/values'
import type { Infer } from 'convex/values'
import { internal } from './_generated/api'
import {
  httpAction,
  internalAction,
  internalMutation,
  mutation,
  query,
} from './_generated/server'
import { authComponent } from './auth'
import { requireActor, requireCapability, requireWriteActor } from './lib/actor'
import { recordOnBehalf } from './lib/audit'
import { unbinned } from './lib/bin'
import { writeAttribution } from './lib/capabilities'
import { inClientScope, visibleClientIds } from './lib/clientScope'
import { contactPersonOf } from './lib/contactPerson'
import { mayEditThisJob, requireEditableJob } from './lib/jobAccess'
import { recordJobActivity } from './lib/jobActivity'
import { jobInScope } from './lib/jobPeople'
import { reviewPage as reviewPageFields, reviewWarnWithin } from './schema'
import { APP_MARK_PATH, emailWhen, reviewAlertEmail } from './lib/accountEmail'
import { dateTimeFormat } from './lib/dates'
import { accountEmailFrom } from './lib/emailConfig'
import { businessCopyAddress } from './lib/recipients'
import {
  REVIEW_PAGE_WORD_KEYS,
  checkReviewPage,
  emailsAbout,
  isSorry,
  keptReviewPage,
  parseFeedback,
  renderReviewPage,
  resolveReviewPage,
} from './lib/reviewPage'
import {
  DEFAULT_REVIEW_WARN_WITHIN,
  REVIEW_LINK_CODE,
  REVIEW_LINK_PEEK_HEADER,
  canTakeText,
  checkReviewLink,
  checkReviewMessage,
  fillReviewMessage,
  greetingName,
  isLinkPreview,
  keptReviewMessage,
  newReviewLinkCode,
  reviewLinkUrl,
  standardReviewMessage,
  standsInFor,
} from './lib/reviews'
import { contactToCall } from './lib/siteContact'
import type { Doc, Id } from './_generated/dataModel'
import type { ActionCtx, MutationCtx, QueryCtx } from './_generated/server'

/**
 * Asking a client for a Google review, by text from the technician's own
 * phone (lib/reviews.ts says why it is never sent from here).
 *
 * - Settings → Reviews: the business's review link and the words of the
 *   text (`settings`, `saveSettings`), the owner's.
 * - The job sheet, once a job is done: who the text goes to and what it
 *   says (`forJob`), and a line in the job's History when it is opened
 *   (`recordAsk`), which also tells the next technician the client was
 *   asked.
 * - A client who wants no more (`setReviewTexts`): anyone who can see them
 *   can stop the texts, as a reply of STOP comes to whoever sent the text;
 *   only someone who manages clients can start them again.
 * - The short link the text carries (`prepareLink`), and its taps
 *   (`openLink`, `openLinkRoute`), counted for the business to read beside
 *   its Google reviews (`recentAsks`). Which client left a review is never
 *   guessed.
 * - The "How did we go?" page the link opens, where the business has it on
 *   (lib/reviewPage.ts; Settings → Reviews → Feedback page,
 *   `saveReviewPage`): the client's stars and words (`rate`,
 *   `feedbackRoute`), shown on the job sheet (`forJob`, `markSorted`) and
 *   in Settings (`recentAsks`), and emailed to the business (`sendAlert`).
 */

/** A job is done, and may be asked about, once it is one of these. */
const DONE = new Set<Doc<'jobs'>['status']>(['completed', 'invoiced', 'paid'])

/** One ask a minute on a job at most: a hold that also lands as a click, or
 * a second hold to reopen Messages, is the same ask. */
const SAME_ASK_MS = 60 * 1000

/** Two taps on a link within a minute are one: a double tap, or a browser
 * asking twice. */
const SAME_OPEN_MS = 60 * 1000

/** Settings → Reviews lists this many of the latest asks. */
const RECENT_ASKS = 20

/** How long after a rating its email waits for the client's words, unless
 * they press Send first. Words that come later go in an update. */
const ALERT_WAIT_MS = 10 * 60 * 1000

/** Emails about one link at most: the first, and updates as the client
 * changes their rating or adds to their words. */
const MAX_ALERTS = 3

/** Waits before each retry of an email Resend couldn't take (a 429, a 5xx,
 * no answer); the same Idempotency-Key, so it never goes twice. */
const ALERT_RETRY_MS = [60 * 1000, 5 * 60 * 1000, 30 * 60 * 1000]

/** What an email about a rating says, to tell whether anything new has
 * come since the last. */
function alertKey(row: {
  rating?: number
  words?: string
  wantsCall?: boolean
  wantsVisit?: boolean
}): string {
  return JSON.stringify([
    row.rating ?? 0,
    row.words ?? '',
    row.wantsCall === true,
    row.wantsVisit === true,
  ])
}

/** What the "How did we go?" page's answer can carry, at most. */
const MAX_FEEDBACK_BODY = 8 * 1024

/** The app's own address, which a review text's short link is on; blank
 * where the deployment has none, and texts then carry the Google link. */
function siteUrl(): string {
  return (process.env.SITE_URL ?? '').replace(/\/+$/, '')
}

/** A job's short link, if it has one yet. */
async function linkOf(ctx: QueryCtx, jobId: Id<'jobs'>) {
  return await ctx.db
    .query('reviewLinks')
    .withIndex('by_jobId', (q) => q.eq('jobId', jobId))
    .first()
}

/** Whether a text's link opens the "How did we go?" page: the business has
 * it on, and its link is one the app stands in for. */
function asksFirst(business: Doc<'businesses'>): boolean {
  return (
    resolveReviewPage(business.reviewPage).on &&
    siteUrl() !== '' &&
    standsInFor(business.reviewLink)
  )
}

/** The text's words: the business's own, or the standard for where its
 * link goes. */
function reviewMessageOf(business: Doc<'businesses'>): string {
  return business.reviewMessage ?? standardReviewMessage(asksFirst(business))
}

/** The business's logo for a light page and a dark one, as addresses. */
async function logoUrls(ctx: QueryCtx, business: Doc<'businesses'>) {
  const light = business.logoStorageId
    ? await ctx.storage.getUrl(business.logoStorageId)
    : null
  const dark = business.logoOnDark
    ? await ctx.storage.getUrl(business.logoOnDark.storageId)
    : null
  return { light, dark: light === null ? null : dark }
}

/** "Tue 9 Dec" in the business's time zone. */
function shortDay(ts: number, timezone: string): string {
  const options: Intl.DateTimeFormatOptions = {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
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
  return `${get('weekday')} ${get('day')} ${get('month')}`
}

/** The name the business texts under: what its documents say issued them. */
function businessName(business: Doc<'businesses'>): string {
  return business.tradingName?.trim() || business.name
}

/** The real person's first name: the one holding the phone, never the
 * account they are working in. */
async function technicianName(
  ctx: QueryCtx,
  membershipId: Id<'memberships'>,
): Promise<string> {
  const row = await ctx.db.get(membershipId)
  const user = row ? await authComponent.getAnyUserById(ctx, row.userId) : null
  const name = user?.name.trim() ?? ''
  return name === '' ? '' : greetingName(name, true)
}

const sameName = (a: string, b: string) =>
  a.trim().toLowerCase().replace(/\s+/g, ' ') ===
  b.trim().toLowerCase().replace(/\s+/g, ' ')

/**
 * Who a job's review text goes to: whoever its Call and Text reach
 * (`contactToCall`), so the text goes where the sheet's Text button does.
 * A business reached on its own line is greeted "there".
 */
async function recipientOf(
  ctx: QueryCtx,
  client: Doc<'clients'>,
  property: Doc<'properties'>,
) {
  const contactPerson = await contactPersonOf(ctx, client)
  const callee = contactToCall({
    clientKind: client.kind,
    clientName: client.name,
    clientPhone: client.phone,
    siteContactName: property.siteContactName,
    siteContactPhone: property.siteContactPhone,
    contactPersonName: contactPerson?.name,
    contactPersonPhone: contactPerson?.phone,
  })
  const isPerson =
    client.kind !== 'business' || !sameName(callee.name, client.name)
  return { ...callee, isPerson }
}

/** The job's client and site, or null where either is gone. */
async function placeOf(ctx: QueryCtx, job: Doc<'jobs'>) {
  const property = unbinned(await ctx.db.get(job.propertyId))
  if (!property) return null
  const client = unbinned(await ctx.db.get(property.clientId))
  if (!client || client.businessId !== job.businessId) return null
  return { property, client }
}

// ─────────────────────────────────────────────────── Settings → Reviews

/** Settings → Reviews: the link and the words, and what the preview fills
 * them with. The owner's, as the business's other settings are. */
export const settings = query({
  args: { businessId: v.id('businesses') },
  handler: async (ctx, { businessId }) => {
    const env = await requireActor(ctx, businessId)
    requireCapability(env, 'business.manage')
    const business = await ctx.db.get(businessId)
    if (!business) return null
    const technician = await technicianName(ctx, env.actor.real._id)
    return {
      link: business.reviewLink ?? '',
      message: reviewMessageOf(business),
      standard: business.reviewMessage === undefined,
      warnWithin: business.reviewWarnWithin ?? DEFAULT_REVIEW_WARN_WITHIN,
      // Where a short link is, for a Google link; null: texts carry the
      // link as it is.
      shortLinkSite: siteUrl() || null,
      // The "How did we go?" page, as the business has it.
      page: resolveReviewPage(business.reviewPage),
      // Where its emails about ratings go, and whether this deployment can
      // send them at all.
      alertsTo: businessCopyAddress(business),
      canEmail: accountEmailFrom() !== null,
      logo: await logoUrls(ctx, business),
      // The preview's fill-ins, as a text sent by this person would have them.
      sample: {
        business: businessName(business),
        phone: business.phone?.trim() ?? '',
        technician,
        jobLine: `General pest treatment · ${shortDay(Date.now(), business.timezone)} · ${technician || 'Kevin'}`,
      },
    }
  },
})

/**
 * Saves the review link, the words, and how long after an ask the job sheet
 * warns (left as it is when not given). A blank link turns review texts off:
 * the job sheet then offers none. Refused, with the reason, where a text
 * could not work: a link that isn't a web address, or words without the
 * link or with a fill-in that isn't one.
 */
export const saveSettings = mutation({
  args: {
    businessId: v.id('businesses'),
    link: v.string(),
    message: v.string(),
    warnWithin: v.optional(reviewWarnWithin),
    /** Ask how we went first (the "How did we go?" page), or go straight
     * on to Google. Left as it is when not given. */
    asksFirst: v.optional(v.boolean()),
  },
  handler: async (
    ctx,
    { businessId, link, message, warnWithin, asksFirst: asks },
  ) => {
    const env = await requireWriteActor(ctx, businessId)
    requireCapability(env, 'business.manage')
    const business = await ctx.db.get(businessId)
    if (!business) throw new ConvexError('NOT_FOUND')

    const nextLink = link.trim() === '' ? undefined : link.trim()
    if (nextLink !== undefined) {
      const check = checkReviewLink(nextLink)
      if (check.level === 'error') {
        throw new ConvexError(
          check.reason === 'tooLong' ? 'LINK_TOO_LONG' : 'INVALID_LINK',
        )
      }
    }
    const words = checkReviewMessage(message)
    if (!words.ok) {
      throw new ConvexError(
        {
          blank: 'MESSAGE_BLANK',
          tooLong: 'MESSAGE_TOO_LONG',
          noLink: 'MESSAGE_NO_LINK',
          unknownFillIn: 'MESSAGE_UNKNOWN_FILL_IN',
        }[words.reason],
      )
    }
    const nextMessage = keptReviewMessage(message)
    // The standard is kept as nothing, as the standard message is.
    const nextWarn =
      warnWithin === undefined
        ? business.reviewWarnWithin
        : warnWithin === DEFAULT_REVIEW_WARN_WITHIN
          ? undefined
          : warnWithin

    const page = resolveReviewPage(business.reviewPage)
    const pageChanged = asks !== undefined && asks !== page.on

    const fields = [
      ...(nextLink !== business.reviewLink ? ['reviewLink'] : []),
      ...(nextMessage !== business.reviewMessage ? ['reviewMessage'] : []),
      ...(nextWarn !== business.reviewWarnWithin ? ['reviewWarnWithin'] : []),
      ...(pageChanged ? ['reviewPage'] : []),
    ]
    if (fields.length === 0) return
    await ctx.db.patch('businesses', businessId, {
      reviewLink: nextLink,
      reviewMessage: nextMessage,
      reviewWarnWithin: nextWarn,
      ...(pageChanged
        ? { reviewPage: { ...business.reviewPage, on: asks } }
        : {}),
    })
    await recordOnBehalf(ctx, writeAttribution(env.actor), {
      businessId,
      action: 'business.update',
      entityType: 'businesses',
      entityId: businessId,
      meta: { fields },
    })
  },
})

/**
 * Settings → Reviews → Feedback page: everything about the "How did we go?"
 * page but whether it is on, which Settings → Reviews' own Save keeps.
 * Words left blank, or as the standard, are kept as the standard. Refused,
 * with the reason, for words too long or with a fill-in that isn't one, a
 * colour that isn't one, or a word the page doesn't have.
 */
export const saveReviewPage = mutation({
  args: { businessId: v.id('businesses'), page: reviewPageFields },
  handler: async (ctx, { businessId, page }) => {
    const env = await requireWriteActor(ctx, businessId)
    requireCapability(env, 'business.manage')
    const business = await ctx.db.get(businessId)
    if (!business) throw new ConvexError('NOT_FOUND')
    for (const key of Object.keys(page.words ?? {})) {
      if (!(REVIEW_PAGE_WORD_KEYS as Array<string>).includes(key)) {
        throw new ConvexError('PAGE_UNKNOWN_WORDS')
      }
    }
    const current = resolveReviewPage(business.reviewPage)
    const next = resolveReviewPage({ ...page, on: current.on })
    // Colours are checked as given: resolving would quietly swap a bad one
    // for the standard.
    const check = checkReviewPage({
      ...next,
      buttonColour: page.buttonColour ?? next.buttonColour,
      starColour: page.starColour ?? next.starColour,
      words: page.words ?? {},
    })
    if (!check.ok) {
      throw new ConvexError(
        check.reason === 'colour'
          ? 'PAGE_COLOUR'
          : check.reason === 'tooLong'
            ? `PAGE_TOO_LONG:${check.key}`
            : `PAGE_UNKNOWN_FILL_IN:${check.key}`,
      )
    }
    const kept = keptReviewPage({ ...next, words: page.words ?? {} })
    if (JSON.stringify(kept) === JSON.stringify(business.reviewPage)) return
    await ctx.db.patch('businesses', businessId, { reviewPage: kept })
    await recordOnBehalf(ctx, writeAttribution(env.actor), {
      businessId,
      action: 'business.update',
      entityType: 'businesses',
      entityId: businessId,
      meta: { fields: ['reviewPage'] },
    })
  },
})

/** Whether the business offers review texts at all, for a client's sheet,
 * whose switch is only there once it does (or the client is already off).
 * Anyone in the business. */
export const offered = query({
  args: { businessId: v.id('businesses') },
  handler: async (ctx, { businessId }) => {
    await requireActor(ctx, businessId)
    const business = await ctx.db.get(businessId)
    return business?.reviewLink !== undefined
  },
})

// ───────────────────────────────────────────────────────── the job sheet

/**
 * The job sheet's Google review section, for whoever can open the job:
 *
 * - `notSetUp`: the business has no review link. The owner is offered
 *   Settings → Reviews; nobody else is shown anything.
 * - `textsOff`: the client asked for no more.
 * - `noMobile`: whoever the text would go to has no number that takes one.
 * - `ready`: who it goes to, and the text, written.
 *
 * `askedAt` is when the client was last asked, from any of their jobs, and
 * `warnWithin` how long after that the sheet warns of it (lib/reviews.ts
 * `REVIEW_WARN_MS`).
 * `canAsk` is whether this person may record an ask here: the question
 * `recordAsk` asks, so the button is never an invitation to a refusal.
 *
 * `code` is the job's short link, which the text carries once there is one;
 * `needsLink` asks the sheet to make it (`prepareLink`) before anyone holds
 * the button; `opens` counts the client's taps once a text carried it.
 */
export const forJob = query({
  args: { businessId: v.id('businesses'), jobId: v.id('jobs') },
  handler: async (ctx, { businessId, jobId }) => {
    const env = await requireActor(ctx, businessId)
    const job = unbinned(await ctx.db.get(jobId))
    if (!job || job.businessId !== businessId) return null
    if (!(await jobInScope(ctx, env.scope, job))) return null
    const business = await ctx.db.get(businessId)
    if (!business) return null

    const link = business.reviewLink
    if (link === undefined) {
      return {
        kind: 'notSetUp' as const,
        canSetUp: env.caps['business.manage'],
      }
    }
    const place = await placeOf(ctx, job)
    if (!place) return null
    const { client, property } = place

    const askedAt = client.reviewAskedAt ?? null
    const warnWithin = business.reviewWarnWithin ?? DEFAULT_REVIEW_WARN_WITHIN
    const canAsk = await mayEditThisJob(ctx, env, job)
    const site = siteUrl()
    const short = site !== '' && standsInFor(link)
    const row = short ? await linkOf(ctx, job._id) : null
    const feedback = feedbackOf(row, business, canAsk)
    if (client.reviewTextsOffAt !== undefined) {
      return {
        kind: 'textsOff' as const,
        clientId: client._id,
        clientName: client.name,
        offAt: client.reviewTextsOffAt,
        askedAt,
        canAllow: env.caps['clients.manage'],
        feedback,
      }
    }

    const to = await recipientOf(ctx, client, property)
    const phone = to.phone
    if (phone === undefined || !canTakeText(phone)) {
      return {
        kind: 'noMobile' as const,
        name: to.name,
        hasPhone: phone !== undefined,
        askedAt,
        warnWithin,
        canAsk,
        feedback,
      }
    }
    // The short link once the job has one; the Google link until then, or
    // where there is no app address or the link isn't Google's.
    const code = row?.code ?? null
    const body = fillReviewMessage(
      // Until the link is made the text carries Google's, so it asks for a
      // review rather than how it went.
      code === null && business.reviewMessage === undefined
        ? standardReviewMessage(false)
        : reviewMessageOf(business),
      {
        'first name': greetingName(to.name, to.isPerson),
        business: businessName(business),
        technician: await technicianName(ctx, env.actor.real._id),
        phone: business.phone ?? '',
        link: code === null ? link : reviewLinkUrl(site, code),
      },
    )
    return {
      kind: 'ready' as const,
      clientId: client._id,
      to: { name: to.name, phone },
      body,
      askedAt,
      warnWithin,
      canAsk,
      code,
      needsLink: short && row === null && canAsk,
      // Taps on this job's link, once a text carried it.
      opens:
        row?.askedAt === undefined
          ? null
          : { count: row.opens, lastAt: row.lastOpenedAt ?? null },
      feedback,
    }
  },
})

/** What the client said on the "How did we go?" page, for the job sheet;
 * null until they gave a rating. `sorry`: the business shows that rating
 * its sorry page, so it may want following up. */
function feedbackOf(
  row: Doc<'reviewLinks'> | null,
  business: Doc<'businesses'>,
  canSort: boolean,
) {
  if (row?.rating === undefined || row.ratedAt === undefined) return null
  return {
    rating: row.rating,
    ratedAt: row.ratedAt,
    words: row.words === undefined || row.words === '' ? null : row.words,
    wantsCall: row.wantsCall === true,
    wantsVisit: row.wantsVisit === true,
    sorry: isSorry(resolveReviewPage(business.reviewPage), row.rating),
    googleAt: row.googleAt ?? null,
    sortedAt: row.sortedAt ?? null,
    canSort,
  }
}

/**
 * Marks a rating followed up ("Mark sorted" on the job sheet), or not.
 * Whoever may change the job.
 */
export const markSorted = mutation({
  args: {
    businessId: v.id('businesses'),
    jobId: v.id('jobs'),
    sorted: v.boolean(),
  },
  handler: async (ctx, { businessId, jobId, sorted }) => {
    const { env, job } = await requireEditableJob(ctx, businessId, jobId)
    const row = await linkOf(ctx, job._id)
    if (row?.rating === undefined) throw new ConvexError('NOT_RATED')
    if (sorted === (row.sortedAt !== undefined)) return
    await ctx.db.patch('reviewLinks', row._id, {
      sortedAt: sorted ? Date.now() : undefined,
      sortedBy: sorted ? env.actor.real._id : undefined,
    })
  },
})

/**
 * A review text was opened from this job: a line in its History ("Opened a
 * review text to Jan Morris"), and the client marked asked, so the next
 * technician on any of their jobs sees it. Whether it was sent, only the
 * phone knows, so the line says what is known.
 *
 * Asks what `forJob` offered on: the job is done and theirs to change, the
 * business has a link, and the client hasn't asked for no more.
 */
export const recordAsk = mutation({
  args: {
    businessId: v.id('businesses'),
    jobId: v.id('jobs'),
    /** The short link's code, where the text carried it. */
    code: v.optional(v.string()),
  },
  handler: async (ctx, { businessId, jobId, code }) => {
    const { env, job } = await requireEditableJob(ctx, businessId, jobId)
    if (!DONE.has(job.status)) throw new ConvexError('JOB_NOT_DONE')
    const business = await ctx.db.get(businessId)
    if (!business?.reviewLink) throw new ConvexError('REVIEWS_NOT_SET_UP')
    const place = await placeOf(ctx, job)
    if (!place) throw new ConvexError('NOT_FOUND')
    const { client, property } = place
    if (client.reviewTextsOffAt !== undefined) {
      throw new ConvexError('REVIEW_TEXTS_OFF')
    }

    const now = Date.now()
    // This job's last line: the same ask again is not a new one. Another of
    // the client's jobs asked a moment ago still gets its own line.
    const last = await ctx.db
      .query('jobActivity')
      .withIndex('by_jobId_and_at', (q) => q.eq('jobId', job._id))
      .order('desc')
      .first()
    const to = await recipientOf(ctx, client, property)
    if (last?.action === 'review.ask' && now - last.at < SAME_ASK_MS) {
      await markLinkAsked(ctx, job._id, code, last.at, to.name)
      return { askedAt: last.at }
    }
    await markLinkAsked(ctx, job._id, code, now, to.name)
    // xero: exempt — when they were asked for a review is never sent to Xero
    await ctx.db.patch('clients', client._id, { reviewAskedAt: now })
    await recordJobActivity(
      ctx,
      writeAttribution(env.actor),
      job,
      'review.ask',
      {
        reviewTo: to.name,
        at: now,
      },
    )
    return { askedAt: now }
  },
})

/** The job's short link went out in a text, where it is the one the text
 * carried: a code from before the link was remade is not this one. */
async function markLinkAsked(
  ctx: MutationCtx,
  jobId: Id<'jobs'>,
  code: string | undefined,
  at: number,
  to: string,
) {
  if (code === undefined) return
  const row = await linkOf(ctx, jobId)
  if (row?.code !== code) return
  if (row.askedAt === at && row.askedTo === to) return
  await ctx.db.patch('reviewLinks', row._id, { askedAt: at, askedTo: to })
}

// ──────────────────────────────────────────────────── the short link

/**
 * Makes the job's short link, or gives the one it has, so the code is known
 * before the text is written: the sheet asks as its Google review section
 * opens (`forJob`'s `needsLink`), and the hold that opens Messages can't
 * wait for a reply. Null where texts carry the Google link: the deployment
 * has no app address, or the link isn't Google's.
 */
export const prepareLink = mutation({
  args: { businessId: v.id('businesses'), jobId: v.id('jobs') },
  handler: async (ctx, { businessId, jobId }) => {
    const { job } = await requireEditableJob(ctx, businessId, jobId)
    if (!DONE.has(job.status)) return null
    const business = await ctx.db.get(businessId)
    if (siteUrl() === '' || !standsInFor(business?.reviewLink)) return null
    const existing = await linkOf(ctx, job._id)
    if (existing) return existing.code
    let code = newReviewLinkCode()
    while (
      await ctx.db
        .query('reviewLinks')
        .withIndex('by_code', (q) => q.eq('code', code))
        .first()
    ) {
      code = newReviewLinkCode()
    }
    await ctx.db.insert('reviewLinks', {
      businessId,
      jobId: job._id,
      code,
      opens: 0,
    })
    return code
  },
})

/**
 * A tap on a short link: counted unless it is a link preview, someone
 * signed in to PestM8 (`peek`), or the same tap again within a minute; and
 * what it answers with. Where the business asks how we went first, the
 * "How did we go?" page (lib/reviewPage.ts) for this client and job;
 * otherwise its Google link as it is now, to go straight on to. Null where
 * the code is no link's, or the business has since turned review texts off.
 */
export const openLink = internalMutation({
  args: {
    code: v.string(),
    userAgent: v.optional(v.string()),
    peek: v.boolean(),
    /** For the page's script, under its Content-Security-Policy. */
    nonce: v.string(),
  },
  handler: async (
    ctx,
    { code, userAgent, peek, nonce },
  ): Promise<{ to: string } | { page: string } | null> => {
    if (!REVIEW_LINK_CODE.test(code)) return null
    const row = await ctx.db
      .query('reviewLinks')
      .withIndex('by_code', (q) => q.eq('code', code))
      .unique()
    if (!row) return null
    const business = await ctx.db.get(row.businessId)
    const to = business?.reviewLink
    if (!business || !standsInFor(to)) return null
    const now = Date.now()
    const again =
      row.lastOpenedAt !== undefined && now - row.lastOpenedAt < SAME_OPEN_MS
    if (!peek && !again && !isLinkPreview(userAgent)) {
      await ctx.db.patch('reviewLinks', row._id, {
        opens: row.opens + 1,
        firstOpenedAt: row.firstOpenedAt ?? now,
        lastOpenedAt: now,
      })
    }
    const page = resolveReviewPage(business.reviewPage)
    if (!page.on) return { to }

    const job = unbinned(await ctx.db.get(row.jobId))
    const place = job ? await placeOf(ctx, job) : null
    const recipient = place
      ? await recipientOf(ctx, place.client, place.property)
      : null
    const technician = job
      ? await technicianName(ctx, job.assignedMembershipId)
      : ''
    const jobLine = job
      ? [
          job.jobType.trim(),
          shortDay(job.scheduledAt, business.timezone),
          technician,
        ]
          .filter((part) => part !== '')
          .join(' · ')
      : null
    const firstName =
      recipient === null
        ? ''
        : recipient.isPerson
          ? greetingName(recipient.name, true)
          : ''
    return {
      page: renderReviewPage(page, {
        businessName: businessName(business),
        logo: await logoUrls(ctx, business),
        firstName,
        technician,
        jobLine,
        googleLink: to,
        live: true,
        peek,
        nonce,
      }),
    }
  },
})

/**
 * What the "How did we go?" page sends (`feedbackRoute`): the client's
 * stars as soon as they tap one, then their words, whether they want a
 * call or a return visit, a tap on Review us on Google, and Send. Each
 * answer replaces the last; the first tap on Google and the finish are
 * kept. Nothing is saved for someone signed in to PestM8 or a link
 * preview. A rating the business wants emailed queues its email once,
 * waiting a few minutes for the client's words unless they press Send.
 */
export const rate = internalMutation({
  args: {
    code: v.string(),
    rating: v.number(),
    words: v.optional(v.string()),
    call: v.optional(v.boolean()),
    back: v.optional(v.boolean()),
    google: v.optional(v.boolean()),
    done: v.optional(v.boolean()),
    peek: v.boolean(),
    userAgent: v.optional(v.string()),
  },
  handler: async (ctx, args): Promise<boolean> => {
    if (!REVIEW_LINK_CODE.test(args.code)) return false
    const row = await ctx.db
      .query('reviewLinks')
      .withIndex('by_code', (q) => q.eq('code', args.code))
      .unique()
    if (!row) return false
    const business = await ctx.db.get(row.businessId)
    if (!business || !standsInFor(business.reviewLink)) return false
    const feedback = parseFeedback({
      rating: args.rating,
      words: args.words,
      call: args.call,
      back: args.back,
      google: args.google,
      done: args.done,
    })
    if (feedback === null) return false
    if (args.peek || isLinkPreview(args.userAgent)) return true

    const now = Date.now()
    const page = resolveReviewPage(business.reviewPage)
    // An empty box never wipes words already sent: coming back days later
    // to tap Google, the client's complaint stays on the job.
    const words =
      feedback.words === undefined || feedback.words === ''
        ? undefined
        : feedback.words
    const said = {
      rating: feedback.rating,
      words: words ?? row.words,
      wantsCall: feedback.call ?? row.wantsCall,
      wantsVisit: feedback.back ?? row.wantsVisit,
    }
    // Anything new to follow up on a sorry rating: not sorted any more.
    const unsorted =
      row.sortedAt !== undefined &&
      isSorry(page, feedback.rating) &&
      (row.rating !== feedback.rating ||
        (words !== undefined && words !== row.words) ||
        (feedback.call === true && row.wantsCall !== true) ||
        (feedback.back === true && row.wantsVisit !== true))
    await ctx.db.patch('reviewLinks', row._id, {
      rating: feedback.rating,
      ratedAt: now,
      ...(words !== undefined ? { words } : {}),
      ...(feedback.call !== undefined ? { wantsCall: feedback.call } : {}),
      ...(feedback.back !== undefined ? { wantsVisit: feedback.back } : {}),
      ...(feedback.google === true && row.googleAt === undefined
        ? { googleAt: now }
        : {}),
      ...(feedback.done === true && row.finishedAt === undefined
        ? { finishedAt: now }
        : {}),
      ...(unsorted ? { sortedAt: undefined, sortedBy: undefined } : {}),
    })

    // An email, or an update to one, when there's something new to tell
    // and a way to send it (none on dev or e2e, so nothing piles up there).
    if (
      !emailsAbout(page, feedback.rating) ||
      accountEmailFrom() === null ||
      alertKey(said) === row.alertedKey ||
      (row.alertCount ?? 0) >= MAX_ALERTS
    ) {
      return true
    }
    const finished = feedback.done === true || feedback.google === true
    if (row.alertQueuedAt === undefined) {
      await ctx.db.patch('reviewLinks', row._id, { alertQueuedAt: now })
      await ctx.scheduler.runAfter(
        finished ? 0 : ALERT_WAIT_MS,
        internal.reviews.sendAlert,
        { linkId: row._id },
      )
    } else if (finished) {
      // Queued to wait for their words, which are here now. The one still
      // waiting finds nothing new and stops.
      await ctx.scheduler.runAfter(0, internal.reviews.sendAlert, {
        linkId: row._id,
      })
    }
    return true
  },
})

/** A page for a person in a browser, where a code is no link's. */
const NO_LINK_PAGE = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>Link not found</title><body style="font: 17px/1.5 -apple-system, system-ui, sans-serif; margin: 3rem 1.5rem; color: #1c1c1e"><p>This review link no longer works.</p></body></html>`

/** A fresh value for the page's script's nonce. */
function newNonce(): string {
  let text = ''
  for (const byte of crypto.getRandomValues(new Uint8Array(18))) {
    text += String.fromCharCode(byte)
  }
  return btoa(text)
}

/**
 * `GET /r/<code>` (http.ts), which the app's own `/r/<code>` passes on to
 * (src/routes/r.$code.ts): the "How did we go?" page, or straight on to
 * the Google link, counted. A HEAD request only looks, and isn't counted.
 * Nothing about who tapped is kept but when.
 */
export const openLinkRoute = httpAction(async (ctx, request) => {
  const code = new URL(request.url).pathname.replace(/^\/r\//, '')
  const nonce = newNonce()
  const answer = await ctx.runMutation(internal.reviews.openLink, {
    code,
    userAgent: request.headers.get('user-agent') ?? undefined,
    peek:
      request.method === 'HEAD' ||
      request.headers.get(REVIEW_LINK_PEEK_HEADER) === '1',
    nonce,
  })
  if (answer === null) {
    return new Response(NO_LINK_PAGE, {
      status: 404,
      headers: {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store',
      },
    })
  }
  if ('page' in answer) {
    return new Response(answer.page, {
      status: 200,
      headers: {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store',
        'referrer-policy': 'no-referrer',
        'x-robots-tag': 'noindex, nofollow',
        'x-content-type-options': 'nosniff',
        'content-security-policy': [
          "default-src 'none'",
          'img-src https: data:',
          "style-src 'unsafe-inline'",
          `script-src 'nonce-${nonce}'`,
          "connect-src 'self'",
          "base-uri 'none'",
          "form-action 'none'",
          "frame-ancestors 'none'",
        ].join('; '),
      },
    })
  }
  return new Response(null, {
    status: 302,
    headers: {
      location: answer.to,
      'cache-control': 'no-store',
      // The code goes no further than here.
      'referrer-policy': 'no-referrer',
    },
  })
})

/**
 * `POST /r/<code>` (http.ts), from the "How did we go?" page through the
 * app's `/r/<code>`: the client's rating, as JSON (`rate`). Answers 204,
 * or 400 for anything that isn't one.
 */
export const feedbackRoute = httpAction(async (ctx, request) => {
  const code = new URL(request.url).pathname.replace(/^\/r\//, '')
  const text = await request.text()
  let body: unknown = null
  if (text.length <= MAX_FEEDBACK_BODY) {
    try {
      body = JSON.parse(text)
    } catch {
      body = null
    }
  }
  const feedback = parseFeedback(body)
  const saved =
    feedback !== null &&
    (await ctx.runMutation(internal.reviews.rate, {
      code,
      ...feedback,
      peek: request.headers.get(REVIEW_LINK_PEEK_HEADER) === '1',
      userAgent: request.headers.get('user-agent') ?? undefined,
    }))
  return new Response(null, {
    status: saved ? 204 : 400,
    headers: { 'cache-control': 'no-store' },
  })
})

// ───────────────────────────────────────────── the email about a rating

/**
 * Claims a rating's email for sending: the facts it says, once. Null where
 * it was sent already, or the rating no longer wants one.
 */
export const claimAlert = internalMutation({
  args: { linkId: v.id('reviewLinks') },
  handler: async (ctx, { linkId }) => {
    const row = await ctx.db.get(linkId)
    if (!row || row.rating === undefined) return null
    const business = await ctx.db.get(row.businessId)
    const job = unbinned(await ctx.db.get(row.jobId))
    const page = business ? resolveReviewPage(business.reviewPage) : null
    const key = alertKey(row)
    const count = row.alertCount ?? 0
    if (
      !business ||
      !job ||
      page === null ||
      !emailsAbout(page, row.rating) ||
      key === row.alertedKey ||
      count >= MAX_ALERTS
    ) {
      // Nothing to tell (changed to a rating the business isn't emailed
      // about, or already told): free to queue again when there is.
      if (row.alertQueuedAt !== undefined) {
        await ctx.db.patch('reviewLinks', linkId, { alertQueuedAt: undefined })
      }
      return null
    }
    const now = Date.now()
    const to = businessCopyAddress(business)
    if (to === null) {
      await ctx.db.patch('reviewLinks', linkId, {
        alertQueuedAt: undefined,
        alertedKey: key,
        alertError: 'The business has no email address',
      })
      return null
    }
    // Claimed: a second send queued for the same words finds them told.
    await ctx.db.patch('reviewLinks', linkId, {
      alertQueuedAt: undefined,
      alertedKey: key,
      alertSentAt: now,
      alertCount: count + 1,
      alertError: undefined,
    })
    const place = await placeOf(ctx, job)
    const recipient = place
      ? await recipientOf(ctx, place.client, place.property)
      : null
    const site = siteUrl()
    return {
      to,
      /** Which email about this link: one Idempotency-Key each. */
      n: count + 1,
      facts: {
        update: count > 0,
        businessName: businessName(business),
        clientName: recipient?.name ?? row.askedTo ?? 'A client',
        phone: recipient?.phone ?? '',
        rating: row.rating,
        sorry: isSorry(page, row.rating),
        words: row.words ?? '',
        wantsCall: row.wantsCall === true,
        wantsVisit: row.wantsVisit === true,
        jobLine: [
          job.jobNumber === undefined ? '' : `Job #${job.jobNumber}`,
          job.jobType.trim(),
          emailWhen(job.scheduledAt, business.timezone),
        ]
          .filter((part) => part !== '')
          .join(' · '),
        when: emailWhen(row.ratedAt ?? now, business.timezone),
        url: `${site}/${business.slug}/schedule?jobId=${job._id}`,
      },
      markUrl: site === '' ? undefined : `${site}${APP_MARK_PATH}`,
    }
  },
})

export const settleAlert = internalMutation({
  args: { linkId: v.id('reviewLinks'), error: v.optional(v.string()) },
  handler: async (ctx, { linkId, error }) => {
    const row = await ctx.db.get(linkId)
    if (!row) return
    await ctx.db.patch('reviewLinks', linkId, {
      alertError: error === undefined ? undefined : error.slice(0, 500),
    })
  },
})

/** Emails the business about a rating, from `noreply@`, once. */
/** An email about a rating, as built, so a retry sends the same one. */
const alertMessage = v.object({
  to: v.string(),
  subject: v.string(),
  html: v.string(),
  text: v.string(),
  key: v.string(),
})

/**
 * Sends a rating's email (`rate` queues it): claims it, so it goes once
 * however many are queued, then hands it to Resend. One Resend couldn't
 * take for now is tried again (`retryAlert`).
 */
export const sendAlert = internalAction({
  args: { linkId: v.id('reviewLinks') },
  handler: async (ctx, { linkId }) => {
    if (accountEmailFrom() === null) {
      console.warn('Review rating email skipped: account email is not set up')
      return
    }
    const alert = await ctx.runMutation(internal.reviews.claimAlert, {
      linkId,
    })
    if (alert === null) return
    const email = reviewAlertEmail(alert.facts, alert.markUrl)
    await deliverAlert(
      ctx,
      linkId,
      {
        to: alert.to,
        subject: email.subject,
        html: email.html,
        text: email.text,
        // One email per claim, however many times it is retried.
        key: `review-alert-${linkId}-${alert.n}`,
      },
      0,
    )
  },
})

/** A rating's email again, after Resend couldn't take it. */
export const retryAlert = internalAction({
  args: {
    linkId: v.id('reviewLinks'),
    message: alertMessage,
    attempt: v.number(),
  },
  handler: async (ctx, { linkId, message, attempt }) => {
    await deliverAlert(ctx, linkId, message, attempt)
  },
})

async function deliverAlert(
  ctx: ActionCtx,
  linkId: Id<'reviewLinks'>,
  message: Infer<typeof alertMessage>,
  attempt: number,
): Promise<void> {
  const from = accountEmailFrom()
  const apiKey = process.env.RESEND_API_KEY
  if (!from || !apiKey) return
  let error: string | null = null
  let retry = false
  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': message.key,
      },
      body: JSON.stringify({
        from: `PestM8 <${from}>`,
        to: [message.to],
        subject: message.subject,
        html: message.html,
        text: message.text,
      }),
    })
    if (!response.ok) {
      error = `${response.status}: ${(await response.text()).slice(0, 400)}`
      retry = response.status === 429 || response.status >= 500
    }
  } catch (thrown) {
    error = thrown instanceof Error ? thrown.message : String(thrown)
    retry = true
  }
  const wait = retry ? ALERT_RETRY_MS[attempt] : undefined
  if (error !== null && wait !== undefined) {
    await ctx.scheduler.runAfter(wait, internal.reviews.retryAlert, {
      linkId,
      message,
      attempt: attempt + 1,
    })
  }
  await ctx.runMutation(internal.reviews.settleAlert, {
    linkId,
    ...(error === null
      ? {}
      : { error: wait === undefined ? error : `${error} (trying again)` }),
  })
}

/**
 * Settings → Reviews: the latest asks whose text carried a short link, who
 * each went to, and how often it was tapped, for the owner to read beside
 * the business's Google reviews. A job since deleted drops out.
 */
export const recentAsks = query({
  args: { businessId: v.id('businesses') },
  handler: async (ctx, { businessId }) => {
    const env = await requireActor(ctx, businessId)
    requireCapability(env, 'business.manage')
    const business = await ctx.db.get(businessId)
    const page = resolveReviewPage(business?.reviewPage)
    const rows = await ctx.db
      .query('reviewLinks')
      .withIndex('by_businessId_and_askedAt', (q) =>
        q.eq('businessId', businessId).gte('askedAt', 0),
      )
      .order('desc')
      .take(RECENT_ASKS)
    const asks = []
    for (const row of rows) {
      const job = unbinned(await ctx.db.get(row.jobId))
      if (!job || row.askedAt === undefined) continue
      asks.push({
        jobId: row.jobId,
        to: row.askedTo ?? '',
        askedAt: row.askedAt,
        opens: row.opens,
        lastOpenedAt: row.lastOpenedAt ?? null,
        rating: row.rating ?? null,
        sorry: row.rating !== undefined && isSorry(page, row.rating),
        sorted: row.sortedAt !== undefined,
        googleAt: row.googleAt ?? null,
      })
    }
    return { asks, asksFirst: page.on }
  },
})

/**
 * Stops review texts to a client, or starts them again. Stopping is open to
 * anyone who can see the client, since a STOP comes back to whoever sent
 * the text; starting again is for whoever manages clients, as it undoes
 * what the client asked for.
 */
export const setReviewTexts = mutation({
  args: {
    businessId: v.id('businesses'),
    clientId: v.id('clients'),
    wanted: v.boolean(),
  },
  handler: async (ctx, { businessId, clientId, wanted }) => {
    const env = await requireWriteActor(ctx, businessId)
    const client = unbinned(await ctx.db.get(clientId))
    if (!client || client.businessId !== businessId) {
      throw new ConvexError('NOT_FOUND')
    }
    if (!inClientScope(await visibleClientIds(ctx, env), clientId)) {
      throw new ConvexError('NOT_FOUND')
    }
    if (wanted) requireCapability(env, 'clients.manage')

    const off = client.reviewTextsOffAt !== undefined
    if (wanted !== off) return
    // xero: exempt — whether they take review texts is never sent to Xero
    await ctx.db.patch('clients', clientId, {
      reviewTextsOffAt: wanted ? undefined : Date.now(),
    })
    await recordOnBehalf(ctx, writeAttribution(env.actor), {
      businessId,
      action: 'clients.update',
      entityType: 'clients',
      entityId: clientId,
      meta: { fields: ['reviewTextsOffAt'], wanted },
    })
  },
})
