/// <reference types="vite/client" />
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { api } from './_generated/api'
import { createActor, testApp } from '../test/harness'
import {
  areasOf,
  checkUrl,
  readGeoapifyStreet,
  streetsOf,
  suggestUrl,
} from './lib/geoapify'

/**
 * Street lookups through Geoapify (convex/addressLookup.ts), with the
 * network faked. The results below are shaped as Geoapify's docs give them
 * (`format=json`); the rules that judge a street against what was typed are
 * tested against real Photon replies in src/lib/addressLookup.test.ts.
 */

/** One Geoapify result, a street in a suburb. */
function result(fields: Record<string, unknown> = {}) {
  return {
    name: 'McCallum Parkway',
    street: 'McCallum Parkway',
    suburb: 'Bertram',
    city: 'City of Kwinana',
    state: 'Western Australia',
    state_code: 'WA',
    postcode: '6167',
    country_code: 'au',
    result_type: 'street',
    rank: { match_type: 'full_match' },
    ...fields,
  }
}

const reply = (...results: Array<unknown>) => ({ results })

describe('the request', () => {
  test('streets in Australia, leaning to the business’s capital', () => {
    const url = suggestUrl('McCallum Parkway', 'wa')
    expect(url.origin + url.pathname).toBe(
      'https://api.geoapify.com/v1/geocode/autocomplete',
    )
    expect(url.searchParams.get('text')).toBe('McCallum Parkway')
    expect(url.searchParams.get('type')).toBe('street')
    expect(url.searchParams.get('filter')).toBe('countrycode:au')
    expect(url.searchParams.get('format')).toBe('json')
    expect(url.searchParams.get('bias')).toBe('proximity:115.8613,-31.9523')
    expect(suggestUrl('Smith St', 'XX').searchParams.has('bias')).toBe(false)
    expect(suggestUrl('Smith St').searchParams.has('apiKey')).toBe(false)
  })

  test('the check asks for the street in the suburb, with no type', () => {
    const url = checkUrl('walcott st', 'Mount Lawley', 'WA')
    expect(url.pathname).toBe('/v1/geocode/search')
    expect(url.searchParams.get('street')).toBe('walcott st')
    expect(url.searchParams.get('city')).toBe('Mount Lawley')
    expect(url.searchParams.get('state')).toBe('WA')
    expect(url.searchParams.has('type')).toBe(false)
    expect(url.searchParams.has('text')).toBe(false)
  })
})

describe('reading a result', () => {
  test('a street, its suburb, state and postcode', () => {
    expect(readGeoapifyStreet(result())).toEqual({
      street: 'McCallum Parkway',
      suburb: 'Bertram',
      places: ['Bertram'],
      city: 'City of Kwinana',
      state: 'WA',
      postcode: '6167',
    })
  })

  test('the district when there is no suburb, the city after that', () => {
    expect(
      readGeoapifyStreet(result({ suburb: '', district: 'Bertram' }))?.suburb,
    ).toBe('Bertram')
    expect(
      readGeoapifyStreet(result({ suburb: '', city: 'Margaret River' }))
        ?.suburb,
    ).toBe('Margaret River')
  })

  test('the state from its name or the postcode when there is no code', () => {
    expect(readGeoapifyStreet(result({ state_code: '' }))?.state).toBe('WA')
    expect(
      readGeoapifyStreet(result({ state_code: '', state: '' }))?.state,
    ).toBe('WA')
  })

  test('nothing for another country, a suburb on its own, or junk', () => {
    expect(readGeoapifyStreet(result({ country_code: 'nz' }))).toBeNull()
    expect(
      readGeoapifyStreet(result({ result_type: 'suburb', street: '' })),
    ).toBeNull()
    expect(
      readGeoapifyStreet(result({ postcode: 'x', state: '', state_code: '' })),
    ).toBeNull()
    for (const junk of [null, 'x', 3, [], {}]) {
      expect(readGeoapifyStreet(junk)).toBeNull()
    }
    expect(streetsOf({ results: 'x' })).toEqual([])
    expect(streetsOf(null)).toEqual([])
  })

  test('duplicates once, and the places matched with no street', () => {
    expect(streetsOf(reply(result(), result()))).toHaveLength(1)
    expect(
      areasOf(
        reply(
          result(),
          result({ result_type: 'suburb', street: '', name: 'Bertram' }),
        ),
      ),
    ).toEqual(['Bertram', 'City of Kwinana'])
  })
})

describe('the actions', () => {
  let asked: Array<URL>

  function answer(respond: () => Promise<Response>) {
    asked = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: URL | string) => {
        asked.push(new URL(String(url)))
        return respond()
      }),
    )
  }

  beforeEach(() => {
    vi.stubEnv('GEOAPIFY_API_KEY', 'test-key')
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  test('suggest: the streets, asked with the key', async () => {
    answer(async () => Response.json(reply(result())))
    const t = testApp()
    const owner = await createActor(t, { email: 'terence@coastal.test' })
    const out = await owner.as.action(api.addressLookup.suggest, {
      street: 'McCallum Parkway',
      biasState: 'WA',
    })
    expect(out).toEqual({
      status: 'ok',
      streets: [expect.objectContaining({ suburb: 'Bertram', state: 'WA' })],
    })
    expect(asked[0].searchParams.get('apiKey')).toBe('test-key')
  })

  test('signed out is refused, and Geoapify is not asked', async () => {
    answer(async () => Response.json(reply(result())))
    const t = testApp()
    await expect(
      t.action(api.addressLookup.suggest, { street: 'McCallum Parkway' }),
    ).rejects.toThrow()
    expect(asked).toHaveLength(0)
  })

  test('no key, a refusal or a garbled reply is unavailable', async () => {
    const t = testApp()
    const owner = await createActor(t, { email: 'terence@coastal.test' })
    const suggest = () =>
      owner.as.action(api.addressLookup.suggest, { street: 'McCallum Pkwy' })

    answer(async () => new Response('Unauthorized', { status: 401 }))
    expect(await suggest()).toEqual({ status: 'unavailable' })

    answer(async () => Response.json({ message: 'odd' }))
    expect(await suggest()).toEqual({ status: 'unavailable' })

    answer(async () => Promise.reject(new TypeError('fetch failed')))
    expect(await suggest()).toEqual({ status: 'unavailable' })

    vi.stubEnv('GEOAPIFY_API_KEY', '')
    answer(async () => Response.json(reply(result())))
    expect(await suggest()).toEqual({ status: 'unavailable' })
    expect(asked).toHaveLength(0)
  })

  test('check: the streets and the places matched without one', async () => {
    answer(async () =>
      Response.json(
        reply(result({ result_type: 'suburb', street: '', name: 'Bertram' })),
      ),
    )
    const t = testApp()
    const owner = await createActor(t, { email: 'terence@coastal.test' })
    expect(
      await owner.as.action(api.addressLookup.check, {
        street: 'mccalum parkway',
        suburb: 'Bertram',
        state: 'WA',
      }),
    ).toEqual({
      status: 'ok',
      streets: [],
      areas: ['Bertram', 'City of Kwinana'],
    })
  })
})
