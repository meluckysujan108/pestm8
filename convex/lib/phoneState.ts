/**
 * Where a phone stands, from what `phoneContacts.list` says of it and the
 * time now. Shared by Settings → Phone contacts, which keeps its own clock,
 * and the tests; the server's own check is `stateOf` in convex/phoneContacts.ts.
 *
 * - waiting: its link can still be downloaded.
 * - downloaded: the link has closed, but a profile from it can still be
 *   installed.
 * - installed: a profile from it has signed in.
 * - expired: none of these. Nothing on it signs in, and the screen leaves it
 *   out.
 */
export type PhoneState = 'waiting' | 'downloaded' | 'installed' | 'expired'

export type PhoneTimes = {
  installedAt?: number
  linkOpenUntil?: number
  installBy?: number
}

export function phoneState(phone: PhoneTimes, now: number): PhoneState {
  if (phone.installedAt !== undefined) return 'installed'
  if (phone.linkOpenUntil !== undefined && now < phone.linkOpenUntil) {
    return 'waiting'
  }
  if (phone.installBy !== undefined && now < phone.installBy) {
    return 'downloaded'
  }
  return 'expired'
}

/** When the screen next needs to look again: the soonest time a phone's
 * state changes by the clock alone, or null when none will. */
export function nextChange(
  phones: ReadonlyArray<PhoneTimes>,
  now: number,
): number | null {
  let soonest: number | null = null
  for (const p of phones) {
    if (p.installedAt !== undefined) continue
    for (const t of [p.linkOpenUntil, p.installBy]) {
      if (t !== undefined && t > now && (soonest === null || t < soonest)) {
        soonest = t
      }
    }
  }
  return soonest
}
