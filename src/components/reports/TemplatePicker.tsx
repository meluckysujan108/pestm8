import { useState } from 'react'
import { Link } from '@tanstack/react-router'
import { ChevronRight, LayoutTemplate } from 'lucide-react'
import { RowPending } from '#/components/shell/Pending'
import { LoadFailed, NoMatches } from '#/components/primitives/EmptyState'
import { SearchBox } from '#/components/primitives/SearchBox'
import {
  PICKER_SEARCH_AFTER,
  pickerSections,
} from '#/lib/reportTemplates/picker'
import type { PickerRow, PickerTemplate } from '#/lib/reportTemplates/picker'
import type { ReportSuggestion } from '#/lib/reportTemplates/suggest'

/**
 * Which template a new report starts from: Suggested (what this visit most
 * likely needs, each saying why), then the business's own templates, then
 * the standard forms. One tap on a row starts the report, as it always has:
 * a wrong one is a draft that can be deleted.
 *
 * The business's own come before the standard forms because a business that
 * made its own made them to use; on the old page they sat under the fold, and
 * on a phone it looked as if there were only the three.
 *
 * Drawn only once everything that decides the order is in (`pending`): a
 * row that slid down as Suggested arrived could start the wrong form under a
 * thumb.
 */
export function TemplatePicker({
  businessSlug,
  standard,
  yours,
  forServices,
  lastHere,
  pending,
  failed,
  onRetry,
  disabled,
  hint,
  startingKey,
  onPick,
  canMakeTemplates,
  hidden,
}: {
  businessSlug: string
  standard: ReadonlyArray<PickerTemplate>
  yours: ReadonlyArray<PickerTemplate>
  forServices: ReadonlyArray<ReportSuggestion>
  lastHere: { key: string; reason: string } | null
  /** Something that decides the order is still on its way. */
  pending: boolean
  /** The business's own templates could not be read. */
  failed: boolean
  onRetry: () => void
  /** No row starts anything: nobody to file it under yet, or one starting. */
  disabled: boolean
  /** Why the rows are waiting, said above them ("Choose who it’s for…"). */
  hint?: string
  /** The row being started, which says so. */
  startingKey?: string
  onPick: (template: PickerTemplate) => void
  /** "Make a new template", for whoever may (`templates.manage`). */
  canMakeTemplates: boolean
  /** Standard forms the business left out of the picker, by key. */
  hidden?: ReadonlySet<string>
}) {
  const [query, setQuery] = useState('')

  if (failed) {
    return (
      <div className="mt-5">
        <LoadFailed what="the templates" onRetry={onRetry} />
      </div>
    )
  }
  if (pending) {
    return (
      <div className="mt-5 overflow-hidden rounded-2xl border border-hairline bg-surface shadow-elevation">
        <RowPending label="Loading templates" />
      </div>
    )
  }

  const total =
    standard.filter((row) => !hidden?.has(row.key)).length + yours.length
  const sections = pickerSections({
    standard,
    yours,
    forServices,
    lastHere,
    hidden,
    query,
  })
  const none =
    sections.suggested.length +
      sections.yours.length +
      sections.standard.length ===
    0

  const group = (title: string, rows: Array<PickerRow>, mine: boolean) =>
    rows.length > 0 && (
      <TemplateGroup
        title={title}
        rows={rows}
        markYours={mine}
        disabled={disabled}
        startingKey={startingKey}
        onPick={onPick}
      />
    )

  return (
    <div className="mt-5">
      {total > PICKER_SEARCH_AFTER && (
        <SearchBox
          value={query}
          onChange={setQuery}
          label="Search templates"
          placeholder={`Search ${total} templates`}
        />
      )}
      {hint && <p className="mt-3 text-caption text-muted">{hint}</p>}
      {none ? (
        <NoMatches
          term={query}
          clearLabel="Clear search"
          onClear={() => setQuery('')}
        />
      ) : (
        <>
          {group('Suggested', sections.suggested, true)}
          {group('Your templates', sections.yours, false)}
          {group('Standard forms', sections.standard, false)}
        </>
      )}
      {canMakeTemplates && (
        <Link
          to="/$businessSlug/reports/templates"
          params={{ businessSlug }}
          className="tap-target relative mt-5 inline-flex items-center gap-2 text-body font-semibold text-blue"
        >
          <LayoutTemplate size={16} strokeWidth={2} aria-hidden />
          Make a new template
        </Link>
      )}
    </div>
  )
}

function TemplateGroup({
  title,
  rows,
  markYours,
  disabled,
  startingKey,
  onPick,
}: {
  title: string
  rows: Array<PickerRow>
  /** Say which rows are the business's own: under Suggested, where the
   * group's heading doesn't. */
  markYours: boolean
  disabled: boolean
  startingKey?: string
  onPick: (template: PickerTemplate) => void
}) {
  return (
    <section className="mt-5">
      <h3 className="section-label mb-2">{title}</h3>
      <ul className="divide-y divide-hairline overflow-hidden rounded-2xl border border-hairline bg-surface shadow-elevation">
        {rows.map((row) => {
          const starting = row.key === startingKey
          return (
            <li key={row.key}>
              <button
                type="button"
                disabled={disabled}
                aria-busy={starting || undefined}
                onClick={() => onPick(row)}
                className="flex min-h-14 w-full items-center gap-3 px-4 py-2.5 text-left outline-none transition focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue active:bg-surface-2 disabled:opacity-60"
              >
                <span className="min-w-0 flex-1">
                  <span className="block text-row-title text-ink">
                    {row.name}
                  </span>
                  <span className="block text-caption text-muted">
                    {starting ? (
                      'Starting…'
                    ) : (
                      <>
                        {row.reasons.length > 0 && (
                          <span className="font-semibold text-ink-2">
                            {row.reasons.join(' · ')}
                            {' · '}
                          </span>
                        )}
                        {markYours &&
                          row.kind === 'custom' &&
                          'Your template · '}
                        {row.legalBasis}
                      </>
                    )}
                  </span>
                </span>
                <ChevronRight
                  size={16}
                  strokeWidth={2}
                  aria-hidden
                  className="shrink-0 text-muted"
                />
              </button>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
