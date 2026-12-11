import { useQuery } from '@tanstack/react-query'
import { convexQuery } from '@convex-dev/react-query'
import { api } from '../../../convex/_generated/api'
import { Combobox } from '#/components/primitives/Combobox'
import { CREATABLE_TEMPLATES } from '#/lib/reportTemplates'
import type { FunctionReturnType } from 'convex/server'
import type { Id } from '../../../convex/_generated/dataModel'

type Types = FunctionReturnType<typeof api.jobTypes.manage>['types']

/**
 * The services a template is the default for, as the Templates page asks it:
 * "Make this the default for", ticked from the business's own job types
 * (Settings → Job types). A service ticked here produces the template from
 * then on; the owner's list is the one place that says which form each
 * service makes, so this is only another way to set it.
 *
 * Owner-only like the page it sits on: the list it reads is `business.manage`.
 */
export function TemplateServices({
  businessId,
  value,
  onChange,
  label = 'Make this the default for',
  description = 'Tick every service that should start this form. You can change it any time.',
  templateNames,
}: {
  businessId: Id<'businesses'>
  value: Array<string>
  onChange: (next: Array<string>) => void
  label?: string
  description?: string
  /** What each of the business's own templates is called, by id, so a
   * service already on one says which. */
  templateNames?: ReadonlyMap<string, string>
}) {
  const { data } = useQuery(convexQuery(api.jobTypes.manage, { businessId }))
  const options = (data?.types ?? [])
    .filter((entry) => entry.offered)
    .map((entry) => ({
      value: entry.name,
      label: entry.name,
      detail: `Now: ${formName(entry, templateNames)}`,
    }))

  if (data && options.length === 0) return null

  return (
    <div className="mt-4 flex flex-col gap-1.5">
      <span className="section-label">{label}</span>
      <Combobox
        multiple
        value={value}
        onChange={onChange}
        options={options}
        title={label}
        description={description}
        placeholder="Search job types"
        emptyLabel="None — I’ll choose later"
        ariaLabel={label}
      />
    </div>
  )
}

function formName(
  entry: Types[number],
  templateNames: ReadonlyMap<string, string> | undefined,
): string {
  if (entry.report === 'custom') {
    return (
      (entry.customTemplateId && templateNames?.get(entry.customTemplateId)) ||
      'Your own template'
    )
  }
  if (entry.report === 'none') return 'No report'
  return (
    CREATABLE_TEMPLATES.find((t) => t.id === entry.report)?.name ?? 'No report'
  )
}
