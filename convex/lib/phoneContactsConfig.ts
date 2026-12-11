/**
 * Whether this deployment serves phone contacts, and where from
 * (docs/phone-contacts.md).
 *
 * `CONTACTS_FEED_URL` is the origin of this deployment's own Cloudflare
 * Worker (relay/contacts), e.g. https://pestm8-contacts.example.workers.dev.
 * Phones only ever see that origin: Convex's routes can't take a PROPFIND
 * or a REPORT, and Vercel challenges them. Without it the deployment is "not
 * set up for phone contacts": `/carddav/*` answers 404 and a set-up link
 * can't be made.
 *
 * An https origin, or http on localhost for a local test, and nothing else:
 * iOS won't send its password to a feed over plain http.
 */
export function phoneContactsFeedUrl(): string | null {
  const raw = process.env.CONTACTS_FEED_URL?.trim()
  if (!raw) return null
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return null
  }
  const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1'
  if (url.protocol !== 'https:' && !(local && url.protocol === 'http:'))
    return null
  return url.origin
}

/** The app's own origin, for a card's link back to its client. */
export function appUrl(): string | null {
  const raw = (process.env.SITE_URL ?? '').trim().replace(/\/+$/, '')
  return raw === '' ? null : raw
}
