/**
 * PestM8's contacts relay: a Cloudflare Worker that phones talk to for their
 * PestM8 contacts (docs/phone-contacts.md).
 *
 * It exists because neither of PestM8's hosts can take a phone's requests.
 * Convex routes no PROPFIND or REPORT, and Vercel challenges them, which a
 * phone can't pass. So it does one thing: forward each request to this
 * deployment's Convex at `/carddav/<path>`, as a POST, with the phone's own
 * method in `X-PestM8-DAV-Method`, and hand the answer back as it came.
 * Signing in, which clients a phone gets, and every card are Convex's
 * (convex/phoneContactsHttp.ts). So this file holds no secret and rarely
 * changes, and one per deployment is all a fork needs.
 *
 * It never forwards anywhere but `/carddav/`. Otherwise anyone could reach
 * PestM8's other routes, its sign-in among them, from Cloudflare's addresses
 * instead of their own.
 */

export interface Env {
  /** This deployment's Convex site, e.g. https://rare-retriever-156.convex.site. */
  /** Absent on a Worker deployed without its vars, which answers 503. */
  UPSTREAM?: string
}

export const METHOD_HEADER = 'X-PestM8-DAV-Method'

/** What a phone sends that the feed reads. Nothing else goes on: no cookies,
 * no Cloudflare headers with the phone's address. */
const FORWARDED = [
  'accept',
  'authorization',
  'brief',
  'content-type',
  'depth',
  'if-match',
  'if-none-match',
  'prefer',
  'user-agent',
]

/** A multiget for every client of a large business is a few hundred KB. */
const MAX_BODY = 2 * 1024 * 1024

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const upstream = upstreamOf(env)
    if (!upstream) return text(503, 'The contacts relay is not set up.')

    const target = targetOf(upstream, new URL(request.url))
    if (!target) return text(404, 'Not found')

    const declared = Number(request.headers.get('content-length') ?? '0')
    if (declared > MAX_BODY) return text(413, 'Too large')
    const body =
      request.method === 'GET' || request.method === 'HEAD'
        ? null
        : await request.arrayBuffer()
    if (body && body.byteLength > MAX_BODY) return text(413, 'Too large')

    const headers = new Headers()
    for (const name of FORWARDED) {
      const value = request.headers.get(name)
      if (value !== null) headers.set(name, value)
    }
    headers.set(METHOD_HEADER, request.method)

    let answer: Response
    try {
      answer = await fetch(target, {
        method: 'POST',
        headers,
        body,
        // A redirect is the phone's to follow (/.well-known/carddav), on this
        // host, not the relay's.
        redirect: 'manual',
      })
    } catch {
      return text(502, 'PestM8 could not be reached. The phone will try again.')
    }
    const out = new Response(answer.body, answer)
    return request.method === 'HEAD' ? new Response(null, out) : out
  },
}

/** The Convex origin, https only (or http on localhost, for a local test). */
export function upstreamOf(env: Env): string | null {
  let url: URL
  try {
    url = new URL(env.UPSTREAM ?? '')
  } catch {
    return null
  }
  const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1'
  if (url.protocol !== 'https:' && !(local && url.protocol === 'http:'))
    return null
  return url.origin
}

/** Where a request goes: the same path under `/carddav`, and never outside it,
 * however the path is written. */
export function targetOf(upstream: string, url: URL): string | null {
  if (/%2e|%2f|%5c|\\/i.test(url.pathname)) return null
  const target = new URL(`${upstream}/carddav${url.pathname}${url.search}`)
  if (target.origin !== upstream || !target.pathname.startsWith('/carddav/'))
    return null
  return target.toString()
}

function text(status: number, body: string): Response {
  return new Response(body, {
    status,
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  })
}
