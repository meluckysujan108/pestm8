import { Suspense, lazy, useState } from 'react'
import { createFileRoute } from '@tanstack/react-router'
import { useQuery } from '@tanstack/react-query'
import { convexQuery } from '@convex-dev/react-query'
import { z } from 'zod'
import { api } from '../../../../convex/_generated/api'
import { PageHeader } from '#/components/shell/PageHeader'
import { NewPropertySheet } from '#/components/clients/NewPropertySheet'
import type { OpenedFromNewClient } from '#/components/clients/clientSheetOpening'
import { NewReport } from '#/components/reports/NewReport'
import type { FixedVisit } from '#/components/reports/NewReport'
import { RowPending } from '#/components/shell/Pending'
import { useCan } from '#/lib/access'
import type { Id } from '../../../../convex/_generated/dataModel'

/**
 * Loaded only when New client finds the caller is a client already: the
 * client's sheet is much more than this page needs otherwise.
 */
const ClientSheet = lazy(() =>
  import('#/components/clients/ClientSheet').then((m) => ({
    default: m.ClientSheet,
  })),
)

/**
 * New report as a page of its own. Reports' + and a job's report section
 * open the same picker as a sheet over where you are (`NewReportSheet`);
 * this page is for the links that still come here: an installed app's
 * shortcut, a bookmark, the setup guide, and a job link from before the
 * sheet (`?propertyId=…&jobId=…`).
 */
export const Route = createFileRoute('/$businessSlug/reports/new')({
  validateSearch: z.object({
    propertyId: z.string().optional(),
    jobId: z.string().optional(),
  }),
  component: NewReportPage,
})

function NewReportPage() {
  const { business } = Route.useRouteContext()
  const search = Route.useSearch()

  // Straight from "No properties yet": the client and address, here, and
  // then the picker with it chosen.
  const [newClientOpen, setNewClientOpen] = useState(false)
  // The client New client found the caller to be already, opened over the
  // page with Add property on the address typed. The sheet stays once
  // loaded, so closing it slides it away rather than cutting it off.
  const [openClient, setOpenClient] = useState<{
    clientId: Id<'clients'>
    fromNewClient: OpenedFromNewClient
  } | null>(null)
  const [sheetLoaded, setSheetLoaded] = useState(false)
  const canManageClients = useCan('clients.manage')
  const canRenumber = useCan('business.manage')

  // A job's link names its visit: the job is the authority on where it is
  // (one moved since the link was made is filed at its address now), and
  // one gone, or never this business's, falls back to asking.
  // 'skip' rather than `enabled`: a disabled query still holds its Convex
  // subscription. An empty `jobId=` names no job.
  const linkedJobId = search.jobId || undefined
  const job = useQuery(
    convexQuery(
      api.jobs.get,
      linkedJobId
        ? { businessId: business._id, jobId: linkedJobId as Id<'jobs'> }
        : 'skip',
    ),
  )
  const fixed: FixedVisit | undefined = job.data
    ? {
        propertyId: job.data.propertyId,
        jobId: job.data._id,
        jobType: job.data.jobType,
        clientName: job.data.property?.client?.name ?? '',
        suburb: job.data.property?.suburb ?? '',
        scheduledAt: job.data.scheduledAt,
        jobNumber: job.data.jobNumber,
      }
    : undefined
  const jobPending =
    linkedJobId !== undefined && job.data === undefined && !job.isError

  return (
    <>
      <PageHeader
        businessId={business._id}
        businessSlug={business.slug}
        kicker="New"
        title={fixed ? 'Report for this visit' : 'New report'}
      />

      <div className="px-4 pt-4 pb-6">
        {jobPending ? (
          <div className="overflow-hidden rounded-2xl border border-hairline bg-surface shadow-elevation">
            <RowPending label="Loading the visit" />
          </div>
        ) : (
          <NewReport
            businessId={business._id}
            businessSlug={business.slug}
            timezone={business.timezone}
            fixed={fixed}
            initialPropertyId={search.propertyId}
            onAddClient={() => setNewClientOpen(true)}
          />
        )}
      </div>

      <NewPropertySheet
        businessId={business._id}
        open={newClientOpen}
        onClose={() => setNewClientOpen(false)}
        onOpenClient={(clientId, { addSite }) => {
          setSheetLoaded(true)
          setOpenClient({ clientId, fromNewClient: { addSite } })
        }}
      />
      {sheetLoaded && (
        <Suspense fallback={null}>
          <ClientSheet
            businessId={business._id}
            timezone={business.timezone}
            businessSlug={business.slug}
            businessState={business.state}
            canManageClients={canManageClients}
            canRenumber={canRenumber}
            clientId={openClient?.clientId ?? null}
            fromNewClient={openClient?.fromNewClient}
            onClose={() => setOpenClient(null)}
          />
        </Suspense>
      )}
    </>
  )
}
