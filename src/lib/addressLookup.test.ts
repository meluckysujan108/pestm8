import { afterEach, describe, expect, test, vi } from 'vitest'
import {
  LOOKUP_UNDER_AUTOMATION_KEY,
  addressLookupWanted,
  getJsonWithin,
  isOffline,
  lookUpAddresses,
  lookupStatusAfterCancel,
  networkLookupsAllowed,
  parsePhotonResponse,
  photonFeaturesOf,
  photonStreetsOf,
  postcodeStateHint,
  readPhotonStreet,
  splitHouseToken,
  streetQueryOf,
} from './addressLookup'
import type { SuggestReply, SuggestStreets } from './addressService'
import { PHOTON } from './addressLookup.fixtures'
import type { PhotonFixture } from './addressLookup.fixtures'

function labels(fixture: PhotonFixture, biasState = fixture.biasState) {
  return parsePhotonResponse(fixture.json, fixture.typed, biasState).map(
    (s) => s.label,
  )
}

/** What the Convex action answers with a Photon fixture's streets in it. */
function streetsReply(json: unknown): SuggestReply {
  return { status: 'ok', streets: photonStreetsOf(json) }
}

/** An `ask` that answers what `respond` gives, and remembers what it was
 * asked. */
function asking(respond: () => Promise<SuggestReply | null>) {
  return vi.fn<SuggestStreets>(respond)
}

/** One Photon feature, shaped like the real ones in the fixtures. */
function feature(properties: Record<string, unknown>) {
  return {
    type: 'Feature',
    properties: {
      type: 'street',
      osm_key: 'highway',
      osm_value: 'primary',
      name: 'Walcott Street',
      district: 'Mount Lawley',
      city: 'Perth',
      state: 'Western Australia',
      postcode: '6050',
      countrycode: 'AU',
      ...properties,
    },
  }
}

function reply(...features: Array<unknown>) {
  return { type: 'FeatureCollection', features }
}

function lines(json: unknown, typed: string) {
  return parsePhotonResponse(json, typed).map((s) => s.addressLine)
}

describe('what is looked up', () => {
  test('the street without the house, unit or lot number', () => {
    const q = streetQueryOf
    expect(q('Walcott Street Mount Lawley')).toBe('Walcott Street Mount Lawley')
    expect(q('12 Walcott St Mt Lawley')).toBe('Walcott St Mt Lawley')
    expect(q('3/12 Smith St Perth')).toBe('Smith St Perth')
    expect(q('Unit 3/12 Smith St')).toBe('Smith St')
    expect(q('12-14 Smith St')).toBe('Smith St')
    expect(q('Lot 50 Whitewood Road Howard Springs')).toBe(
      'Whitewood Road Howard Springs',
    )
    expect(q('3rd Avenue Mount Lawley')).toBe('3rd Avenue Mount Lawley')
    expect(q('Unit 3, 12 Walcott St')).toBe('Walcott St')
    expect(q('Shop 2/45 Beaufort St')).toBe('Beaufort St')
    expect(q('5 3rd Avenue Mount Lawley')).toBe('3rd Avenue Mount Lawley')
    expect(q('6 McCallum Parkway')).toBe('McCallum Parkway')
  })

  test('nothing, before three letters of street', () => {
    expect(streetQueryOf('12 Wa')).toBeNull()
    expect(streetQueryOf('Lot 50')).toBeNull()
    expect(streetQueryOf('3/12')).toBeNull()
    // Numbers it cannot read as a house: asking would find junk.
    expect(streetQueryOf('3, 12 Walcott St')).toBeNull()
    expect(streetQueryOf('12/ Walcott St')).toBeNull()
  })
})

describe('numbered streets', () => {
  const third = feature({ name: 'Third Avenue' })

  test('"3rd" finds Third Avenue, with the house carried over', () => {
    expect(lines(reply(third), '5 3rd Avenue Mount Lawley')).toEqual([
      '5 Third Avenue',
    ])
    expect(lines(reply(third), '3rd Ave')).toEqual(['Third Avenue'])
  })

  test('and "Third" finds a street filed as "3rd"', () => {
    expect(
      lines(reply(feature({ name: '3rd Avenue' })), '5 Third Ave'),
    ).toEqual(['5 3rd Avenue'])
  })

  test('a different number is a different street', () => {
    expect(lines(reply(third), '5 2nd Avenue')).toEqual([])
  })
})

describe('suggestions from real Photon replies', () => {
  test('carries the typed number onto the street', () => {
    expect(
      parsePhotonResponse(
        PHOTON.walcottStreet.json,
        PHOTON.walcottStreet.typed,
        'WA',
      ),
    ).toEqual([
      {
        key: '12 walcott street|mount lawley|6050',
        label: '12 Walcott Street, Mount Lawley WA 6050',
        addressLine: '12 Walcott Street',
        suburb: 'Mount Lawley',
        state: 'WA',
        postcode: '6050',
      },
    ])
  })

  test('leaves out a hospital found by its name, on another street', () => {
    // St John of God Mt Lawley Hospital is on Thirlmere Road. The optometrist
    // is on Walcott Street, so it is Walcott Street again, once.
    expect(labels(PHOTON.walcottStMtLawley)).toEqual([
      '12 Walcott Street, Mount Lawley WA 6050',
    ])
  })

  test('takes the suburb, and none of the bus stops nearby', () => {
    expect(labels(PHOTON.mudstoneRoad)).toEqual([
      '10 Mudstone Road, Treeby WA 6164',
    ])
  })

  test('drops shared paths filed as streets', () => {
    expect(labels(PHOTON.romeoRoad)).toEqual(['15 Romeo Road, Alkimos WA 6038'])
  })

  test('keeps the unit on each Smith Street in Perth, five at most', () => {
    // First is the church at 31 Smith Street, as the street it is on; the
    // bus stop is on South Street.
    expect(labels(PHOTON.smithStUnit)).toEqual([
      '3/12 Smith Street, Highgate WA 6003',
      '3/12 Smith Street, Perth WA 6000',
      '3/12 Smith Street, Dianella WA 6059',
      '3/12 Smith Street, Morley WA 6062',
      '3/12 Smith Street, Claremont WA 6010',
    ])
  })

  test('keeps the lot, once, over every business along the road', () => {
    // Also the suburb (Howard Springs) over the city Photon files the road
    // under (Palmerston).
    expect(labels(PHOTON.whitewoodRoadLot)).toEqual([
      'Lot 50 Whitewood Road, Howard Springs NT 0835',
    ])
  })

  test('reads "Pt" as Point, from a bus stop the road has', () => {
    expect(labels(PHOTON.eastPointRoad)).toEqual([
      '12 East Point Road, Fannie Bay NT 0820',
    ])
  })

  test('makes a street out of the shops on it, but not Little Marine Parade', () => {
    // All ten results are shops, sights and lanes; the state comes back as
    // "WA" on some and in full on others.
    expect(labels(PHOTON.marineParade)).toEqual([
      '88 Marine Parade, Cottesloe WA 6011',
    ])
  })

  test('finds the road from a shop when "Mt" would have sunk it', () => {
    expect(labels(PHOTON.scarboroughBeachRoad)).toEqual([
      '25 Scarborough Beach Road, Mount Hawthorn WA 6016',
    ])
  })

  test('offers each suburb a street runs through', () => {
    expect(labels(PHOTON.beaufortStreet)).toEqual([
      '15 Beaufort Street, Mount Lawley WA 6050',
      '15 Beaufort Street, Perth WA 6000',
      '15 Beaufort Street, Inglewood WA 6052',
    ])
  })

  test('completes a street name still being typed', () => {
    expect(labels(PHOTON.partlyTyped)).toEqual([
      '25 Scarborough Beach Road, Mount Hawthorn WA 6016',
      '25 Scarborough Beach Road, Osborne Park WA 6017',
      '25 Scarborough Beach Road, Doubleview WA 6018',
    ])
  })

  test('falls back to the town when there is no suburb', () => {
    expect(labels(PHOTON.toddStreet)).toEqual([
      'Todd Street, Alice Springs NT 0870',
    ])
  })

  test("puts the business's own state first, otherwise in Photon's order", () => {
    expect(labels(PHOTON.smithSt)).toEqual([
      '12 Smith Street, Collingwood VIC 3066',
      '12 Smith Street, East Melbourne VIC 3002',
      '12 Smith Street, Fitzroy VIC 3065',
      '12 Smith Street, Clifton Hill VIC 3068',
      '12 Smith Street, Darwin City NT 0800',
    ])
    expect(labels(PHOTON.smithSt, 'nt')[0]).toBe(
      '12 Smith Street, Darwin City NT 0800',
    )
  })

  test('keeps nothing from overseas', () => {
    // The bare query's reply: Trinidad, New Zealand, Canada, Scotland, and
    // one Perth church.
    expect(labels(PHOTON.smithStUnitUnfiltered)).toEqual([
      '3/12 Smith Street, Highgate WA 6003',
    ])
  })

  test('an empty reply or a refusal is no suggestions', () => {
    expect(labels(PHOTON.nothing)).toEqual([])
    expect(labels(PHOTON.refused)).toEqual([])
  })
})

describe('the house number carried onto a street', () => {
  test.each([
    ['12 walcott', '12 Walcott Street'],
    ['12a Walcott St', '12A Walcott Street'],
    ['3/12 Walcott', '3/12 Walcott Street'],
    ['3 / 12 Walcott', '3/12 Walcott Street'],
    ['unit 3/12 Walcott', 'Unit 3/12 Walcott Street'],
    ['12-14 Walcott', '12-14 Walcott Street'],
    ['12 - 14 Walcott', '12-14 Walcott Street'],
    ['lot 50 Walcott', 'Lot 50 Walcott Street'],
    ['12, Walcott', '12 Walcott Street'],
    ['  12   Walcott  ', '12 Walcott Street'],
    ['Walcott St', 'Walcott Street'],
    // The unit's word comes along, and so does the comma form after one.
    ['U3/12 Walcott St', 'Unit 3/12 Walcott Street'],
    ['Unit3/12 Walcott', 'Unit 3/12 Walcott Street'],
    ['Unit 3, 12 Walcott St', 'Unit 3, 12 Walcott Street'],
    ['1-3/12 Walcott', '1-3/12 Walcott Street'],
    ['Shop 2/45 Walcott St', 'Shop 2/45 Walcott Street'],
    ['suite 4, 100 Walcott', 'Suite 4, 100 Walcott Street'],
    ['Level 2, 100 Walcott', 'Level 2, 100 Walcott Street'],
    ['Apt 7/3 Walcott', 'Apt 7/3 Walcott Street'],
  ])('%j fills %j', (typed, addressLine) => {
    expect(lines(reply(feature({})), typed)).toEqual([addressLine])
  })

  test("never a house's own number in place of the one typed", () => {
    const house = feature({
      type: 'house',
      osm_key: 'building',
      osm_value: 'house',
      name: undefined,
      housenumber: '10',
      street: 'Walcott Street',
    })
    expect(lines(reply(house), '14 Walcott')).toEqual(['14 Walcott Street'])
    expect(lines(reply(house), 'Walcott')).toEqual(['Walcott Street'])
  })
})

describe('whether a result is the street typed', () => {
  test.each([
    ['Mount Eliza Road', 'Mt Eliza Rd'],
    ['North Lake Road', 'Nth Lake Rd'],
    ['Great Eastern Highway', 'Gt Eastern Hwy'],
    ['St Georges Terrace', 'St Georges Tce Perth'],
    ['Mudstone Road', 'Mudstone Rd'],
    ['Mudstone Road', 'Mudstome Rd'],
    ['Walcott Street', 'Wal'],
    ['The Esplanade', 'Esplanade Scarborough'],
  ])('%j is kept for %j', (street, typed) => {
    expect(lines(reply(feature({ name: street })), `12 ${typed}`)).toHaveLength(
      1,
    )
  })

  test.each([
    ['Walgett Street', 'Walcott'],
    ['Waycott Avenue', 'Walcott'],
    ['Little Walcott Street', 'Walcott St North Perth'],
    ['Ross Smith Avenue', 'Smith St'],
  ])('%j is not kept for %j', (street, typed) => {
    expect(lines(reply(feature({ name: street })), `12 ${typed}`)).toEqual([])
  })
})

describe('whatever Photon sends back', () => {
  test.each([
    null,
    undefined,
    'Walcott Street',
    42,
    [],
    {},
    { features: 'none' },
    { features: [null, 7, 'x', {}, { properties: null }, { properties: [] }] },
  ])('%j is no suggestions', (json) => {
    expect(parsePhotonResponse(json, '12 Walcott')).toEqual([])
  })

  test('drops a result without a street, a suburb, or any state', () => {
    const json = reply(
      feature({ name: '' }),
      feature({ type: 'house', name: 'Some Cafe', street: undefined }),
      feature({ district: undefined, city: undefined, locality: undefined }),
      feature({ state: undefined, postcode: undefined }),
      feature({ type: 'district' }),
      feature({ type: 'city' }),
      feature({ countrycode: 'NZ' }),
    )
    expect(parsePhotonResponse(json, '12 Walcott')).toEqual([])
  })

  test('reads the state from the postcode when Photon leaves it out', () => {
    const json = reply(
      feature({
        name: 'East Point Road',
        district: 'Fannie Bay',
        state: undefined,
        postcode: '0820',
      }),
    )
    expect(parsePhotonResponse(json, '12 East Point')[0].state).toBe('NT')
  })

  test('keeps only a four-digit postcode, and copes with numbers', () => {
    const [bad] = parsePhotonResponse(
      reply(feature({ postcode: '6050;6051' })),
      '12 Walcott',
    )
    expect([bad.postcode, bad.label]).toEqual([
      '',
      '12 Walcott Street, Mount Lawley WA',
    ])
    const [numeric] = parsePhotonResponse(
      reply(feature({ postcode: 6050 })),
      '12 Walcott',
    )
    expect(numeric.postcode).toBe('6050')
  })
})

describe('lookUpAddresses: the asking', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  const signal = new AbortController().signal

  test('sends the street alone, with the state to lean towards', async () => {
    vi.stubGlobal('navigator', { onLine: true })
    const ask = asking(() =>
      Promise.resolve(streetsReply(PHOTON.walcottStMtLawley.json)),
    )
    const found = await lookUpAddresses('12 Walcott St Mt Lawley', {
      signal,
      biasState: 'WA',
      ask,
    })
    expect(found.suggestions.map((s) => s.label)).toEqual([
      '12 Walcott Street, Mount Lawley WA 6050',
    ])
    expect(ask).toHaveBeenCalledWith({
      street: 'Walcott St Mt Lawley',
      biasState: 'WA',
    })
  })

  test('a newer keystroke leaves the reply in flight unread', async () => {
    vi.stubGlobal('navigator', { onLine: true })
    const caller = new AbortController()
    const found = lookUpAddresses('12 Walcott', {
      signal: caller.signal,
      ask: asking(() => new Promise(() => {})),
    })
    await Promise.resolve()
    caller.abort()
    expect(await found).toEqual({ status: 'failed', suggestions: [] })
  })

  test('a lookup that stalls is given up after a few seconds', async () => {
    vi.useFakeTimers()
    try {
      vi.stubGlobal('navigator', { onLine: true })
      let settled = false
      const found = lookUpAddresses('12 Walcott', {
        signal,
        ask: asking(() => new Promise(() => {})),
      }).then((answer) => {
        settled = true
        return answer
      })
      await vi.advanceTimersByTimeAsync(5_999)
      expect(settled).toBe(false)
      await vi.advanceTimersByTimeAsync(1)
      expect(await found).toEqual({ status: 'failed', suggestions: [] })
    } finally {
      vi.useRealTimers()
    }
  })

  test('does not ask while offline, or before a street is typed', async () => {
    const ask = asking(() => Promise.resolve(null))
    vi.stubGlobal('navigator', { onLine: false })
    expect((await lookUpAddresses('12 Walcott', { signal, ask })).status).toBe(
      'failed',
    )
    vi.stubGlobal('navigator', { onLine: true })
    expect((await lookUpAddresses('12 Wa', { signal, ask })).status).toBe(
      'skipped',
    )
    expect(
      (await lookUpAddresses('3, 12 Walcott St', { signal, ask })).status,
    ).toBe('skipped')
    expect(ask).not.toHaveBeenCalled()
  })
})

describe('the postcode and state hint', () => {
  test('names the postcode’s own state when it disagrees', () => {
    // Both from prod: "Fannybay WA 0810" and "Darwin 2209".
    expect(postcodeStateHint('0810', 'WA')).toEqual({
      state: 'NT',
      message: '0810 is an NT postcode.',
    })
    expect(postcodeStateHint('2209', 'NT')).toEqual({
      state: 'NSW',
      message: '2209 is an NSW postcode.',
    })
    expect(postcodeStateHint('6050', 'NT')?.message).toBe(
      '6050 is a WA postcode.',
    )
  })

  test('says nothing when they agree, or the postcode is not one yet', () => {
    expect(postcodeStateHint('0820', 'NT')).toBeNull()
    expect(postcodeStateHint(' 6050 ', 'wa')).toBeNull()
    expect(postcodeStateHint('', 'WA')).toBeNull()
    expect(postcodeStateHint('08', 'WA')).toBeNull()
    expect(postcodeStateHint('6O50', 'NT')).toBeNull()
  })

  test('still hints for a border town, where the person may know better', () => {
    // Barooga NSW really is 3644: the hint offers VIC, it does not insist.
    expect(postcodeStateHint('3644', 'NSW')?.state).toBe('VIC')
  })
})

describe('splitHouseToken', () => {
  test.each([
    ['12 Walcott St', '12', 'Walcott St'],
    ['12a walcott st', '12A', 'walcott st'],
    ['3/12 Walcott St', '3/12', 'Walcott St'],
    ['u3/12 Walcott St', 'Unit 3/12', 'Walcott St'],
    ['Suite 4, 100 Hay St', 'Suite 4, 100', 'Hay St'],
    ['Lot 50 Whitewood Rd', 'Lot 50', 'Whitewood Rd'],
    ['12-14 Walcott St', '12-14', 'Walcott St'],
    ['12', '12', ''],
    ['3rd Avenue', null, '3rd Avenue'],
    ['Walcott St', null, 'Walcott St'],
    // A comma with no unit word before it is not read as a unit.
    ['3, 12 Walcott St', '3', '12 Walcott St'],
    // With the word, two numbers need nothing between them.
    ['Unit 3 12 Walcott Street', 'Unit 3, 12', 'Walcott Street'],
    ['U3 12 Walcott St', 'Unit 3, 12', 'Walcott St'],
    ['Apt 4 12 Walcott St', 'Apt 4, 12', 'Walcott St'],
    ['Shop 2 12-14 Hay St', 'Shop 2, 12-14', 'Hay St'],
    ['Level 2 100 St Georges Tce', 'Level 2, 100', 'St Georges Tce'],
    // ...but not without it, and not before an ordinal street.
    ['3 12 Walcott St', '3', '12 Walcott St'],
    ['Unit 3 3rd Ave', null, 'Unit 3 3rd Ave'],
    // "No." and "#" before the number.
    ['No. 12 Walcott St', '12', 'Walcott St'],
    ['no 12 Walcott St', '12', 'Walcott St'],
    ['#12 Walcott St', '12', 'Walcott St'],
    ['Unit #3/12 Walcott St', 'Unit 3/12', 'Walcott St'],
    // A street whose name starts "No" keeps it.
    ['Norfolk St', null, 'Norfolk St'],
  ])('%j is %j and %j', (typed, token, street) => {
    expect(splitHouseToken(typed)).toEqual({ token, street })
  })
})

describe('readPhotonStreet', () => {
  test('reads a street in a suburb, with the names a suburb typed may be', () => {
    // Not the city: every street in metro Perth has the city Perth.
    expect(
      readPhotonStreet(feature({ locality: 'Inglewood Triangle' })),
    ).toEqual({
      street: 'Walcott Street',
      suburb: 'Mount Lawley',
      places: ['Mount Lawley', 'Inglewood Triangle'],
      city: 'Perth',
      state: 'WA',
      postcode: '6050',
    })
  })

  test('a country town with no suburb is matched by its city', () => {
    expect(
      readPhotonStreet(feature({ district: '', city: 'Margaret River' })),
    ).toMatchObject({
      suburb: 'Margaret River',
      places: ['Margaret River'],
      city: 'Margaret River',
    })
  })

  test('a shop is read as the street it is on', () => {
    expect(
      readPhotonStreet(
        feature({ type: 'house', name: 'Il Lido', street: 'Marine Parade' }),
      )?.street,
    ).toBe('Marine Parade')
  })

  test.each([
    ['another country', { countrycode: 'NZ' }],
    ['a footpath', { osm_value: 'footway' }],
    ['no name', { name: '' }],
    ['no place', { district: '', city: '', locality: '' }],
    ['no state', { state: '', postcode: '' }],
    ['a town or suburb on its own', { type: 'city' }],
  ])('is null for %s', (_why, properties) => {
    expect(readPhotonStreet(feature(properties))).toBeNull()
  })

  test.each([null, 'x', 12, {}, { properties: null }])(
    'is null for %j, never thrown on',
    (junk) => {
      expect(readPhotonStreet(junk)).toBeNull()
    },
  )

  test("a reply's features, or none for anything else", () => {
    expect(photonFeaturesOf(reply(feature({})))).toHaveLength(1)
    expect(photonFeaturesOf(null)).toEqual([])
    expect(photonFeaturesOf({ features: 'x' })).toEqual([])
    expect(photonFeaturesOf([])).toEqual([])
  })
})

describe('networkLookupsAllowed', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  function driven(webdriver: boolean, stored: string | null | Error) {
    vi.stubGlobal('navigator', { webdriver, onLine: true })
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => {
        if (stored instanceof Error) throw stored
        return key === LOOKUP_UNDER_AUTOMATION_KEY ? stored : null
      },
    })
  }

  test('on for a person, off for a test runner unless it opts in', () => {
    driven(false, null)
    expect(networkLookupsAllowed()).toBe(true)
    driven(true, null)
    expect(networkLookupsAllowed()).toBe(false)
    driven(true, 'on')
    expect(networkLookupsAllowed()).toBe(true)
    driven(true, 'yes')
    expect(networkLookupsAllowed()).toBe(false)
  })

  test('off under automation when storage cannot be read', () => {
    driven(true, new Error('SecurityError'))
    expect(networkLookupsAllowed()).toBe(false)
  })

  test('offline only when the browser says so', () => {
    vi.stubGlobal('navigator', { onLine: false })
    expect(isOffline()).toBe(true)
    vi.stubGlobal('navigator', { onLine: true })
    expect(isOffline()).toBe(false)
  })
})

describe('getJsonWithin', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  test('sends no headers unless asked, so no preflight', async () => {
    const fetchFake = vi.fn(() => Promise.resolve(Response.json({ a: 1 })))
    vi.stubGlobal('fetch', fetchFake)
    expect(await getJsonWithin('https://x.test/', { timeoutMs: 1000 })).toEqual(
      { ok: true, json: { a: 1 } },
    )
    const [, plain] = fetchFake.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ]
    expect(plain.headers).toBeUndefined()

    const headers = { accept: 'application/dns-json' }
    await getJsonWithin('https://x.test/', { timeoutMs: 1000, headers })
    const [, asked] = fetchFake.mock.calls[1] as unknown as [
      string,
      RequestInit,
    ]
    expect(asked.headers).toEqual(headers)
  })

  test('an already-aborted signal asks nothing that is waited on', async () => {
    const caller = new AbortController()
    caller.abort()
    vi.stubGlobal(
      'fetch',
      vi.fn((_url: unknown, init?: RequestInit) =>
        init?.signal?.aborted
          ? Promise.reject(new DOMException('Aborted', 'AbortError'))
          : Promise.resolve(Response.json({})),
      ),
    )
    expect(
      await getJsonWithin('https://x.test/', {
        signal: caller.signal,
        timeoutMs: 1000,
      }),
    ).toEqual({ ok: false })
  })
})

describe('lookUpAddresses: what the line under the field says', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  const signal = new AbortController().signal

  async function statusOf(
    typed: string,
    respond: () => Promise<SuggestReply | null>,
  ) {
    vi.stubGlobal('navigator', { onLine: true })
    return (await lookUpAddresses(typed, { signal, ask: asking(respond) }))
      .status
  }

  test('found, none', async () => {
    expect(
      await statusOf('12 Walcott St Mt Lawley', () =>
        Promise.resolve(streetsReply(PHOTON.walcottStMtLawley.json)),
      ),
    ).toBe('found')
    expect(
      await statusOf('12 Zyxwv St', () =>
        Promise.resolve(streetsReply(PHOTON.nothing.json)),
      ),
    ).toBe('none')
    // Streets came back, none of them the one typed: also none.
    expect(
      await statusOf('12 Zyxwv St', () =>
        Promise.resolve(streetsReply(PHOTON.walcottStreet.json)),
      ),
    ).toBe('none')
  })

  test('unavailable, not "no signal", when an answer came and it was no', async () => {
    // Photon refused every request from *.vercel.app with a 403, and the
    // field told Terence "No signal" with full bars (17 Dec 2026). The
    // action says 'unavailable' for no key, a refusal or a garbled reply.
    expect(
      await statusOf('6 McCallum Parkway', () =>
        Promise.resolve({ status: 'unavailable' }),
      ),
    ).toBe('unavailable')
    // The call itself failed on the server: unauthenticated, say.
    expect(
      await statusOf('6 McCallum Parkway', () =>
        Promise.reject(new Error('Server Error')),
      ),
    ).toBe('unavailable')
    // The harness's stand-in client answers null.
    expect(
      await statusOf('6 McCallum Parkway', () => Promise.resolve(null)),
    ).toBe('unavailable')
  })

  test('skipped before three letters of street, or under a test runner', async () => {
    const ask = asking(() => Promise.resolve(null))
    vi.stubGlobal('navigator', { onLine: true })
    expect(addressLookupWanted('12 Wa')).toBe(false)
    expect(addressLookupWanted('12 Wal')).toBe(true)

    vi.stubGlobal('navigator', { onLine: false, webdriver: true })
    vi.stubGlobal('localStorage', { getItem: () => null })
    expect(addressLookupWanted('12 Walcott')).toBe(false)
    expect((await lookUpAddresses('12 Walcott', { signal, ask })).status).toBe(
      'skipped',
    )
    expect(ask).not.toHaveBeenCalled()
  })
})

describe('lookupStatusAfterCancel', () => {
  test('a lookup called off stops saying "Searching…"', () => {
    // Escape while the list from before shows, with a new lookup pending:
    // its reply is dropped, and nothing else would clear the line.
    expect(
      lookupStatusAfterCancel({ text: '12 Walc', status: 'searching' }),
    ).toBeNull()
  })

  test('an answer already in stays', () => {
    for (const status of ['found', 'none', 'failed'] as const) {
      const lookup = { text: '12 Walc', status }
      expect(lookupStatusAfterCancel(lookup)).toBe(lookup)
    }
    expect(lookupStatusAfterCancel(null)).toBeNull()
  })
})
