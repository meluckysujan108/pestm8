import { useMemo, useState } from 'react'
import type { RefObject } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { convexQuery, useConvexMutation } from '@convex-dev/react-query'
import { Sheet, SheetLock } from '#/components/primitives/Sheet'
import { LoadFailed } from '#/components/primitives/EmptyState'
import {
  PRIMARY_BUTTON_COMPACT,
  SECONDARY_BUTTON_COMPACT,
} from '#/components/primitives/buttons'
import { FormAlert } from '#/components/forms/FormAlert'
import { ListPending } from '#/components/shell/Pending'
import { RepeaterControl } from '#/components/reports/fields/RepeaterGrid'
import { getTemplate } from '#/lib/reportTemplates'
import { resolveReportTemplate } from '#/lib/reportTemplates/resolve'
import {
  treatmentTableOf,
  usualRowsForTable,
  usualRowsFromReport,
} from '#/lib/reportTemplates/usualTreatment'
import { useHydrated } from '#/lib/useHydrated'
import { api } from '../../../convex/_generated/api'
import { MAX_USUAL_ROWS } from '../../../convex/lib/usualTreatment'
import { ROW_CLASS, SettingsGroup } from './ui'
import type { ErrorCopy } from '#/components/forms/describeError'
import type { RepeaterRow } from '#/lib/reportTemplates'
import type { TreatmentTable } from '#/lib/reportTemplates/usualTreatment'
import type { UsualRow } from '../../../convex/lib/usualTreatment'
import type { Id } from '../../../convex/_generated/dataModel'

/**
 * A service's usual treatment (Settings → Job types → a service): the rows a
 * new report for it starts with, for the technician to check
 * (`jobTypes.setUsualTreatment`). Chosen from the same lists the report's
 * "Treatment, product(s) and quantities applied" table uses, with the same
 * row editor.
 */

const ERROR_COPY: ErrorCopy = {
  USUAL_TOO_LONG: `Could not save: keep it to ${MAX_USUAL_ROWS} rows.`,
}

/** The four lists of one row, in a line each, the empty ones left out. */
const ROW_LINES: ReadonlyArray<[keyof UsualRow, string]> = [
  ['treatments', 'Treatment'],
  ['products', 'Products'],
  ['quantities', 'Quantities'],
  ['methods', 'Methods'],
]

/** The group in a service's sheet: what it starts with, and Edit. */
export function UsualTreatmentGroup({
  name,
  usual,
  disabled,
  onEdit,
}: {
  name: string
  usual: ReadonlyArray<UsualRow> | undefined
  disabled: boolean
  onEdit: () => void
}) {
  const set = usual !== undefined && usual.length > 0
  return (
    <SettingsGroup
      title="Usual treatment"
      footer={
        set
          ? `A new report for ${name} starts with this filled in. The technician checks it, and can change anything.`
          : `Set the products, quantities and methods you use most, and a new report for ${name} starts with them filled in.`
      }
    >
      {set &&
        usual.map((row, index) => (
          <dl
            key={index}
            className="flex flex-col gap-1.5 px-3.5 py-3 text-body"
            aria-label={usual.length > 1 ? `Row ${index + 1}` : undefined}
          >
            {ROW_LINES.filter(([list]) => row[list].length > 0).map(
              ([list, label]) => (
                <div key={list} className="flex gap-3">
                  <dt className="w-24 shrink-0 text-muted">{label}</dt>
                  <dd className="min-w-0 flex-1 text-ink">
                    {row[list].join(' · ')}
                  </dd>
                </div>
              ),
            )}
          </dl>
        ))}
      <button
        type="button"
        disabled={disabled}
        onClick={onEdit}
        className={`${ROW_CLASS} font-semibold text-blue disabled:opacity-40`}
      >
        {set ? 'Edit usual treatment' : 'Set usual treatment'}
      </button>
    </SettingsGroup>
  )
}

/** Over the service's sheet: the rows, edited as a report edits them. */
export function UsualTreatmentSheet({
  businessId,
  name,
  usual,
  returnFocusRef,
  onClose,
}: {
  businessId: Id<'businesses'>
  name: string
  usual: ReadonlyArray<UsualRow> | undefined
  returnFocusRef: RefObject<HTMLElement | null>
  onClose: () => void
}) {
  const lists = useQuery(convexQuery(api.optionSets.list, { businessId }))
  const picks = useQuery(convexQuery(api.optionSets.usual, { businessId }))

  // The Service Report's table with this business's own lists. Its own forms
  // choose from the same lists, so the rows mean the same on either.
  const table = useMemo(() => {
    if (lists.data === undefined) return null
    const serviceReport = getTemplate('serviceReport')
    return treatmentTableOf(
      resolveReportTemplate({
        template: 'serviceReport',
        templateVersion: serviceReport.version,
        optionSets: lists.data,
        status: 'draft',
      }),
    )
  }, [lists.data])

  return (
    <Sheet
      open
      onClose={onClose}
      returnFocusRef={returnFocusRef}
      title="Usual treatment"
      description={`For ${name}`}
    >
      {table ? (
        <UsualTreatmentForm
          businessId={businessId}
          name={name}
          table={table}
          usual={usual}
          usualPicks={picks.data ?? undefined}
          onClose={onClose}
        />
      ) : lists.isError ? (
        <LoadFailed
          what="your product lists"
          onRetry={() => void lists.refetch()}
        />
      ) : (
        <ListPending label="Loading your product lists" count={4} />
      )}
    </Sheet>
  )
}

function UsualTreatmentForm({
  businessId,
  name,
  table,
  usual,
  usualPicks,
  onClose,
}: {
  businessId: Id<'businesses'>
  name: string
  table: TreatmentTable
  usual: ReadonlyArray<UsualRow> | undefined
  usualPicks: Record<string, Array<string>> | undefined
  onClose: () => void
}) {
  const hydrated = useHydrated()
  const [initial] = useState<Array<RepeaterRow>>(() =>
    usual && usual.length > 0
      ? usualRowsForTable(table, usual)
      : [{ _id: crypto.randomUUID() }],
  )
  const [rows, setRows] = useState<Array<RepeaterRow>>(initial)
  const convexSave = useConvexMutation(api.jobTypes.setUsualTreatment)
  const save = useMutation({
    mutationFn: (next: Array<UsualRow>) =>
      convexSave({
        businessId,
        name,
        rows: next.map((row) => ({
          treatments: [...row.treatments],
          products: [...row.products],
          quantities: [...row.quantities],
          methods: [...row.methods],
        })),
      }),
  })

  const read = usualRowsFromReport(table, rows)
  const changed =
    JSON.stringify(read) !== JSON.stringify(usualRowsFromReport(table, initial))
  const hadOne = usual !== undefined && usual.length > 0

  return (
    <>
      <SheetLock changed={changed} />
      <div className="flex flex-col gap-3 pt-3">
        <RepeaterControl
          field={{ ...table, label: 'Row', addLabel: 'Add row', min: 0 }}
          value={rows}
          onChange={(next) =>
            setRows((previous) =>
              typeof next === 'function'
                ? (next as (p: Array<RepeaterRow>) => Array<RepeaterRow>)(
                    previous,
                  )
                : (next as Array<RepeaterRow>),
            )
          }
          ctx={{
            businessId,
            // No report: the row editor's lists never ask for one.
            reportId: '' as Id<'reports'>,
            usual: usualPicks,
          }}
        />
        {save.error && <FormAlert error={save.error} copy={ERROR_COPY} />}
        <div className="flex gap-2 pt-1">
          <button
            type="button"
            onClick={onClose}
            disabled={save.isPending}
            className={`${SECONDARY_BUTTON_COMPACT} flex-1`}
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!hydrated || save.isPending || !changed}
            onClick={() => save.mutate(read, { onSuccess: onClose })}
            className={`${PRIMARY_BUTTON_COMPACT} flex-1`}
          >
            {save.isPending
              ? 'Saving…'
              : read.length === 0 && hadOne
                ? 'Clear usual treatment'
                : 'Save'}
          </button>
        </div>
      </div>
    </>
  )
}
