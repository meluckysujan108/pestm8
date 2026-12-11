import { ConvexError, v } from 'convex/values'
import { internal } from './_generated/api'
import {
  action,
  internalAction,
  internalMutation,
  internalQuery,
  mutation,
  query,
} from './_generated/server'
import { requireOwner } from './lib/access'
import { forSelf, recordAudit } from './lib/audit'
import { queuePhoneContactsAdded } from './accountEmails'
import { contactCard, ctagOf } from './lib/contactCard'
import { dayKeyOf } from './lib/dates'
import { hashInviteToken, newInviteToken } from './lib/inviteTokens'
import { appUrl, phoneContactsFeedUrl } from './lib/phoneContactsConfig'
import type { Doc, Id } from './_generated/dataModel'
import type { MutationCtx, QueryCtx } from './_generated/server'
import type { Card, CardClient } from './lib/contactCard'

/**
 * Phone contacts: a business's clients as a contacts account of their own on
 * the owner's iPhone, iPad or Mac, kept up to date by the device itself
 * (docs/phone-contacts.md). One way, PestM8 to phone.
 *
 * - `createSetupLink` makes a link. Opened in Safari on the device, it
 *   downloads a profile whose install adds the account (one tap).
 * - The device then signs in at every check, through the relay
 *   (relay/contacts) to `/carddav/*` (convex/phoneContactsHttp.ts). That asks
 *   `signIn` who it is, `book` what is in its book, and `cards` for the cards
 *   it doesn't have yet.
 * - `list` and `remove` are the owner's view of their devices. Removing one
 *   signs it out at its next check, and the phone then drops the contacts
 *   with the account once someone deletes it.
 *
 * Owner only, for now. A member's phone would need the feed narrowed to the
 * clients they may see (lib/clientScope.ts), and their removal from the team
 * to sign it out, which `signIn` already does for an owner who stops being one.
 */

/** How long a set-up link may be downloaded. */
const SETUP_WINDOW_MS = 30 * 60 * 1000
/** How long a profile downloaded from it may wait to be installed, from when
 * the link was made. Past it, nothing on the row signs in, and it goes. */
const INSTALL_WINDOW_MS = 24 * 60 * 60 * 1000
/** Downloads of one link: a second tap is normal, a tenth is not. Link
 * previews and HEAD don't count (convex/phoneContactsHttp.ts). */
const MAX_DOWNLOADS = 5
/** Phones one person may have at once. */
const MAX_DEVICES = 10
/** How often a check is written down: a phone checks every few minutes. */
const SEEN_EVERY_MS = 10 * 60 * 1000

/**
 * Rows past which a book is cut, together well inside a query's 32,000 reads
 * (rows in the Recycle bin are read and skipped, so they count too). Far past
 * any business today: the largest has about 1,450 clients, 1,500 sites and 130
 * contact people. A cut book keeps its newest clients, so it is noted in the
 * log.
 */
const CLIENT_LIMIT = 6000
const SITE_LIMIT = 9000
const PEOPLE_LIMIT = 9000
/** Cards a multiget reads one by one; past it, the whole book is built once
 * and the cards picked from it (a phone's first sync asks for every card). */
const ONE_BY_ONE = 100

// ------------------------------------------------------------ the owner's

/**
 * A new set-up link for the caller's own device. Returned once: only its hash
 * is kept, so a lost link is made again.
 */
export const createSetupLink = action({
  args: { businessId: v.id('businesses') },
  returns: v.object({
    url: v.string(),
    expiresAt: v.number(),
    /** The phone's row in `list`: the screen shows the link while that row
     * still waits for a phone, and no longer. */
    deviceId: v.id('phoneContactDevices'),
  }),
  handler: async (ctx, { businessId }) => {
    const feedUrl = phoneContactsFeedUrl()
    if (!feedUrl) throw new ConvexError('PHONE_CONTACTS_NOT_CONFIGURED')
    const token = newInviteToken()
    const started: {
      expiresAt: number
      deviceId: Id<'phoneContactDevices'>
    } = await ctx.runMutation(internal.phoneContacts.startSetup, {
      businessId,
      handle: newHandle(),
      setupTokenHash: await hashInviteToken(token),
    })
    return {
      url: `${feedUrl}/profile/${token}`,
      expiresAt: started.expiresAt,
      deviceId: started.deviceId,
    }
  },
})

/**
 * The same, from the command line, for the business's owner. For testing a
 * deployment before Settings has a button:
 * `npx convex run phoneContacts:setupLinkForOwner '{"businessId": "…"}'`.
 */
export const setupLinkForOwner = internalAction({
  args: { businessId: v.id('businesses') },
  returns: v.object({ url: v.string(), expiresAt: v.number() }),
  handler: async (ctx, { businessId }) => {
    const feedUrl = phoneContactsFeedUrl()
    if (!feedUrl) throw new ConvexError('PHONE_CONTACTS_NOT_CONFIGURED')
    const token = newInviteToken()
    const started: { expiresAt: number } = await ctx.runMutation(
      internal.phoneContacts.startSetup,
      {
        businessId,
        handle: newHandle(),
        setupTokenHash: await hashInviteToken(token),
        forOwner: true,
      },
    )
    return { url: `${feedUrl}/profile/${token}`, expiresAt: started.expiresAt }
  },
})

export const startSetup = internalMutation({
  args: {
    businessId: v.id('businesses'),
    handle: v.string(),
    setupTokenHash: v.string(),
    /** From the command line: for the business's owner, not the caller. */
    forOwner: v.optional(v.literal(true)),
  },
  returns: v.object({
    expiresAt: v.number(),
    deviceId: v.id('phoneContactDevices'),
  }),
  handler: async (ctx, args) => {
    const owner = args.forOwner
      ? await ownerOf(ctx, args.businessId)
      : await requireOwner(ctx, args.businessId)
    const now = Date.now()

    const mine = await devicesOf(ctx, args.businessId, owner._id)
    // A link nobody installed from goes once its window has closed and
    // another is made, so the list never fills with them.
    let kept = 0
    for (const d of mine) {
      if (stateOf(d, now) === 'expired') await ctx.db.delete(d._id)
      else kept += 1
    }
    if (kept >= MAX_DEVICES) throw new ConvexError('TOO_MANY_PHONES')
    if (await byHandle(ctx, args.handle)) throw new ConvexError('TRY_AGAIN')

    const expiresAt = now + SETUP_WINDOW_MS
    const deviceId = await ctx.db.insert('phoneContactDevices', {
      businessId: args.businessId,
      membershipId: owner._id,
      handle: args.handle,
      setupTokenHash: args.setupTokenHash,
      setupExpiresAt: expiresAt,
      createdAt: now,
    })
    await ctx.scheduler.runAfter(
      SETUP_WINDOW_MS,
      internal.phoneContacts.closeSetup,
      { deviceId },
    )
    await ctx.scheduler.runAfter(
      INSTALL_WINDOW_MS,
      internal.phoneContacts.forgetSetup,
      { deviceId },
    )
    await recordAudit(ctx, forSelf(owner._id), {
      businessId: args.businessId,
      action: 'phone_contacts.link_made',
      entityType: 'phoneContactDevice',
      entityId: deviceId,
    })
    return { expiresAt, deviceId }
  },
})

/** The link stops downloading when its window closes. A profile downloaded
 * in time still signs in once installed, within the install window. */
export const closeSetup = internalMutation({
  args: { deviceId: v.id('phoneContactDevices') },
  returns: v.null(),
  handler: async (ctx, { deviceId }) => {
    const device = await ctx.db.get(deviceId)
    if (device?.setupTokenHash !== undefined) {
      await ctx.db.patch(deviceId, { setupTokenHash: undefined })
    }
    return null
  },
})

/** A device never installed is forgotten when its install window closes:
 * the passwords its downloads handed out stop working with it. */
export const forgetSetup = internalMutation({
  args: { deviceId: v.id('phoneContactDevices') },
  returns: v.null(),
  handler: async (ctx, { deviceId }) => {
    const device = await ctx.db.get(deviceId)
    if (device && device.installedAt === undefined) {
      await ctx.db.delete(deviceId)
    }
    return null
  },
})

/**
 * Every phone of a person who just reset their password, in every business:
 * a reset is what someone does when their password may be out in the world,
 * and a phone added with it would otherwise keep the client book (auth.ts
 * `onPasswordReset`, beside the sessions the reset ends).
 */
export const signOutPhones = internalMutation({
  args: { userId: v.string() },
  returns: v.null(),
  handler: async (ctx, { userId }) => {
    const memberships = await ctx.db
      .query('memberships')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .take(100)
    for (const m of memberships) {
      for (const d of await devicesOf(ctx, m.businessId, m._id)) {
        await ctx.db.delete(d._id)
        await recordAudit(ctx, forSelf(m._id), {
          businessId: m.businessId,
          action: 'phone_contacts.removed',
          entityType: 'phoneContactDevice',
          entityId: d._id,
          meta: {
            installed: d.installedAt !== undefined,
            reason: 'password_reset',
          },
        })
      }
    }
    return null
  },
})

const phoneRow = v.object({
  _id: v.id('phoneContactDevices'),
  /** "iPhone or iPad, iOS 27.2", once it has signed in. */
  device: v.optional(v.string()),
  createdAt: v.number(),
  installedAt: v.optional(v.number()),
  lastSeenAt: v.optional(v.number()),
  /** Until when its link may be downloaded; absent once closed. */
  linkOpenUntil: v.optional(v.number()),
  /** Until when a profile already downloaded from it may be installed;
   * absent before a download, and once installed. */
  installBy: v.optional(v.number()),
})

/**
 * The caller's own phones, newest first, and whether the deployment can make
 * a link at all. Says when each link closes rather than whether it has:
 * the screen keeps its own clock (src/components/phoneContacts), so the
 * answer stays cached instead of changing with the time.
 */
export const list = query({
  args: { businessId: v.id('businesses') },
  returns: v.object({ configured: v.boolean(), phones: v.array(phoneRow) }),
  handler: async (ctx, { businessId }) => {
    const owner = await requireOwner(ctx, businessId)
    const phones = (await devicesOf(ctx, businessId, owner._id))
      .sort((a, b) => b.createdAt - a.createdAt)
      .map((d) => {
        const installed = d.installedAt !== undefined
        return {
          _id: d._id,
          device: d.userAgent ? deviceLabel(d.userAgent) : undefined,
          createdAt: d.createdAt,
          installedAt: d.installedAt,
          lastSeenAt: d.lastSeenAt,
          linkOpenUntil:
            !installed && linkOpen(d) ? d.setupExpiresAt : undefined,
          installBy:
            !installed && (d.setupSecretHashes ?? []).length > 0
              ? d.createdAt + INSTALL_WINDOW_MS
              : undefined,
        }
      })
    return { configured: phoneContactsFeedUrl() !== null, phones }
  },
})

export const remove = mutation({
  args: {
    businessId: v.id('businesses'),
    deviceId: v.id('phoneContactDevices'),
  },
  returns: v.null(),
  handler: async (ctx, { businessId, deviceId }) => {
    const owner = await requireOwner(ctx, businessId)
    const device = await ctx.db.get(deviceId)
    // Already gone is done: a second tap, or another tab, got there first.
    if (!device) return null
    if (device.businessId !== businessId || device.membershipId !== owner._id) {
      throw new ConvexError('NO_ACCESS')
    }
    await ctx.db.delete(deviceId)
    await recordAudit(ctx, forSelf(owner._id), {
      businessId,
      action: 'phone_contacts.removed',
      entityType: 'phoneContactDevice',
      entityId: deviceId,
      meta: { installed: device.installedAt !== undefined },
    })
    return null
  },
})

// ------------------------------------------------- the device's, via HTTP

/**
 * A download of a set-up link: the device's name and the business's, once the
 * new password's hash is waiting on the row. Null for a link that is unknown,
 * closed, used, or downloaded too often, or whose owner no longer owns the
 * business.
 */
export const handOutProfile = internalMutation({
  args: { setupTokenHash: v.string(), secretHash: v.string() },
  returns: v.union(
    v.null(),
    v.object({ handle: v.string(), businessName: v.string() }),
  ),
  handler: async (ctx, { setupTokenHash, secretHash }) => {
    const device = await ctx.db
      .query('phoneContactDevices')
      .withIndex('by_setupTokenHash', (q) =>
        q.eq('setupTokenHash', setupTokenHash),
      )
      .unique()
    if (!device || stateOf(device, Date.now()) !== 'waiting') return null
    const pending = device.setupSecretHashes ?? []
    if (pending.length >= MAX_DOWNLOADS) return null
    const membership = await ctx.db.get(device.membershipId)
    if (!isOwner(membership, device.businessId)) return null
    const business = await ctx.db.get(device.businessId)
    if (!business) return null
    await ctx.db.patch(device._id, {
      setupSecretHashes: [...pending, secretHash],
    })
    return { handle: device.handle, businessName: business.name }
  },
})

/** Whether a set-up link would hand out a profile now, without handing one
 * out: for HEAD, which a link checker may send any number of times. */
export const setupOpen = internalQuery({
  args: { setupTokenHash: v.string() },
  returns: v.boolean(),
  handler: async (ctx, { setupTokenHash }) => {
    const device = await ctx.db
      .query('phoneContactDevices')
      .withIndex('by_setupTokenHash', (q) =>
        q.eq('setupTokenHash', setupTokenHash),
      )
      .unique()
    if (!device || stateOf(device, Date.now()) !== 'waiting') return false
    if ((device.setupSecretHashes ?? []).length >= MAX_DOWNLOADS) return false
    return isOwner(await ctx.db.get(device.membershipId), device.businessId)
  },
})

const signedIn = v.object({
  handle: v.string(),
  businessId: v.id('businesses'),
  businessName: v.string(),
  slug: v.string(),
  state: v.string(),
  timezone: v.string(),
})

/**
 * A device's check, signed in: what its book is built from, or null for a
 * device that doesn't exist, a wrong password, or an owner who no longer owns
 * the business. The first sign-in with a profile from the set-up link keeps
 * that profile's password for good and closes the link.
 */
export const signIn = internalMutation({
  args: {
    handle: v.string(),
    secretHash: v.string(),
    userAgent: v.optional(v.string()),
  },
  returns: v.union(v.null(), signedIn),
  handler: async (ctx, args) => {
    const device = await byHandle(ctx, args.handle)
    if (!device) return null
    const now = Date.now()
    const known =
      device.secretHash !== undefined &&
      sameHash(device.secretHash, args.secretHash)
    // A profile from the link signs in only within the install window; the
    // first to do so is kept and the rest stop working.
    const first =
      !known &&
      device.installedAt === undefined &&
      now < device.createdAt + INSTALL_WINDOW_MS &&
      (device.setupSecretHashes ?? []).some((h) => sameHash(h, args.secretHash))
    if (!known && !first) return null

    const membership = await ctx.db.get(device.membershipId)
    if (!isOwner(membership, device.businessId)) return null
    const business = await ctx.db.get(device.businessId)
    if (!business) return null

    const userAgent = args.userAgent?.slice(0, 200)
    if (first) {
      await ctx.db.patch(device._id, {
        secretHash: args.secretHash,
        setupSecretHashes: undefined,
        setupTokenHash: undefined,
        installedAt: now,
        lastSeenAt: now,
        userAgent,
      })
      await recordAudit(ctx, forSelf(device.membershipId), {
        businessId: device.businessId,
        action: 'phone_contacts.installed',
        entityType: 'phoneContactDevice',
        entityId: device._id,
        meta: userAgent ? { device: deviceLabel(userAgent) } : undefined,
      })
      // Whoever's account did it hears of it at once, as with a Xero
      // connect: a phone added with a stolen password is the whole client
      // book gone somewhere, and a password reset signs it out.
      await queuePhoneContactsAdded(ctx, {
        business,
        membership,
        device: userAgent ? deviceLabel(userAgent) : 'Another device',
        at: now,
      })
    } else if (
      device.lastSeenAt === undefined ||
      now - device.lastSeenAt >= SEEN_EVERY_MS ||
      (userAgent !== undefined && userAgent !== device.userAgent)
    ) {
      await ctx.db.patch(device._id, { lastSeenAt: now, userAgent })
    }

    return {
      handle: device.handle,
      businessId: device.businessId,
      businessName: business.name,
      slug: business.slug,
      state: business.state,
      timezone: business.timezone,
    }
  },
})

const bookArgs = {
  businessId: v.id('businesses'),
  businessName: v.string(),
  slug: v.string(),
  state: v.string(),
  timezone: v.string(),
}

/**
 * The book's tag and every card's id and ETag: what a phone's routine check
 * reads. Takes the business's details as arguments instead of reading its
 * row: that row is written by every booking, and reading it would rebuild the
 * book after each one. As it is, the answer is cached until a client, site or
 * contact person changes, and it is small (ids and tags, not cards).
 *
 * In the book: every client still in the business (leads and inactive ones
 * too, since caller ID matters most for a new enquiry), but not one archived,
 * merged away or in the Recycle bin.
 */
export const book = internalQuery({
  args: bookArgs,
  returns: v.object({
    ctag: v.string(),
    entries: v.array(v.object({ id: v.string(), etag: v.string() })),
  }),
  handler: async (ctx, args) => {
    const cards = await wholeBook(ctx, args)
    return {
      ctag: ctagOf(cards),
      entries: cards.map(({ id, etag }) => ({ id, etag })),
    }
  },
})

/**
 * The cards with these ids, of those in the business's book; an id that
 * isn't a client of the business, or no longer in its book, is left out.
 * Each is built from the same rows as in `book`, so its ETag matches.
 */
export const cards = internalQuery({
  args: { ...bookArgs, ids: v.array(v.string()) },
  returns: v.array(
    v.object({ id: v.string(), etag: v.string(), vcard: v.string() }),
  ),
  handler: async (ctx, { ids, ...args }): Promise<Array<Card>> => {
    const wanted = new Set(ids)
    if (wanted.size > ONE_BY_ONE) {
      return (await wholeBook(ctx, args)).filter((c) => wanted.has(c.id))
    }
    const biz = cardBusiness(args)
    const out: Array<Card> = []
    for (const raw of wanted) {
      const id = ctx.db.normalizeId('clients', raw)
      const c = id === null ? null : await ctx.db.get(id)
      if (!c || c.businessId !== args.businessId || !inBook(c)) continue
      const [sites, people] = await Promise.all([
        ctx.db
          .query('properties')
          .withIndex('by_client', (q) => q.eq('clientId', c._id))
          .filter((q) => q.eq(q.field('deletedAt'), undefined))
          .take(SITE_LIMIT),
        ctx.db
          .query('clientContacts')
          .withIndex('by_client', (q) => q.eq('clientId', c._id))
          .filter((q) => q.eq(q.field('deletedAt'), undefined))
          .take(PEOPLE_LIMIT),
      ])
      out.push(contactCard(cardClient(c, sites, people, args.timezone), biz))
    }
    return out
  },
})

type BookArgs = {
  businessId: Id<'businesses'>
  businessName: string
  slug: string
  state: string
  timezone: string
}

/** Every card in the book, oldest client first. */
async function wholeBook(ctx: QueryCtx, args: BookArgs): Promise<Array<Card>> {
  const [clients, sites, people] = await Promise.all([
    ctx.db
      .query('clients')
      .withIndex('by_business', (q) => q.eq('businessId', args.businessId))
      .order('desc')
      .filter((q) => q.eq(q.field('deletedAt'), undefined))
      .take(CLIENT_LIMIT),
    ctx.db
      .query('properties')
      .withIndex('by_business', (q) => q.eq('businessId', args.businessId))
      .order('desc')
      .filter((q) => q.eq(q.field('deletedAt'), undefined))
      .take(SITE_LIMIT),
    ctx.db
      .query('clientContacts')
      .withIndex('by_business', (q) => q.eq('businessId', args.businessId))
      .order('desc')
      .filter((q) => q.eq(q.field('deletedAt'), undefined))
      .take(PEOPLE_LIMIT),
  ])
  if (
    clients.length === CLIENT_LIMIT ||
    sites.length === SITE_LIMIT ||
    people.length === PEOPLE_LIMIT
  ) {
    console.warn(
      `phoneContacts.book: book cut at the limit for ${args.businessId}`,
    )
  }

  const sitesOf = groupBy(sites, (s) => s.clientId)
  const peopleOf = groupBy(people, (p) => p.clientId)
  const biz = cardBusiness(args)
  return clients
    .filter(inBook)
    .reverse()
    .map((c) =>
      contactCard(
        cardClient(c, sitesOf.get(c._id), peopleOf.get(c._id), args.timezone),
        biz,
      ),
    )
}

/** Still in the business's book: not archived, merged away or binned. */
function inBook(c: Doc<'clients'>): boolean {
  return (
    c.deletedAt === undefined &&
    c.archivedAt === undefined &&
    c.mergedIntoClientId === undefined
  )
}

function cardBusiness(args: BookArgs) {
  const base = appUrl()
  return {
    name: args.businessName,
    state: args.state,
    clientLink: base
      ? (c: CardClient) =>
          `${base}/${encodeURIComponent(args.slug)}/clients?q=${encodeURIComponent(c.name)}`
      : undefined,
  }
}

// ---------------------------------------------------------------- helpers

function cardClient(
  c: Doc<'clients'>,
  sites: Array<Doc<'properties'>> = [],
  people: Array<Doc<'clientContacts'>> = [],
  timezone: string,
): CardClient {
  const business = c.kind === 'business'
  const office =
    business && c.addressLine?.trim()
      ? {
          addressLine: c.addressLine,
          suburb: c.suburb ?? '',
          state: c.state ?? '',
          postcode: c.postcode ?? '',
        }
      : undefined
  return {
    id: c._id,
    kind: c.kind,
    name: c.name,
    clientNumber: c.clientNumber,
    phone: c.phone,
    email: c.email,
    office,
    sites: [...sites]
      .sort((a, b) => a.createdAt - b.createdAt)
      .map((s) => ({
        addressLine: s.addressLine,
        suburb: s.suburb,
        state: s.state,
        postcode: s.postcode,
        // A person client's site contact is kept but never dialled
        // (lib/siteContact.ts), so it isn't on their card either.
        ...(business
          ? {
              siteContactName: s.siteContactName,
              siteContactPhone: s.siteContactPhone,
            }
          : {}),
      })),
    // Contact people are a business's; a client switched to a person keeps
    // theirs, unshown.
    people: business
      ? [...people]
          .sort(
            (a, b) =>
              Number(b.isPrimary === true) - Number(a.isPrimary === true) ||
              a.createdAt - b.createdAt,
          )
          .map((p) => ({
            name: p.name,
            role: p.role,
            phone: p.phone,
            email: p.email,
          }))
      : [],
    sinceDay: safeDayKey(c.createdAt, timezone),
  }
}

function safeDayKey(ts: number, timezone: string): string {
  try {
    return dayKeyOf(ts, timezone)
  } catch {
    // A zone the calendar doesn't know (businessZones keeps one as typed).
    return dayKeyOf(ts, 'Australia/Perth')
  }
}

function groupBy<T, TKey>(
  rows: Array<T>,
  key: (row: T) => TKey,
): Map<TKey, Array<T>> {
  const out = new Map<TKey, Array<T>>()
  for (const row of rows) {
    const k = key(row)
    const bucket = out.get(k)
    if (bucket) bucket.push(row)
    else out.set(k, [row])
  }
  return out
}

/**
 * - waiting: the link can still be downloaded.
 * - downloaded: the link has closed, but a profile from it can still be
 *   installed, until the install window closes.
 * - expired: neither; nothing on the row signs in.
 * - installed: a profile from it has signed in.
 */
type DeviceState = 'waiting' | 'downloaded' | 'expired' | 'installed'

/** Whether a row's link can still hand out a profile, the clock apart: not
 * closed by a sign-in or its window, and not downloaded five times. */
function linkOpen(d: Doc<'phoneContactDevices'>): boolean {
  return (
    d.setupTokenHash !== undefined &&
    (d.setupSecretHashes ?? []).length < MAX_DOWNLOADS
  )
}

function stateOf(d: Doc<'phoneContactDevices'>, now: number): DeviceState {
  if (d.installedAt !== undefined) return 'installed'
  if (linkOpen(d) && (d.setupExpiresAt ?? 0) > now) return 'waiting'
  return (d.setupSecretHashes ?? []).length > 0 &&
    now < d.createdAt + INSTALL_WINDOW_MS
    ? 'downloaded'
    : 'expired'
}

/** "iPhone or iPad, iOS 27.2" from "iOS/27.2 (24B115) dataaccessd/1.0". */
export function deviceLabel(userAgent: string): string {
  const ios = /^iOS\/([\d.]+)/.exec(userAgent)
  if (ios) return `iPhone or iPad, iOS ${ios[1]}`
  const mac = /^macOS\/([\d.]+)/.exec(userAgent)
  if (mac) return `Mac, macOS ${mac[1]}`
  return 'Another device'
}

function isOwner(
  membership: Doc<'memberships'> | null,
  businessId: Id<'businesses'>,
): membership is Doc<'memberships'> {
  return (
    membership !== null &&
    membership.businessId === businessId &&
    membership.status === 'active' &&
    membership.role === 'owner'
  )
}

async function ownerOf(
  ctx: MutationCtx,
  businessId: Id<'businesses'>,
): Promise<Doc<'memberships'>> {
  const members = await ctx.db
    .query('memberships')
    .withIndex('by_business', (q) => q.eq('businessId', businessId))
    .take(500)
  const owner = members.find((m) => isOwner(m, businessId))
  if (!owner) throw new ConvexError('NO_OWNER')
  return owner
}

function devicesOf(
  ctx: QueryCtx,
  businessId: Id<'businesses'>,
  membershipId: Id<'memberships'>,
): Promise<Array<Doc<'phoneContactDevices'>>> {
  return ctx.db
    .query('phoneContactDevices')
    .withIndex('by_business_and_membership', (q) =>
      q.eq('businessId', businessId).eq('membershipId', membershipId),
    )
    .take(MAX_DEVICES + 50)
}

function byHandle(
  ctx: QueryCtx,
  handle: string,
): Promise<Doc<'phoneContactDevices'> | null> {
  return ctx.db
    .query('phoneContactDevices')
    .withIndex('by_handle', (q) => q.eq('handle', handle))
    .unique()
}

/** Two hex hashes, compared in time that doesn't depend on where they differ. */
function sameHash(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

/** 12 random bytes, base64url: a device's name. Made in an action, where
 * randomness is real (lib/inviteTokens.ts says why). */
function newHandle(): string {
  const bytes = new Uint8Array(12)
  crypto.getRandomValues(bytes)
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}
