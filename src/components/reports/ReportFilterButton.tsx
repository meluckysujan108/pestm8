import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { convexQuery } from '@convex-dev/react-query'
import { api } from '../../../convex/_generated/api'
import {
  FilterButton,
  FilterChips,
  FilterPeople,
  FilterSort,
} from '#/components/primitives/FilterSheet'
import type { FilterChipOption } from '#/components/primitives/FilterSheet'
import { useAccess, useViewMode } from '#/lib/access'
import { listsEverythingOf } from '#/lib/jobListView'
import {
  CREATABLE_TEMPLATES,
  RETIRED_TEMPLATES,
  getTemplate,
} from '#/lib/reportTemplates'
import { REPORT_SORT_OPTIONS, REPORT_WHEN_OPTIONS } from '#/lib/reportsView'
import type { ReportWhen } from '#/lib/reportsView'
import { rq } from '#/lib/routeQueries'
import type { Id } from '../../../convex/_generated/dataModel'
import type { ReportFilters } from './ReportsLibrary'

const YOURS = 'Your templates'
const STANDARD = 'Standard forms'
const NO_LONGER_USED = 'No longer used'

/** The built-in forms a report can be started on, and the retired ones,
 * whose reports are still in the library. */
const STANDARD_FORMS: Array<FilterChipOption<string>> = CREATABLE_TEMPLATES.map(
  (template) => ({ value: template.id, label: template.name, group: STANDARD }),
)
const RETIRED_FORMS: Array<FilterChipOption<string>> = [
  ...RETIRED_TEMPLATES,
].map((id) => ({
  value: id,
  label: getTemplate(id).name,
  group: NO_LONGER_USED,
  later: true,
}))

/**
 * The library's order and filters behind one icon beside the search
 * (`FilterButton`): Sort by Last updated, Newest or Oldest; Started, by the
 * day each report was started; Form, the business's own first, then the
 * standard ones, with the ones no longer used behind a fold; and Technician,
 * who wrote it, where the library is everyone's. The Draft / Finalised /
 * Sent switch stays on the page — it is where you are, not a narrowing of it.
 *
 * No counts beside the choices: the library is read a page at a time, so
 * what is loaded is no count of what a choice would show.
 */
export function ReportFilterButton({
  businessId,
  filters,
  onFilters,
  disabled = false,
}: {
  businessId: Id<'businesses'>
  filters: ReportFilters
  onFilters: (next: ReportFilters) => void
  disabled?: boolean
}) {
  const [open, setOpen] = useState(false)
  const mode = useViewMode()
  const listsEverything = listsEverythingOf(useAccess())
  // The business's own forms, asked for while the sheet is open (or a form
  // is chosen, so it reads as chosen): they name nothing on the page itself.
  const { data: custom = [] } = useQuery(
    open || filters.form !== undefined
      ? convexQuery(api.customTemplates.list, { businessId })
      : convexQuery(api.customTemplates.list, 'skip'),
  )
  const { data: members = [] } = useQuery(rq.roster(businessId))

  // Whose, only where the library is everyone's: a subcontractor's is their
  // own already, and so is the owner's in My jobs.
  const showStaff =
    listsEverything === true && mode !== 'mine' && members.length >= 2
  const staffId = filters.staffId ?? 'all'
  const on =
    Number(filters.form !== undefined) +
    Number(filters.when !== undefined) +
    Number(showStaff && filters.staffId !== undefined)

  const forms: Array<FilterChipOption<string>> = [
    // In use first, then archived, each newest first as the server lists
    // them: an archived template's reports are still here.
    ...custom
      .filter((template) => template.archivedAt === undefined)
      .map((template) => ({
        value: template._id,
        label: template.name,
        group: YOURS,
      })),
    ...STANDARD_FORMS,
    ...custom
      .filter((template) => template.archivedAt !== undefined)
      .map((template) => ({
        value: template._id,
        label: template.name,
        group: NO_LONGER_USED,
        later: true,
      })),
    ...RETIRED_FORMS,
  ]
  // A form from a link that is not among them (a template since deleted)
  // still reads as chosen, so Clear filters has something to clear.
  const chosenMissing =
    filters.form !== undefined &&
    !forms.some((form) => form.value === filters.form)

  return (
    <FilterButton
      title="Filter and sort"
      on={on}
      disabled={disabled}
      // Every filter back to Any, the order kept: it hides nothing.
      onClear={() => onFilters({ sort: filters.sort })}
      onOpenChange={setOpen}
    >
      <FilterSort
        value={filters.sort}
        options={REPORT_SORT_OPTIONS}
        onChange={(sort) => onFilters({ ...filters, sort })}
      />
      <FilterChips<ReportWhen | 'any'>
        label="Started"
        value={filters.when ?? 'any'}
        options={REPORT_WHEN_OPTIONS}
        onChange={(next) =>
          onFilters({ ...filters, when: next === 'any' ? undefined : next })
        }
      />
      <FilterChips
        label="Form"
        value={filters.form ?? 'all'}
        options={[
          { value: 'all', label: 'All forms' },
          ...forms,
          ...(chosenMissing
            ? [{ value: filters.form as string, label: 'Another form' }]
            : []),
        ]}
        laterLabel={(count) => `Show ${count} no longer used`}
        onChange={(next) =>
          onFilters({ ...filters, form: next === 'all' ? undefined : next })
        }
      />
      {showStaff && (
        <FilterPeople
          value={staffId}
          people={members.map((member) => ({
            membershipId: member._id,
            name: member.name,
            colour: member.colour,
          }))}
          onChange={(id) =>
            onFilters({ ...filters, staffId: id === 'all' ? undefined : id })
          }
        />
      )}
    </FilterButton>
  )
}
