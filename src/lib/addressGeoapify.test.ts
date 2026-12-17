import { describe, expect, test } from 'vitest'
import {
  GEOAPIFY_CHECK,
  GEOAPIFY_SUGGEST,
} from '../../convex/lib/geoapify.fixtures'
import { areasOf, streetsOf } from '../../convex/lib/geoapify'
import { suggestionsFrom } from './addressLookup'
import { readStreetCheckOf } from './addressVerify'
import type {
  GeoapifyCheckFixture,
  GeoapifySuggestFixture,
} from '../../convex/lib/geoapify.fixtures'

/**
 * Real Geoapify replies (17 Dec 2026) read by the same rules the Photon
 * fixtures were worked out against: what the field offers, and what the
 * check at save says.
 */

function labels(f: GeoapifySuggestFixture) {
  return suggestionsFrom(streetsOf(f.json), f.typed, f.biasState).map(
    (s) => s.label,
  )
}

function check(f: GeoapifyCheckFixture) {
  return readStreetCheckOf(
    { streets: streetsOf(f.json), areas: areasOf(f.json) },
    f.value,
    'WA',
  )
}

describe('suggestions from real Geoapify replies', () => {
  test('Terence’s street, whole or half typed, with the house carried over', () => {
    expect(labels(GEOAPIFY_SUGGEST.mccallumParkway)).toEqual([
      '6 McCallum Parkway, Bertram WA 6167',
    ])
    expect(labels(GEOAPIFY_SUGGEST.mccallumPartial)).toEqual([
      '6 McCallum Parkway, Bertram WA 6167',
    ])
  })

  test('short forms and numbered streets', () => {
    expect(labels(GEOAPIFY_SUGGEST.walcottStMtLawley)).toEqual([
      '12 Walcott Street, Mount Lawley WA 6050',
    ])
    expect(labels(GEOAPIFY_SUGGEST.thirdAvenue)).toEqual([
      '5 Third Avenue, Mount Lawley WA 6050',
    ])
    expect(labels(GEOAPIFY_SUGGEST.marinePdeCottesloe)).toEqual([
      'Marine Parade, Cottesloe WA 6011',
    ])
  })

  test('an NT street, which comes with no state but "AU-NT"', () => {
    expect(labels(GEOAPIFY_SUGGEST.eastPtRdFannieBay)).toEqual([
      '12 East Point Road, Fannie Bay NT 0820',
    ])
  })

  test('the business’s state first', () => {
    expect(labels(GEOAPIFY_SUGGEST.feliciaCrt)).toEqual([
      '8 Felicia Court, Dianella WA 6059',
      '8 Felicia Court, Mountain Creek QLD 4557',
    ])
  })
})

describe('the street check from real Geoapify replies', () => {
  test('a street the map has in the suburb is found', () => {
    expect(check(GEOAPIFY_CHECK.walcottInMountLawley)).toEqual({
      status: 'found',
    })
    expect(check(GEOAPIFY_CHECK.mccallumInBertram)).toEqual({
      status: 'found',
    })
  })

  test('a street the map does not have, in a suburb it knows: a warning, no fix', () => {
    // Geoapify sends the suburb alone, never the near-misses Photon did, so
    // there is no "Did you mean": its autocomplete takes "Walcot St" to
    // Largs North SA. The warning still asks for a second look.
    expect(check(GEOAPIFY_CHECK.walcotTypo)).toEqual({
      status: 'not-found',
      issue: {
        field: 'addressLine',
        level: 'warning',
        message: 'Could not find Walcot St in Mount Lawley on the map.',
      },
    })
    expect(check(GEOAPIFY_CHECK.noSuchStreet).status).toBe('not-found')
  })

  test('the city typed as the suburb names the suburbs the street is in', () => {
    expect(check(GEOAPIFY_CHECK.walcottInPerth).issue).toEqual({
      field: 'suburb',
      level: 'warning',
      message:
        'Could not find Walcott St in Perth itself on the map, only in Coolbinia, Mount Lawley, North Perth and Menora.',
    })
  })
})
