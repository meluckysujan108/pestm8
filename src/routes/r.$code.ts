import { createFileRoute } from '@tanstack/react-router'
import { REVIEW_LINK_PEEK_HEADER } from '../../convex/lib/reviews'

/** Passed back from Convex's answer; nothing else of it. */
const KEPT_HEADERS = [
  'location',
  'content-type',
  'cache-control',
  'referrer-policy',
] as const

/**
 * A review text's short link, `/r/<code>` (convex/lib/reviews.ts), passed
 * on to Convex, which counts the tap and answers with where it goes
 * (reviews.ts `openLinkRoute`). The text carries the app's own address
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
  const answer = await fetch(
    `${site.replace(/\/+$/, '')}/r/${encodeURIComponent(code)}`,
    {
      method: request.method === 'HEAD' ? 'HEAD' : 'GET',
      redirect: 'manual',
      headers: {
        // Always given, if only as nothing: left out, the server's own
        // name would go instead, and be counted as a person's tap.
        'user-agent': request.headers.get('user-agent') ?? '',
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

// GET only: a HEAD request is answered by it too, without the body, and
// Convex doesn't count a HEAD.
export const Route = createFileRoute('/r/$code')({
  server: {
    handlers: {
      GET: ({ request, params }) => passOn(request, params.code),
    },
  },
})
