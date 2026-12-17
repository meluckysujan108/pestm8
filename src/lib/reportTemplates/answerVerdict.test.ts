import { describe, expect, it } from 'vitest'
import { answerVerdict } from './choices'
import { buildReportModel } from './documentModel'
import { serviceReport } from './serviceReport'
import type { DocRow } from './documentModel'
import type { FieldDef } from './types'

const toggle = (flaggedValue?: boolean): FieldDef => ({
  kind: 'toggle',
  key: 't',
  label: 'T',
  ...(flaggedValue === undefined ? {} : { flaggedValue }),
})

describe('answerVerdict: a Yes/No by what it means, never by the word', () => {
  it('reads "No" as the problem where No is the flagged answer', () => {
    // "Spill Kit Available"
    expect(answerVerdict(toggle(false), true)).toBe('good')
    expect(answerVerdict(toggle(false), false)).toBe('problem')
  })

  it('reads "Yes" as the problem where Yes is the flagged answer', () => {
    // "Termite activity found"
    expect(answerVerdict(toggle(true), true)).toBe('problem')
    expect(answerVerdict(toggle(true), false)).toBe('good')
  })

  it('gives no verdict where the form names no problem answer', () => {
    expect(answerVerdict(toggle(), true)).toBeUndefined()
    expect(answerVerdict(toggle(), false)).toBeUndefined()
  })

  it('gives no verdict to an unanswered question', () => {
    expect(answerVerdict(toggle(false), undefined)).toBeUndefined()
    expect(answerVerdict(toggle(false), null)).toBeUndefined()
  })

  it('is for Yes/No only', () => {
    const radio: FieldDef = {
      kind: 'radio',
      key: 'r',
      label: 'R',
      options: [{ value: 'active', label: 'Active' }],
      flaggedValues: ['active'],
    }
    expect(answerVerdict(radio, 'active')).toBeUndefined()
  })
})

describe('the Service Report prints its safety checks by meaning', () => {
  const rows = (data: Record<string, unknown>): Array<DocRow> =>
    buildReportModel({
      template: serviceReport,
      data,
      business: { name: 'Pest Co' },
      finalised: false,
    }).sections.flatMap((section) =>
      section.blocks.flatMap((block) =>
        block.type === 'rows' ? block.rows : [],
      ),
    )

  it('marks Yes green and No red, with a bar of the same colour', () => {
    const printed = rows({ spillKit: true, ppe: false })
    const spillKit = printed.find((row) => row.key === 'spillKit')
    const ppe = printed.find((row) => row.key === 'ppe')
    expect(spillKit).toMatchObject({ verdict: 'good', bar: 'good' })
    // Red beside a red "No", never the amber a list's flagged option gets.
    expect(ppe).toMatchObject({ verdict: 'problem', bar: 'danger' })
  })

  it('leaves an unanswered check uncoloured', () => {
    const msds = rows({}).find((row) => row.key === 'msds')
    expect(msds?.verdict).toBeUndefined()
    expect(msds?.bar).toBeUndefined()
  })
})
