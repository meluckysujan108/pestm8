import { useId, useMemo, useState } from 'react'
import type { RefObject } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { useMutation, useQuery } from '@tanstack/react-query'
import { convexQuery, useConvexMutation } from '@convex-dev/react-query'
import { api } from '../../../convex/_generated/api'
import type { Id } from '../../../convex/_generated/dataModel'
import { dayKeyOf } from '../../../convex/lib/dates'
import { Sheet } from '#/components/primitives/Sheet'
import { Combobox } from '#/components/primitives/Combobox'
import {
  EmptyState,
  EmptyStateButton,
  LoadFailed,
} from '#/components/primitives/EmptyState'
import { FIELD } from '#/components/forms/FormField'
import { FormAlert } from '#/components/forms/FormAlert'
import { Bone } from '#/components/shell/Pending'
import { useCan } from '#/lib/access'
import { sitesWithClients } from '#/lib/directory'
import { formatJobDate, formatTime } from '#/lib/format'
import { visitChoices } from '#/lib/jobHistory'
import { propertyOptions } from '#/lib/propertyOptions'
import { CREATABLE_TEMPLATES } from '#/lib/reportTemplates'
import {
  builtinKey,
  lastFinishedHere,
  pickerTemplates,
} from '#/lib/reportTemplates/picker'
import type { PickerTemplate } from '#/lib/reportTemplates/picker'
import { suggestReports } from '#/lib/reportTemplates/suggest'
import { rq } from '#/lib/routeQueries'
import { useBusinessDay } from '#/lib/useBusinessDay'
import { useHydrated } from '#/lib/useHydrated'
import { useJobTypes } from '#/lib/useJobTypes'
import { TemplatePicker } from './TemplatePicker'

/**
 * Starting a report: who it is for, which visit, then the template.
 *
 * One body in three places: a sheet over Reports (its +), a sheet over a
 * job (its "Choose another template" and "Add another report"), and the
 * New report page, which old links, an installed app's shortcut and the
 * setup guide still open.
 */

/** A visit decided before the picker opens: the job's, from its sheet. Its
 * client and visit are shown and never asked again. */
export type FixedVisit = {
  propertyId: Id<'properties'>
  jobId: Id<'jobs'>
  jobType: string
  clientName: string
  suburb: string
  scheduledAt: number
  jobNumber?: number
}

export function NewReportSheet({
  open,
  onClose,
  returnFocusRef,
  ...body
}: {
  open: boolean
  onClose: () => void
  /** The button that opened it, which focus goes back to. */
  returnFocusRef?: RefObject<HTMLElement | null>
} & NewReportProps) {
  return (
    <Sheet
      open={open}
      onClose={onClose}
      returnFocusRef={returnFocusRef}
      title={body.fixed ? 'Report for this visit' : 'New report'}
    >
      <NewReport {...body} />
    </Sheet>
  )
}

type NewReportProps = {
  businessId: Id<'businesses'>
  businessSlug: string
  timezone: string
  fixed?: FixedVisit
  /** An address to start on, from a link; ignored unless it is one of the
   * business's. */
  initialPropertyId?: string
  /** "Add a client", where there is nobody yet to write a report about. */
  onAddClient?: () => void
}

export function NewReport({
  businessId,
  businessSlug,
  timezone,
  fixed,
  initialPropertyId,
  onAddClient,
}: NewReportProps) {
  const hydrated = useHydrated()
  const navigate = useNavigate()
  const canMakeTemplates = useCan('templates.manage')
  const forId = useId()
  const visitId = useId()

  // Every site with its client, for the address picker. Not read for a
  // job's report, whose address is the job's.
  const directory = useQuery({
    ...(fixed
      ? convexQuery(api.clients.directory, 'skip')
      : rq.directory(businessId)),
    select: sitesWithClients,
  })
  const sites = fixed ? undefined : directory.data
  const [openedAt] = useState(() => Date.now())
  const options = useMemo(
    () => (sites ? propertyOptions(sites, { timezone, now: openedAt }) : []),
    [sites, timezone, openedAt],
  )

  const [picked, setPicked] = useState('')
  // A business with one address has nothing to choose; a link's address is
  // taken only once it is known to be this business's.
  const fromLink = sites?.some((site) => site._id === initialPropertyId)
    ? initialPropertyId
    : undefined
  const propertyId =
    fixed?.propertyId ??
    (picked || fromLink || (sites?.length === 1 ? sites[0]._id : ''))

  // Started here rather than from a job: which visit is it for? Asked
  // before a template is chosen, because a report's visit is set as it is
  // made (its date, technician and forecast come from it) and never changed
  // afterwards. "Not for a visit" is always an answer.
  const day = useBusinessDay(timezone)
  const visits = useQuery(
    convexQuery(
      api.properties.jobHistory,
      !fixed && propertyId
        ? { businessId, propertyId: propertyId as Id<'properties'> }
        : 'skip',
    ),
  )
  const choices = visits.data ? visitChoices(visits.data, day) : undefined
  // Chosen per address: another address's visit is not this one's.
  const [choice, setChoice] = useState<{
    propertyId: string
    visitId: string
  } | null>(null)
  const chosenVisitId =
    choice?.propertyId === propertyId
      ? choice.visitId
      : // Today's one visit there, when there is exactly one: the report is
        // almost always for it.
        choices?.today.length === 1
        ? choices.today[0]._id
        : ''
  const chosenVisit = [
    ...(choices?.today ?? []),
    ...(choices?.past ?? []),
  ].find((visit) => visit._id === chosenVisitId)
  const jobId = fixed?.jobId ?? chosenVisit?._id
  // Until the visits are in, a tap would file the report under no visit
  // before the person could say which; and a list that could not be read
  // says so, with Try again, rather than letting one be filed under no visit
  // without anyone being asked.
  const visitsPending =
    !fixed && propertyId !== '' && visits.data === undefined && !visits.isError
  const visitsFailed =
    !fixed && propertyId !== '' && visits.data === undefined && visits.isError

  // What the picker needs to put its rows in order.
  const jobTypes = useJobTypes(businessId)
  const visitType = fixed?.jobType ?? chosenVisit?.jobType
  // Only from the business's own list (Settings → Job types): the built-in
  // nine standing in for it could put the wrong form first.
  const forServices =
    visitType && jobTypes.loaded
      ? suggestReports(visitType, jobTypes.entries)
      : []
  const custom = useQuery(convexQuery(api.customTemplates.list, { businessId }))
  // Standard forms the business left out of the picker (Templates). Until
  // they are read, every one is offered: a form too many beats none.
  const settings = useQuery(
    convexQuery(api.templateSettings.list, { businessId }),
  )
  const hidden = useMemo(
    () =>
      new Set(
        (settings.data ?? [])
          .filter((row) => row.hidden)
          .map((row) => builtinKey(row.templateRef)),
      ),
    [settings.data],
  )
  const { standard, yours } = useMemo(
    () => pickerTemplates(CREATABLE_TEMPLATES, custom.data ?? []),
    [custom.data],
  )
  const here = useQuery(
    convexQuery(
      api.reports.listByProperty,
      propertyId
        ? { businessId, propertyId: propertyId as Id<'properties'> }
        : 'skip',
    ),
  )
  const last = here.data
    ? lastFinishedHere(
        here.data,
        new Set([...standard, ...yours].map((template) => template.key)),
        jobId,
      )
    : null
  // The day it was finished, which is not always the visit's: so "last used
  // here", never "used here last visit" with a date that may be no visit's.
  const lastHere = last && {
    key: last.key,
    reason: `Last used here, ${formatJobDate(dayKeyOf(last.at, timezone), day.key)}`,
  }
  // The address's reports only add a suggestion: one that failed to load
  // suggests nothing rather than holding the picker back.
  const pending =
    custom.data === undefined ||
    // A list that could not be read suggests nothing rather than waiting.
    (visitType !== undefined && !jobTypes.loaded && !jobTypes.failed) ||
    (propertyId !== '' && here.data === undefined && !here.isError) ||
    visitsPending

  const convexCreate = useConvexMutation(api.reports.create)
  const create = useMutation({
    mutationFn: (template: PickerTemplate) =>
      convexCreate({
        businessId,
        propertyId: propertyId as Id<'properties'>,
        jobId,
        ...(template.kind === 'custom'
          ? {
              template: 'custom' as const,
              customTemplateId: template.customTemplateId,
            }
          : { template: template.templateId }),
        legalBasis: template.legalBasis,
        // Seeded on the server from the visit and the client record; an
        // empty object is the caller saying it has nothing to add.
        data: {},
        // This build shows a suggestion as one and asks for it to be
        // confirmed.
        suggestions: true,
      }),
    onSuccess: (reportId) =>
      navigate({
        to: '/$businessSlug/reports/$reportId',
        params: { businessSlug, reportId },
      }),
  })

  if (!fixed && sites?.length === 0) {
    return (
      <EmptyState
        title="No properties yet"
        body="Add a client first — a report is always about an address."
        action={
          onAddClient && (
            <EmptyStateButton onClick={onAddClient} disabled={!hydrated}>
              Add a client
            </EmptyStateButton>
          )
        }
      />
    )
  }

  const visitLabel = (visit: {
    scheduledAt: number
    jobType: string
    jobNumber?: number
  }) =>
    [
      dayKeyOf(visit.scheduledAt, timezone) === day.key
        ? `Today ${formatTime(visit.scheduledAt, timezone)}`
        : formatJobDate(dayKeyOf(visit.scheduledAt, timezone), day.key),
      visit.jobType,
      visit.jobNumber !== undefined ? `#${visit.jobNumber}` : undefined,
    ]
      .filter(Boolean)
      .join(' · ')

  return (
    <>
      {fixed ? (
        <div className="rounded-xl bg-surface-3 px-3.5 py-3">
          <p className="text-row-title text-ink">{fixed.clientName}</p>
          <p className="text-caption text-muted">
            {[visitLabel(fixed), fixed.suburb].filter(Boolean).join(' · ')}
          </p>
        </div>
      ) : (
        <div className="flex flex-col gap-1.5">
          <span id={forId} className="section-label">
            For
          </span>
          {sites === undefined ? (
            directory.isError ? (
              <p className="text-body text-muted">
                Could not load your clients. Check your signal and try again.
              </p>
            ) : (
              <Bone className="h-12 w-full rounded-xl" />
            )
          ) : (
            <Combobox
              value={propertyId}
              onChange={setPicked}
              options={options}
              title="Who is it for?"
              emptyLabel="Choose a client"
              placeholder="Search by name, address, phone or email"
              noMatchLabel="No clients match"
              ariaLabel="For"
            />
          )}
        </div>
      )}

      {visitsFailed && (
        <div className="mt-4 flex flex-col gap-1.5">
          <span className="section-label">Visit</span>
          <LoadFailed
            what="this address’s visits"
            onRetry={() => void visits.refetch()}
          />
        </div>
      )}

      {!fixed && choices && choices.today.length + choices.past.length > 0 && (
        <label className="mt-4 flex flex-col gap-1.5" htmlFor={visitId}>
          <span className="section-label">Visit</span>
          <select
            id={visitId}
            value={chosenVisitId}
            disabled={!hydrated}
            onChange={(e) => setChoice({ propertyId, visitId: e.target.value })}
            className={`${FIELD} w-full`}
          >
            <option value="">Not for a visit</option>
            {choices.today.length > 0 && (
              <optgroup label="Today">
                {choices.today.map((visit) => (
                  <option key={visit._id} value={visit._id}>
                    {visitLabel(visit)}
                  </option>
                ))}
              </optgroup>
            )}
            {choices.past.length > 0 && (
              <optgroup label="Earlier">
                {choices.past.map((visit) => (
                  <option key={visit._id} value={visit._id}>
                    {visitLabel(visit)}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
          <span className="text-caption text-muted">
            The report takes its date, technician and weather from the visit.
          </span>
        </label>
      )}

      <TemplatePicker
        businessSlug={businessSlug}
        standard={standard}
        yours={yours}
        forServices={forServices}
        lastHere={lastHere}
        hidden={hidden}
        pending={pending}
        failed={custom.isError && custom.data === undefined}
        onRetry={() => void custom.refetch()}
        disabled={
          !hydrated ||
          propertyId === '' ||
          visitsFailed ||
          // Until the report has opened: the new report is already on the
          // address's list, and a second tap would start another.
          create.isPending ||
          create.isSuccess
        }
        hint={
          propertyId === '' && sites !== undefined
            ? 'Choose who it’s for, then a template.'
            : undefined
        }
        startingKey={
          create.isPending || create.isSuccess
            ? create.variables.key
            : undefined
        }
        onPick={(template) => create.mutate(template)}
        canMakeTemplates={canMakeTemplates}
      />

      {/* Said where the tap was: a refusal used to re-enable the button and
          nothing more. */}
      <FormAlert
        className="mt-3"
        error={create.isError ? create.error : null}
        copy={{
          NOT_FOUND:
            'Could not start the report: that visit or address has changed. Choose the visit again.',
          TEMPLATE_ARCHIVED:
            'Could not start the report: that template has been archived.',
          offline:
            'Could not start the report: this device is offline. Try again when you have signal.',
          default:
            'Could not start the report. Check your signal and try again.',
        }}
      />
    </>
  )
}
