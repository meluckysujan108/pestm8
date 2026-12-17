import type { ErrorCopy } from '#/components/forms/describeError'
import type { PhoneState } from '../../../convex/lib/phoneState'

/**
 * Every word of Settings → Phone contacts (PhoneContactsPage.tsx), so the
 * page, its tests and the harness read the same ones.
 */

export const OWNERS_ONLY = 'Only the business owner can add phones.'
export const OWNERS_ONLY_SWITCHED =
  'Only the business owner can add phones. Switch back to your own account to open it.'

export const NOT_SET_UP_TITLE = 'Phone contacts aren’t set up here'
export const NOT_SET_UP_BODY =
  'This copy of PestM8 has no contacts feed, so there’s no phone to add.'

/** What the page offers, before anything is made. */
export function explainer(businessName: string): string {
  return `Put ${businessName}’s clients on your iPhone, iPad or Mac as a contacts list of their own. Caller ID shows who’s ringing, and changes made in PestM8 reach the phone, usually the next time Contacts opens.`
}

/** What goes to a phone, and what never does: said before it is sent. */
export const WHAT_GOES =
  'Each phone gets every client’s name, numbers, email and addresses, never prices, notes or the ABN. A change made on the phone stays on that phone.'

export const ADD_PHONE = 'Add a phone'
export const MAKING_LINK = 'Making a link…'

/** The steps under a link just made. */
export const SETUP_STEPS: ReadonlyArray<string> = [
  'Open the link in Safari on the iPhone or iPad. Copy it, or send it to yourself.',
  'Tap Allow, then go to Settings → Profile Downloaded → Install. It says “Not Verified”, which is expected.',
  'Your clients are in Contacts → Lists → PestM8.',
]

/** Under the link: how long it lasts. */
export function linkFooter(until: string): string {
  return `The link works until ${until}, for one phone. Make another if it runs out.`
}

export const ADD_ERROR_COPY: ErrorCopy = {
  offline:
    'Could not make a link: this device is offline. Try again when you have signal.',
  TOO_MANY_PHONES:
    'Could not make a link: you have 10 phones and links already. Remove one first.',
  TRY_AGAIN: 'Could not make a link. Try again.',
  PHONE_CONTACTS_NOT_CONFIGURED:
    'Could not make a link: phone contacts aren’t set up on this copy of PestM8.',
  NO_ACCESS: 'Could not make a link: only the business owner can add phones.',
  default: 'Could not make a link. Try again.',
}

export const REMOVE_ERROR_COPY: ErrorCopy = {
  offline:
    'Could not remove it: this device is offline. Try again when you have signal.',
  NO_ACCESS: 'Could not remove it: only the business owner can remove phones.',
  default: 'Could not remove it. Try again.',
}

/** A phone's row: its title and the line under it, short enough for one
 * line beside Remove on a phone. */
export function phoneRowCopy(
  state: Exclude<PhoneState, 'expired'>,
  {
    device,
    lastChecked,
    linkUntil,
  }: {
    device?: string
    /** When it last asked for changes: "7:20pm" today, else "Tue 8 Dec". */
    lastChecked?: string
    /** `formatTime` of when its link closes. */
    linkUntil?: string
  },
): { title: string; detail: string } {
  switch (state) {
    case 'installed':
      return {
        title: device ?? 'A phone',
        detail: lastChecked ? `Last checked ${lastChecked}` : 'Added',
      }
    case 'waiting':
      return {
        title: 'Waiting for a phone',
        detail: linkUntil ? `Its link works until ${linkUntil}` : 'Link made',
      }
    case 'downloaded':
      // Gone from the list once it can no longer be installed (a day after
      // its link was made), so no deadline here.
      return { title: 'Not installed yet', detail: 'Install it on the phone' }
  }
}

/** What takes the clients off a phone: its profile, removed on the phone.
 * Removing the phone here only signs it out, and a phone signed out with its
 * profile still on it keeps the clients and asks for a password at every
 * check (seen on an iPhone, Dec 2026). So the phone comes first. */
const PROFILE_FIRST =
  'remove the PestM8 contacts profile on the phone first, in its Settings → General → VPN & Device Management'

/** The confirm a Remove opens, by what is being removed. */
export function removeCopy(state: Exclude<PhoneState, 'expired'>): {
  title: string
  body: string
  confirm: string
  cancel: string
} {
  if (state === 'installed') {
    return {
      title: 'Remove this phone?',
      body: `To take the clients off it, ${PROFILE_FIRST}. If you only remove it here, the phone keeps the clients and asks for a password.`,
      confirm: 'Remove',
      cancel: 'Keep phone',
    }
  }
  return {
    title: 'Remove this link?',
    body: 'It stops working, and a profile already downloaded from it can’t be installed.',
    confirm: 'Remove',
    cancel: 'Keep link',
  }
}

/** Under the list of phones. */
export const PHONES_FOOTER = `To take the clients off a phone, ${PROFILE_FIRST}, then remove it here.`

/** The hub row's value: how many phones are set up. */
export function phoneCount(installed: number): string | undefined {
  if (installed === 0) return undefined
  return installed === 1 ? '1 phone' : `${installed} phones`
}
