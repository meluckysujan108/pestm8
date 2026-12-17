/**
 * Real Geoapify replies, 17 Dec 2026, trimmed to the fields read
 * (convex/lib/geoapify.ts). Asked with the parameters `suggestUrl` and
 * `checkUrl` build, from the dev deployment's key.
 */

export type GeoapifySuggestFixture = {
  typed: string
  biasState: string
  json: unknown
}

export type GeoapifyCheckFixture = {
  value: {
    addressLine: string
    suburb: string
    state: string
    postcode: string
  }
  json: unknown
}

export const GEOAPIFY_SUGGEST: Record<string, GeoapifySuggestFixture> = {
  mccallumParkway: {
    typed: '6 McCallum Parkway',
    biasState: 'WA',
    json: {
      results: [
        {
          result_type: 'street',
          name: 'McCallum Parkway',
          street: 'McCallum Parkway',
          suburb: 'Bertram',
          city: 'Bertram',
          state: 'Western Australia',
          state_code: 'WA',
          iso3166_2: 'AU-WA',
          postcode: '6167',
          country_code: 'au',
          rank: { match_type: 'match_by_street' },
        },
      ],
    },
  },
  mccallumPartial: {
    typed: '6 McCallum Park',
    biasState: 'WA',
    json: {
      results: [
        {
          result_type: 'street',
          name: 'McCallum Parkway',
          street: 'McCallum Parkway',
          suburb: 'Bertram',
          city: 'Bertram',
          state: 'Western Australia',
          state_code: 'WA',
          iso3166_2: 'AU-WA',
          postcode: '6167',
          country_code: 'au',
          rank: { match_type: 'match_by_street' },
        },
      ],
    },
  },
  walcottStMtLawley: {
    typed: '12 Walcott St Mt Lawley',
    biasState: 'WA',
    json: {
      results: [
        {
          result_type: 'street',
          name: 'Walcott Street',
          street: 'Walcott Street',
          suburb: 'Mount Lawley',
          city: 'Perth',
          state: 'Western Australia',
          state_code: 'WA',
          iso3166_2: 'AU-WA',
          postcode: '6050',
          country_code: 'au',
          rank: { match_type: 'full_match' },
        },
      ],
    },
  },
  eastPtRdFannieBay: {
    typed: '12 East Pt Rd Fannie Bay',
    biasState: 'NT',
    json: {
      results: [
        {
          result_type: 'street',
          name: 'East Point Road',
          street: 'East Point Road',
          suburb: 'Fannie Bay',
          city: 'Darwin',
          iso3166_2: 'AU-NT',
          postcode: '0820',
          country_code: 'au',
          rank: { match_type: 'full_match' },
        },
      ],
    },
  },
  feliciaCrt: {
    typed: '8 Felicia Crt',
    biasState: 'WA',
    json: {
      results: [
        {
          result_type: 'street',
          name: 'Felicia Court',
          street: 'Felicia Court',
          suburb: 'Dianella',
          city: 'Perth',
          state: 'Western Australia',
          state_code: 'WA',
          iso3166_2: 'AU-WA',
          postcode: '6059',
          country_code: 'au',
          rank: { match_type: 'match_by_street' },
        },
        {
          result_type: 'street',
          name: 'Felicia Court',
          street: 'Felicia Court',
          suburb: 'Mountain Creek',
          city: 'Sunshine Coast',
          state: 'Queensland',
          state_code: 'QLD',
          iso3166_2: 'AU-QLD',
          postcode: '4557',
          country_code: 'au',
          rank: { match_type: 'match_by_street' },
        },
      ],
    },
  },
  thirdAvenue: {
    typed: '5 3rd Avenue Mount Lawley',
    biasState: 'WA',
    json: {
      results: [
        {
          result_type: 'street',
          name: 'Third Avenue',
          street: 'Third Avenue',
          suburb: 'Mount Lawley',
          city: 'Perth',
          state: 'Western Australia',
          state_code: 'WA',
          iso3166_2: 'AU-WA',
          postcode: '6050',
          country_code: 'au',
          rank: { match_type: 'full_match' },
        },
      ],
    },
  },
  marinePdeCottesloe: {
    typed: 'Marine Pde Cottesloe',
    biasState: 'WA',
    json: {
      results: [
        {
          result_type: 'street',
          name: 'Marine Parade',
          street: 'Marine Parade',
          suburb: 'Cottesloe',
          city: 'Perth',
          state: 'Western Australia',
          state_code: 'WA',
          iso3166_2: 'AU-WA',
          postcode: '6011',
          country_code: 'au',
          rank: { match_type: 'full_match' },
        },
      ],
    },
  },
}

export const GEOAPIFY_CHECK: Record<string, GeoapifyCheckFixture> = {
  walcottInMountLawley: {
    value: {
      addressLine: '12 Walcott St',
      suburb: 'Mount Lawley',
      state: 'WA',
      postcode: '6050',
    },
    json: {
      results: [
        {
          result_type: 'street',
          name: 'Walcott Street',
          street: 'Walcott Street',
          suburb: 'Mount Lawley',
          city: 'Perth',
          state: 'Western Australia',
          state_code: 'WA',
          iso3166_2: 'AU-WA',
          postcode: '6050',
          country_code: 'au',
          rank: { match_type: 'full_match' },
        },
      ],
    },
  },
  walcotTypo: {
    value: {
      addressLine: '12 Walcot St',
      suburb: 'Mount Lawley',
      state: 'WA',
      postcode: '6050',
    },
    json: {
      results: [
        {
          result_type: 'city',
          name: 'Mount Lawley',
          district: 'Mount Lawley',
          city: 'Mount Lawley',
          county: 'Stirling',
          state: 'Western Australia',
          state_code: 'WA',
          iso3166_2: 'AU-WA',
          country_code: 'au',
          rank: { match_type: 'match_by_city_or_disrict' },
        },
      ],
    },
  },
  mccallumInBertram: {
    value: {
      addressLine: '6 McCallum Parkway',
      suburb: 'Bertram',
      state: 'WA',
      postcode: '6167',
    },
    json: {
      results: [
        {
          result_type: 'street',
          name: 'McCallum Parkway',
          street: 'McCallum Parkway',
          suburb: 'Bertram',
          city: 'Bertram',
          state: 'Western Australia',
          state_code: 'WA',
          iso3166_2: 'AU-WA',
          postcode: '6167',
          country_code: 'au',
          rank: { match_type: 'full_match' },
        },
      ],
    },
  },
  noSuchStreet: {
    value: {
      addressLine: '6 Zyxwv St',
      suburb: 'Bertram',
      state: 'WA',
      postcode: '6167',
    },
    json: {
      results: [
        {
          result_type: 'city',
          name: 'Bertram',
          district: 'Bertram',
          city: 'Bertram',
          county: 'Kwinana',
          state: 'Western Australia',
          state_code: 'WA',
          iso3166_2: 'AU-WA',
          country_code: 'au',
          rank: { match_type: 'match_by_city_or_disrict' },
        },
      ],
    },
  },
  walcottInPerth: {
    value: {
      addressLine: '12 Walcott St',
      suburb: 'Perth',
      state: 'WA',
      postcode: '6000',
    },
    json: {
      results: [
        {
          result_type: 'street',
          name: 'Walcott Street',
          street: 'Walcott Street',
          suburb: 'Coolbinia',
          city: 'Perth',
          state: 'Western Australia',
          state_code: 'WA',
          iso3166_2: 'AU-WA',
          postcode: '6050',
          country_code: 'au',
          rank: { match_type: 'full_match' },
        },
        {
          result_type: 'street',
          name: 'Walcott Street',
          street: 'Walcott Street',
          suburb: 'Mount Lawley',
          city: 'Perth',
          state: 'Western Australia',
          state_code: 'WA',
          iso3166_2: 'AU-WA',
          postcode: '6050',
          country_code: 'au',
          rank: { match_type: 'full_match' },
        },
        {
          result_type: 'street',
          name: 'Walcott Street',
          street: 'Walcott Street',
          suburb: 'North Perth',
          city: 'Perth',
          state: 'Western Australia',
          state_code: 'WA',
          iso3166_2: 'AU-WA',
          postcode: '6006',
          country_code: 'au',
          rank: { match_type: 'full_match' },
        },
        {
          result_type: 'street',
          name: 'Walcott Street',
          street: 'Walcott Street',
          suburb: 'Menora',
          city: 'Perth',
          state: 'Western Australia',
          state_code: 'WA',
          iso3166_2: 'AU-WA',
          postcode: '6050',
          country_code: 'au',
          rank: { match_type: 'full_match' },
        },
      ],
    },
  },
}
