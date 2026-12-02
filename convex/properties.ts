import { ConvexError, v } from 'convex/values'
import { mutation, query } from './_generated/server'
import { requireMembership } from './lib/access'
import { normaliseAbn } from './lib/abn'
import { normaliseEmail } from './lib/email'
import { normalisePhone } from './lib/phone'
import type { Infer } from 'convex/values'
import { inScope, sharedJobIds } from './lib/jobPeople'
import { inClientScope, visibleClientIds } from './lib/clientScope'
import { redactJobs } from './lib/prices'
import { addressCheck, clientKind, clientStatus } from './schema'
import { assignClientNumber, normaliseTags } from './lib/clientRecord'
import type { Doc, Id } from './_generated/dataModel'
import type { MutationCtx, QueryCtx } from './_generated/server'
import { requireActor } from './lib/actor'
import { unbinned } from './lib/bin'
import { ensureClientInXero, markClientForXero } from './lib/xeroHooks'
import {
  checkClientRequestId,
  clientRequestIdArg,
  noteRepeat,
  propertyMadeBy,
} from './lib/clientRequest'
import { backstop, matchCheckArg, proposedOf } from './lib/findSame'
import { noteMatchHints } from './clientMatchHints'

/** Embeds the owning client alongside a property — the detail-view shape
 * (mirrors how `jobs.get` embeds `assignee`/`property` wholesale). */
export async function withClient<T extends Doc<'properties'>>(
  ctx: QueryCtx,
  property: T,
) {
  const client = await ctx.db.get(property.clientId)
  return { ...property, client }
}

/** A property's owning client's name only, for list rows that flatten to a
 * summary string rather than embedding a whole nested object (mirrors how
 * `jobs.ts`'s `decorate()` flattens `assignee` down to `assigneeColour`). */
export async function clientNameOf(
  ctx: QueryCtx,
  property: Doc<'properties'> | null | undefined,
): Promise<string> {
  if (!property) return ''
  const client = await ctx.db.get(property.clientId)
  return client?.name ?? ''
}

export const list = query({
  args: { businessId: v.id('businesses') },
  handler: async (ctx, { businessId }) => {
    const env = await requireActor(ctx, businessId)
    const visible = await visibleClientIds(ctx, env)

    const properties = await ctx.db
      .query('properties')
      .withIndex('by_business', (q) => q.eq('businessId', businessId))
      .filter((q) => q.eq(q.field('deletedAt'), undefined))
      .collect()
    // Wider than `clients.list`, and easy to miss: this embeds the whole
    // client document on every row, so leaving it unscoped would hand back
    // the same directory plus every service address.
    return Promise.all(
      properties
        .filter((p) => inClientScope(visible, p.clientId))
        .map((p) => withClient(ctx, p)),
    )
  },
})

/**
 * DELIBERATELY NOT SCOPED by the client directory toggle.
 *
 * This is how a technician finds an address when booking, and how
 * `resolvePropertyId` links a job to a site that already exists. Hiding an
 * address they cannot "see" does not stop them booking there — it stops them
 * FINDING it, so they type it again and the business acquires a second
 * property record for the same house, with its own job history and its own
 * reports. A duplicate site in a compliance record is worse than a
 * subcontractor reading a street address they were going to be sent to
 * anyway.
 *
 * The directory is about the client — who they are, their contacts, their
 * portfolio. This is about where the work is.
 */
export const search = query({
  args: { businessId: v.id('businesses'), q: v.string() },
  handler: async (ctx, { businessId, q }) => {
    await requireMembership(ctx, businessId)

    const properties =
      q.trim() === ''
        ? await ctx.db
            .query('properties')
            .withIndex('by_business', (idx) => idx.eq('businessId', businessId))
            .filter((idx) => idx.eq(idx.field('deletedAt'), undefined))
            .take(50)
        : await ctx.db
            .query('properties')
            .withSearchIndex('search', (s) =>
              s.search('addressLine', q).eq('businessId', businessId),
            )
            // Before the limit, so a site in the Recycle bin never costs a
            // live one its place in the results (lib/bin.ts).
            .filter((idx) => idx.eq(idx.field('deletedAt'), undefined))
            .take(50)
    return Promise.all(properties.map((p) => withClient(ctx, p)))
  },
})

export const get = query({
  args: { businessId: v.id('businesses'), propertyId: v.id('properties') },
  handler: async (ctx, { businessId, propertyId }) => {
    await requireMembership(ctx, businessId)

    const property = unbinned(await ctx.db.get(propertyId))
    // Checking the parent business prevents reading a property by id from
    // another tenant even with a valid membership somewhere.
    if (!property || property.businessId !== businessId) return null
    return withClient(ctx, property)
  },
})

/** Every property a given client owns — used by the client detail sheet's
 * Properties section and by `createForClient` callers that need the
 * up-to-date list after adding one. */
export const listByClient = query({
  args: { businessId: v.id('businesses'), clientId: v.id('clients') },
  handler: async (ctx, { businessId, clientId }) => {
    const env = await requireActor(ctx, businessId)

    const client = unbinned(await ctx.db.get(clientId))
    if (!client || client.businessId !== businessId) return []
    const visible = await visibleClientIds(ctx, env)
    if (!inClientScope(visible, client._id)) return []

    return ctx.db
      .query('properties')
      .withIndex('by_client', (q) => q.eq('clientId', clientId))
      .filter((q) => q.eq(q.field('deletedAt'), undefined))
      .collect()
  },
})

/**
 * A site contact as stored: trimmed, and absent when blank. `undefined` in
 * means "not given"; a blank string means "none", which the edit forms send
 * to clear one.
 */
function siteContactField(raw: string | undefined): string | undefined {
  return raw?.trim() || undefined
}

/** The fields of a property at an existing client — "add another property"
 * on the client sheet, and a new site booked straight from the New Job sheet
 * (`newPropertyFields`). */
const propertyAddressFields = {
  addressLine: v.string(),
  suburb: v.string(),
  state: v.string(),
  postcode: v.string(),
  // Prompt 6.3. Only a business client's are shown or dialled
  // (convex/lib/siteContact.ts), but they are stored whatever the kind, the
  // same way a flipped client keeps its contacts.
  siteContactName: v.optional(v.string()),
  siteContactPhone: v.optional(v.string()),
  // How the form saw the address at save: picked from the suggestions and
  // unchanged, or typed. Optional, so every older screen still saves; written
  // with the time only when given.
  addressCheck: v.optional(addressCheck),
}
const propertyAddressObject = v.object(propertyAddressFields)

/**
 * A site's postcode as it is stored: trimmed, because sites are found by it
 * exactly (`by_business_and_postcode`, for an import and for the check when
 * a booking saves, lib/findSame.ts), and "6053 " is not "6053". The client
 * sheet's Add property and edit send it as typed, and their four-digit
 * check passes "6053 ".
 */
function storedPostcode(raw: string): string {
  return raw.trim()
}

/**
 * Inserts a property for a client already checked to be this business's.
 * Shared by `createForClient` and `resolvePropertyId`'s new-site branch, so a
 * site added from the client sheet and one added while booking are the same
 * record. Queues the client for Xero: a person's address there is their
 * oldest live site, and this may be their first.
 *
 * `requestId` is the phone's id for the save that made it
 * (lib/clientRequest.ts): given by `create` and `createForClient`, and for a
 * site made while booking, the booking's own id (`resolvePropertyId`), so a
 * second booking kept on the phone behind the first finds the site the first
 * made (`clientRequests.find`, kind 'site').
 */
async function insertPropertyForClient(
  ctx: MutationCtx,
  businessId: Id<'businesses'>,
  clientId: Id<'clients'>,
  input: Infer<typeof propertyAddressObject>,
  requestId?: string,
): Promise<Id<'properties'>> {
  const siteContactName = siteContactField(input.siteContactName)
  // The number the job card's Call dials for this site, so one that can never
  // be dialled is refused (INVALID_PHONE) rather than found out at the door.
  const siteContactPhone = normalisePhone(input.siteContactPhone)
  const now = Date.now()
  const propertyId = await ctx.db.insert('properties', {
    businessId,
    clientId,
    addressLine: input.addressLine,
    suburb: input.suburb,
    state: input.state,
    postcode: storedPostcode(input.postcode),
    ...(siteContactName !== undefined && { siteContactName }),
    ...(siteContactPhone !== undefined && { siteContactPhone }),
    ...(input.addressCheck !== undefined && {
      addressCheck: input.addressCheck,
      addressCheckedAt: now,
    }),
    createdAt: now,
    ...(requestId !== undefined && { clientRequestId: requestId }),
  })
  await markClientForXero(ctx, clientId)
  return propertyId
}

async function requireClientOf(
  ctx: MutationCtx,
  businessId: Id<'businesses'>,
  clientId: Id<'clients'>,
) {
  // No new site for a client in the Recycle bin (lib/bin.ts).
  const client = unbinned(await ctx.db.get(clientId))
  if (!client || client.businessId !== businessId) {
    throw new ConvexError('NOT_FOUND')
  }
  return client
}

/** What `noteRepeat` compares of a site sent again. */
const SITE_FIELDS = [
  'clientId',
  'addressLine',
  'suburb',
  'state',
  'postcode',
] as const

/** Adds another property to an existing client — the client detail sheet's
 * "add another property" action, distinct from `create` which makes a new
 * client and its first property together in one step. */
export const createForClient = mutation({
  args: {
    businessId: v.id('businesses'),
    clientId: v.id('clients'),
    ...propertyAddressFields,
    clientRequestId: clientRequestIdArg,
    // Whether the client already has this site, asked again by the server
    // (lib/findSame.ts): MATCHED_CLIENT unless the person was shown it and
    // saved anyway. Sent only by a screen that checks. Never stored.
    matchCheck: matchCheckArg,
  },
  handler: async (
    ctx,
    {
      businessId,
      clientId,
      clientRequestId: rawRequestId,
      matchCheck,
      ...input
    },
  ) => {
    const requestId = checkClientRequestId(rawRequestId)
    await requireMembership(ctx, businessId)
    if (requestId !== undefined) {
      // Before the client is checked: a save repeated because its answer was
      // lost gets its site back, even if the client was binned since.
      const made = await propertyMadeBy(ctx, businessId, requestId)
      if (made) {
        if (made.row) {
          noteRepeat(
            'properties',
            made.row,
            { clientId, ...input, postcode: storedPostcode(input.postcode) },
            SITE_FIELDS,
          )
        }
        return made.id
      }
    }
    await requireClientOf(ctx, businessId, clientId)
    if (matchCheck) {
      // The site's own refusals first (`checkPropertyTarget`), so whatever
      // the check lets through is made.
      const newProperty = { clientId, ...input }
      await checkPropertyTarget(ctx, businessId, { newProperty })
      await backstop(
        ctx,
        await requireActor(ctx, businessId),
        businessId,
        proposedOf({ newProperty }),
        { matchCheck, now: Date.now() },
      )
    }
    return insertPropertyForClient(ctx, businessId, clientId, input, requestId)
  },
})

/**
 * A new site for a client that already exists, booked from the New Job sheet
 * (Prompt 6.3): the office is on the phone to a business that has "another
 * rental at 5 X Street". Without it the only way out of the booking sheet was
 * "New client", which gave the same business a second record and split its
 * history across the two.
 */
export const newPropertyFields = v.object({
  clientId: v.id('clients'),
  ...propertyAddressFields,
})

/** The shape every "create a brand-new client" entry point needs — the
 * client-facing counterpart of `properties.create`'s own args, minus
 * `businessId` (the caller already has it). Reused by
 * `jobs.create`/`recurrences.create` so booking a job for a client that
 * doesn't exist yet needs one submit, not a trip to the Clients page first.
 *
 * The one definition of it: `create`'s args, `insertClientAndProperty` and
 * `resolvePropertyId` all derive from this, so a field added here cannot be
 * accepted by a validator and silently dropped on the insert. */
export const newClientFields = v.object({
  clientName: v.string(),
  // Defaults to 'person' so every existing caller (which never passes this)
  // behaves exactly as before.
  kind: v.optional(clientKind),
  phone: v.optional(v.string()),
  email: v.optional(v.string()),
  // Prompt 6.1, a business client's only — ignored for a person, who has
  // neither. An invalid ABN refuses the whole submit, booking included.
  abn: v.optional(v.string()),
  // Becomes the client's primary contact (`clientContacts.isPrimary`), the
  // one "who do we deal with here" — not a second, competing field.
  contactPerson: v.optional(v.string()),
  // A lead not yet booked, say; absent is active.
  status: v.optional(clientStatus),
  tags: v.optional(v.array(v.string())),
  ...propertyAddressFields,
})

type NewClient = Infer<typeof newClientFields>

/**
 * The client a new-client form makes, and its primary contact person: all
 * of `insertClientAndProperty` but the site. Refuses an ABN, email or phone
 * that can't be right before anything is written.
 */
async function insertClient(
  ctx: MutationCtx,
  businessId: Id<'businesses'>,
  input: NewClient,
): Promise<{ clientId: Id<'clients'>; isBusiness: boolean }> {
  const kind = input.kind ?? 'person'
  const isBusiness = kind === 'business'
  // Refused before anything is written, though a throw would roll it all back
  // anyway: an ABN that fails the ATO's check is a typo on an invoice.
  const abn = isBusiness ? normaliseAbn(input.abn) : undefined
  // The same for an email that can never be delivered to (INVALID_EMAIL) and
  // a number that can never be dialled (INVALID_PHONE): the booking would
  // otherwise succeed and the report sent to that address simply vanish.
  const email = normaliseEmail(input.email)
  const phone = normalisePhone(input.phone)
  const contactPerson = isBusiness ? input.contactPerson?.trim() : undefined
  const tags = normaliseTags(input.tags ?? [])

  const now = Date.now()
  // xero: exempt — both callers queue the client once its site is in
  const clientId = await ctx.db.insert('clients', {
    businessId,
    kind,
    name: input.clientName,
    ...(phone !== undefined && { phone }),
    ...(email !== undefined && { email }),
    ...(abn !== undefined && { abn }),
    clientNumber: await assignClientNumber(ctx, businessId),
    ...(input.status !== undefined && { status: input.status }),
    ...(tags.length > 0 && { tags }),
    createdAt: now,
    updatedAt: now,
  })
  if (contactPerson) {
    // xero: exempt — both callers queue the client once its site is in
    await ctx.db.insert('clientContacts', {
      businessId,
      clientId,
      name: contactPerson,
      isPrimary: true,
      createdAt: now,
    })
  }
  return { clientId, isBusiness }
}

async function insertClientAndProperty(
  ctx: MutationCtx,
  businessId: Id<'businesses'>,
  input: NewClient,
  requestId?: string,
): Promise<Id<'properties'>> {
  const { clientId, isBusiness } = await insertClient(ctx, businessId, input)
  // A person client has no site contact: the client IS who is on site.
  const propertyId = await insertPropertyForClient(
    ctx,
    businessId,
    clientId,
    {
      addressLine: input.addressLine,
      suburb: input.suburb,
      state: input.state,
      postcode: input.postcode,
      addressCheck: input.addressCheck,
      ...(isBusiness && {
        siteContactName: input.siteContactName,
        siteContactPhone: input.siteContactPhone,
      }),
    },
    requestId,
  )
  // Every new client, however it was made — `properties.create`, or booked
  // straight from New Job (`resolvePropertyId`). A lead is queued too: the
  // sync holds it back until its first job is booked, so it need not be
  // judged here.
  await markClientForXero(ctx, clientId)
  return propertyId
}

/**
 * A new client made from what was typed, given a site that already exists
 * instead of a second one at the same address: "Book as a new client
 * instead" (`jobs.update`), when the site the job is at was made by the
 * outbox's moves onto the client the automatic rule wrongly chose, and holds
 * nothing else. The site goes to the new client with everything at it; the
 * client it leaves no longer holds an address that was never theirs.
 *
 * The site contact is what was typed, as for a new client's site: none for
 * a person, who is who is on site; for a business, the typed one, or none.
 * Both clients are queued for Xero: one gained a site, one lost it.
 */
export async function moveSiteToNewClient(
  ctx: MutationCtx,
  businessId: Id<'businesses'>,
  input: NewClient,
  site: Doc<'properties'>,
): Promise<Id<'properties'>> {
  const { clientId, isBusiness } = await insertClient(ctx, businessId, input)
  const siteContactName = isBusiness
    ? siteContactField(input.siteContactName)
    : undefined
  const siteContactPhone = isBusiness
    ? normalisePhone(input.siteContactPhone)
    : undefined
  await ctx.db.patch('properties', site._id, {
    clientId,
    siteContactName,
    siteContactPhone,
  })
  await markClientForXero(ctx, site.clientId)
  await markClientForXero(ctx, clientId)
  return site._id
}

/**
 * Resolves a job/recurrence's property from an existing id, a new site for an
 * existing client, or inline new-client fields, inserting what is new in the
 * same mutation — Convex mutations are transactional, so this can never leave
 * an orphaned client or site behind if the rest of the caller's insert fails.
 *
 * `requestId` is the booking's own id (`jobs.create`, `recurrences.create`),
 * stamped on a site it makes, never on one it only books at. A booking kept
 * on the phone behind this one, at the client or site this one adds, asks
 * for the site by it (`clientRequests.find`, kind 'site'): the site this
 * booking made, wherever this booking has been moved since. The same id
 * names the job or series too, each in its own table, and a wipe keeps each
 * under its own kind (`keepWipedRequest`).
 */
export async function resolvePropertyId(
  ctx: MutationCtx,
  businessId: Id<'businesses'>,
  input: {
    propertyId?: Id<'properties'>
    newProperty?: Infer<typeof newPropertyFields>
    newClient?: NewClient
  },
  requestId?: string,
): Promise<Id<'properties'>> {
  if (input.propertyId !== undefined) {
    // Nothing is booked at a site in the Recycle bin.
    const property = unbinned(await ctx.db.get(input.propertyId))
    if (!property || property.businessId !== businessId) {
      throw new ConvexError('NOT_FOUND')
    }
    return input.propertyId
  }

  // Only an id no site carries yet: one a member read off a site and sent
  // with a booking (lib/clientRequest.ts) still names that site alone.
  const siteRequestId =
    requestId !== undefined &&
    (await propertyMadeBy(ctx, businessId, requestId)) === null
      ? requestId
      : undefined

  if (input.newProperty) {
    const { clientId, ...site } = input.newProperty
    await requireClientOf(ctx, businessId, clientId)
    return insertPropertyForClient(
      ctx,
      businessId,
      clientId,
      site,
      siteRequestId,
    )
  }

  if (!input.newClient) throw new ConvexError('MISSING_PROPERTY')
  return insertClientAndProperty(
    ctx,
    businessId,
    input.newClient,
    siteRequestId,
  )
}

/**
 * Refuses, writing nothing, every target `resolvePropertyId` would refuse,
 * and in its order: a site or client that isn't the business's or is in the
 * Recycle bin (NOT_FOUND), no target at all (MISSING_PROPERTY), and typed
 * details that can't be right, as `insertClientAndProperty` and
 * `insertPropertyForClient` refuse them (INVALID_ABN, INVALID_EMAIL,
 * INVALID_PHONE, a site contact's number included, TAG_TOO_LONG,
 * TOO_MANY_TAGS). Kept in step with those two.
 *
 * Run before the server's backstop (lib/findSame.ts), so that whatever the
 * backstop lets through is made: nothing after it refuses. Run after it, a
 * check that found nothing could be made to fail on purpose (a phone number
 * of "12"), and a refusal on the other answer would say, for nothing, that a
 * typed number is a client's or when another member has work at an address.
 * This way each try that finds nothing books, and the office sees it.
 */
export async function checkPropertyTarget(
  ctx: MutationCtx,
  businessId: Id<'businesses'>,
  input: Parameters<typeof resolvePropertyId>[2],
): Promise<void> {
  if (input.propertyId !== undefined) {
    const property = unbinned(await ctx.db.get(input.propertyId))
    if (!property || property.businessId !== businessId) {
      throw new ConvexError('NOT_FOUND')
    }
    return
  }
  if (input.newProperty) {
    await requireClientOf(ctx, businessId, input.newProperty.clientId)
    normalisePhone(input.newProperty.siteContactPhone)
    return
  }
  if (!input.newClient) throw new ConvexError('MISSING_PROPERTY')
  const client = input.newClient
  const isBusiness = (client.kind ?? 'person') === 'business'
  if (isBusiness) normaliseAbn(client.abn)
  normaliseEmail(client.email)
  normalisePhone(client.phone)
  normaliseTags(client.tags ?? [])
  // A person's site contact is never stored (the client is who is on site),
  // so it is never refused either.
  if (isBusiness) normalisePhone(client.siteContactPhone)
}

/**
 * A lead becomes a client when work is booked for them: the client at this
 * property, if a lead, is made active. Called by the mutations that book —
 * `jobs.create`, `recurrences.create`, `recurrences.convertJobToRecurring`
 * and a job moved to another property in `jobs.update` — and never by the
 * recurrence engine, whose projected visits nobody has booked. An inactive
 * client is left inactive: that is a choice someone made.
 *
 * It is also when a client goes to Xero, if it hasn't yet: a lead waits for
 * its first booking, so one made active here is queued whole. Any other
 * client is queued only for an organisation with no contact for it yet, so
 * booking for a client already in Xero costs Xero nothing.
 *
 * Here rather than in lib/clientRecord.ts, where it began: that file is
 * shared with the browser and with the schema, and the Xero hooks reach the
 * server's auth.
 */
export async function activateLeadAt(
  ctx: MutationCtx,
  propertyId: Id<'properties'>,
): Promise<void> {
  const property = await ctx.db.get(propertyId)
  if (!property) return
  const client = await ctx.db.get(property.clientId)
  if (!client) return
  if (client.status !== 'lead') {
    await ensureClientInXero(ctx, client._id)
    return
  }
  await ctx.db.patch('clients', client._id, {
    status: 'active',
    updatedAt: Date.now(),
  })
  await markClientForXero(ctx, client._id)
}

export const create = mutation({
  args: {
    businessId: v.id('businesses'),
    ...newClientFields.fields,
    // On the site it makes, which is what this returns (lib/clientRequest.ts).
    clientRequestId: clientRequestIdArg,
    // Whether the new client is someone already in the book, asked again by
    // the server (lib/findSame.ts), as `jobs.create` asks it. Sent only by a
    // screen that checks. Never stored.
    matchCheck: matchCheckArg,
  },
  handler: async (
    ctx,
    { businessId, clientRequestId: rawRequestId, matchCheck, ...input },
  ) => {
    const requestId = checkClientRequestId(rawRequestId)
    await requireMembership(ctx, businessId)
    if (requestId !== undefined) {
      // Before the details are checked: a save repeated because its answer
      // was lost gets its site back, and numbers no second client.
      const made = await propertyMadeBy(ctx, businessId, requestId)
      if (made) {
        if (made.row) {
          noteRepeat(
            'properties',
            made.row,
            { ...input, postcode: storedPostcode(input.postcode) },
            SITE_FIELDS,
          )
        }
        return made.id
      }
    }
    if (!matchCheck) {
      return insertClientAndProperty(ctx, businessId, input, requestId)
    }
    // MATCHED_CLIENT before anything is written; otherwise the client is
    // made, with any possible duplicates noted against it. The typed
    // details' own refusals come first (`checkPropertyTarget`), so whatever
    // the check lets through is made.
    await checkPropertyTarget(ctx, businessId, { newClient: input })
    const env = await requireActor(ctx, businessId)
    const checked = await backstop(
      ctx,
      env,
      businessId,
      proposedOf({ newClient: input }),
      { matchCheck, now: Date.now() },
    )
    const propertyId = await insertClientAndProperty(
      ctx,
      businessId,
      input,
      requestId,
    )
    if (checked.hints.length > 0) {
      const site = await ctx.db.get(propertyId)
      if (site) {
        await noteMatchHints(
          ctx,
          { businessId, clientId: site.clientId, madeBy: env.actor.real._id },
          checked.hints,
        )
      }
    }
    return propertyId
  },
})

export const update = mutation({
  args: {
    businessId: v.id('businesses'),
    propertyId: v.id('properties'),
    addressLine: v.optional(v.string()),
    suburb: v.optional(v.string()),
    state: v.optional(v.string()),
    postcode: v.optional(v.string()),
    // A blank string clears it; leaving it out leaves it alone.
    siteContactName: v.optional(v.string()),
    siteContactPhone: v.optional(v.string()),
    // How the address was entered this time; see the schema. Left alone
    // when not given, so an older screen's save keeps the last one.
    addressCheck: v.optional(addressCheck),
  },
  handler: async (
    ctx,
    {
      businessId,
      propertyId,
      siteContactName,
      siteContactPhone,
      addressCheck: check,
      ...address
    },
  ) => {
    await requireMembership(ctx, businessId)

    const property = unbinned(await ctx.db.get(propertyId))
    if (!property || property.businessId !== businessId) {
      throw new ConvexError('NOT_FOUND')
    }

    // Typed explicitly for the same reason as `clients.update`: the optional
    // args really can arrive absent, but `Object.entries` infers them away,
    // which makes a necessary runtime filter read as dead code.
    const fields: Record<string, string | undefined> = Object.fromEntries(
      Object.entries<string | undefined>(address).filter(
        ([, value]) => value !== undefined,
      ),
    )
    if (fields.postcode !== undefined) {
      fields.postcode = storedPostcode(fields.postcode)
    }
    // Written as `undefined` when cleared — which is how a patch removes a
    // field. Without this a blank would be stored as an empty string, and a
    // site contact who moved on could never be taken off again.
    if (siteContactName !== undefined) {
      fields.siteContactName = siteContactField(siteContactName)
    }
    // Checked only when this save changes it: the form sends it back with
    // every edit, and a site saved before the rule must stay editable.
    if (siteContactPhone !== undefined) {
      fields.siteContactPhone =
        siteContactPhone.trim() === (property.siteContactPhone ?? '').trim()
          ? siteContactField(siteContactPhone)
          : normalisePhone(siteContactPhone)
    }
    if (Object.keys(fields).length > 0 || check !== undefined) {
      await ctx.db.patch('properties', propertyId, {
        ...fields,
        ...(check !== undefined && {
          addressCheck: check,
          addressCheckedAt: Date.now(),
        }),
      })
      // The oldest site is a person's address in Xero.
      await markClientForXero(ctx, property.clientId)
    }
  },
})

/**
 * Job history for a property. Read visibility still applies: a subcontractor
 * without "Other people's jobs" (`otherSchedules`) sees only their own visits to this address.
 */
export const jobHistory = query({
  args: { businessId: v.id('businesses'), propertyId: v.id('properties') },
  handler: async (ctx, { businessId, propertyId }) => {
    const { scope, caps } = await requireActor(ctx, businessId)

    const property = unbinned(await ctx.db.get(propertyId))
    if (!property || property.businessId !== businessId) return []

    const jobs = await ctx.db
      .query('jobs')
      .withIndex('by_property', (q) => q.eq('propertyId', propertyId))
      .filter((q) => q.eq(q.field('deletedAt'), undefined))
      .order('desc')
      .collect()

    // Theirs, and the visits they were also going on (lib/jobPeople.ts).
    const shared = await sharedJobIds(ctx, scope)

    // Redacted like every other job read — see `clients.jobHistory`.
    return redactJobs(
      caps,
      jobs.filter((j) => inScope(scope, j, shared)),
    )
  },
})
