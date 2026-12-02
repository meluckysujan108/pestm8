import type { Doc } from '../_generated/dataModel'
import type { Grants, Licence, MembershipFacts } from './capabilities'

/**
 * The bridge between a stored membership row and the access model.
 *
 * `capabilities.ts` is deliberately schema-agnostic — it takes a structural
 * `MembershipFacts` so a test can build one by hand. This is the one place
 * that knows the column names, which means it is also the one place where the
 * schema and the model can drift apart. Everything that resolves an actor goes
 * through here.
 */

/**
 * A row's toggles, as stored. Every row has its own since the old view
 * settings were retired (schema.ts), so there is no longer a legacy column to
 * fall back to.
 */
export function grantsFromMembership(m: Doc<'memberships'>): Grants {
  // A row from before "View and edit" says nothing of it: view only at most.
  return { ...m.grants, editOthers: m.grants.editOthers ?? false }
}

/** Absent expiry reads as "unknown", never as "expired" — `licenceStatus`
 * treats it as valid, so nobody is blocked from finalising by a column that
 * has never been filled in. A row with no licence number at all has no
 * licence, which is a different thing and does block regulated work. */
export function licenceFromMembership(m: Doc<'memberships'>): Licence | null {
  if (!m.licenceNumber) return null
  return { number: m.licenceNumber, expiresAt: m.licenceExpiresOn }
}

export function factsFromMembership(m: Doc<'memberships'>): MembershipFacts {
  return {
    _id: m._id,
    businessId: m.businessId,
    // No cast: the schema's `role` validator and the model's `Role` are the
    // same three literals, and TypeScript will say so the moment they stop
    // being — which is the point of widening the union in schema.ts rather
    // than writing the roles out again here.
    role: m.role,
    status: m.status,
    parentMembershipId: m.parentMembershipId ?? null,
    grants: grantsFromMembership(m),
    licence: licenceFromMembership(m),
  }
}

/** The name attribution should print. Falls back to the live user name only
 * while no snapshot exists; see `memberships.displayName` in schema.ts for why
 * the snapshot has to win once it is there. */
export function displayNameOf(
  m: Doc<'memberships'>,
  liveName: string | undefined,
): string {
  return m.displayName ?? liveName ?? 'Unknown'
}
