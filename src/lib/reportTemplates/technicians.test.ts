import { describe, expect, it } from 'vitest'
import { buildReportModel } from './documentModel'
import { getTemplate } from './index'
import { seedFromContext } from './seed'
import { reportSummary } from './summary'
import { alsoNamed, memberAnswer } from './technicians'
import type { DocRow } from './documentModel'
import type { PresentContext } from './present'
import type { ReportTemplate } from './types'

/**
 * Several technicians on one report (six changes plan, R5): the people
 * beside the technician a form names, from the job to the printed page.
 */

const serviceReport = getTemplate('serviceReport')
const timber = getTemplate('timberPestInspection')

const context: PresentContext = {
  roster: {
    terence: 'Terence Van Der Walt (Licence 1234)',
    kevin: 'Kevin Edgar (Licence 5678)',
  },
  members: {
    terence: { name: 'Terence Van Der Walt', licence: '1234' },
    kevin: { name: 'Kevin Edgar', licence: '5678' },
  },
}

const rows = (
  template: ReportTemplate,
  data: Record<string, unknown>,
): Array<DocRow> =>
  buildReportModel({
    template,
    data,
    context,
    business: { name: 'Pest Co' },
    finalised: true,
  }).sections.flatMap((section) =>
    section.blocks.flatMap((block) =>
      block.type === 'rows' ? block.rows : [],
    ),
  )

describe('the people beside the technician, as stored', () => {
  it('keeps each once, never the technician, ids only', () => {
    expect(
      alsoNamed(
        {
          technician: 'terence',
          technician__also: ['kevin', 'terence', 'kevin', 7, ''],
        },
        'technician',
      ),
    ).toEqual(['kevin'])
  })

  it('reads as the technician alone when nobody is beside them', () => {
    expect(memberAnswer({ technician: 'terence' }, 'technician')).toBe(
      'terence',
    )
    expect(
      memberAnswer(
        { technician: 'terence', technician__also: ['kevin'] },
        'technician',
      ),
    ).toEqual(['terence', 'kevin'])
  })
})

describe('a new report starts with everyone on the job (D2)', () => {
  const seed = (facts: Partial<Parameters<typeof seedFromContext>[1]>) =>
    seedFromContext(serviceReport, { today: '2026-12-17', ...facts }).data

  it('names the lead, and the rest beside them', () => {
    const data = seed({
      jobAssigneeMembershipId: 'terence',
      jobPeople: ['terence', 'kevin'],
    })
    expect(data.technician).toBe('terence')
    expect(data.technician__also).toEqual(['kevin'])
  })

  it('beside whoever the report already names', () => {
    const { data } = seedFromContext(
      serviceReport,
      {
        today: '2026-12-17',
        jobAssigneeMembershipId: 'terence',
        jobPeople: ['terence', 'kevin'],
      },
      { technician: 'kevin' },
    )
    expect(data.technician__also).toEqual(['terence'])
  })

  it('names nobody else on a job for one', () => {
    const data = seed({
      jobAssigneeMembershipId: 'terence',
      jobPeople: ['terence'],
    })
    expect(data.technician__also).toBeUndefined()
  })

  it('never overwrites a list already chosen', () => {
    const { data } = seedFromContext(
      serviceReport,
      {
        today: '2026-12-17',
        jobAssigneeMembershipId: 'terence',
        jobPeople: ['terence', 'kevin'],
      },
      { technician__also: [] },
    )
    expect(data.technician__also).toBeUndefined()
  })
})

describe('on the document', () => {
  it('a Service Report prints every technician with their licence', () => {
    const row = rows(serviceReport, {
      technician: 'terence',
      technician__also: ['kevin'],
    }).find((r) => r.key === 'technician')
    expect(row?.shown).toEqual({
      kind: 'lines',
      lines: [
        'Terence Van Der Walt (Licence 1234)',
        'Kevin Edgar (Licence 5678)',
      ],
    })
  })

  it('one technician prints as it always has', () => {
    const row = rows(serviceReport, { technician: 'terence' }).find(
      (r) => r.key === 'technician',
    )
    expect(row?.shown).toEqual({
      kind: 'text',
      text: 'Terence Van Der Walt (Licence 1234)',
    })
  })

  it('an inspection prints its inspector, and the others as Assisted by (D4)', () => {
    const printed = rows(timber, {
      inspectorName: 'terence',
      inspectorName__also: ['kevin'],
    })
    const inspector = printed.find((r) => r.key === 'inspectorName')
    expect(inspector?.shown).toEqual({
      kind: 'text',
      text: 'Terence Van Der Walt (Licence 1234)',
    })
    const assisted = printed.find((r) => r.key === 'inspectorName-assisted')
    expect(assisted).toMatchObject({
      label: 'Assisted by',
      shown: { kind: 'text', text: 'Kevin Edgar' },
    })
  })

  it('the finalise summary reads every technician on one line', () => {
    const line = reportSummary(
      serviceReport,
      { technician: 'terence', technician__also: ['kevin'] },
      context,
    ).find((l) => l.key === 'technician')
    expect(line?.text).toBe(
      'Terence Van Der Walt (Licence 1234), Kevin Edgar (Licence 5678)',
    )
  })
})
