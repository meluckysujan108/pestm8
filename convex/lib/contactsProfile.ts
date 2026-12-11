/**
 * The set-up profile: one download that adds a "PestM8" contacts account to an
 * iPhone, iPad or Mac, with that device's own user name and password in it, so
 * nothing is typed (docs/phone-contacts.md). Apple's payload type is
 * com.apple.carddav.account.
 *
 * Installing it on a real iPhone (iOS 27.2) made a working account with one
 * tap, switched on, and synced within a minute. The Simulator installs it but
 * makes no account. Unsigned, so Settings calls it "Not Verified".
 */

export type ProfileInput = {
  /** The relay's origin, as in `CONTACTS_FEED_URL`. */
  feedUrl: string
  /** The device's own name: its user name and the paths' segment. */
  handle: string
  password: string
  principalPath: string
  businessName: string
}

export const PROFILE_CONTENT_TYPE = 'application/x-apple-aspen-config'

export function contactsProfile(p: ProfileInput): string {
  const origin = new URL(p.feedUrl)
  const ssl = origin.protocol === 'https:'
  const port = Number(origin.port || (ssl ? 443 : 80))
  const id = `com.pestm8.contacts.${p.handle}`
  const entry = (k: string, v: string | number | boolean) =>
    typeof v === 'boolean'
      ? `<key>${k}</key><${v}/>`
      : typeof v === 'number'
        ? `<key>${k}</key><integer>${v}</integer>`
        : `<key>${k}</key><string>${plistEscape(v)}</string>`
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
${entry('PayloadType', 'Configuration')}
${entry('PayloadVersion', 1)}
${entry('PayloadIdentifier', id)}
${entry('PayloadUUID', stableUuid(id))}
${entry('PayloadDisplayName', 'PestM8 contacts')}
${entry('PayloadDescription', `Adds ${p.businessName}'s clients from PestM8 to Contacts, in a list of their own. They stay up to date, and removing this profile removes them.`)}
${entry('PayloadOrganization', 'PestM8')}
${entry('PayloadRemovalDisallowed', false)}
<key>PayloadContent</key>
<array>
<dict>
${entry('PayloadType', 'com.apple.carddav.account')}
${entry('PayloadVersion', 1)}
${entry('PayloadIdentifier', `${id}.carddav`)}
${entry('PayloadUUID', stableUuid(`${id}.carddav`))}
${entry('PayloadDisplayName', 'PestM8 contacts')}
${entry('CardDAVAccountDescription', 'PestM8')}
${entry('CardDAVHostName', origin.hostname)}
${entry('CardDAVPort', port)}
${entry('CardDAVUseSSL', ssl)}
${entry('CardDAVPrincipalURL', `${origin.origin}${p.principalPath}`)}
${entry('CardDAVUsername', p.handle)}
${entry('CardDAVPassword', p.password)}
</dict>
</array>
</dict>
</plist>
`
}

/** A UUID that is the same for the same device, so installing its profile
 * again replaces the account rather than adding a second. */
export function stableUuid(seed: string): string {
  const h = [0x811c9dc5, 0x050c5d1f, 0x1b873593, 0x6b43a9b5]
    .map((s) => fnv(seed, s))
    .join('')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`.toUpperCase()
}

function fnv(text: string, seed: number): string {
  let h = seed
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 16777619) >>> 0
  }
  return h.toString(16).padStart(8, '0')
}

function plistEscape(s: string): string {
  return s
    .replace(/\p{Cc}/gu, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}
