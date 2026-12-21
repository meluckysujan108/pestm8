import { httpRouter } from 'convex/server'
import { httpAction } from './_generated/server'
import { internal } from './_generated/api'
import { authComponent, createAuth } from './auth'
import { verifySvix } from './lib/svix'
import { phoneContactsHttp } from './phoneContactsHttp'
import { feedbackRoute, openLinkRoute } from './reviews'
import { xeroCallback } from './xeroCallback'

const http = httpRouter()

authComponent.registerRoutes(http, createAuth)

/**
 * A review text's short link (reviews.ts `openLinkRoute`): counted, then
 * straight on to the business's Google link. Texted as the app's own
 * `/r/<code>`, which passes the tap on to here.
 */
http.route({ pathPrefix: '/r/', method: 'GET', handler: openLinkRoute })
http.route({ pathPrefix: '/r/', method: 'POST', handler: feedbackRoute })

/**
 * What Resend tells us after the fact.
 *
 * "Sent" only ever meant "the provider accepted it", and on a compliance
 * record the gap matters: a report the client never received is not a
 * delivered report, however green the row looks. A bounce or a spam complaint
 * arrives here minutes later and moves the delivery — and with it the
 * library's Sent bucket, which would otherwise keep saying the client has it.
 *
 * Set the endpoint in Resend against this deployment's `.site` origin, and
 * `RESEND_WEBHOOK_SECRET` with `npx convex env set`. Until both exist this
 * route refuses everything, which is the right answer for an unauthenticated
 * endpoint that writes.
 */
http.route({
  path: '/resend/webhook',
  method: 'POST',
  handler: httpAction(async (ctx, request) => {
    const secret = process.env.RESEND_WEBHOOK_SECRET
    // 404, not 401: an endpoint that is not configured should not confirm it
    // exists to whoever is probing for it.
    if (!secret) return new Response('Not found', { status: 404 })

    // Read once, as text: the signature is over the exact bytes sent, so
    // parsing first and re-serialising would verify a different message.
    const body = await request.text()
    const valid = await verifySvix({
      secret,
      headers: {
        id: request.headers.get('svix-id'),
        timestamp: request.headers.get('svix-timestamp'),
        signature: request.headers.get('svix-signature'),
      },
      body,
    })
    if (!valid) return new Response('Bad signature', { status: 401 })

    const event = JSON.parse(body) as {
      type?: string
      data?: { email_id?: string; reason?: string }
    }
    const messageId = event.data?.email_id
    const kind = EVENTS[event.type ?? '']
    // Acknowledged, not refused: an event type we do not act on is Resend
    // working correctly, and a non-2xx would have it retry forever.
    if (!messageId || !kind) return new Response('OK', { status: 200 })

    await ctx.runMutation(internal.deliveries.recordProviderEvent, {
      providerMessageId: messageId,
      event: kind,
      ...(event.data?.reason
        ? { detail: event.data.reason.slice(0, 500) }
        : {}),
    })

    return new Response('OK', { status: 200 })
  }),
})

/**
 * Where Xero's sign-in sends the browser back after "Connect Xero"
 * (convex/xeroCallback.ts, and convex/xero.ts for the whole connect).
 *
 * Register `https://<deployment>.convex.site/xero/callback` as the redirect
 * URI on that deployment's Xero app (docs/xero.md) — exactly, since the token
 * exchange must send the identical string. A deployment without the Xero
 * variables answers 404 here, as the Resend route does without its secret.
 */
http.route({
  path: '/xero/callback',
  method: 'GET',
  handler: xeroCallback,
})

/**
 * A phone's contacts feed (docs/phone-contacts.md), reached only through this
 * deployment's Cloudflare Worker (relay/contacts): Convex routes no PROPFIND or
 * REPORT, so the Worker sends every request as a POST with the phone's method
 * in a header. A deployment without `CONTACTS_FEED_URL` answers 404 here.
 */
http.route({
  pathPrefix: '/carddav/',
  method: 'POST',
  handler: phoneContactsHttp,
})

/**
 * The three that change what a delivery means. The rest are noise here, and
 * the `| undefined` is the point of the type: a lookup against a provider's
 * event vocabulary misses far more often than it hits.
 */
const EVENTS: Record<
  string,
  'delivered' | 'bounced' | 'complained' | undefined
> = {
  'email.delivered': 'delivered',
  'email.bounced': 'bounced',
  'email.complained': 'complained',
}

export default http
