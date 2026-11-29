import { describe, expect, test } from 'vitest'
import {
  displayNameOf,
  factsFromMembership,
  grantsFromMembership,
  licenceFromMembership,
} from './membershipFacts'
import { DEFAULT_GRANTS, capabilitiesOf } from './capabilities'
import type { Grants } from './capabilities'
import type { DataModel, Doc, Id } from '../_generated/dataModel'

type TableName = keyof DataModel
const id = <T extends TableName>(value: string) => value as Id<T>

const BUSINESS = id<'businesses'>('b_coastal')
const KEVIN = id<'memberships'>('m_kevin')
const JO = id<'memberships'>('m_jo')

/**
 * A membership row with nothing but what every row carries: its own grants
 * (required since the old view settings were retired, schema.ts), written
 * before "View and edit" existed, so with no `editOthers`.
 */
function memberRow(
  overrides: Partial<Doc<'memberships'>> = {},
): Doc<'memberships'> {
  return {
    _id: KEVIN,
    _creationTime: 0,
    userId: 'u_kevin',
    businessId: BUSINESS,
    role: 'subcontractor',
    grants: {
      switchInto: null,
      clientDirectory: true,
      prices: true,
      otherSchedules: false,
    },
    colour: '#0ea5e9',
    status: 'active',
    createdAt: 0,
    ...overrides,
  }
}

describe('reading a row', () => {
  const stored: Grants = {
    switchInto: JO,
    clientDirectory: false,
    prices: false,
    otherSchedules: true,
    editOthers: false,
  }

  /**
   * The stored toggles are the truth — including every `false` in them.
   * Falling back to defaults when a toggle happens to be off is how a toggle
   * the owner deliberately turned off comes back on by itself.
   */
  test('takes the stored toggles verbatim, offs included', () => {
    expect(grantsFromMembership(memberRow({ grants: stored }))).toEqual(stored)
  })

  test('a row from before “View and edit” is view only at most', () => {
    const grants = grantsFromMembership(
      memberRow({ grants: { ...stored, editOthers: undefined } }),
    )
    expect(grants.editOthers).toBe(false)
    expect(grants.otherSchedules).toBe(true)
  })

  test('an owner is an owner', () => {
    const owner = memberRow({ role: 'owner', grants: DEFAULT_GRANTS.owner })
    expect(capabilitiesOf(factsFromMembership(owner))['business.manage']).toBe(
      true,
    )
  })

  test('nobody is on a team until somebody puts them on one', () => {
    expect(factsFromMembership(memberRow()).parentMembershipId).toBeNull()
  })
})

describe('licence', () => {
  test('no number means no licence — regulated work is blocked', () => {
    expect(licenceFromMembership(memberRow())).toBeNull()
  })

  /** Unknown is not expired. Every row in production has an unset expiry, so
   * reading absence as expiry would stop the whole business finalising. */
  test('a number with no expiry is a licence', () => {
    expect(
      licenceFromMembership(memberRow({ licenceNumber: 'PMT-1' })),
    ).toEqual({ number: 'PMT-1', expiresAt: undefined })
  })

  test('carries the expiry when it is set', () => {
    const row = memberRow({ licenceNumber: 'PMT-1', licenceExpiresOn: 42 })
    expect(licenceFromMembership(row)?.expiresAt).toBe(42)
  })
})

describe('display name', () => {
  /** A departed member renaming their login must not rewrite their name on
   * reports they signed and audit rows they caused. */
  test('the frozen snapshot beats the live user name', () => {
    expect(displayNameOf(memberRow({ displayName: 'Kevin E' }), 'Hacker')).toBe(
      'Kevin E',
    )
  })

  test('falls back to the live name while no snapshot exists', () => {
    expect(displayNameOf(memberRow(), 'Kevin Edgar')).toBe('Kevin Edgar')
  })
})
