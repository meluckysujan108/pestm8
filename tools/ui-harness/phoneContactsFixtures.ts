/* Settings → Phone contacts, as `phoneContacts.list` answers it and as
 * `phoneContacts.createSetupLink` makes a link (`PHONE_ACTIONS`).
 *
 * The list is keyed by business id, so each specimen asks for a business of
 * its own and gets one state. Shaped like `list` in convex/phoneContacts.ts:
 * read it, don't guess. */

import { ConvexError } from 'convex/values'

const MINUTE = 60 * 1000
const HOUR = 60 * MINUTE

/** The businesses the specimens ask for, one state each. */
export const PHONE_BIZ = {
  /** Two phones installed, a link waiting and one downloaded. */
  some: 'biz_phones_some',
  /** Set up, and no phone yet. */
  none: 'biz_phones_none',
  /** No contacts feed on this deployment. */
  unconfigured: 'biz_phones_unconfigured',
  /** Ten phones already: Add a phone is refused. */
  full: 'biz_phones_full',
  /** Never answers: the page's placeholder. */
  loading: 'biz_phones_loading',
} as const

function phonesOf(businessId: string) {
  const now = Date.now()
  switch (businessId) {
    case PHONE_BIZ.some:
      return {
        configured: true,
        phones: [
          {
            _id: 'pcd_waiting',
            createdAt: now - 4 * MINUTE,
            linkOpenUntil: now + 26 * MINUTE,
          },
          {
            _id: 'pcd_downloaded',
            createdAt: now - 3 * HOUR,
            installBy: now + 21 * HOUR,
          },
          {
            _id: 'pcd_iphone',
            device: 'iPhone or iPad, iOS 27.2',
            createdAt: now - 9 * 24 * HOUR,
            installedAt: now - 9 * 24 * HOUR + 2 * MINUTE,
            lastSeenAt: now - 12 * MINUTE,
          },
          {
            _id: 'pcd_mac',
            device: 'Mac, macOS 27.1',
            createdAt: now - 40 * 24 * HOUR,
            installedAt: now - 40 * 24 * HOUR + 5 * MINUTE,
            lastSeenAt: now - 3 * 24 * HOUR,
          },
          // Never installed and past its window: not shown.
          {
            _id: 'pcd_expired',
            createdAt: now - 2 * 24 * HOUR,
          },
        ],
      }
    case PHONE_BIZ.none:
      return { configured: true, phones: [] }
    case PHONE_BIZ.full:
      return {
        configured: true,
        phones: Array.from({ length: 10 }, (_, i) => ({
          _id: `pcd_full_${i}`,
          device: 'iPhone or iPad, iOS 27.2',
          createdAt: now - (i + 1) * 24 * HOUR,
          installedAt: now - (i + 1) * 24 * HOUR + MINUTE,
          lastSeenAt: now - (i + 1) * HOUR,
        })),
      }
    case PHONE_BIZ.unconfigured:
      return { configured: false, phones: [] }
    default:
      return undefined
  }
}

export const PHONE_FIXTURES: Record<string, (args: never) => unknown> = {
  'phoneContacts:list': (args: { businessId: string }) =>
    phonesOf(args.businessId),
}

/** What the page's actions answer: a link, or a refusal. */
export const PHONE_ACTIONS: Record<string, (args: never) => unknown> = {
  'phoneContacts:createSetupLink': (args: { businessId: string }) => {
    if (args.businessId === PHONE_BIZ.full) {
      throw new ConvexError('TOO_MANY_PHONES')
    }
    return {
      url: 'https://pestm8-contacts.pestm8.workers.dev/carddav/profile/k3Jq8vR2mXwP0aL7sN4tYc9bE1dF6gH5',
      expiresAt: Date.now() + 30 * MINUTE,
      deviceId: 'pcd_new',
    }
  },
}
