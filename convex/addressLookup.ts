import { v } from 'convex/values'
import { action, internalQuery } from './_generated/server'
import { internal } from './_generated/api'
import { requireAuthUser } from './lib/access'
import {
  MAX_QUERY_CHARS,
  areasOf,
  checkUrl,
  geoapifyResultsOf,
  streetsOf,
  suggestUrl,
} from './lib/geoapify'
import type { MapStreet } from './lib/geoapify'

/**
 * Street lookups for the address forms, asked of Geoapify with this
 * deployment's key (convex/lib/geoapify.ts says why here and not from the
 * browser).
 *
 * Signed-in only: the day's allowance is shared by every business, and a
 * public action would let anyone spend it. Never throws for the lookup
 * itself: 'unavailable' covers no key, a refusal, a timeout and a garbled
 * reply alike, and the form then works as a plain field.
 */

/** Short of the 6 s the field waits, so its own timeout is the one that
 * says "no signal" and this one says "unavailable". */
const REQUEST_TIMEOUT_MS = 5000

const mapStreet = v.object({
  street: v.string(),
  suburb: v.string(),
  places: v.array(v.string()),
  city: v.string(),
  state: v.string(),
  postcode: v.string(),
})

const unavailable = v.object({ status: v.literal('unavailable') })

export const assertSignedIn = internalQuery({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    await requireAuthUser(ctx)
    return null
  },
})

function apiKey(): string | null {
  return process.env.GEOAPIFY_API_KEY?.trim() || null
}

async function ask(url: URL, key: string): Promise<unknown> {
  url.searchParams.set('apiKey', key)
  const controller = new AbortController()
  const giveUp = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
  try {
    const res = await fetch(url, { signal: controller.signal })
    if (!res.ok) {
      // The status only: the URL carries the key.
      console.warn(`[addressLookup] Geoapify answered ${res.status}`)
      return null
    }
    return await res.json()
  } catch (error) {
    console.warn(`[addressLookup] Geoapify not reached: ${String(error)}`)
    return null
  } finally {
    clearTimeout(giveUp)
  }
}

/** Streets matching what was typed, the house number already taken off. */
export const suggest = action({
  args: { street: v.string(), biasState: v.optional(v.string()) },
  returns: v.union(
    v.object({ status: v.literal('ok'), streets: v.array(mapStreet) }),
    unavailable,
  ),
  handler: async (
    ctx,
    { street, biasState },
  ): Promise<
    { status: 'ok'; streets: Array<MapStreet> } | { status: 'unavailable' }
  > => {
    await ctx.runQuery(internal.addressLookup.assertSignedIn, {})
    const key = apiKey()
    const typed = street.trim()
    if (!key || typed.length === 0 || typed.length > MAX_QUERY_CHARS) {
      return { status: 'unavailable' }
    }
    const json = await ask(suggestUrl(typed, biasState), key)
    if (geoapifyResultsOf(json) === null) return { status: 'unavailable' }
    return { status: 'ok', streets: streetsOf(json) }
  },
})

/** One street in one suburb, for the check at save: the streets of that
 * name the map has, and the places it matched without one. */
export const check = action({
  args: {
    street: v.string(),
    suburb: v.string(),
    state: v.optional(v.string()),
  },
  returns: v.union(
    v.object({
      status: v.literal('ok'),
      streets: v.array(mapStreet),
      areas: v.array(v.string()),
    }),
    unavailable,
  ),
  handler: async (
    ctx,
    { street, suburb, state },
  ): Promise<
    | { status: 'ok'; streets: Array<MapStreet>; areas: Array<string> }
    | { status: 'unavailable' }
  > => {
    await ctx.runQuery(internal.addressLookup.assertSignedIn, {})
    const key = apiKey()
    if (
      !key ||
      !street.trim() ||
      !suburb.trim() ||
      street.length > MAX_QUERY_CHARS ||
      suburb.length > MAX_QUERY_CHARS
    ) {
      return { status: 'unavailable' }
    }
    const json = await ask(checkUrl(street.trim(), suburb.trim(), state), key)
    if (geoapifyResultsOf(json) === null) return { status: 'unavailable' }
    return { status: 'ok', streets: streetsOf(json), areas: areasOf(json) }
  },
})
