import { ConvexError, v } from 'convex/values'
import { mutation, query } from './_generated/server'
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
import { reviewWarnWithin } from './schema'
import {
  DEFAULT_REVIEW_MESSAGE,
  DEFAULT_REVIEW_WARN_WITHIN,
  canTakeText,
  checkReviewLink,
  checkReviewMessage,
  fillReviewMessage,
  greetingName,
  keptReviewMessage,
} from './lib/reviews'
import { contactToCall } from './lib/siteContact'
import type { Doc, Id } from './_generated/dataModel'
import type { QueryCtx } from './_generated/server'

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
 */

/** A job is done, and may be asked about, once it is one of these. */
const DONE = new Set<Doc<'jobs'>['status']>(['completed', 'invoiced', 'paid'])

/** One ask a minute on a job at most: a hold that also lands as a click, or
 * a second hold to reopen Messages, is the same ask. */
const SAME_ASK_MS = 60 * 1000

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
    return {
      link: business.reviewLink ?? '',
      message: business.reviewMessage ?? DEFAULT_REVIEW_MESSAGE,
      standard: business.reviewMessage === undefined,
      warnWithin: business.reviewWarnWithin ?? DEFAULT_REVIEW_WARN_WITHIN,
      // The preview's fill-ins, as a text sent by this person would have them.
      sample: {
        business: businessName(business),
        phone: business.phone?.trim() ?? '',
        technician: await technicianName(ctx, env.actor.real._id),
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
  },
  handler: async (ctx, { businessId, link, message, warnWithin }) => {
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

    const fields = [
      ...(nextLink !== business.reviewLink ? ['reviewLink'] : []),
      ...(nextMessage !== business.reviewMessage ? ['reviewMessage'] : []),
      ...(nextWarn !== business.reviewWarnWithin ? ['reviewWarnWithin'] : []),
    ]
    if (fields.length === 0) return
    await ctx.db.patch('businesses', businessId, {
      reviewLink: nextLink,
      reviewMessage: nextMessage,
      reviewWarnWithin: nextWarn,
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
    if (client.reviewTextsOffAt !== undefined) {
      return {
        kind: 'textsOff' as const,
        clientId: client._id,
        clientName: client.name,
        offAt: client.reviewTextsOffAt,
        askedAt,
        canAllow: env.caps['clients.manage'],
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
      }
    }
    const body = fillReviewMessage(
      business.reviewMessage ?? DEFAULT_REVIEW_MESSAGE,
      {
        'first name': greetingName(to.name, to.isPerson),
        business: businessName(business),
        technician: await technicianName(ctx, env.actor.real._id),
        phone: business.phone ?? '',
        link,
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
    }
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
  args: { businessId: v.id('businesses'), jobId: v.id('jobs') },
  handler: async (ctx, { businessId, jobId }) => {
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
    if (last?.action === 'review.ask' && now - last.at < SAME_ASK_MS) {
      return { askedAt: last.at }
    }
    const to = await recipientOf(ctx, client, property)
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
