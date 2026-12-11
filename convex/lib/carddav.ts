import type { Card } from './contactCard'

/**
 * A read-only CardDAV address book: the least an iPhone needs to show a
 * business's clients as a contacts account of its own (docs/phone-contacts.md).
 * Pure: a request in, a Response out. Signing the phone in is the caller's
 * (convex/phoneContactsHttp.ts), so everything here is already the device's.
 *
 * What an iPhone asks, in order (seen on iOS 27.2, real and Simulator):
 * OPTIONS; PROPFIND the principal (who am I, where are my address books);
 * PROPFIND the home at Depth 1 (which address books); PROPFIND the book at
 * Depth 0 (its getctag) and Depth 1 (every card's ETag); then REPORT
 * addressbook-multiget for the cards whose ETag changed. A later check starts
 * with the book's getctag and stops there when it hasn't changed. A card gone
 * from the Depth 1 list is deleted on the phone, with nothing fetched.
 *
 * Nothing a phone sends changes anything. A PUT, DELETE or PROPPATCH is
 * refused with need-privileges, and the phone keeps its own edit as a local
 * contact beside the PestM8 one.
 */

export const DAV_BASE = '/dav'

export type DavRequest = {
  method: string
  /** Decoded, starting with /dav. */
  path: string
  depth: string | null
  body: string
}

/** A card's place in the book: what a Depth 1 listing says of it. */
export type BookEntry = Pick<Card, 'id' | 'etag'>

export type DavFeed = {
  /** The device's own name in every path. */
  handle: string
  /** What the phone calls the account's one address book. */
  bookName: string
  /** The book's tag and every card's id and ETag. Asked on every check, so
   * it is the cheap part; the cards themselves are `cards`'. */
  book: () => Promise<{ ctag: string; entries: ReadonlyArray<BookEntry> }>
  /** The cards with these ids, of those still in the book. */
  cards: (ids: ReadonlyArray<string>) => Promise<ReadonlyArray<Card>>
}

export function davPaths(handle: string) {
  const who = encodeURIComponent(handle)
  const principal = `${DAV_BASE}/principals/${who}/`
  const home = `${DAV_BASE}/addressbooks/${who}/`
  const book = `${home}clients/`
  return {
    principal,
    home,
    book,
    card: (id: string) => `${book}${encodeURIComponent(id)}.vcf`,
    /** The id in a card's path, or null for any other path. */
    idOf: (path: string): string | null => {
      if (!path.startsWith(book) || !path.endsWith('.vcf')) return null
      const id = path.slice(book.length, -'.vcf'.length)
      return id !== '' && !id.includes('/') ? id : null
    },
  }
}

const NS = {
  dav: 'DAV:',
  card: 'urn:ietf:params:xml:ns:carddav',
  cs: 'http://calendarserver.org/ns/',
}

type Prop = { ns: string; name: string }
/** A prop's XML by "namespace name"; a prop it lacks is absent. */
type Available = Partial<Record<string, string>>

const READ_ONLY_PRIVILEGES =
  '<d:current-user-privilege-set><d:privilege><d:read/></d:privilege><d:privilege><d:read-current-user-privilege-set/></d:privilege></d:current-user-privilege-set>'

export const DAV_HEADERS = {
  DAV: '1, 3, addressbook',
  Allow: 'OPTIONS, GET, HEAD, PROPFIND, REPORT',
}

export async function answerDav(
  req: DavRequest,
  feed: DavFeed,
): Promise<Response> {
  const method = req.method.toUpperCase()
  const paths = davPaths(feed.handle)
  const path = req.path

  if (method === 'OPTIONS') {
    return new Response(null, { status: 200, headers: DAV_HEADERS })
  }

  if (method === 'PROPFIND') {
    const asked = requestedProps(req.body)
    const shallow = (req.depth ?? '0') === '0'
    if (
      path === `${DAV_BASE}/` ||
      path === DAV_BASE ||
      path === paths.principal
    ) {
      const href = path === paths.principal ? paths.principal : `${DAV_BASE}/`
      return multistatus([respond(href, principalProps(feed, paths), asked)])
    }
    if (path === paths.home) {
      const out = [respond(paths.home, homeProps(paths), asked)]
      if (!shallow) {
        const { ctag } = await feed.book()
        out.push(respond(paths.book, bookProps(feed, paths, ctag), asked))
      }
      return multistatus(out)
    }
    if (path === paths.book) {
      const book = await feed.book()
      const out = [
        respond(paths.book, bookProps(feed, paths, book.ctag), asked),
      ]
      if (!shallow) {
        for (const e of book.entries) {
          out.push(respond(paths.card(e.id), cardProps(e), asked))
        }
      }
      return multistatus(out)
    }
    const id = paths.idOf(path)
    const entry =
      id === null
        ? undefined
        : (await feed.book()).entries.find((e) => e.id === id)
    if (entry) return multistatus([respond(path, cardProps(entry), asked)])
    return notFound()
  }

  if (method === 'REPORT') {
    if (path !== paths.book || !/addressbook-multiget/.test(req.body)) {
      return new Response('Not supported', { status: 501 })
    }
    const asked = requestedProps(req.body)
    const hrefs = hrefsOf(req.body)
    const ids = [
      ...new Set(
        hrefs.map(paths.idOf).filter((id): id is string => id !== null),
      ),
    ]
    const byId = new Map((await feed.cards(ids)).map((c) => [c.id, c]))
    const out = hrefs.map((href) => {
      const id = paths.idOf(href)
      const c = id === null ? undefined : byId.get(id)
      if (!c) {
        return `<d:response><d:href>${xmlEscape(href)}</d:href><d:status>HTTP/1.1 404 Not Found</d:status></d:response>`
      }
      return respond(href, cardProps(c, c.vcard), asked)
    })
    return multistatus(out)
  }

  if (method === 'GET' || method === 'HEAD') {
    const id = paths.idOf(path)
    const card = id === null ? undefined : (await feed.cards([id])).at(0)
    if (!card) return notFound()
    return new Response(method === 'HEAD' ? null : card.vcard, {
      status: 200,
      headers: { 'Content-Type': 'text/vcard; charset=utf-8', ETag: card.etag },
    })
  }

  // PUT, DELETE, PROPPATCH, MKCOL, MOVE, COPY, LOCK: a phone may not change
  // a client. PestM8 is where client details change.
  return new Response(
    '<?xml version="1.0" encoding="utf-8"?><d:error xmlns:d="DAV:"><d:need-privileges/></d:error>',
    {
      status: 403,
      headers: { 'Content-Type': 'application/xml; charset=utf-8' },
    },
  )
}

function principalProps(
  feed: DavFeed,
  paths: ReturnType<typeof davPaths>,
): Available {
  return {
    'DAV: resourcetype': '<d:resourcetype><d:principal/></d:resourcetype>',
    'DAV: displayname': `<d:displayname>${xmlEscape(feed.bookName)}</d:displayname>`,
    'DAV: current-user-principal': currentUser(paths),
    'DAV: principal-URL': `<d:principal-URL><d:href>${paths.principal}</d:href></d:principal-URL>`,
    [`${NS.card} addressbook-home-set`]: `<card:addressbook-home-set><d:href>${paths.home}</d:href></card:addressbook-home-set>`,
  }
}

function homeProps(paths: ReturnType<typeof davPaths>): Available {
  return {
    'DAV: resourcetype': '<d:resourcetype><d:collection/></d:resourcetype>',
    'DAV: current-user-principal': currentUser(paths),
    'DAV: current-user-privilege-set': READ_ONLY_PRIVILEGES,
  }
}

function bookProps(
  feed: DavFeed,
  paths: ReturnType<typeof davPaths>,
  ctag: string,
): Available {
  return {
    'DAV: resourcetype':
      '<d:resourcetype><d:collection/><card:addressbook/></d:resourcetype>',
    'DAV: displayname': `<d:displayname>${xmlEscape(feed.bookName)}</d:displayname>`,
    [`${NS.cs} getctag`]: `<cs:getctag>${xmlEscape(ctag)}</cs:getctag>`,
    'DAV: current-user-principal': currentUser(paths),
    'DAV: current-user-privilege-set': READ_ONLY_PRIVILEGES,
    'DAV: supported-report-set':
      '<d:supported-report-set><d:supported-report><d:report><card:addressbook-multiget/></d:report></d:supported-report></d:supported-report-set>',
    [`${NS.card} supported-address-data`]:
      '<card:supported-address-data><card:address-data-type content-type="text/vcard" version="3.0"/></card:supported-address-data>',
    [`${NS.card} addressbook-description`]:
      '<card:addressbook-description>Clients from PestM8. Change them in PestM8.</card:addressbook-description>',
  }
}

function cardProps(c: BookEntry, vcard?: string): Available {
  return {
    'DAV: resourcetype': '<d:resourcetype/>',
    'DAV: getetag': `<d:getetag>${xmlEscape(c.etag)}</d:getetag>`,
    'DAV: getcontenttype':
      '<d:getcontenttype>text/vcard; charset=utf-8</d:getcontenttype>',
    'DAV: current-user-privilege-set': READ_ONLY_PRIVILEGES,
    ...(vcard !== undefined
      ? {
          [`${NS.card} address-data`]: `<card:address-data>${xmlEscape(vcard)}</card:address-data>`,
        }
      : {}),
  }
}

function currentUser(paths: ReturnType<typeof davPaths>): string {
  return `<d:current-user-principal><d:href>${paths.principal}</d:href></d:current-user-principal>`
}

/** The properties a request names, each with its namespace. An empty body or
 * <allprop/> asks for the usual set (null). */
export function requestedProps(body: string): Array<Prop> | null {
  if (!body || /<([\w-]+:)?allprop\b/.test(body)) return null
  const decls: Partial<Record<string, string>> = {}
  for (const m of body.matchAll(/xmlns(?::([\w-]+))?="([^"]*)"/g)) {
    decls[m.at(1) ?? ''] = m[2]
  }
  const inner = /<([\w-]+:)?prop\b[^>]*>([\s\S]*?)<\/([\w-]+:)?prop>/.exec(body)
  if (!inner) return null
  const props: Array<Prop> = []
  for (const m of inner[2].matchAll(/<(?:([\w-]+):)?([\w-]+)[\s/>]/g)) {
    // A prop declared on its own element (<A:getctag xmlns:A="…"/>) names its
    // namespace there.
    props.push({ ns: decls[m.at(1) ?? ''] ?? NS.dav, name: m[2] })
  }
  return props
}

/** The hrefs a multiget asks for. iOS writes each as
 * <B:href xmlns:B="DAV:">…</B:href>, so the tag may carry attributes. */
export function hrefsOf(body: string): Array<string> {
  return [...body.matchAll(/<(?:[\w-]+:)?href(?:\s[^>]*)?>([^<]+)<\//g)].map(
    (m) => {
      const raw = m[1].trim()
      try {
        return decodeURIComponent(raw)
      } catch {
        return raw
      }
    },
  )
}

/** One <d:response>: the props asked for that this resource has, the rest as
 * 404s. `available` maps "namespace name" to the prop's XML. */
function respond(
  href: string,
  available: Available,
  asked: Array<Prop> | null,
): string {
  const wanted =
    asked ??
    Object.keys(available).map((k) => {
      const i = k.lastIndexOf(' ')
      return { ns: k.slice(0, i), name: k.slice(i + 1) }
    })
  const found: Array<string> = []
  const missing: Array<Prop> = []
  for (const p of wanted) {
    const xml = available[`${p.ns} ${p.name}`]
    if (xml === undefined) missing.push(p)
    else found.push(xml)
  }
  let out = `<d:response><d:href>${xmlEscape(href)}</d:href>`
  if (found.length) {
    out += `<d:propstat><d:prop>${found.join('')}</d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat>`
  }
  if (missing.length) {
    const xml = missing
      .map((p) => `<x:${p.name} xmlns:x="${xmlEscape(p.ns)}"/>`)
      .join('')
    out += `<d:propstat><d:prop>${xml}</d:prop><d:status>HTTP/1.1 404 Not Found</d:status></d:propstat>`
  }
  return `${out}</d:response>`
}

function multistatus(responses: Array<string>): Response {
  return new Response(
    `<?xml version="1.0" encoding="utf-8"?>\n<d:multistatus xmlns:d="DAV:" xmlns:card="${NS.card}" xmlns:cs="${NS.cs}">${responses.join('')}</d:multistatus>`,
    {
      status: 207,
      headers: { 'Content-Type': 'application/xml; charset=utf-8' },
    },
  )
}

function notFound(): Response {
  return new Response('Not found', { status: 404 })
}

/** Text as XML: escaped, and without the control characters XML 1.0 can't
 * carry at all, which would make a phone refuse the whole answer. A card's
 * own line ends (CR LF) and tabs stay. */
function xmlEscape(s: string): string {
  return s
    .replace(/\p{Cc}/gu, (c) => ('\t\n\r'.includes(c) ? c : ''))
    .replace(/[\uFFFE\uFFFF]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}
