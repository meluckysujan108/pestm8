import { useMutation } from '@tanstack/react-query'
import { useConvexMutation } from '@convex-dev/react-query'
import { describeError } from '#/components/forms/describeError'
import { ConfirmDialog } from '#/components/settings/ConfirmDialog'
import { api } from '../../../convex/_generated/api'
import type { JobTypeEntry } from '../../../convex/lib/jobTypes'
import type { UsualRow } from '../../../convex/lib/usualTreatment'
import type { Id } from '../../../convex/_generated/dataModel'

/**
 * "Make this the usual for General Pest Control", from a finished report's
 * "⋯": its treatment table becomes what a new report for that service starts
 * with (`jobTypes.setUsualTreatment`). The owner's, as Settings → Job types is.
 * Asked first, because it replaces whatever usual the service had.
 */
export function MakeUsualDialog({
  businessId,
  service,
  rows,
  onClose,
}: {
  businessId: Id<'businesses'>
  /** The service, as the list has it; null when the dialog is shut. */
  service: Pick<JobTypeEntry, 'name' | 'usual'> | null
  rows: ReadonlyArray<UsualRow>
  onClose: () => void
}) {
  const convexSave = useConvexMutation(api.jobTypes.setUsualTreatment)
  const save = useMutation({
    mutationFn: (name: string) =>
      convexSave({
        businessId,
        name,
        rows: rows.map((row) => ({
          treatments: [...row.treatments],
          products: [...row.products],
          quantities: [...row.quantities],
          methods: [...row.methods],
        })),
      }),
  })
  const had = (service?.usual?.length ?? 0) > 0
  const products = [...new Set(rows.flatMap((row) => row.products))]

  return (
    <ConfirmDialog
      open={service !== null}
      onOpenChange={(open) => {
        if (!open) {
          save.reset()
          onClose()
        }
      }}
      title={`Make this the usual for ${service?.name ?? ''}?`}
      body={
        <>
          New reports for {service?.name} will start with this report’s
          treatment
          {products.length > 0 ? ` (${products.join(', ')})` : ''}, for the
          technician to check.
          {had ? ' It replaces the usual treatment it has now.' : ''} Reports
          already started keep what they have.
        </>
      }
      cancel="Cancel"
      confirm="Make it the usual"
      pending={save.isPending}
      pendingLabel="Saving…"
      closeOnConfirm={false}
      error={save.isError ? describeError(save.error, {}) : undefined}
      onConfirm={() => {
        if (service) save.mutate(service.name, { onSuccess: onClose })
      }}
    />
  )
}
