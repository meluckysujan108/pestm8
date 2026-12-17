import { AU_STATES } from '#/lib/au'
import { normaliseForSearch } from '#/lib/searchMatch'
import { stateOfPostcode } from '../../convex/lib/postcodes'
import { askWithin } from './addressService'
import { isOffline } from './online'
import type { MapStreet, SuggestStreets } from './addressService'

// Re-exported for the address and email checks that have always asked here.
export { isOffline }

/**
 * Street address suggestions for the client and site forms (Prompt 6.2).
 *
 * The streets come from Geoapify, asked by Convex with the deployment's key
 * (convex/addressLookup.ts, convex/lib/geoapify.ts). Until Dec 2026 the
 * browser asked Photon, the keyless OpenStreetMap geocoder, itself; Photon
 * then began refusing every request referred from *.vercel.app, and the
 * field said "No signal" to Terence with full bars.
 *
 * Both are OpenStreetMap, which matches streets, not houses. So only the
 * street part of what was typed is sent, every result is taken as its
 * street, and the house number typed is carried onto it: "12 Walcott St Mt
 * Lawley" becomes "12 Walcott Street, Mount Lawley WA 6050". A number from
 * the map is never offered in place of the one typed. The rules below were
 * worked out against real Photon replies, kept in `addressLookup.fixtures.ts`
 * and still read through `readPhotonStreet` by the tests: a street is a
 * street whichever service named it.
 */

export type AddressSuggestion = {
  /** Unique within one list; also what duplicates are recognised by. */
  key: string
  /** "12 Walcott Street, Mount Lawley WA 6050" */
  label: string
  /** The street part only, e.g. "12 Walcott Street". The suburb is kept
   * apart and appended where it is needed (maps links, reports). */
  addressLine: string
  suburb: string
  /** A state code from AU_STATES: WA, NT, … */
  state: string
  /** Four digits, or '' when Photon had no usable one. */
  postcode: string
}

/** How long a lookup may take before the person is left to type. */
const REQUEST_TIMEOUT_MS = 6000

const MAX_SUGGESTIONS = 5

/** Fewer letters of street than this matches half of Australia. */
const MIN_STREET_CHARS = 3

/** Ways Photon files as streets that nobody lives on. */
export const NOT_A_STREET: ReadonlySet<string> = new Set([
  'abandoned',
  'bridleway',
  'bus_stop',
  'busway',
  'corridor',
  'cycleway',
  'footway',
  'path',
  'platform',
  'proposed',
  'raceway',
  'steps',
])

/** Words that say what kind of street it is, not which one. Australia
 * Post's short forms, and the ones people write that it does not use ("Crt",
 * "Dve", "Gdns"): a type not in here is read as part of the street's name,
 * and "Felicia Crt" would then never be the map's Felicia Court. */
export const STREET_TYPES: ReadonlySet<string> = new Set([
  'av',
  'ave',
  'avenue',
  'blvd',
  'boulevard',
  'bvd',
  'cct',
  'cir',
  'circle',
  'circuit',
  'cl',
  'close',
  'court',
  'cr',
  'cres',
  'crescent',
  'crt',
  'ct',
  'dr',
  'drive',
  'dve',
  'esp',
  'esplanade',
  'freeway',
  'fwy',
  'gardens',
  'gdns',
  'gr',
  'grove',
  'highway',
  'hwy',
  'lane',
  'ln',
  'loop',
  'parade',
  'parkway',
  'pde',
  'pkwy',
  'pl',
  'place',
  'prom',
  'promenade',
  'pwy',
  'rd',
  'road',
  'sq',
  'square',
  'st',
  'street',
  'tce',
  'terrace',
  'the',
  'way',
  'wy',
])

/** How a street's own words get shortened when typed: "East Pt Rd" is East
 * Point Road, "Mt Eliza Rd" Mount Eliza Road. */
export const SHORT_FORMS: Readonly<Record<string, string>> = {
  bch: 'beach',
  ck: 'creek',
  gt: 'great',
  hts: 'heights',
  mt: 'mount',
  nth: 'north',
  pk: 'park',
  pt: 'point',
  sth: 'south',
  // Perth's numbered avenues (Mount Lawley, Inglewood, Maylands) are typed
  // with digits and named in words, or now and then the other way round.
  '1st': 'first',
  '2nd': 'second',
  '3rd': 'third',
  '4th': 'fourth',
  '5th': 'fifth',
  '6th': 'sixth',
  '7th': 'seventh',
  '8th': 'eighth',
  '9th': 'ninth',
  '10th': 'tenth',
}

/** How the words before a unit number get written, as they go back into the
 * field. */
const UNIT_WORDS: Record<string, string> = {
  u: 'Unit',
  unit: 'Unit',
  apt: 'Apt',
  apartment: 'Apt',
  flat: 'Flat',
  shop: 'Shop',
  suite: 'Suite',
  level: 'Level',
  lvl: 'Level',
}

/** "3rd Avenue": a street that starts with a number, not a house. */
const ORDINAL_START = /^\d+(?:st|nd|rd|th)\b/i

/**
 * The house part at the start of what was typed ("12", "12A", "3/12",
 * "Unit 3/12", "Unit 3 12", "12-14", "Lot 50"), tidied as it goes back into
 * the field, and the rest.
 *
 * The number must stand alone, so "3rd Avenue" stays a street. A number with
 * nothing after it yet is a house with no street typed.
 */
export function splitHouseToken(typed: string): {
  token: string | null
  street: string
} {
  // "No. 12" and "#12" are 12. Left in, the number would not be read as the
  // house, and would go to Photon with the street.
  const clean = typed
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/#\s*(?=\d)/g, '')
    .replace(/^no\.?\s*(?=\d)/i, '')

  // Every group always takes part, if only as '': TypeScript types a group
  // as a string whether it matched or not.
  const lot = /^lot\s*(\d+[a-z]?)(?:[\s,]+|$)(.*)$/i.exec(clean)
  if (lot) {
    return { token: `Lot ${lot[1].toUpperCase()}`, street: lot[2].trim() }
  }

  // "3/12", "1-3/12", "Unit 3/12", "U3/12", "Shop 2/45", and with a word in
  // front the comma form too: "Unit 3, 12", "Suite 4, 100". Business clients
  // (Prompt 6.1) are the ones in shops, suites and levels.
  const unit =
    /^(?:(unit|u|apt|apartment|flat|shop|suite|level|lvl)\.?\s*)?(\d+[a-z]?(?:\s*-\s*\d+[a-z]?)?)\s*(\/|,)\s*(\d+[a-z]?(?:\s*-\s*\d+[a-z]?)?)(?:[\s,]+|$)(.*)$/i.exec(
      clean,
    )
  // A comma with no word before it is not a unit: "3, 12" is just unclear.
  if (unit && (unit[1] || unit[3] === '/')) {
    const tidy = (n: string) => n.replace(/\s/g, '').toUpperCase()
    const word = unit[1] ? UNIT_WORDS[unit[1].toLowerCase()] : undefined
    const numbers =
      unit[3] === '/'
        ? `${tidy(unit[2])}/${tidy(unit[4])}`
        : `${tidy(unit[2])}, ${tidy(unit[4])}`
    return {
      token: word ? `${word} ${numbers}` : numbers,
      street: unit[5].trim(),
    }
  }

  // With the word in front, two numbers need nothing between them: "Unit 3
  // 12", "U3 12", "Shop 2 12-14". Written back with the comma, the form that
  // also reads right for a level or a suite. Without the word, "3 12 …" is as
  // unclear as "3, 12 …".
  const spaced =
    /^(unit|u|apt|apartment|flat|shop|suite|level|lvl)\.?\s*(\d+[a-z]?)\s+(\d+[a-z]?(?:\s*-\s*\d+[a-z]?)?)(?:[\s,]+|$)(.*)$/i.exec(
      clean,
    )
  if (spaced) {
    const tidy = (n: string) => n.replace(/\s/g, '').toUpperCase()
    return {
      token: `${UNIT_WORDS[spaced[1].toLowerCase()]} ${tidy(spaced[2])}, ${tidy(spaced[3])}`,
      street: spaced[4].trim(),
    }
  }

  const house = /^(\d+[a-z]?(?:\s*-\s*\d+[a-z]?)?)(?:[\s,]+|$)(.*)$/i.exec(
    clean,
  )
  if (house) {
    return {
      token: house[1].replace(/\s/g, '').toUpperCase(),
      street: house[2].trim(),
    }
  }

  return { token: null, street: clean }
}

/**
 * What is sent to be looked up for what was typed: the street part alone, or
 * null when too little of it has been typed to be worth asking.
 *
 * Never the number. With one in the query Photon stopped tolerating any word
 * it could not match: "12 Walcott St Mt Lawley", "12 East Pt Rd Fannie Bay"
 * and "Lot 50 Whitewood Road Howard Springs" all found nothing, and the same
 * without the number found the street. The matches are streets either way.
 */
export function streetQueryOf(typed: string): string | null {
  const { street } = splitHouseToken(typed)
  // A street part that still starts with a number was not read as a house
  // ("3, 12 …", "12/ …"): sent, the numbers find junk, and a pick would put
  // a bare street over what was typed. Better no suggestion. "3rd Avenue"
  // is a street.
  if (/^\d/.test(street) && !ORDINAL_START.test(street)) return null
  const letters = street.replace(/[^\p{L}\p{N}]/gu, '')
  return letters.length < MIN_STREET_CHARS ? null : street
}

function text(value: unknown): string {
  if (typeof value === 'string') return value.replace(/\s+/g, ' ').trim()
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  return ''
}

function wordsOf(value: string): Array<string> {
  return normaliseForSearch(value).split(/\s+/).filter(Boolean)
}

/** The same word, allowing for one still being typed ("Scarb") or a slip
 * near the end ("Mudstome"). */
function sameWord(a: string, b: string): boolean {
  const shorter = Math.min(a.length, b.length)
  if (shorter < 3) return a === b
  let common = 0
  while (common < shorter && a[common] === b[common]) common += 1
  return common >= Math.min(shorter, 4)
}

/**
 * Whether a result's street is the one typed, judged by the first word that
 * names it ("Walcott" in "Walcott Street", "Georges" in "St Georges
 * Terrace").
 *
 * Photon also matches a shop or a hospital by its own name, and hands back
 * the street it is on: "Walcott St Mt Lawley" brings St John of God Mt Lawley
 * Hospital, on Thirlmere Road. Those go. The shops that are on the street
 * typed stay, as that street; "Marine Pde Cottesloe" brings nothing but
 * them.
 */
function isStreetTyped(street: string, typedWords: Array<string>): boolean {
  const first = wordsOf(street).find((word) => !STREET_TYPES.has(word))
  if (first === undefined) return true
  const naming = SHORT_FORMS[first] ?? first
  return typedWords.some((word) => sameWord(naming, SHORT_FORMS[word] ?? word))
}

/** Photon gives the state both ways: "Western Australia" on most results,
 * "WA" on some shops and houses. */
function stateCodeOf(raw: string, postcode: string): string {
  const lower = raw.toLowerCase()
  const match = AU_STATES.find(
    (s) => s.code.toLowerCase() === lower || s.name.toLowerCase() === lower,
  )
  return match?.code ?? stateOfPostcode(postcode) ?? ''
}

/** One Photon result read as a street in a place: the same shape as a
 * street from Geoapify (convex/lib/geoapify.ts). */
export type PhotonStreet = MapStreet

/** Photon's features, or [] for a reply that is not a FeatureCollection. */
export function photonFeaturesOf(json: unknown): Array<unknown> {
  if (typeof json !== 'object' || json === null) return []
  const features = (json as { features?: unknown }).features
  return Array.isArray(features) ? features : []
}

/**
 * One Photon feature as the Australian street it is on, or null when it is
 * not one: another country, a footpath or cycleway, no name, no state.
 * Anything that is not the expected shape is null, never thrown on.
 */
export function readPhotonStreet(feature: unknown): PhotonStreet | null {
  if (typeof feature !== 'object' || feature === null) return null
  const props = (feature as { properties?: unknown }).properties
  if (typeof props !== 'object' || props === null) return null
  const p = props as Record<string, unknown>

  if (text(p.countrycode).toUpperCase() !== 'AU') return null

  let street = ''
  if (p.type === 'street') {
    const kind = text(p.osm_value)
    if (text(p.osm_key) === 'highway' && NOT_A_STREET.has(kind)) return null
    street = text(p.name)
  } else if (p.type === 'house') {
    street = text(p.street)
  }
  if (!street) return null

  // District is the suburb ("Mount Lawley", where city is all of "Perth");
  // a country town has only a city. Locality comes last: it is the estate
  // ("Calleya") inside the suburb (Treeby) when both are there.
  const district = text(p.district)
  const city = text(p.city)
  const locality = text(p.locality)
  const suburb = district || city || locality
  const rawPostcode = text(p.postcode)
  const postcode = /^\d{4}$/.test(rawPostcode) ? rawPostcode : ''
  const state = stateCodeOf(text(p.state), postcode)
  if (!suburb || !state) return null
  const places = [district || city, locality].filter(Boolean)
  return { street, suburb, places, city, state, postcode }
}

/** A Photon reply read as the streets in it, for the fixtures' tests. */
export function photonStreetsOf(json: unknown): Array<MapStreet> {
  return photonFeaturesOf(json)
    .map(readPhotonStreet)
    .filter((place): place is MapStreet => place !== null)
}

/**
 * Photon's reply as the suggestions to show for what was typed, best first.
 * Anything that is not the expected shape is skipped, never thrown on.
 */
export function parsePhotonResponse(
  json: unknown,
  typed: string,
  biasState?: string,
): Array<AddressSuggestion> {
  return suggestionsFrom(photonStreetsOf(json), typed, biasState)
}

/** The streets the map sent, as the suggestions to show for what was
 * typed, best first. */
export function suggestionsFrom(
  streets: Array<MapStreet>,
  typed: string,
  biasState?: string,
): Array<AddressSuggestion> {
  const { token, street: typedStreet } = splitHouseToken(typed)
  const typedWords = wordsOf(typedStreet)
  const found: Array<AddressSuggestion> = []

  for (const place of streets) {
    if (!isStreetTyped(place.street, typedWords)) continue
    const { street, suburb, state, postcode } = place

    const addressLine = token ? `${token} ${street}` : street
    found.push({
      key: `${addressLine}|${suburb}|${postcode}`.toLowerCase(),
      label: `${addressLine}, ${suburb} ${state} ${postcode}`.trim(),
      addressLine,
      suburb,
      state,
      postcode,
    })
  }

  const home = biasState?.trim().toUpperCase()
  const ordered = home
    ? [
        ...found.filter((s) => s.state === home),
        ...found.filter((s) => s.state !== home),
      ]
    : found

  const seen = new Set<string>()
  const unique: Array<AddressSuggestion> = []
  for (const suggestion of ordered) {
    if (seen.has(suggestion.key)) continue
    seen.add(suggestion.key)
    unique.push(suggestion)
  }
  return unique.slice(0, MAX_SUGGESTIONS)
}

/**
 * Set to 'on' in localStorage to let a browser under automation reach the map
 * and the other services the forms check against. See
 * `networkLookupsAllowed`.
 */
export const LOOKUP_UNDER_AUTOMATION_KEY = 'pestm8:address-lookup'

/**
 * Whether the forms may ask anything over the network: address suggestions,
 * the street check at save (addressVerify.ts), the email domain check. Off
 * when the browser is being driven by a test runner (`navigator.webdriver` —
 * Playwright sets it), unless the test opts in.
 *
 * The e2e suite types dozens of street addresses a run. Left on, every one of
 * them would spend the day's lookups, and the suite's results would hang on
 * the service being up. With it off, only the offline checks run there. A
 * spec that is ABOUT the lookup opts in.
 */
export function networkLookupsAllowed(): boolean {
  if (typeof navigator === 'undefined' || !navigator.webdriver) return true
  try {
    return localStorage.getItem(LOOKUP_UNDER_AUTOMATION_KEY) === 'on'
  } catch {
    return false
  }
}

/**
 * A GET that gives up after `timeoutMs`, or when `signal` is aborted, and
 * never throws: the reply's JSON, or `ok: false` for any failure at all
 * (refused, timed out, aborted, an error status, not JSON).
 *
 * Pass `headers` only when the service needs one: any header beyond the
 * simple ones makes the browser ask the service's permission first (a CORS
 * preflight), which is one more round trip on one bar of signal.
 */
export async function getJsonWithin(
  url: string,
  opts: { signal?: AbortSignal; timeoutMs: number; headers?: HeadersInit },
): Promise<{ ok: true; json: unknown } | { ok: false }> {
  const controller = new AbortController()
  const giveUp = setTimeout(() => controller.abort(), opts.timeoutMs)
  const cancel = () => controller.abort()
  if (opts.signal?.aborted) controller.abort()
  opts.signal?.addEventListener('abort', cancel)
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      ...(opts.headers ? { headers: opts.headers } : {}),
    })
    if (!res.ok) return { ok: false }
    return { ok: true, json: await res.json() }
  } catch {
    return { ok: false }
  } finally {
    clearTimeout(giveUp)
    opts.signal?.removeEventListener('abort', cancel)
  }
}

/** What one lookup came to, for the line under the field. */
export type AddressLookup = {
  /**
   * 'found': suggestions to show. 'none': Photon answered and nothing fits.
   * 'failed': offline, or no answer in time — on one bar of signal.
   * 'unavailable': an answer came, and it was no: the deployment has no
   * Geoapify key, or Geoapify refused or garbled its reply. The phone has
   * signal, and "No signal" would send the person looking for a bar they
   * already have. 'skipped':
   * never asked, because too little of a street has been typed or a test
   * runner is driving the browser; the field says nothing then.
   */
  status: 'found' | 'none' | 'failed' | 'unavailable' | 'skipped'
  suggestions: Array<AddressSuggestion>
}

/**
 * What the line under the field keeps when a lookup is called off (Escape
 * closing the list, a pick): an answer already in stays, and "Searching…"
 * goes, because nothing is being searched any more. Left, it would read
 * "Searching…" until the text next changed.
 */
export function lookupStatusAfterCancel<T extends { status: string }>(
  lookup: T | null,
): T | null {
  return lookup?.status === 'searching' ? null : lookup
}

/** Whether what was typed would be looked up at all: enough of a street,
 * and lookups allowed. Lets the field say "Searching…" only when it is. */
export function addressLookupWanted(typed: string): boolean {
  return networkLookupsAllowed() && streetQueryOf(typed) !== null
}

/**
 * Suggestions for what was typed, and how the asking went. Never throws.
 * `ask` is `useSuggestStreets()` (src/lib/addressService.ts).
 */
export async function lookUpAddresses(
  query: string,
  opts: { signal?: AbortSignal; biasState?: string; ask: SuggestStreets },
): Promise<AddressLookup> {
  const street = streetQueryOf(query)
  if (street === null || !networkLookupsAllowed()) {
    return { status: 'skipped', suggestions: [] }
  }
  if (isOffline()) return { status: 'failed', suggestions: [] }
  // Given up on after a few seconds: on a site with one bar, a stalled
  // request would otherwise leave the person waiting on a list that is never
  // coming, when typing the rest by hand is quicker.
  const reply = await askWithin(
    () => opts.ask({ street, biasState: opts.biasState }),
    { timeoutMs: REQUEST_TIMEOUT_MS, signal: opts.signal },
  )
  if (reply === 'no-answer') return { status: 'failed', suggestions: [] }
  if (reply.status !== 'ok') return { status: 'unavailable', suggestions: [] }
  const suggestions = suggestionsFrom(reply.streets, query, opts.biasState)
  return { status: suggestions.length > 0 ? 'found' : 'none', suggestions }
}

/** The indefinite article for a state code as it is read aloud: "an NT",
 * "a WA". */
const AN_STATES = new Set(['ACT', 'NSW', 'NT', 'SA'])

/**
 * The postcode's own state when it disagrees with the state chosen, for a
 * quiet hint under the fields. Prod has "Darwin 2209" and "Fannybay WA 0810".
 *
 * Only a hint: a handful of border towns really do use the neighbour's
 * postcodes (Barooga NSW is 3644), so it never stops a save.
 */
export function postcodeStateHint(
  postcode: string,
  state: string,
): { state: string; message: string } | null {
  const own = stateOfPostcode(postcode)
  if (own === undefined || own === state.trim().toUpperCase()) return null
  const article = AN_STATES.has(own) ? 'an' : 'a'
  return {
    state: own,
    message: `${postcode.trim()} is ${article} ${own} postcode.`,
  }
}
