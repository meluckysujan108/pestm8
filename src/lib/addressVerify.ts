import { editDistance } from '../../convex/lib/contactNames'
import { stateOfPostcode } from '../../convex/lib/postcodes'
import {
  SHORT_FORMS,
  STREET_TYPES,
  isOffline,
  networkLookupsAllowed,
  photonStreetsOf,
  postcodeStateHint,
  splitHouseToken,
} from '#/lib/addressLookup'
import { askWithin } from '#/lib/addressService'
import { AU_STATES } from '#/lib/au'
import type { CheckStreet, MapStreet } from '#/lib/addressService'
import { normaliseForSearch } from '#/lib/searchMatch'

/**
 * The checks an address gets before a form saves it (field verification).
 *
 * Three kinds, kept apart because they fail differently:
 * - `addressErrors`: the one thing that can never work, a postcode that is not
 *   four digits. Synchronous, and the only check that blocks a save.
 * - `checkAddressOffline`: the suburb, state and postcode against each other,
 *   from G-NAF's suburb tables (src/lib/localities, built by
 *   scripts/build-localities.mjs). No network: a technician at a door with
 *   one bar still gets them. Warnings only.
 * - `checkStreetOnline`: whether the map knows the street in that suburb.
 *   Geoapify, through Convex (convex/addressLookup.ts), given up on after 3
 *   seconds. Anything short of a clear answer says nothing. Warnings only.
 *
 * Every warning is worded as "couldn't find" or "usually", never "wrong":
 * the person at the door is looking at the letterbox, and a new estate can be
 * missing from the map and the tables for a year. The form shows them above
 * Save and lets the second press save anyway.
 *
 * The offline checks run at save on the four fields as they are then, even
 * after a suggestion was picked: a browser's or password manager's autofill
 * can rewrite the suburb and postcode after the pick. `addressSignature` says
 * whether they still hold what was picked; when they do not, the address is
 * treated as typed by hand and the street check runs too
 * (`checkAddressAtSave`).
 */

export type AddressValue = {
  addressLine: string
  suburb: string
  state: string
  postcode: string
}

export type AddressField = keyof AddressValue

export type AddressIssue = {
  /** The field the issue is shown against, and focused for. */
  field: AddressField
  /** 'error' blocks the save; 'warning' asks for a second press. */
  level: 'error' | 'warning'
  /** A whole sentence for the person typing. */
  message: string
  /** A one-tap fix: the button's words, and what it puts in the fields. */
  fix?: { label: string; patch: Partial<AddressValue> }
}

export type StreetCheck = {
  /**
   * 'found': the map has the street in that suburb. 'not-found': the map
   * knows the suburb and not the street, or has the street only in other
   * suburbs of the city typed as the suburb (with `issue`). 'unchecked': no
   * clear answer — offline, blocked, slow, a test runner driving the browser,
   * too little typed, or the map does not know the suburb either.
   */
  status: 'found' | 'not-found' | 'unchecked'
  issue?: AddressIssue
}

const STATE_CODES: ReadonlySet<string> = new Set(AU_STATES.map((s) => s.code))

function stateCode(raw: string): string {
  const code = raw.trim().toUpperCase()
  return STATE_CODES.has(code) ? code : ''
}

// ---------------------------------------------------------------------------
// Hard errors

/**
 * The problems that stop a save, as the person types: only a postcode that is
 * not four digits, which no address can have. Blank is the form's business.
 *
 * The NT's and the ACT's postcodes start with a 0 that people drop ("810"),
 * so a three-digit one that becomes the chosen state's with the 0 back gets
 * that as its fix.
 */
export function addressErrors(value: AddressValue): Array<AddressIssue> {
  const typed = value.postcode.trim()
  if (typed === '' || /^\d{4}$/.test(typed)) return []

  const digits = typed.replace(/\s/g, '')
  const state = stateCode(value.state)
  let fixed: string | null = null
  if (/^\d{4}$/.test(digits)) fixed = digits
  else if (/^\d{3}$/.test(digits) && stateOfPostcode(`0${digits}`) === state) {
    fixed = `0${digits}`
  }

  const message =
    fixed !== null && fixed.startsWith('0') && !digits.startsWith('0')
      ? `A postcode has 4 digits. ${state} postcodes start with a 0.`
      : 'A postcode has 4 digits.'
  return [
    {
      field: 'postcode',
      level: 'error',
      message,
      ...(fixed !== null
        ? { fix: { label: `Use ${fixed}`, patch: { postcode: fixed } } }
        : {}),
    },
  ]
}

// ---------------------------------------------------------------------------
// The suburb tables

export type Locality = {
  /** As G-NAF has it: "Mount Lawley", "Fannie Bay", "O'Connor". */
  name: string
  /** `suburbKey(name)`. */
  key: string
  /** Every postcode street addresses in it use, the most used first. */
  postcodes: Array<string>
}

export type LocalityTable = {
  state: string
  /** In the table's order: the most addresses first. */
  all: Array<Locality>
  /** `suburbKey` → every locality with that key. Two can share one: NSW has
   * one Punchbowl in 2196 and another in 2460. */
  byKey: Map<string, Array<Locality>>
  /** Every postcode any street address in the state uses. One that is not
   * here is a PO-box or large-customer postcode (Perth 6001, Midland 6936),
   * which is never taken as a mistake. */
  postcodes: Set<string>
}

/** How suburb names get shortened, both in what is typed and in G-NAF's own
 * names (it has "Mt Liebig" and "Mount Lawley", "St Kilda" and no Saints). */
const SUBURB_SHORT_FORMS: Readonly<Record<string, string>> = {
  mt: 'mount',
  st: 'saint',
  nth: 'north',
  sth: 'south',
}

/** A compass point cut to its letter, which only means that at the start:
 * "W Perth" is West Perth, and it is a letter away from Perth, which a
 * near-miss match would otherwise offer instead. */
const LEADING_SHORT_FORMS: ReadonlyMap<string, string> = new Map([
  ['e', 'east'],
  ['n', 'north'],
  ['s', 'south'],
  ['w', 'west'],
])

export function suburbWords(name: string): Array<string> {
  return normaliseForSearch(name.replace(/['’]/g, ''))
    .split(/\s+/)
    .filter(Boolean)
    .map((word, i) => {
      const leading = i === 0 ? LEADING_SHORT_FORMS.get(word) : undefined
      if (leading) return leading
      return SUBURB_SHORT_FORMS[word] ?? word
    })
}

/**
 * A suburb name compared the way people type it: case, spaces, hyphens,
 * apostrophes, "Mt"/"Mount", "St"/"Saint", "Nth"/"Sth" and a leading
 * "W"/"West" (and the other compass points) set aside. "Mt Lawley", "mount
 * lawley" and "MountLawley" are one key.
 */
export function suburbKey(name: string): string {
  return suburbWords(name).join('')
}

/** One table's text ("<name> <postcode> <postcode>…" a line) as a table. */
export function parseLocalities(state: string, text: string): LocalityTable {
  const all: Array<Locality> = []
  const byKey = new Map<string, Array<Locality>>()
  const postcodes = new Set<string>()
  for (const line of text.split('\n')) {
    const match = /^(.*?)((?: \d{4})+)$/.exec(line.trim())
    if (!match) continue
    const locality = {
      name: match[1],
      key: suburbKey(match[1]),
      postcodes: match[2].trim().split(' '),
    }
    all.push(locality)
    byKey.set(locality.key, [...(byKey.get(locality.key) ?? []), locality])
    for (const postcode of locality.postcodes) postcodes.add(postcode)
  }
  return { state, all, byKey, postcodes }
}

/**
 * One chunk per state, fetched the first time that state is checked: a WA
 * business never downloads NSW's 70 KB. The service worker keeps every chunk
 * it has fetched, so a table once loaded works with no signal.
 */
const TABLES = import.meta.glob<string>('./localities/*.ts', {
  import: 'default',
})

const tables = new Map<string, Promise<LocalityTable | null>>()

/**
 * A state's suburb table, or null for a state code there is none for, or a
 * chunk that could not be fetched (offline before it was ever loaded; the
 * next call tries again). Never rejects.
 *
 * Call it early — when a form opens, with the business's state — so the
 * table is in hand by the time Save is pressed.
 */
export function loadLocalities(state: string): Promise<LocalityTable | null> {
  const code = stateCode(state)
  const load = TABLES[`./localities/${code}.ts`] as
    (() => Promise<string>) | undefined
  if (!code || !load) return Promise.resolve(null)
  let table = tables.get(code)
  if (!table) {
    table = load().then(
      (text) => parseLocalities(code, text),
      () => {
        tables.delete(code)
        return null
      },
    )
    tables.set(code, table)
  }
  return table
}

type SuburbMatch =
  /** The suburb itself. */
  | { kind: 'exact'; localities: Array<Locality> }
  /**
   * The city's name for its centre, which G-NAF names differently: "Darwin"
   * for Darwin City, "Palmerston" for Palmerston City, "Canberra" for any of
   * the ACT. Accepted, and its postcode is not questioned.
   */
  | { kind: 'alias'; localities: Array<Locality> }

function findSuburb(table: LocalityTable, typed: string): SuburbMatch | null {
  const key = suburbKey(typed)
  if (key === '') return null
  const exact = table.byKey.get(key)
  if (exact) return { kind: 'exact', localities: exact }
  const city = table.byKey.get(`${key}city`)
  if (city) return { kind: 'alias', localities: city }
  if (table.state === 'ACT' && key === 'canberra') {
    return { kind: 'alias', localities: [] }
  }
  return null
}

/** The rows `withinDistance` works in, kept between calls: one suburb is
 * compared with a couple of thousand. Grown for a longer name. */
let distanceRows = [new Int32Array(64), new Int32Array(64), new Int32Array(64)]

/**
 * `editDistance(a, b)` when that is `max` or less, else `max + 1`: the same
 * count (a swap of neighbours is one edit), made quick for `closestSuburb`.
 * A suburb that isn't in the table is compared with every one of about its
 * length, 1,800 of NSW's 4,415, and nearly all are nothing like it. So it
 * works in three reused rows rather than a new table a pair, and gives up
 * as soon as every count in a row is over `max`: a row's smallest count
 * never goes down in the rows after it, a swap included.
 */
export function withinDistance(a: string, b: string, max: number): number {
  const over = max + 1
  if (Math.abs(a.length - b.length) > max) return over
  const width = b.length + 1
  if (distanceRows[0].length < width) {
    distanceRows = distanceRows.map(() => new Int32Array(width * 2))
  }
  // Two rows back, the last row, and this one.
  let [back, last, row] = distanceRows
  for (let j = 0; j < width; j++) last[j] = j
  for (let i = 1; i <= a.length; i++) {
    const letter = a.charCodeAt(i - 1)
    const before = i > 1 ? a.charCodeAt(i - 2) : -1
    row[0] = i
    let least = i
    for (let j = 1; j < width; j++) {
      const theirs = b.charCodeAt(j - 1)
      let d = last[j - 1] + (letter === theirs ? 0 : 1)
      if (last[j] + 1 < d) d = last[j] + 1
      if (row[j - 1] + 1 < d) d = row[j - 1] + 1
      if (
        i > 1 &&
        j > 1 &&
        letter === b.charCodeAt(j - 2) &&
        before === theirs &&
        back[j - 2] + 1 < d
      ) {
        d = back[j - 2] + 1
      }
      row[j] = d
      if (d < least) least = d
    }
    if (least > max) return over
    ;[back, last, row] = [last, row, back]
  }
  return Math.min(last[b.length], over)
}

/** Each locality's `suburbWords`, worked out the first time a guess needs
 * them rather than for every name in the table each time. */
const localityWords = new WeakMap<Locality, Array<string>>()

function wordsOf(locality: Locality): Array<string> {
  let words = localityWords.get(locality)
  if (!words) {
    words = suburbWords(locality.name)
    localityWords.set(locality, words)
  }
  return words
}

/**
 * The suburb most likely meant, in one state's table, or null. A slip of a
 * letter or two ("Fanny Bay", "Fannybay" for Fannie Bay; one for a short
 * name), else the one suburb whose name starts with what was typed
 * ("Fannie"). Where two are equally close, the one more people live in.
 *
 * The postcode typed, when it is one of this state's, goes first: of the
 * close names, one whose addresses use it beats a closer one whose do not.
 * "Artadale 6156" is Attadale, not Armadale.
 *
 * Exported for the tests.
 */
export function closestSuburb(
  table: LocalityTable,
  typed: string,
  postcode: string,
): Locality | null {
  const key = suburbKey(typed)
  if (key.length < 4) return null
  const allowed = key.length <= 7 ? 1 : 2
  const typedPostcode = table.postcodes.has(postcode) ? postcode : ''
  let best: Locality | null = null
  let bestScore = Infinity
  for (const locality of table.all) {
    if (Math.abs(locality.key.length - key.length) > allowed) continue
    const distance = withinDistance(key, locality.key, allowed)
    if (distance > allowed) continue
    const uses = typedPostcode !== '' && locality.postcodes.includes(postcode)
    const score = uses ? distance : distance + allowed + 1
    if (score < bestScore) {
      best = locality
      bestScore = score
    }
  }
  if (best) return best

  // Only when exactly one suburb starts that way: "Mount" alone names
  // dozens, and guessing one is worse than saying nothing.
  const words = suburbWords(typed)
  const starting = table.all.filter((locality) => {
    const theirs = wordsOf(locality)
    return (
      theirs.length > words.length && words.every((w, i) => theirs[i] === w)
    )
  })
  return starting.length === 1 ? starting[0] : null
}

/** The one locality in the table whose addresses use the postcode, or null
 * when none does or several do (6050 is Mount Lawley, Menora and
 * Coolbinia). */
function onlyLocalityUsing(
  table: LocalityTable,
  postcode: string,
): Locality | null {
  if (!table.postcodes.has(postcode)) return null
  const using = table.all.filter((l) => l.postcodes.includes(postcode))
  return using.length === 1 ? using[0] : null
}

/** "usually 6050", "usually 2196 or 2460". */
function usualPostcodes(postcodes: Array<string>): string {
  if (postcodes.length === 1) return postcodes[0]
  return `${postcodes.slice(0, -1).join(', ')} or ${postcodes[postcodes.length - 1]}`
}

function possessive(name: string): string {
  return /s$/i.test(name) ? `${name}'` : `${name}'s`
}

/** The locality of exactly that name in a state, or null. */
async function localityIn(
  state: string,
  typed: string,
): Promise<Locality | null> {
  const table = await loadLocalities(state)
  const match = table ? findSuburb(table, typed) : null
  return match?.localities[0] ?? null
}

/**
 * Where else a suburb of exactly that name is: the work area first, then the
 * rest in order. Loads the other tables, so only called when the suburb is
 * in neither the state chosen nor the postcode's.
 */
async function elsewhere(
  typed: string,
  skip: Array<string>,
  workState: string,
): Promise<{ state: string; locality: Locality } | null> {
  const order = [workState, ...AU_STATES.map((s) => s.code)].filter(
    (code, i, all) =>
      code !== '' && !skip.includes(code) && all.indexOf(code) === i,
  )
  for (const state of order) {
    const locality = await localityIn(state, typed)
    if (locality) return { state, locality }
  }
  return null
}

/**
 * The warnings for the suburb, state and postcode as they are now, from the
 * suburb tables alone: no network, never throws, never an error.
 *
 * - The address is outside the work area (`workState`, the business's own).
 * - The postcode is another state's: "2209 is an NSW postcode." The fix is
 *   the suburb's own postcode when the suburb is in the state chosen (the
 *   state was right: prod has "Darwin 2209"), else the postcode's state
 *   (the state was left on its default: "Fannie Bay WA 0820"). The
 *   postcode's state too when both states have a suburb of that name and
 *   the postcode is the other one's ("Casuarina WA 0810").
 * - The suburb is not in the state chosen: "Did you mean Fannie Bay?", or
 *   "Mount Lawley is in WA.", or the one suburb the postcode is, or that it
 *   could not be found at all.
 * - The postcode is not the suburb's: "Mount Lawley's postcode is usually
 *   6050." A suburb whose addresses use several postcodes accepts any of
 *   them, and a postcode no street address in the state uses (a PO box's) is
 *   never questioned.
 *
 * A table that cannot be loaded leaves out the checks that need it.
 */
export async function checkAddressOffline(
  value: AddressValue,
  opts: { workState?: string },
): Promise<Array<AddressIssue>> {
  const issues: Array<AddressIssue> = []
  const suburb = value.suburb.trim()
  const postcode = value.postcode.trim()
  const validPostcode = /^\d{4}$/.test(postcode)
  const postcodeState = validPostcode ? stateOfPostcode(postcode) : undefined
  const state = stateCode(value.state) || (postcodeState ?? '')
  const workState = stateCode(opts.workState ?? '')

  if (state && workState && state !== workState) {
    issues.push({
      field: 'state',
      level: 'warning',
      message: `This address is in ${state} — outside ${workState}, where you work.`,
    })
  }
  if (!state) return issues

  const table = await loadLocalities(state)
  const match = table && suburb ? findSuburb(table, suburb) : null

  // The postcode is another state's.
  let movedTo: string | null = null
  const hint = validPostcode ? postcodeStateHint(postcode, state) : null
  if (hint) {
    const own = match?.localities[0]
    const known = match?.localities.some((l) => l.postcodes.includes(postcode))
    // A place whose addresses use the neighbour's postcode, and that G-NAF
    // files under this state with it, is right as typed: Amata SA is 0872,
    // Wallaroo NSW 2618. (Barooga NSW, 3644, is filed under VIC only, and
    // costs its addresses one "Save anyway".)
    //
    // A suburb of the same name in the postcode's state, with that postcode,
    // is the place meant, and the state was left on its default: "Casuarina
    // WA 0810" is Casuarina NT. Its namesake here (Casuarina WA, 6167) is a
    // Perth suburb 2,600 km away, so its postcode is not the fix.
    if (!known) {
      const there = own ? await loadLocalities(hint.state) : null
      const namesake = there
        ? findSuburb(there, suburb)?.localities.find((l) =>
            l.postcodes.includes(postcode),
          )
        : undefined
      if (namesake) {
        movedTo = hint.state
        issues.push({
          field: 'postcode',
          level: 'warning',
          message: `${hint.message} ${namesake.name} ${hint.state} uses it.`,
          fix: { label: `Use ${hint.state}`, patch: { state: hint.state } },
        })
      } else if (own) {
        const name = match.kind === 'alias' ? suburb : own.name
        issues.push({
          field: 'postcode',
          level: 'warning',
          message: `${hint.message} ${possessive(name)} is usually ${usualPostcodes(own.postcodes)}.`,
          fix: {
            label: `Use ${own.postcodes[0]}`,
            patch: { postcode: own.postcodes[0] },
          },
        })
      } else {
        movedTo = hint.state
        issues.push({
          field: 'postcode',
          level: 'warning',
          message: hint.message,
          fix: { label: `Use ${hint.state}`, patch: { state: hint.state } },
        })
      }
    }
  }

  if (!table || !suburb) return issues

  if (!match) {
    const issue = await suburbIssue(table, suburb, {
      postcode: validPostcode ? postcode : '',
      postcodeState: postcodeState ?? '',
      workState,
      movedTo,
    })
    if (issue) issues.push(issue)
    return issues
  }

  // The postcode is not the suburb's, within the one state.
  if (
    match.kind === 'exact' &&
    validPostcode &&
    postcodeState === state &&
    table.postcodes.has(postcode) &&
    !match.localities.some((l) => l.postcodes.includes(postcode))
  ) {
    const locality = match.localities[0]
    const postcodes = [...new Set(match.localities.flatMap((l) => l.postcodes))]
    issues.push({
      field: 'postcode',
      level: 'warning',
      message: `${possessive(locality.name)} postcode is usually ${usualPostcodes(postcodes)}.`,
      fix: {
        label: `Use ${postcodes[0]}`,
        patch: { postcode: postcodes[0] },
      },
    })
  }
  return issues
}

/** Why a suburb that is not in the chosen state's table may be wrong, and
 * the fix, or null to say nothing. */
async function suburbIssue(
  table: LocalityTable,
  suburb: string,
  opts: {
    postcode: string
    postcodeState: string
    workState: string
    movedTo: string | null
  },
): Promise<AddressIssue | null> {
  const state = table.state
  const postcodeState = opts.postcodeState !== state ? opts.postcodeState : ''

  // The same name in the postcode's own state beats a near miss here:
  // "Fannie Bay WA 0820" is Fannie Bay NT with the state left on WA.
  const inPostcodeState = postcodeState
    ? await localityIn(postcodeState, suburb)
    : null
  const close = inPostcodeState
    ? null
    : closestSuburb(table, suburb, opts.postcode)
  if (close) {
    return {
      field: 'suburb',
      level: 'warning',
      message: `Could not find ${suburb} in ${state}. Did you mean ${close.name}?`,
      fix: { label: `Use ${close.name}`, patch: { suburb: close.name } },
    }
  }

  const found = inPostcodeState
    ? { state: postcodeState, locality: inPostcodeState }
    : await elsewhere(suburb, [state, postcodeState], opts.workState)
  if (found) {
    // Already said by the postcode's warning, whose fix is the same.
    if (found.state === opts.movedTo) return null
    return {
      field: 'suburb',
      level: 'warning',
      message: `${found.locality.name} is in ${found.state}, not ${state}.`,
      fix: { label: `Use ${found.state}`, patch: { state: found.state } },
    }
  }

  // A near miss in the postcode's state: "Fannybay WA 0810".
  const there = postcodeState ? await loadLocalities(postcodeState) : null
  const closeThere = there ? closestSuburb(there, suburb, opts.postcode) : null
  if (closeThere) {
    return {
      field: 'suburb',
      level: 'warning',
      message: `Could not find ${suburb} in ${state}. Did you mean ${closeThere.name}, ${postcodeState}?`,
      fix: {
        label: `Use ${closeThere.name} ${postcodeState}`,
        patch: { suburb: closeThere.name, state: postcodeState },
      },
    }
  }

  // Nothing like the name, but the postcode is one suburb's alone: an
  // estate's name, or what the locals call it ("Dianella Heights 6059").
  // Offered as the postcode's suburb, so it reads as a guess.
  const usingPostcode = onlyLocalityUsing(table, opts.postcode)
  if (usingPostcode) {
    return {
      field: 'suburb',
      level: 'warning',
      message: `Could not find ${suburb} in ${state}. ${opts.postcode} is ${possessive(usingPostcode.name)} postcode.`,
      fix: {
        label: `Use ${usingPostcode.name}`,
        patch: { suburb: usingPostcode.name },
      },
    }
  }

  return {
    field: 'suburb',
    level: 'warning',
    message: `Could not find a suburb called ${suburb} in ${state}.`,
  }
}

// ---------------------------------------------------------------------------
// Street names

/** The long form of each street type, so "Walcott St" and "Walcott Street"
 * are one street. */
const STREET_TYPE_LONG: Readonly<Record<string, string>> = {
  av: 'avenue',
  ave: 'avenue',
  blvd: 'boulevard',
  bvd: 'boulevard',
  cct: 'circuit',
  cir: 'circle',
  cl: 'close',
  cr: 'crescent',
  cres: 'crescent',
  crt: 'court',
  ct: 'court',
  dr: 'drive',
  dve: 'drive',
  esp: 'esplanade',
  fwy: 'freeway',
  gdns: 'gardens',
  gr: 'grove',
  hwy: 'highway',
  ln: 'lane',
  pde: 'parade',
  pkwy: 'parkway',
  pl: 'place',
  prom: 'promenade',
  pwy: 'parkway',
  rd: 'road',
  sq: 'square',
  st: 'street',
  tce: 'terrace',
  wy: 'way',
}

/**
 * A street's name read the same way whoever wrote it: the words that name it
 * with their short forms spelled out ("East Pt" → east point, "3rd" →
 * third, a leading "St" → saint), and its type in full ("Rd" → road, '' when
 * none was typed). Stops at the type, so "Walcott St Mt Lawley" typed all in
 * the one field is Walcott Street. `words` is how many of the words typed
 * that took, for sending only the street.
 */
export function readStreetName(street: string): {
  name: string
  type: string
  words: Array<string>
} {
  const typed = normaliseForSearch(street.replace(/['’]/g, ''))
    .split(/\s+/)
    .filter(Boolean)
  const name: Array<string> = []
  let type = ''
  let used = 0
  for (const word of typed) {
    used += 1
    if (name.length > 0 && word !== 'the' && STREET_TYPES.has(word)) {
      type = STREET_TYPE_LONG[word] ?? word
      break
    }
    // "The Esplanade" is Esplanade.
    if (name.length === 0 && word === 'the') continue
    if (name.length === 0 && word === 'st') name.push('saint')
    else name.push(SHORT_FORMS[word] ?? word)
  }
  return { name: name.join(' '), type, words: typed.slice(0, used) }
}

/**
 * What an address has to keep for a picked suggestion to still stand: the
 * street's name (no house, unit or lot number, and "St" the same as
 * "Street"), the suburb, the state and the postcode. Fixing the house number
 * after a pick keeps it; autofill changing the suburb or postcode does not.
 */
export function addressSignature(value: AddressValue): string {
  const { street } = splitHouseToken(value.addressLine)
  const { name, type } = readStreetName(street)
  return [
    `${name} ${type}`.trim(),
    suburbKey(value.suburb),
    value.state.trim().toUpperCase(),
    value.postcode.trim(),
  ].join('|')
}

/** Whether the address is still the suggestion picked for it, if any. */
export function stillAsPicked(
  picked: AddressValue | null | undefined,
  now: AddressValue,
): boolean {
  return !!picked && addressSignature(picked) === addressSignature(now)
}

// ---------------------------------------------------------------------------
// The street check

/** Short: it runs while Save waits. A slow answer is no answer. */
const STREET_CHECK_TIMEOUT_MS = 3000

/**
 * What is asked about the street in the suburb, or null when there is too
 * little to ask about. Only the street's name, the suburb and the state are
 * sent: never the house, unit or lot number.
 */
export function streetCheckArgs(
  value: AddressValue,
  workState?: string,
): { street: string; suburb: string; state?: string } | null {
  const { street } = splitHouseToken(value.addressLine)
  const { name, words } = readStreetName(street)
  const suburb = value.suburb.replace(/\s+/g, ' ').trim()
  // A number still among the words is a house or unit not read as one ("3,
  // 12 …", "Townhouse 3 12 …"): it would be sent, and the street it is in
  // front of would not be found. "3rd Avenue" is a street.
  if (
    words.some((word) => /\d/.test(word) && !/^\d+(?:st|nd|rd|th)$/.test(word))
  ) {
    return null
  }
  if (name.replace(/[^\p{L}\p{N}]/gu, '').length < 3 || suburb === '') {
    return null
  }
  const state =
    stateCode(value.state) ||
    stateOfPostcode(value.postcode) ||
    stateCode(workState ?? '')
  return { street: words.join(' '), suburb, ...(state ? { state } : {}) }
}

type StreetName = { name: string; type: string }

/** Whether `short` is written as a shortening of `long`: its first letter,
 * then the rest of its letters in order ("pd" of parade, "crt" of court). */
function shortens(short: string, long: string): boolean {
  if (short.length < 2 || short.length >= long.length) return false
  if (short[0] !== long[0]) return false
  let at = 0
  for (const letter of long) {
    if (at < short.length && letter === short[at]) at += 1
  }
  return at === short.length
}

/**
 * The typed street's name as it is compared with one of the map's, spaces
 * aside ("Mc Donald" is McDonald). When no type was read, a last word that
 * shortens the map street's own type is its type and not part of the name:
 * "Marine Pd", in no list, is Marine Parade. Only its own type: "Kings
 * Park", with no type, is not Kings Street.
 */
function typedNameFor(typed: StreetName, theirs: StreetName): string {
  const words = typed.name.split(' ')
  const cut =
    !typed.type &&
    words.length > 1 &&
    shortens(words[words.length - 1], theirs.type)
  return (cut ? words.slice(0, -1) : words).join('')
}

/** One street, however it was written: the same name, and the same type
 * when both have one. */
function sameStreet(typed: StreetName, theirs: StreetName): boolean {
  return (
    typedNameFor(typed, theirs) === theirs.name.replace(/\s/g, '') &&
    (!typed.type || !theirs.type || typed.type === theirs.type)
  )
}

/** "North Perth", "North Perth and Mount Lawley", "A, B and C". */
function listed(names: Array<string>): string {
  if (names.length === 1) return names[0]
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
}

/** A Photon structured reply read against what was typed: the fixtures'
 * tests, which hold the rules below. */
export function readStreetCheck(
  json: unknown,
  value: AddressValue,
  workState?: string,
): StreetCheck {
  return readStreetCheckOf(
    { streets: photonStreetsOf(json), areas: [] },
    value,
    workState,
  )
}

/**
 * The streets the map sent back, read against what was typed. Pure.
 * `areas` are the places it matched with no street: the suburb is known to
 * the map, even with none of its streets in the reply.
 *
 * Photon matches the suburb loosely and the state not at all, and when it
 * cannot find the street it sends other streets instead: the nearest spelling
 * ("Walcot Street" brings Walcott Street), other streets in the suburb, or
 * streets in a town of that name in another state. So:
 * - found: a street of the same name (type too, when both have one) in the
 *   state, in the typed suburb: its district, not the city around it. Every
 *   street in metro Perth has the city Perth, so Walcott Street, in North
 *   Perth and Mount Lawley, is not found in the suburb Perth.
 * - not-found, when the suburb typed is only the city the street is in
 *   ("Walcott St, Perth"): the warning names the suburbs it is in.
 * - not-found: no such street, and at least one street back from the typed
 *   suburb in the state — the map knows the suburb, and not the street. A
 *   close street there is offered as the fix.
 * - unchecked otherwise: the map does not know the suburb (a new estate), or
 *   has the street only in a neighbouring suburb (a street on a boundary is
 *   filed under one side), or the request would not have been sent.
 */
export function readStreetCheckOf(
  reply: { streets: Array<MapStreet>; areas: Array<string> },
  value: AddressValue,
  workState?: string,
): StreetCheck {
  const { token, street: typedStreet } = splitHouseToken(value.addressLine)
  const typed = readStreetName(typedStreet)
  const state =
    stateCode(value.state) ||
    stateOfPostcode(value.postcode) ||
    stateCode(workState ?? '')
  const suburb = suburbKey(value.suburb)
  if (!typed.name || !suburb || !state || streetCheckArgs(value) === null) {
    return { status: 'unchecked' }
  }

  // "Darwin" is what everyone calls Darwin City, the map's name for it.
  const isTypedSuburb = (name: string) => {
    const key = suburbKey(name)
    return key !== '' && (key === suburb || key === `${suburb}city`)
  }

  const inSuburb: Array<{ street: string } & StreetName> = []
  /** The suburbs the street is in, when the suburb typed is their city. */
  const inCity: Array<string> = []
  let elsewhereInState = false
  for (const place of reply.streets) {
    if (place.state !== state) continue
    const theirs = readStreetName(place.street)
    if (sameStreet(typed, theirs)) {
      if (place.places.some(isTypedSuburb)) return { status: 'found' }
      elsewhereInState = true
      if (isTypedSuburb(place.city) && !inCity.includes(place.suburb)) {
        inCity.push(place.suburb)
      }
    }
    // The suburb itself, not the city around it: a street back from
    // "Perth" as the city of a Mount Lawley street says nothing about the
    // suburb Perth.
    if (isTypedSuburb(place.suburb)) {
      inSuburb.push({ street: place.street, ...theirs })
    }
  }

  const shown = typedStreet.replace(/\s+/g, ' ').trim()
  const where = value.suburb.replace(/\s+/g, ' ').trim()
  // No fix: the map's suburbs are not always G-NAF's, and which one is right
  // is for the person at the door.
  if (inCity.length > 0) {
    return {
      status: 'not-found',
      issue: {
        field: 'suburb',
        level: 'warning',
        message: `Could not find ${shown} in ${where} itself on the map, only in ${listed(inCity)}.`,
      },
    }
  }
  const suburbKnown = inSuburb.length > 0 || reply.areas.some(isTypedSuburb)
  if (elsewhereInState || !suburbKnown) return { status: 'unchecked' }

  const close = closestStreet(typed, inSuburb)
  const line = close ? (token ? `${token} ${close}` : close) : null
  return {
    status: 'not-found',
    issue: {
      field: 'addressLine',
      level: 'warning',
      message: close
        ? `Could not find ${shown} in ${where} on the map. Did you mean ${close}?`
        : `Could not find ${shown} in ${where} on the map.`,
      ...(line
        ? { fix: { label: `Use ${close}`, patch: { addressLine: line } } }
        : {}),
    },
  }
}

/** The street back from the suburb most likely meant: the same name with
 * another type ("Walcott Road" for Walcott Street), or a slip of a letter or
 * two in the name ("Felisia Crt" for Felicia Court). */
function closestStreet(
  typed: StreetName,
  found: Array<{ street: string } & StreetName>,
): string | null {
  let best: string | null = null
  let bestDistance = Infinity
  for (const street of found) {
    const key = typedNameFor(typed, street)
    const allowed = key.length <= 5 ? 1 : 2
    const distance = editDistance(key, street.name.replace(/\s/g, ''))
    if (distance <= allowed && distance < bestDistance) {
      best = street.street
      bestDistance = distance
    }
  }
  return best
}

/**
 * Whether the map has the typed street in the typed suburb. Never throws, and
 * never says more than it knows: offline, refused, slower than 3 seconds, a
 * test runner driving the browser (`networkLookupsAllowed`), or too little
 * typed are all 'unchecked', with no issue. `ask` is `useCheckStreet()`.
 */
export async function checkStreetOnline(
  value: AddressValue,
  opts: { signal?: AbortSignal; workState?: string; ask: CheckStreet },
): Promise<StreetCheck> {
  const args = streetCheckArgs(value, opts.workState)
  if (!args || !networkLookupsAllowed() || isOffline()) {
    return { status: 'unchecked' }
  }
  const reply = await askWithin(() => opts.ask(args), {
    signal: opts.signal,
    timeoutMs: STREET_CHECK_TIMEOUT_MS,
  })
  if (reply === 'no-answer' || reply.status !== 'ok') {
    return { status: 'unchecked' }
  }
  return readStreetCheckOf(reply, value, opts.workState)
}

/**
 * Every warning for an address at save: the offline checks always, and the
 * street check when the address is not (or is no longer) a picked
 * suggestion. `picked` is the value `AddressLookupInput`'s `onPick` last
 * gave, or null. Never throws; `addressErrors` is separate, and synchronous.
 */
export async function checkAddressAtSave(
  value: AddressValue,
  opts: {
    workState?: string
    picked?: AddressValue | null
    signal?: AbortSignal
    ask: CheckStreet
  },
): Promise<Array<AddressIssue>> {
  const [offline, street] = await Promise.all([
    checkAddressOffline(value, opts).catch(() => []),
    stillAsPicked(opts.picked, value)
      ? Promise.resolve<StreetCheck>({ status: 'unchecked' })
      : checkStreetOnline(value, opts).catch((): StreetCheck => ({
          status: 'unchecked',
        })),
  ])
  return street.issue ? [street.issue, ...offline] : offline
}
