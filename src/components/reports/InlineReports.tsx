import { useRef, useState } from 'react'
import { Link, useNavigate } from '@tanstack/react-router'
import { useMutation, useQuery } from '@tanstack/react-query'
import { convexQuery, useConvexMutation } from '@convex-dev/react-query'
import { Plus } from 'lucide-react'
import { api } from '../../../convex/_generated/api'
import { CREATABLE_TEMPLATES } from '#/lib/reportTemplates'
import { formKey, suggestReports } from '#/lib/reportTemplates/suggest'
import { useJobTypes } from '#/lib/useJobTypes'
import { useHydrated } from '#/lib/useHydrated'
import type { ReactNode } from 'react'
import type { TemplateId } from '#/lib/reportTemplates'
import type { Id } from '../../../convex/_generated/dataModel'
import {
  NEUTRAL_BUTTON_COMPACT,
  SECONDARY_BUTTON_COMPACT,
} from '#/components/primitives/buttons'
import { Bone, RowPending } from '#/components/shell/Pending'
import { LoadFailed } from '#/components/primitives/EmptyState'
import { ReportLine } from './ReportRows'
import type { InlineReport } from './ReportRows'
import { NewReportSheet } from './NewReport'
import type { FixedVisit } from './NewReport'

export type { InlineReport } from './ReportRows'

/**
 * Reports, shown inside a job sheet or a client sheet.
 *
 * There were two of these: one written inside `JobDetailSheet` and one inside
 * `ClientSheet`, with the same row copy-pasted and quietly diverging. The job
 * one collapsed loading into empty, so a property whose reports had not
 * arrived yet looked like a property with none; the client one returned
 * `null` when empty, so a client with no reports got no heading, no sentence
 * and no way to start one.
 *
 * Presentational, in the shape `InlineNotes` established: the caller owns the
 * query and the create mutation, and this draws a section. Three states, and
 * they are three: loading is not empty, and empty is not absent.
 */

export function InlineReportsSection({
  businessSlug,
  timezone,
  label,
  reports,
  empty,
  failed = false,
  onRetry,
  action,
  footer,
}: {
  businessSlug: string
  timezone: string
  label: string
  /** `undefined` while the query is out — which is not the same as none. */
  reports: Array<InlineReport> | undefined
  empty: string
  /** The query failed: say so, rather than loading for good. */
  failed?: boolean
  /** Asks again — the query's `refetch`. */
  onRetry?: () => void
  /** What to start one with, where the surface offers that. */
  action?: ReactNode
  /** More of the same card below the action: a job's photos. */
  footer?: ReactNode
}) {
  return (
    <section className="mt-6">
      <h3 className="section-label mb-2">{label}</h3>
      <div className="overflow-hidden rounded-2xl border border-hairline bg-surface shadow-elevation">
        {reports === undefined && failed ? (
          <div className="p-2">
            <LoadFailed what="the reports" onRetry={onRetry} />
          </div>
        ) : reports === undefined ? (
          <RowPending label="Loading reports" />
        ) : reports.length === 0 ? (
          <p className="px-3.5 py-3 text-body text-muted">{empty}</p>
        ) : (
          <div className="divide-y divide-hairline">
            {reports.map((report) => (
              <ReportLine
                key={report._id}
                businessSlug={businessSlug}
                report={report}
                timezone={timezone}
              />
            ))}
          </div>
        )}
        {action && (
          <div className="border-t border-hairline p-2.5">{action}</div>
        )}
        {footer}
      </div>
    </section>
  )
}

/** A form a job's report section starts in one tap. */
type StartForm = {
  key: string
  /** "Start {label}": the form's short name, or its whole name where two
   * forms on the job share one. */
  label: string
  name: string
  legalBasis: string
} & (
  | { template: TemplateId }
  | { template: 'custom'; customTemplateId: Id<'customReportTemplates'> }
)

/**
 * Starting the report this job produces, in one tap.
 *
 * A termite inspection produces a Timber Pest Inspection; a general pest job
 * a Service Report; a service the business set to one of its own templates
 * (Settings → Job types), that template. Offering that directly skips the
 * picker entirely, and "Choose another template" opens it over the job for
 * the times the guess is wrong: the business's own templates first, the
 * job's client and visit already filled in. A job for several services
 * offers each form, in the order its services are listed. Once the visit
 * has a report, the one button is "Add another report".
 */
export function StartReportButtons({
  businessId,
  businessSlug,
  timezone,
  visit,
  reportCount,
}: {
  businessId: Id<'businesses'>
  businessSlug: string
  timezone: string
  visit: FixedVisit
  /** This visit's reports, or undefined while they are being read. */
  reportCount: number | undefined
}) {
  const navigate = useNavigate()
  const hydrated = useHydrated()
  const [pickerOpen, setPickerOpen] = useState(false)
  const opener = useRef<HTMLButtonElement>(null)
  const convexCreate = useConvexMutation(api.reports.create)
  const create = useMutation({
    mutationFn: (form: StartForm) =>
      convexCreate({
        businessId,
        propertyId: visit.propertyId,
        jobId: visit.jobId,
        ...(form.template === 'custom'
          ? {
              template: 'custom' as const,
              customTemplateId: form.customTemplateId,
            }
          : { template: form.template }),
        legalBasis: form.legalBasis,
        // Seeded on the server from the job and the client record; an empty
        // object is the caller saying it has nothing to add.
        data: {},
        // This build shows a suggestion as one and asks for it to be
        // confirmed.
        suggestions: true,
      }),
    onSuccess: (reportId: Id<'reports'>) =>
      navigate({
        to: '/$businessSlug/reports/$reportId',
        params: { businessSlug, reportId },
      }),
  })

  const jobTypes = useJobTypes(businessId)
  const forms = jobTypes.loaded
    ? suggestReports(visit.jobType, jobTypes.entries)
    : []
  // The business's own templates only for a job one of whose services
  // produces one: most jobs never need the list.
  const needsYours = forms.some((form) => form.templateId === 'custom')
  const yours = useQuery(
    convexQuery(api.customTemplates.list, needsYours ? { businessId } : 'skip'),
  )
  const offered = forms.flatMap((form): Array<StartForm> => {
    if (form.templateId !== 'custom') {
      const template = CREATABLE_TEMPLATES.find((t) => t.id === form.templateId)
      return template
        ? [
            {
              key: formKey(form),
              label: template.shortName,
              name: template.name,
              legalBasis: template.legalBasis,
              template: form.templateId,
            },
          ]
        : []
    }
    // Archived, or gone, it cannot be started: the picker still offers
    // everything that can.
    const template = yours.data?.find((t) => t._id === form.customTemplateId)
    if (!template || template.archivedAt !== undefined) return []
    return [
      {
        key: formKey(form),
        label: template.shortName.trim() || template.name,
        name: template.name,
        legalBasis: template.legalBasis,
        template: 'custom',
        customTemplateId: template._id,
      },
    ]
  })
  // A copy of a standard form keeps its short name, so a job for both would
  // offer "Start Service" twice for two different forms: there, each says
  // its whole name.
  const suggested = offered.map((form) =>
    offered.some((other) => other !== form && other.label === form.label)
      ? { ...form, label: form.name }
      : form,
  )

  const picker = (
    <NewReportSheet
      open={pickerOpen}
      onClose={() => setPickerOpen(false)}
      returnFocusRef={opener}
      businessId={businessId}
      businessSlug={businessSlug}
      timezone={timezone}
      fixed={visit}
    />
  )
  // A + where it adds a report; "Choose another template" only opens the
  // picker, beside the buttons that do.
  const openPicker = (words: string, plus: boolean) => (
    <button
      ref={opener}
      type="button"
      // Not while a report it already started is opening.
      disabled={!hydrated || create.isPending || create.isSuccess}
      onClick={() => setPickerOpen(true)}
      className={`${SECONDARY_BUTTON_COMPACT} flex w-full items-center justify-center gap-2`}
    >
      {plus && <Plus size={16} strokeWidth={2.2} />}
      {words}
    </button>
  )

  // Which form a service produces is the business's to say (Settings → Job
  // types), so nothing is offered on the built-in list's guess: a button
  // that turned into another under the thumb could start the wrong form.
  // Nor before the visit's reports are in, which decide whether the one
  // button is "Add another report", nor before the business's own templates
  // are, when a service names one. The layout warms the list, and the job
  // sheet the reports, so this is rarely seen. A list that could not be
  // read suggests nothing, and the picker offers every form.
  const waiting =
    (!jobTypes.loaded && !jobTypes.failed) ||
    (needsYours && yours.data === undefined && !yours.isError) ||
    reportCount === undefined
  // Held as it was while a report is being started, here or in the picker:
  // the new report reaches this visit's list before the report opens, and
  // the buttons turning into "Add another report" under a thumb would offer
  // a second one.
  const [heldAdding, setHeldAdding] = useState<boolean | null>(null)
  const busy = pickerOpen || create.isPending || create.isSuccess
  const adding =
    heldAdding ??
    ((reportCount ?? 0) > 0 || !jobTypes.loaded || suggested.length === 0)
  if (busy && heldAdding === null && !waiting) setHeldAdding(adding)
  if (!busy && heldAdding !== null) setHeldAdding(null)

  // One wrapper whatever it shows, with the picker in the same place: a
  // sheet moved to another parent would be drawn afresh, open, its tap
  // forgotten.
  return (
    <div className="flex flex-col gap-2">
      {waiting ? (
        <Bone className="h-11 w-full rounded-xl" />
      ) : adding ? (
        openPicker(reportCount > 0 ? 'Add another report' : 'New report', true)
      ) : (
        <>
          {suggested.map((form) => (
            <button
              key={form.key}
              type="button"
              disabled={create.isPending || create.isSuccess || !hydrated}
              onClick={() => create.mutate(form)}
              className={`${NEUTRAL_BUTTON_COMPACT} flex w-full min-w-0 items-center justify-center gap-2`}
            >
              <Plus size={16} strokeWidth={2.2} className="shrink-0" />
              {/* A business's own short name can run long. */}
              <span className="truncate">
                {(create.isPending || create.isSuccess) &&
                create.variables.key === form.key
                  ? 'Starting…'
                  : `Start ${form.label}`}
              </span>
            </button>
          ))}
          {openPicker('Choose another template', false)}
        </>
      )}
      {picker}
    </div>
  )
}

/**
 * A way out of a bounded section and into the library, carrying the client's
 * name so the search lands on their reports rather than on everything.
 */
export function SeeAllReports({
  businessSlug,
  term,
}: {
  businessSlug: string
  term: string
}) {
  return (
    <Link
      to="/$businessSlug/reports"
      params={{ businessSlug }}
      search={{ q: term }}
      className="flex h-11 w-full items-center justify-center rounded-xl text-body font-semibold text-blue"
    >
      See all in Reports
    </Link>
  )
}
