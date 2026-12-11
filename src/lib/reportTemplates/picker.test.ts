import { describe, expect, test } from 'vitest'
import {
  builtinKey,
  customKey,
  lastFinishedHere,
  pickerSections,
  pickerTemplates,
} from './picker'
import type { Id } from '../../../convex/_generated/dataModel'

const BUILT_INS = [
  { id: 'serviceReport', name: 'Pest Service Report', legalBasis: 'APVMA' },
  {
    id: 'timberPestInspection',
    name: 'Timber Pest Inspection',
    legalBasis: 'AS 4349.3-2010',
  },
] as const

const id = (value: string) => value as Id<'customReportTemplates'>

const { standard, yours } = pickerTemplates(BUILT_INS, [
  { _id: id('t_swan'), name: 'Swan River Service Report', legalBasis: 'APVMA' },
  {
    _id: id('t_rodent'),
    name: 'rodent Bait Station Check',
    legalBasis: 'APVMA',
  },
  {
    _id: id('t_possum'),
    name: 'Possum Exclusion Check',
    legalBasis: 'APVMA',
    archivedAt: 1,
  },
])

const names = (rows: ReadonlyArray<{ name: string }>) =>
  rows.map((row) => row.name)

describe('the templates offered', () => {
  test('the business’s own, A–Z whatever the case, archived ones left out', () => {
    expect(names(yours)).toEqual([
      'rodent Bait Station Check',
      'Swan River Service Report',
    ])
    expect(names(standard)).toEqual([
      'Pest Service Report',
      'Timber Pest Inspection',
    ])
  })
})

describe('Suggested', () => {
  test('is empty with nothing known about the visit, and the rest is all there', () => {
    const sections = pickerSections({
      standard,
      yours,
      forServices: [],
      lastHere: null,
    })
    expect(sections.suggested).toEqual([])
    expect(names(sections.yours)).toHaveLength(2)
    expect(names(sections.standard)).toHaveLength(2)
  })

  test('says which services a form is for, and lifts it out of its group', () => {
    const sections = pickerSections({
      standard,
      yours,
      forServices: [
        { templateId: 'serviceReport', services: ['Rodents', 'Ants'] },
      ],
      lastHere: null,
    })
    expect(sections.suggested).toMatchObject([
      { name: 'Pest Service Report', reasons: ['For Rodents, Ants'] },
    ])
    expect(names(sections.standard)).toEqual(['Timber Pest Inspection'])
  })

  test('adds the address’s last form, the business’s own included', () => {
    const sections = pickerSections({
      standard,
      yours,
      forServices: [{ templateId: 'serviceReport', services: ['Rodents'] }],
      lastHere: {
        key: customKey('t_rodent'),
        reason: 'Last used here, Tue 3 Nov',
      },
    })
    expect(sections.suggested).toMatchObject([
      { name: 'Pest Service Report', reasons: ['For Rodents'] },
      {
        kind: 'custom',
        name: 'rodent Bait Station Check',
        reasons: ['Last used here, Tue 3 Nov'],
      },
    ])
    expect(names(sections.yours)).toEqual(['Swan River Service Report'])
  })

  test('gives one row both reasons when they agree', () => {
    const sections = pickerSections({
      standard,
      yours,
      forServices: [{ templateId: 'serviceReport', services: ['Rodents'] }],
      lastHere: {
        key: builtinKey('serviceReport'),
        reason: 'Last used here, Tue 3 Nov',
      },
    })
    expect(sections.suggested).toMatchObject([
      {
        name: 'Pest Service Report',
        reasons: ['For Rodents', 'Last used here, Tue 3 Nov'],
      },
    ])
  })

  test('keeps every form the visit’s services need, and the address’s waits below past two', () => {
    const sections = pickerSections({
      standard,
      yours,
      forServices: [
        { templateId: 'serviceReport', services: ['General Pest Control'] },
        {
          templateId: 'timberPestInspection',
          services: ['Termite Inspection'],
        },
      ],
      lastHere: { key: customKey('t_swan'), reason: 'Last used here' },
    })
    expect(names(sections.suggested)).toEqual([
      'Pest Service Report',
      'Timber Pest Inspection',
    ])
    expect(names(sections.yours)).toContain('Swan River Service Report')
  })

  test('lifts the business’s own template a service produces', () => {
    const sections = pickerSections({
      standard,
      yours,
      forServices: [
        {
          templateId: 'custom',
          customTemplateId: id('t_rodent'),
          services: ['Rodents'],
        },
      ],
      lastHere: null,
    })
    expect(sections.suggested).toMatchObject([
      {
        kind: 'custom',
        name: 'rodent Bait Station Check',
        reasons: ['For Rodents'],
      },
    ])
    expect(names(sections.yours)).toEqual(['Swan River Service Report'])
  })

  test('never suggests a form that isn’t offered', () => {
    const sections = pickerSections({
      standard,
      yours,
      forServices: [
        {
          templateId: 'termiteManagementCert',
          services: ['Termite Treatment'],
        },
      ],
      lastHere: { key: customKey('t_possum'), reason: 'Last used here' },
    })
    expect(sections.suggested).toEqual([])
    // Archived, a service's own template is not suggested either.
    expect(
      pickerSections({
        standard,
        yours,
        forServices: [
          {
            templateId: 'custom',
            customTemplateId: id('t_possum'),
            services: ['Possums'],
          },
        ],
        lastHere: null,
      }).suggested,
    ).toEqual([])
  })
})

describe('searching', () => {
  test('narrows every group by name or legal basis, words in any order', () => {
    const sections = pickerSections({
      standard,
      yours,
      forServices: [{ templateId: 'serviceReport', services: ['Rodents'] }],
      lastHere: null,
      query: 'check bait',
    })
    expect(sections.suggested).toEqual([])
    expect(names(sections.yours)).toEqual(['rodent Bait Station Check'])
    expect(sections.standard).toEqual([])

    const byBasis = pickerSections({
      standard,
      yours,
      forServices: [],
      lastHere: null,
      query: '4349',
    })
    expect(names(byBasis.standard)).toEqual(['Timber Pest Inspection'])
  })
})

describe('the form last finished at the address', () => {
  const offered = new Set([
    ...standard.map((t) => t.key),
    ...yours.map((t) => t.key),
  ])

  test('is the newest finished report’s, by when it was finished', () => {
    expect(
      lastFinishedHere(
        [
          {
            status: 'finalised',
            template: 'serviceReport',
            jobId: 'j1',
            createdAt: 10,
            finalisedAt: 50,
          },
          {
            status: 'finalised',
            template: 'custom',
            customTemplateId: 't_rodent',
            jobId: 'j2',
            createdAt: 40,
            finalisedAt: 90,
          },
          { status: 'draft', template: 'timberPestInspection', createdAt: 99 },
        ],
        offered,
      ),
    ).toEqual({ key: customKey('t_rodent'), at: 90 })
  })

  test('is never this visit’s own report', () => {
    expect(
      lastFinishedHere(
        [
          {
            status: 'finalised',
            template: 'timberPestInspection',
            jobId: 'this',
            createdAt: 80,
            finalisedAt: 90,
          },
          {
            status: 'finalised',
            template: 'serviceReport',
            createdAt: 10,
            finalisedAt: 20,
          },
        ],
        offered,
        'this',
      ),
    ).toEqual({ key: builtinKey('serviceReport'), at: 20 })
  })

  test('is nothing when the newest one’s template is no longer offered', () => {
    expect(
      lastFinishedHere(
        [
          {
            status: 'finalised',
            template: 'custom',
            customTemplateId: 't_possum',
            createdAt: 80,
            finalisedAt: 90,
          },
          {
            status: 'finalised',
            template: 'serviceReport',
            createdAt: 10,
            finalisedAt: 20,
          },
        ],
        offered,
      ),
    ).toBeNull()
    // An older backend lists a custom report without its template's id.
    expect(
      lastFinishedHere(
        [{ status: 'finalised', template: 'custom', createdAt: 5 }],
        offered,
      ),
    ).toBeNull()
  })
})

describe('a standard form the business hid', () => {
  const hidden = new Set([builtinKey('serviceReport')])

  test('is left out of Standard forms', () => {
    const sections = pickerSections({
      standard,
      yours,
      forServices: [],
      lastHere: null,
      hidden,
    })
    expect(names(sections.standard)).toEqual(['Timber Pest Inspection'])
    expect(names(sections.yours)).toHaveLength(2)
  })

  test('is still suggested where a service still makes it', () => {
    const sections = pickerSections({
      standard,
      yours,
      forServices: [{ templateId: 'serviceReport', services: ['Rodents'] }],
      lastHere: null,
      hidden,
    })
    expect(sections.suggested).toMatchObject([
      { name: 'Pest Service Report', reasons: ['For Rodents'] },
    ])
  })
})
