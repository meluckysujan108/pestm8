import { httpAction } from './_generated/server'
import { internal } from './_generated/api'
import { DAV_BASE, DAV_HEADERS, answerDav, davPaths } from './lib/carddav'
import type { DavFeed } from './lib/carddav'
import { PROFILE_CONTENT_TYPE, contactsProfile } from './lib/contactsProfile'
import { hashInviteToken, newInviteToken } from './lib/inviteTokens'
import { phoneContactsFeedUrl } from './lib/phoneContactsConfig'

/**
 * `POST /carddav/*`: everything a phone asks of its contacts feed, as the
 * relay (relay/contacts) forwards it. Convex routes no PROPFIND or REPORT, so
 * the relay sends every request as a POST, with the phone's own method in
 * `X-PestM8-DAV-Method` and the path after `/carddav` as the phone asked
 * for it (docs/phone-contacts.md).
 *
 * - `/.well-known/carddav` points a phone at `/dav/`.
 * - `/profile/<token>` is a set-up link's download: a profile with a new
 *   password of its own (convex/phoneContacts.ts `handOutProfile`).
 * - `/dav/...` is the address book, signed in with the device's name and
 *   password on every request (Basic, over the relay's HTTPS), and only ever
 *   its own paths.
 *
 * Nothing about a request reaches a log: its Authorization header is a
 * password, and a profile's path is a set-up link.
 */
export const METHOD_HEADER = 'X-PestM8-DAV-Method'

const METHODS = new Set([
  'OPTIONS',
  'GET',
  'HEAD',
  'POST',
  'PROPFIND',
  'REPORT',
  'PUT',
  'DELETE',
  'PROPPATCH',
  'MKCOL',
  'MOVE',
  'COPY',
  'LOCK',
  'UNLOCK',
])

export const phoneContactsHttp = httpAction(async (ctx, request) => {
  // 404, not an error: a deployment without phone contacts should not
  // confirm the route exists to whoever is probing for it.
  const feedUrl = phoneContactsFeedUrl()
  if (!feedUrl) return new Response(null, { status: 404 })

  const method = (
    request.headers.get(METHOD_HEADER) ?? request.method
  ).toUpperCase()
  if (!METHODS.has(method)) return new Response(null, { status: 405 })
  let path: string
  try {
    path =
      decodeURIComponent(
        new URL(request.url).pathname.slice('/carddav'.length),
      ) || '/'
  } catch {
    return new Response(null, { status: 400 })
  }

  if (path === '/.well-known/carddav') {
    // Relative, so it stays on the relay's host.
    return new Response(null, {
      status: 301,
      headers: { Location: `${DAV_BASE}/` },
    })
  }

  if (path.startsWith('/profile/')) {
    if (method !== 'GET' && method !== 'HEAD')
      return new Response(null, { status: 405 })
    const token = path.slice('/profile/'.length)
    if (!/^[\w-]{20,100}$/.test(token)) return linkGone()
    const setupTokenHash = await hashInviteToken(token)
    // A HEAD, or a messaging app fetching the link for its preview, gets no
    // profile: each download hands out a password, and a link allows few.
    if (method === 'HEAD') {
      const open = await ctx.runQuery(internal.phoneContacts.setupOpen, {
        setupTokenHash,
      })
      if (!open) return linkGone()
      return new Response(null, {
        status: 200,
        headers: {
          'Content-Type': PROFILE_CONTENT_TYPE,
          'Cache-Control': 'no-store',
        },
      })
    }
    if (isLinkPreview(request.headers.get('user-agent'))) {
      return linkPreview()
    }
    const password = newInviteToken()
    const profile = await ctx.runMutation(
      internal.phoneContacts.handOutProfile,
      { setupTokenHash, secretHash: await hashInviteToken(password) },
    )
    if (!profile) return linkGone()
    const body = contactsProfile({
      feedUrl,
      handle: profile.handle,
      password,
      principalPath: davPaths(profile.handle).principal,
      businessName: profile.businessName,
    })
    return new Response(body, {
      status: 200,
      headers: {
        'Content-Type': PROFILE_CONTENT_TYPE,
        'Content-Disposition':
          'attachment; filename="PestM8 contacts.mobileconfig"',
        'Cache-Control': 'no-store',
      },
    })
  }

  if (path !== DAV_BASE && !path.startsWith(`${DAV_BASE}/`)) {
    return new Response(null, { status: 404 })
  }
  if (method === 'OPTIONS') {
    return new Response(null, { status: 200, headers: DAV_HEADERS })
  }

  const credentials = basicCredentials(request.headers.get('authorization'))
  if (!credentials) return signInPlease()
  const device = await ctx.runMutation(internal.phoneContacts.signIn, {
    handle: credentials.user,
    secretHash: await hashInviteToken(credentials.password),
    userAgent: request.headers.get('user-agent') ?? undefined,
  })
  if (!device) return signInPlease()

  // The root, for a phone finding its principal, and the device's own paths;
  // never another device's, whatever it names.
  const own = davPaths(device.handle)
  const root = path === DAV_BASE || path === `${DAV_BASE}/`
  if (!root && !path.startsWith(own.principal) && !path.startsWith(own.home)) {
    return new Response(null, { status: 403 })
  }

  const body =
    method === 'PROPFIND' || method === 'REPORT' ? await request.text() : ''
  const of = {
    businessId: device.businessId,
    businessName: device.businessName,
    slug: device.slug,
    state: device.state,
    timezone: device.timezone,
  }
  let book: Awaited<ReturnType<DavFeed['book']>> | undefined
  return answerDav(
    { method, path, depth: request.headers.get('depth'), body },
    {
      handle: device.handle,
      bookName: 'PestM8',
      book: async () => {
        book ??= await ctx.runQuery(internal.phoneContacts.book, of)
        return book
      },
      cards: (ids) =>
        ctx.runQuery(internal.phoneContacts.cards, { ...of, ids: [...ids] }),
    },
  )
})

/**
 * A messaging app's or a link checker's fetch, for a preview of the link:
 * Messages calls itself facebookexternalhit and Twitterbot, WhatsApp
 * WhatsApp, Teams SkypeUriPreview. Safari on a phone says none of these.
 */
export function isLinkPreview(userAgent: string | null): boolean {
  return /bot\b|bot\/|facebookexternalhit|WhatsApp|SkypeUriPreview|crawler|spider|preview/i.test(
    userAgent ?? '',
  )
}

/** What a preview shows: a title, and where to open it. */
function linkPreview(): Response {
  return new Response(
    '<!doctype html><html lang="en-AU"><head><meta charset="utf-8"><title>Add PestM8 contacts</title><meta name="description" content="Open this link in Safari on the iPhone or iPad to add the business’s clients as contacts."></head><body><p>Open this link in Safari on the iPhone or iPad to add the business’s clients as contacts.</p></body></html>',
    {
      status: 200,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
      },
    },
  )
}

/** The name and password of a Basic Authorization header, or null. */
export function basicCredentials(
  header: string | null,
): { user: string; password: string } | null {
  const m = /^Basic\s+([A-Za-z0-9+/=]+)\s*$/i.exec(header ?? '')
  if (!m) return null
  let decoded: string
  try {
    decoded = atob(m[1])
  } catch {
    return null
  }
  const colon = decoded.indexOf(':')
  if (colon <= 0) return null
  return { user: decoded.slice(0, colon), password: decoded.slice(colon + 1) }
}

function signInPlease(): Response {
  return new Response('Sign in to see PestM8 contacts.', {
    status: 401,
    headers: {
      'WWW-Authenticate': 'Basic realm="PestM8 contacts", charset="UTF-8"',
    },
  })
}

/** A set-up link that can't be downloaded, for whoever opens it in Safari. */
function linkGone(): Response {
  return new Response(
    'This PestM8 contacts link has expired or has already been used. Make a new one in PestM8: Settings, Phone contacts.',
    {
      status: 410,
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-store',
      },
    },
  )
}
