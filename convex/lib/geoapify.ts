import { stateOfPostcode } from './postcodes'

/**
 * Street lookups for the address forms, through Geoapify (docs/addresses.md).
 *
 * Until Dec 2026 the browser asked Photon (photon.komoot.io) itself. Photon's
 * server then began refusing every request referred from *.vercel.app with a
 * 403, which is every request the live app makes, and the field told
 * Terence "No signal" with full bars (17 Dec 2026). Geoapify is the same
 * OpenStreetMap data behind a key, so it is asked from Convex, where the key
 * stays: the browser never sees it.
 *
 * `GEOAPIFY_API_KEY` is per deployment. Without it the deployment is "not set
 * up for address suggestions": the actions answer 'unavailable', the field
 * says suggestions aren't available, and addresses are typed in full, as on
 * a phone with no signal. Free plan: 3,000 requests a day across every
 * business, and attribution to Geoapify and OpenStreetMap under the list.
 *
 * Pure: no fetch, no env. `convex/addressLookup.ts` does the asking.
 */

/** One street the map has, in a place. What both the suggestions and the
 * check at save are worked out from (src/lib/addressLookup.ts,
 * src/lib/addressVerify.ts). */
export type MapStreet = {
  /** "Walcott Street". */
  street: string
  /** The suburb as it goes into the form. */
  suburb: string
  /** The names a suburb typed by hand is matched against: the suburb, and
   * the district or estate the map also files it under. The city only when
   * there is no suburb: every street in metro Perth has the city "Perth". */
  places: Array<string>
  /** The city or council area the map puts it in, or ''. */
  city: string
  /** A state code: WA, NT, … */
  state: string
  /** Four digits, or ''. */
  postcode: string
}

export const GEOAPIFY_API = 'https://api.geoapify.com/v1/geocode'

/** Mainland Australia and Tasmania's capitals: where the results lean when
 * the business's state is known. */
export const CAPITALS: Record<string, { lat: number; lon: number }> = {
  ACT: { lat: -35.2809, lon: 149.13 },
  NSW: { lat: -33.8688, lon: 151.2093 },
  NT: { lat: -12.4637, lon: 130.8444 },
  QLD: { lat: -27.4698, lon: 153.0251 },
  SA: { lat: -34.9285, lon: 138.6007 },
  TAS: { lat: -42.8821, lon: 147.3272 },
  VIC: { lat: -37.8136, lon: 144.9631 },
  WA: { lat: -31.9523, lon: 115.8613 },
}

const STATE_NAMES: Partial<Record<string, string>> = {
  'australian capital territory': 'ACT',
  'new south wales': 'NSW',
  'northern territory': 'NT',
  queensland: 'QLD',
  'south australia': 'SA',
  tasmania: 'TAS',
  victoria: 'VIC',
  'western australia': 'WA',
}

/** Headroom for the results thrown away later, so five can still be shown. */
const SUGGEST_LIMIT = '10'

/** Room for the other suburbs' streets of the same name. */
const CHECK_LIMIT = '15'

/** Longest text sent: an address line is never longer, and nothing longer
 * is worth a request out of the day's allowance. */
export const MAX_QUERY_CHARS = 120

function text(value: unknown): string {
  if (typeof value === 'string') return value.replace(/\s+/g, ' ').trim()
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  return ''
}

function biasOf(biasState: string | undefined): string | null {
  const centre = biasState ? CAPITALS[biasState.trim().toUpperCase()] : null
  return centre ? `proximity:${centre.lon},${centre.lat}` : null
}

/** The request for streets matching what was typed, the house number
 * already taken off. The key is added by the caller. */
export function suggestUrl(street: string, biasState?: string): URL {
  const url = new URL(`${GEOAPIFY_API}/autocomplete`)
  url.searchParams.set('text', street.slice(0, MAX_QUERY_CHARS))
  url.searchParams.set('type', 'street')
  url.searchParams.set('filter', 'countrycode:au')
  url.searchParams.set('lang', 'en')
  url.searchParams.set('limit', SUGGEST_LIMIT)
  url.searchParams.set('format', 'json')
  const bias = biasOf(biasState)
  if (bias) url.searchParams.set('bias', bias)
  return url
}

/** The request for one street in one suburb, for the check at save. No
 * `type`: when the street is not there, the suburb on its own comes back,
 * and that is how the map is known to have the suburb at all. */
export function checkUrl(street: string, suburb: string, state?: string): URL {
  const url = new URL(`${GEOAPIFY_API}/search`)
  url.searchParams.set('street', street.slice(0, MAX_QUERY_CHARS))
  url.searchParams.set('city', suburb.slice(0, MAX_QUERY_CHARS))
  if (state) url.searchParams.set('state', state)
  url.searchParams.set('filter', 'countrycode:au')
  url.searchParams.set('lang', 'en')
  url.searchParams.set('limit', CHECK_LIMIT)
  url.searchParams.set('format', 'json')
  return url
}

/** Geoapify's results, or null for a reply that is not its JSON at all. */
export function geoapifyResultsOf(json: unknown): Array<unknown> | null {
  if (typeof json !== 'object' || json === null) return null
  const results = (json as { results?: unknown }).results
  return Array.isArray(results) ? results : null
}

function fieldsOf(result: unknown): Record<string, unknown> | null {
  return typeof result === 'object' && result !== null
    ? (result as Record<string, unknown>)
    : null
}

function stateCodeOf(r: Record<string, unknown>, postcode: string): string {
  const code = text(r.state_code).toUpperCase()
  if (code in CAPITALS) return code
  // NT streets come with neither a state nor its code, only "AU-NT".
  const iso = /^AU-([A-Z]{2,3})$/.exec(text(r.iso3166_2).toUpperCase())?.[1]
  if (iso && iso in CAPITALS) return iso
  return (
    STATE_NAMES[text(r.state).toLowerCase()] ?? stateOfPostcode(postcode) ?? ''
  )
}

/**
 * One Geoapify result as the Australian street it is on, or null when it is
 * not one: another country, a suburb or town on its own, no street, no
 * state. Anything not the expected shape is null, never thrown on.
 */
export function readGeoapifyStreet(result: unknown): MapStreet | null {
  const r = fieldsOf(result)
  if (!r) return null
  if (text(r.country_code).toLowerCase() !== 'au') return null

  const type = text(r.result_type)
  const street = text(r.street) || (type === 'street' ? text(r.name) : '')
  if (!street || !['street', 'building', 'amenity'].includes(type)) {
    return null
  }

  const suburbOwn = text(r.suburb)
  const district = text(r.district)
  const city = text(r.city)
  const suburb = suburbOwn || district || city
  const rawPostcode = text(r.postcode)
  const postcode = /^\d{4}$/.test(rawPostcode) ? rawPostcode : ''
  const state = stateCodeOf(r, postcode)
  if (!suburb || !state) return null
  const places = [suburbOwn || district || city, suburbOwn ? district : '']
    .filter(Boolean)
    .filter((place, i, all) => all.indexOf(place) === i)
  return { street, suburb, places, city, state, postcode }
}

/**
 * The places the map matched on their own, with no street: what comes back
 * from the check at save when the suburb is known and the street is not.
 */
export function readGeoapifyAreas(result: unknown): Array<string> {
  const r = fieldsOf(result)
  if (!r || text(r.country_code).toLowerCase() !== 'au') return []
  const type = text(r.result_type)
  if (!['suburb', 'district', 'city', 'postcode'].includes(type)) return []
  return [text(r.name), text(r.suburb), text(r.district), text(r.city)]
    .filter(Boolean)
    .filter((place, i, all) => all.indexOf(place) === i)
}

/** Every street in a reply, in its order, duplicates once. */
export function streetsOf(json: unknown): Array<MapStreet> {
  const seen = new Set<string>()
  const out: Array<MapStreet> = []
  for (const result of geoapifyResultsOf(json) ?? []) {
    const street = readGeoapifyStreet(result)
    if (!street) continue
    const key =
      `${street.street}|${street.suburb}|${street.state}`.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(street)
  }
  return out
}

/** Every place matched without a street in a reply. */
export function areasOf(json: unknown): Array<string> {
  const out = new Set<string>()
  for (const result of geoapifyResultsOf(json) ?? []) {
    for (const area of readGeoapifyAreas(result)) out.add(area)
  }
  return [...out]
}
