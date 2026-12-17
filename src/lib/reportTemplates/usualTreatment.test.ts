import { describe, expect, test } from 'vitest'
import { getTemplate } from './index'
import { carryOverFrom } from './lastVisit'
import { seedFromContext } from './seed'
import {
  treatmentTableOf,
  usualForJobType,
  usualRowsForTable,
  usualRowsFromReport,
} from './usualTreatment'
import { tidyUsualRows } from '../../../convex/lib/usualTreatment'
import type { UsualRow } from '../../../convex/lib/usualTreatment'

/**
 * A service's usual treatment: what a new report for it starts with, so
 * Terence and Kevin stop ticking the same mix on every General Pest Control.
 * Always a suggestion, never a fact: it is a guess about the job type, and it
 * prints under a signature.
 */

const TODAY = '2026-12-17'
const template = getTemplate('serviceReport')
const table = treatmentTableOf(template)!

const GPC: UsualRow = {
  treatments: ['General Pest Control'],
  products: [
    'Biflex Ultra (100 g/L Bifenthrin)',
    'Seclira WSG (400 g/kg DINOTEFURAN)',
    'Sumilarv IGR (20 g/L PYRIPROXYFEN)',
  ],
  quantities: ['100ml/10L', '20ml/2L'],
  methods: ['Hand Held Battery Operated Sprayer', 'Hand Compression Sprayer'],
}

const types = [
  { name: 'General Pest Control', formerNames: [], usual: [GPC] },
  { name: 'Rodents', formerNames: [] },
  { name: 'Ant Block Spray', formerNames: ['Ants'], usual: [] },
]

const cells = (rows: unknown) =>
  (rows as Array<Record<string, unknown>>).map(({ _id, ...rest }) => rest)

describe('the treatment table', () => {
  test('is the one whose column chooses from the treatments list', () => {
    expect(table.key).toBe('treatments')
    expect(treatmentTableOf(getTemplate('termiteManagementCert'))).toBeNull()
  })
})

describe('a new report for the service', () => {
  test('starts with its usual treatment, as a suggestion', () => {
    const { data, prefill } = seedFromContext(template, {
      today: TODAY,
      jobType: 'General Pest Control',
      usual: usualForJobType('General Pest Control', types),
    })
    expect(cells(data.treatments)).toEqual([
      {
        treatment: GPC.treatments,
        product: GPC.products,
        quantity: GPC.quantities,
        method: GPC.methods,
      },
    ])
    expect(prefill.treatments).toEqual({ source: 'usual' })
  })

  test('with none set, starts as it always has: the treatment ticked, no guess', () => {
    const { data, prefill } = seedFromContext(template, {
      today: TODAY,
      jobType: 'Rodents',
      usual: usualForJobType('Rodents', types),
    })
    expect(cells(data.treatments)).toEqual([{ treatment: ['Rodents'] }])
    expect(prefill.treatments).toBeUndefined()
  })

  test('two services: the usual, then a row for the treatment it does not tick', () => {
    const { data } = seedFromContext(template, {
      today: TODAY,
      jobType: 'General Pest Control, Rodents',
      usual: usualForJobType('General Pest Control, Rodents', types),
    })
    expect(cells(data.treatments)).toEqual([
      expect.objectContaining({ treatment: ['General Pest Control'] }),
      { treatment: ['Rodents'] },
    ])
  })

  test('never prints an answer the form no longer offers', () => {
    const rows = usualRowsForTable(table, [
      { ...GPC, products: ['Old Product (Gone)', GPC.products[0]] },
      { treatments: [], products: ['Gone too'], quantities: [], methods: [] },
    ])
    expect(cells(rows)).toEqual([
      {
        treatment: GPC.treatments,
        product: [GPC.products[0]],
        quantity: GPC.quantities,
        method: GPC.methods,
      },
    ])
  })

  test('a service under its old name still finds it, and shared rows come once', () => {
    expect(usualForJobType('general pest control', types)).toEqual([GPC])
    const both = [
      { name: 'A', formerNames: [], usual: [GPC] },
      { name: 'B', formerNames: [], usual: [GPC] },
    ]
    expect(usualForJobType('A, B', both)).toEqual([GPC])
  })
})

describe('making a finished report the usual', () => {
  test('reads its table back into the four lists', () => {
    const rows = [
      {
        _id: 'r1',
        treatment: GPC.treatments,
        product: GPC.products,
        quantity: GPC.quantities,
        method: GPC.methods,
      },
      { _id: 'r2' },
    ]
    expect(usualRowsFromReport(table, rows)).toEqual([GPC])
  })
})

describe('what is kept', () => {
  test('trimmed, once each, blank and repeated rows gone', () => {
    expect(
      tidyUsualRows([
        { ...GPC, products: [` ${GPC.products[0]} `, GPC.products[0]] },
        { treatments: [], products: [], quantities: [], methods: [] },
        { ...GPC, products: [GPC.products[0]] },
      ]),
    ).toEqual([{ ...GPC, products: [GPC.products[0]] }])
  })

  test('refuses a table past the limits', () => {
    expect(
      tidyUsualRows(
        Array.from({ length: 11 }, (_, i) => ({
          ...GPC,
          treatments: [`T${i}`],
        })),
      ),
    ).toBeNull()
    expect(tidyUsualRows([{ ...GPC, products: ['x'.repeat(201)] }])).toBeNull()
  })
})

describe('the last visit, asked for', () => {
  const lastTime = {
    treatments: [
      {
        _id: 'old',
        treatment: ['General Pest Control'],
        product: ['Fipforce HP (100 g/L FIPRONIL)'],
        quantity: ['60ml/10L'],
        method: ['Vehicle Mounted Sprayer'],
      },
    ],
  }
  const seeded = seedFromContext(template, {
    today: TODAY,
    jobType: 'General Pest Control',
    usual: [GPC],
  }).data

  test('replaces an unconfirmed usual: the same house beats the job type', () => {
    const carried = carryOverFrom(
      template,
      lastTime,
      seeded,
      new Set(['treatments']),
    )
    expect(cells(carried.data.treatments)).toEqual(cells(lastTime.treatments))
    expect(carried.prefill.treatments).toEqual({ source: 'lastVisit' })
  })

  test('leaves it alone once confirmed: then it is the technician’s', () => {
    const carried = carryOverFrom(template, lastTime, seeded)
    expect(carried.data.treatments).toBeUndefined()
  })
})
