import { createFileRoute } from '@tanstack/react-router'
import { REVIEW_LINK_PEEK_HEADER } from '../../convex/lib/reviews'

/** Passed back from Convex's answer; nothing else of it. */
const KEPT_HEADERS = [
  'location',
  'content-type',
  'cache-control',
  'referrer-policy',
  // The "How did we go?" page's own (convex/reviews.ts `openLinkRoute`).
  'content-security-policy',
  'x-robots-tag',
  'x-content-type-options',
] as const

/** The most a rating from the page can be (convex/reviews.ts). */
const MAX_BODY = 8 * 1024

/**
 * A review text's short link, `/r/<code>` (convex/lib/reviews.ts), passed
 * on to Convex, which counts the tap and answers with the "How did we go?"
 * page or where it goes (reviews.ts `openLinkRoute`); and the page's
 * rating, posted back to the same address (`feedbackRoute`). The text carries the app's own address
 * rather than Convex's: a link to an unknown host, from a technician's own
 * phone, reads like a scam text.
 *
 * Someone signed in to PestM8 in this browser is checking the link, not the
 * client, so their taps aren't counted. Nothing about who tapped goes on
 * but the browser's name, which tells a link preview from a person.
 *
 * Outside the service worker's pages (src/sw.ts): a tap is always asked of
 * the server, never answered from a kept copy.
 */
async function passOn(request: Request, code: string): Promise<Response> {
  const site = process.env.VITE_CONVEX_SITE_URL
  if (!site) return new Response('Not found', { status: 404 })
  const signedIn = /better-auth\.session_token=/.test(
    request.headers.get('cookie') ?? '',
  )
  const posting = request.method === 'POST'
  const body = posting ? await request.text() : undefined
  if (body !== undefined && body.length > MAX_BODY) {
    return new Response(null, { status: 413 })
  }
  const answer = await fetch(
    `${site.replace(/\/+$/, '')}/r/${encodeURIComponent(code)}`,
    {
      method: posting ? 'POST' : request.method === 'HEAD' ? 'HEAD' : 'GET',
      redirect: 'manual',
      body,
      headers: {
        // Always given, if only as nothing: left out, the server's own
        // name would go instead, and be counted as a person's tap.
        'user-agent': request.headers.get('user-agent') ?? '',
        ...(posting ? { 'content-type': 'application/json' } : {}),
        ...(signedIn ? { [REVIEW_LINK_PEEK_HEADER]: '1' } : {}),
      },
    },
  )
  const headers = new Headers()
  for (const name of KEPT_HEADERS) {
    const value = answer.headers.get(name)
    if (value !== null) headers.set(name, value)
  }
  return new Response(answer.body, { status: answer.status, headers })
}

// A HEAD request is answered by GET too, without the body, and Convex
// doesn't count a HEAD.
export const Route = createFileRoute('/r/$code')({
  server: {
    handlers: {
      GET: ({ request, params }) => passOn(request, params.code),
      POST: ({ request, params }) => passOn(request, params.code),
    },
  },
})
