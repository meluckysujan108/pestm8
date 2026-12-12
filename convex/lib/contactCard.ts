import { areaCodeOf, phoneKeys, phoneKind } from './contactKeys'
import { splitPersonName } from './xeroContact'

/**
 * A PestM8 client as a phone contact: one vCard 3.0 card, the version iPhone
 * Contacts reads and writes itself (docs/phone-contacts.md). Pure, so it runs
 * in the query that builds the feed and in tests alike.
 *
 * What goes on a card, and only that:
 * - the name (a business's as its company name);
 * - its numbers, each contact person's and site contact's labelled with their
 *   name, so caller ID says who is ringing;
 * - its emails, office and sites, and the client number;
 * - a link back to PestM8;
 * - where the card came from, in fields the card shows.
 *
 * No prices, job notes or ABN: a phone's contacts are synced to iCloud and
 * shared with other apps, and none of those belong there.
 *
 * Found on an iPhone, iOS 27.2 (tools/contacts-feed-spike/README.md):
 * - A NOTE is kept but never shown on a card from a CardDAV account, so where
 *   a card came from also goes in a labelled date the card does show.
 * - A business card is titled with its first phone number once opened. The
 *   list and search show the name.
 */

export type CardAddress = {
  addressLine: string
  suburb: string
  state: string
  postcode: string
}

export type CardPerson = {
  name: string
  role?: string
  phone?: string
  email?: string
}

export type CardClient = {
  id: string
  kind: 'person' | 'business'
  name: string
  clientNumber?: number
  phone?: string
  email?: string
  /** A business's own office or mailing address. */
  office?: CardAddress
  /** Its service sites, oldest first, each with whoever is on site. */
  sites: Array<
    CardAddress & { siteContactName?: string; siteContactPhone?: string }
  >
  /** A business's contact people, the main one first. */
  people: Array<CardPerson>
  /** The day it came into PestM8, as "YYYY-MM-DD" in the business's zone. */
  sinceDay: string
}

export type CardBusiness = {
  name: string
  /** Where a local number's area code comes from when a client gives none. */
  state?: string
  /** The page a card's link opens, or none on a deployment without one. */
  clientLink?: (client: CardClient) => string
}

export type Card = { id: string; etag: string; vcard: string }

export function contactCard(c: CardClient, biz: CardBusiness): Card {
  const lines = [
    'BEGIN:VCARD',
    'VERSION:3.0',
    'PRODID:-//PestM8//Phone contacts//EN',
    `UID:pestm8-${c.id}`,
  ]
  let item = 0
  const labelled = (prop: string, value: string, label: string) => {
    item += 1
    lines.push(
      `item${item}.${prop}:${value}`,
      `item${item}.X-ABLabel:${esc(label)}`,
    )
  }

  const name = oneLine(c.name) || 'Client'
  if (c.kind === 'business') {
    lines.push(
      `FN:${esc(name)}`,
      'N:;;;;',
      `ORG:${esc(name)}`,
      'X-ABShowAs:COMPANY',
    )
  } else {
    const { first, last } = splitPersonName(name)
    lines.push(`FN:${esc(name)}`, `N:${esc(last ?? '')};${esc(first)};;;`)
  }

  // The first state actually filled in: an office or site saved without one
  // has '' there, which would otherwise give every local number Perth's 08.
  const areaCode = areaCodeOf(
    [c.office?.state, ...c.sites.map((s) => s.state), biz.state].find((state) =>
      state?.trim(),
    ),
  )
  const numbersOf = (raw: string | undefined) => dialable(raw, areaCode)

  numbersOf(c.phone).forEach((n, i) => {
    const type = n.mobile ? 'CELL' : c.kind === 'business' ? 'WORK' : 'HOME'
    lines.push(
      `TEL;type=${type};type=VOICE${i === 0 ? ';type=pref' : ''}:${n.text}`,
    )
  })
  for (const p of c.people) {
    const who = oneLine(p.role ? `${p.name} (${p.role})` : p.name)
    for (const n of numbersOf(p.phone)) labelled('TEL;type=VOICE', n.text, who)
    const email = oneLine(p.email ?? '')
    if (email) labelled('EMAIL;type=INTERNET', esc(email), who)
  }
  c.sites.forEach((s, i) => {
    if (!s.siteContactPhone?.trim()) return
    const who = s.siteContactName?.trim() || 'On site'
    const where = c.sites.length > 1 ? `site ${i + 1}` : 'site'
    for (const n of numbersOf(s.siteContactPhone)) {
      labelled('TEL;type=VOICE', n.text, `${oneLine(who)} (${where})`)
    }
  })
  const email = oneLine(c.email ?? '')
  if (email) lines.push(`EMAIL;type=INTERNET;type=pref:${esc(email)}`)

  if (c.office) lines.push(`ADR;type=WORK:${address(c.office)}`)
  c.sites.forEach((s, i) =>
    labelled('ADR', address(s), c.sites.length > 1 ? `Site ${i + 1}` : 'Site'),
  )

  const link = biz.clientLink?.(c)
  if (link) labelled('URL', link, 'PestM8')
  if (/^\d{4}-\d{2}-\d{2}$/.test(c.sinceDay)) {
    labelled('X-ABDATE', c.sinceDay, 'In PestM8 since')
  }

  const number =
    c.clientNumber !== undefined ? ` Client #${c.clientNumber}.` : ''
  lines.push(
    `NOTE:${esc(`From PestM8, ${oneLine(biz.name)}.${number} Change details in PestM8: a change made here stays on this phone only.`)}`,
    'END:VCARD',
  )

  const vcard = lines.map(fold).join('\r\n') + '\r\n'
  return { id: c.id, etag: etagOf(vcard), vcard }
}

/**
 * A card's ETag. Any change to what the card says changes it, so a phone
 * fetches the card again; the same card gives the same tag on every request
 * and every server. Two 32-bit FNV-1a passes with different seeds, so an edit
 * that a phone misses would need both to collide.
 */
export function etagOf(text: string): string {
  return `"${fnv(text, 0x811c9dc5)}${fnv(text, 0x050c5d1f)}"`
}

/** A book's tag: changes when any card changes, comes or goes. */
export function ctagOf(
  cards: ReadonlyArray<Pick<Card, 'id' | 'etag'>>,
): string {
  return `"${cards.length}-${fnv(cards.map((c) => `${c.id}${c.etag}`).join('|'), 0x811c9dc5)}"`
}

function fnv(text: string, seed: number): string {
  let h = seed
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 16777619) >>> 0
  }
  return h.toString(16).padStart(8, '0')
}

/**
 * A phone field as numbers a phone can dial: a field holding two numbers
 * ("0412 345 678 / 9345 6789") is two, and a local number gets its area code,
 * so the phone can call it from anywhere and caller ID can match it. A field
 * PestM8's rules can't read is kept as typed rather than dropped.
 */
function dialable(
  raw: string | undefined,
  areaCode: string,
): Array<{ text: string; mobile: boolean }> {
  const typed = oneLine(raw ?? '')
  if (typed === '') return []
  const keys = phoneKeys(typed, areaCode)
  if (keys.length === 0) return [{ text: esc(typed), mobile: false }]
  return keys.map((key) => ({
    text: esc(spaced(key)),
    mobile: phoneKind(key) === 'mobile',
  }))
}

/** A number key as people write it: 0412 345 678, 08 9345 6789, 1300 123 456. */
function spaced(key: string): string {
  const d = key.replace(/^line:/, '')
  if (key.startsWith('+')) return key
  if (/^1[38]00\d{6}$/.test(d))
    return `${d.slice(0, 4)} ${d.slice(4, 7)} ${d.slice(7)}`
  if (/^13\d{4}$/.test(d))
    return `${d.slice(0, 2)} ${d.slice(2, 4)} ${d.slice(4)}`
  if (/^04\d{8}$/.test(d))
    return `${d.slice(0, 4)} ${d.slice(4, 7)} ${d.slice(7)}`
  if (/^0\d{9}$/.test(d))
    return `${d.slice(0, 2)} ${d.slice(2, 6)} ${d.slice(6)}`
  return d
}

function address(a: CardAddress): string {
  const part = (s: string) => esc(oneLine(s))
  return `;;${part(a.addressLine)};${part(a.suburb)};${part(a.state)};${part(a.postcode)};Australia`
}

/** Text as one line, and without control characters: a line break would end
 * the property, and the rest can't go into the XML a phone fetches the card
 * in. A break of any kind (a spreadsheet cell's vertical tab, say) becomes a
 * space; anything else of the kind goes. */
function oneLine(s: string): string {
  return s
    .replace(/[\r\n\t\v\f\u0085\u2028\u2029]+/g, ' ')
    .replace(/\p{Cc}/gu, '')
    .replace(/\s{2,}/g, ' ')
    .trim()
}

/** vCard 3.0 text escaping (RFC 2426 §5): backslash, newline, comma, semicolon. */
function esc(s: string): string {
  return s
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/,/g, '\\,')
    .replace(/;/g, '\\;')
}

/** A line over 75 bytes goes on as continuation lines, each begun with a
 * space, never splitting a character.
 *
 * Counts each character's UTF-8 bytes from its code point rather than with
 * TextEncoder: a whole book is every line of every card, a million characters
 * for 1,500 clients, and a TextEncoder call per character took the book past
 * a query's one second on Convex (no contacts reached any phone, Dec 2026). */
export function fold(line: string): string {
  // Most lines are short, printable ASCII: one byte a character, nothing to
  // fold. Anything else takes the long way, which gives the same answer.
  if (line.length <= 75 && /^[ -~]*$/.test(line)) return line
  const out: Array<string> = []
  let cur = ''
  let bytes = 0
  for (const ch of line) {
    const n = utf8Bytes(ch.codePointAt(0)!)
    if (bytes + n > (out.length ? 74 : 75)) {
      out.push(cur)
      cur = ''
      bytes = 0
    }
    cur += ch
    bytes += n
  }
  out.push(cur)
  return out.join('\r\n ')
}

/** A code point's length in UTF-8. A lone surrogate is 3, as TextEncoder
 * writes it (U+FFFD). */
function utf8Bytes(code: number): number {
  return code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4
}
