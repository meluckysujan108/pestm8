import { useEffect, useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { useConvexMutation } from '@convex-dev/react-query'
import { Plus, Save, Send } from 'lucide-react'
import { api } from '../../../convex/_generated/api'
import { SectionEditor } from './SectionEditor'
import { TemplatePreview } from './TemplatePreview'
import { Segmented } from '#/components/primitives/Segmented'
import { customTemplateSectionsSchema } from '#/lib/reportTemplates/customTemplateSchema'
import { useAutosave } from '#/lib/useAutosave'
import { useHydrated } from '#/lib/useHydrated'
import type { SaveStatus } from '#/lib/useAutosave'
import { isDataField } from '#/lib/reportTemplates'
import type { SectionDef } from '#/lib/reportTemplates'
import type { Id } from '../../../convex/_generated/dataModel'
import {
  PRIMARY_BUTTON,
  SECONDARY_BUTTON,
  SECONDARY_BUTTON_COMPACT,
} from '#/components/primitives/buttons'
import { FIELD_COMPACT, FIELD_SURFACE } from '#/components/forms/FormField'
import { FormAlert } from '#/components/forms/FormAlert'
import { ABOVE_DOCK } from '#/components/shell/dock'

const SAVE_LABELS: Record<SaveStatus, string> = {
  // As the report builder says it: nothing has been written this session
  // yet, and "Saved" on open would claim otherwise.
  draft: 'Save draft',
  dirty: 'Unsaved changes',
  saving: 'Saving…',
  saved: 'Saved',
  error: 'Retry save',
  submitted: 'Saved',
}

export type TemplateDraft = {
  name: string
  shortName: string
  legalBasis: string
  blurb: string
  sections: Array<SectionDef>
  boilerplate: string
}

/**
 * The field-configuration editor (Phase 5) — composes the 15 existing field
 * kinds into sections; it can never introduce a sixteenth (§5.3, and this
 * plan's own scope decision). Autosaves through `customTemplates.update`
 * exactly the way `ReportBuilder` autosaves a draft report, including the
 * same honest status labels for §5.5's "no offline queue" reality.
 */
export function TemplateEditor({
  businessId,
  templateId,
  initial,
  publishedVersion,
  hasUnpublishedChanges,
  onDiscarded,
}: {
  businessId: Id<'businesses'>
  templateId: Id<'customReportTemplates'>
  initial: TemplateDraft
  /** Which issue of this form the business is currently handing out. */
  publishedVersion?: number
  /** Whether the server already holds an edit nobody has been given yet. */
  hasUnpublishedChanges?: boolean
  /** Reload from the published form after the draft is thrown away. */
  onDiscarded?: () => void
}) {
  const [draft, setDraft] = useState<TemplateDraft>(initial)
  const [view, setView] = useState<'edit' | 'preview'>('edit')
  const hydrated = useHydrated()

  // Autosave writes the DRAFT, which the server keeps unvalidated. A form
  // halfway through being edited is not a valid form, and refusing to save it
  // is how this editor came to report "check your connection" about a
  // connection that was fine. Nobody fills a report in against this until it
  // is published.
  const convexSaveDraft = useConvexMutation(api.customTemplates.saveDraft)
  const save = useMutation({
    mutationFn: (args: {
      businessId: Id<'businesses'>
      templateId: Id<'customReportTemplates'>
      name: string
      shortName: string
      legalBasis: string
      blurb: string
      sections: unknown
      boilerplate: string
    }) => convexSaveDraft(args),
  })

  const convexPublish = useConvexMutation(api.customTemplates.publish)
  const publish = useMutation({
    mutationFn: () => convexPublish({ businessId, templateId }),
    onSuccess: () => setUnpublished(false),
  })
  const convexDiscard = useConvexMutation(api.customTemplates.discardDraft)
  const discard = useMutation({
    mutationFn: () => convexDiscard({ businessId, templateId }),
    onSuccess: () => {
      setUnpublished(false)
      onDiscarded?.()
    },
  })

  const autosave = useAutosave({
    value: draft,
    enabled: hydrated,
    save: (value) =>
      save.mutateAsync({
        businessId,
        templateId,
        name: value.name,
        shortName: value.shortName,
        legalBasis: value.legalBasis,
        blurb: value.blurb,
        sections: value.sections,
        boilerplate: value.boilerplate,
      }),
  })

  // Every field key in the template, for cross-section uniqueness checks —
  // recomputed on every render since sections change constantly here.
  function keysOutside(sectionIndex: number): Set<string> {
    const keys = new Set<string>()
    draft.sections.forEach((section, i) => {
      if (i === sectionIndex) return
      for (const field of section.fields) keys.add(field.key)
    })
    return keys
  }

  // Fields declared in every section strictly before this one — the
  // candidate pool for that section's own `visibleWhen`.
  function earlierFieldsBefore(sectionIndex: number) {
    return (
      draft.sections
        .slice(0, sectionIndex)
        .flatMap((section) => section.fields)
        // Only fields that hold an answer — see `candidatesBefore` in
        // SectionEditor. `keysOutside` above stays unfiltered, because key
        // uniqueness has to cover static blocks too.
        .filter(isDataField)
        .map((f) => ({ key: f.key, label: f.label }))
    )
  }

  const validation = customTemplateSectionsSchema.safeParse(draft.sections)

  /**
   * Whether the business is sitting on an edit it has not issued.
   *
   * Seeded from the server — an owner may have closed the tab mid-edit last
   * week — and then driven by this session: any autosave leaves something
   * unissued, and issuing or discarding settles it again.
   */
  const [unpublished, setUnpublished] = useState(hasUnpublishedChanges === true)
  useEffect(() => {
    if (
      autosave.status === 'dirty' ||
      autosave.status === 'saving' ||
      autosave.status === 'saved'
    ) {
      setUnpublished(true)
    }
  }, [autosave.status])

  function addSection() {
    setDraft((d) => ({
      ...d,
      sections: [...d.sections, { title: 'New section', fields: [] }],
    }))
  }
  function updateSection(index: number, next: SectionDef) {
    setDraft((d) => ({
      ...d,
      sections: d.sections.map((s, i) => (i === index ? next : s)),
    }))
  }
  function removeSection(index: number) {
    setDraft((d) => ({
      ...d,
      sections: d.sections.filter((_, i) => i !== index),
    }))
  }
  function moveSection(index: number, direction: 'up' | 'down') {
    const target = direction === 'up' ? index - 1 : index + 1
    if (target < 0 || target >= draft.sections.length) return
    setDraft((d) => {
      const next = [...d.sections]
      ;[next[index], next[target]] = [next[target], next[index]]
      return { ...d, sections: next }
    })
  }

  return (
    <div className="px-4 pb-6 pt-2">
      {/* Authoring a compliance document without seeing it is how a section
          ends up with a heading and nothing under it. */}
      <div className="mb-3">
        <Segmented
          label="Editing or previewing"
          value={view}
          disabled={!hydrated}
          onChange={setView}
          options={[
            { value: 'edit', label: 'Edit' },
            { value: 'preview', label: 'Preview' },
          ]}
        />
      </div>

      {view === 'preview' ? (
        <TemplatePreview draft={draft} />
      ) : (
        <>
          <label className="flex flex-col gap-1.5">
            <span className="section-label">Name</span>
            <input
              value={draft.name}
              onChange={(e) =>
                setDraft((d) => ({ ...d, name: e.target.value }))
              }
              className={`${FIELD_COMPACT} w-full`}
            />
          </label>

          <div className="mt-3 grid grid-cols-2 gap-3">
            <label className="flex flex-col gap-1.5">
              <span className="section-label">Short name</span>
              <input
                value={draft.shortName}
                onChange={(e) =>
                  setDraft((d) => ({ ...d, shortName: e.target.value }))
                }
                className={`${FIELD_COMPACT} w-full`}
              />
            </label>
            <label className="flex flex-col gap-1.5">
              <span className="section-label">Legal basis / tag</span>
              <input
                value={draft.legalBasis}
                onChange={(e) =>
                  setDraft((d) => ({ ...d, legalBasis: e.target.value }))
                }
                className={`${FIELD_COMPACT} w-full`}
              />
            </label>
          </div>

          <label className="mt-3 flex flex-col gap-1.5">
            <span className="section-label">Blurb</span>
            <input
              value={draft.blurb}
              onChange={(e) =>
                setDraft((d) => ({ ...d, blurb: e.target.value }))
              }
              className={`${FIELD_COMPACT} w-full`}
            />
          </label>

          <h2 className="section-label mt-6 mb-2">Sections</h2>
          <div className="flex flex-col gap-2.5">
            {draft.sections.map((section, index) => (
              <SectionEditor
                key={index}
                section={section}
                onChange={(next) => updateSection(index, next)}
                onRemove={() => removeSection(index)}
                onMove={(direction) => moveSection(index, direction)}
                isFirst={index === 0}
                isLast={index === draft.sections.length - 1}
                earlierFieldCandidates={earlierFieldsBefore(index)}
                otherKeys={keysOutside(index)}
              />
            ))}
          </div>

          <button
            type="button"
            onClick={addSection}
            className={`${SECONDARY_BUTTON_COMPACT} mt-2.5 flex w-full items-center justify-center gap-1.5`}
          >
            <Plus size={16} strokeWidth={2.2} />
            Add section
          </button>

          <label className="mt-6 flex flex-col gap-1.5">
            <span className="section-label">
              Standard terms (printed, not editable by whoever fills this in)
            </span>
            <textarea
              value={draft.boilerplate}
              onChange={(e) =>
                setDraft((d) => ({ ...d, boilerplate: e.target.value }))
              }
              rows={6}
              className={`${FIELD_SURFACE} w-full p-3`}
            />
          </label>

          {!validation.success && (
            <FormAlert className="mt-4">
              {validation.error.issues[0]?.message ??
                'This template has a problem.'}
            </FormAlert>
          )}

          {autosave.status === 'error' && (
            <FormAlert className="mt-4">
              Not saved — check your connection, then tap Retry.
            </FormAlert>
          )}
        </>
      )}

      <FormAlert
        className="mt-4"
        error={publish.isError ? publish.error : null}
        copy={{
          INVALID_TEMPLATE:
            'This form has a problem that has to be fixed before it can be issued.',
          NOTHING_TO_PUBLISH:
            'Nothing has changed since this form was last issued.',
          default:
            'Could not issue this form. Check your signal and try again.',
        }}
      />

      {/* Pinned to the bottom of the column, not of the window: as wide as
          the form at every size, and beside the sidebar on a desktop rather
          than centred across it. Fixed and 460px wide, it was a phone's bar
          floating over the middle of a tablet or desktop form. */}
      <div
        className={`chrome-blur sticky ${ABOVE_DOCK} z-30 -mx-4 mt-4 flex flex-col gap-2 border-t border-hairline px-4 py-3 lg:bottom-0`}
      >
        {/* Said plainly, because the whole point of the split is that saving
            and issuing are now different acts. */}
        <p className="text-caption text-muted">
          {unpublished
            ? `Not yet issued — your team is still filling in version ${publishedVersion ?? 1}.`
            : `Issued. Your team fills in version ${publishedVersion ?? 1}.`}
        </p>

        <div className="flex gap-2">
          <button
            type="button"
            disabled={!hydrated || autosave.status === 'saving'}
            onClick={() => void autosave.flush()}
            className={`${SECONDARY_BUTTON} flex flex-1 items-center justify-center gap-2`}
          >
            <Save size={17} strokeWidth={2} />
            {SAVE_LABELS[autosave.status]}
          </button>

          <button
            type="button"
            disabled={!hydrated || !unpublished || publish.isPending}
            onClick={async () => {
              // Flushed first: publishing what the server holds, while the
              // last keystroke is still in a debounce, issues the version
              // before it.
              await autosave.flush()
              publish.mutate()
            }}
            className={`${PRIMARY_BUTTON} flex flex-1 items-center justify-center gap-2`}
          >
            <Send size={16} strokeWidth={2} />
            {publish.isPending ? 'Issuing…' : 'Issue to my team'}
          </button>
        </div>

        {unpublished && (
          <button
            type="button"
            disabled={discard.isPending}
            onClick={() => discard.mutate()}
            className="h-11 rounded-xl text-caption font-semibold text-muted transition active:scale-[.975] disabled:opacity-50"
          >
            Discard these changes
          </button>
        )}
      </div>
    </div>
  )
}
