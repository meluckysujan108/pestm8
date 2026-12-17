import { useState } from 'react'
import { createFileRoute, Link, useNavigate } from '@tanstack/react-router'
import { useMutation, useQuery, useSuspenseQuery } from '@tanstack/react-query'
import { convexQuery, useConvexMutation } from '@convex-dev/react-query'
import { Archive, ArchiveRestore, Copy, Trash2 } from 'lucide-react'
import { Drawer } from 'vaul'
import { SHEET_BODY, SheetShell } from '#/components/primitives/Sheet'
import { api } from '../../../../../convex/_generated/api'
import { PageHeader } from '#/components/shell/PageHeader'
import { EmptyState } from '#/components/primitives/EmptyState'
import { CREATABLE_TEMPLATES } from '#/lib/reportTemplates'
import { TemplateSettingsSheet } from '#/components/reports/TemplateSettingsSheet'
import { FormAlert } from '#/components/forms/FormAlert'
import { describeError, errorCode } from '#/components/forms/describeError'
import { ConfirmDialog } from '#/components/settings/ConfirmDialog'
import type { TemplateId } from '#/lib/reportTemplates'
import type { Id } from '../../../../../convex/_generated/dataModel'
import { useHydrated } from '#/lib/useHydrated'
import { useCan } from '#/lib/access'
import {
  LINK_BUTTON_COMPACT,
  NEUTRAL_BUTTON_COMPACT,
  PRIMARY_BUTTON,
  SECONDARY_BUTTON_COMPACT,
} from '#/components/primitives/buttons'
import { FIELD } from '#/components/forms/FormField'
import { TickBox } from '#/components/reports/TickBox'
import { TemplateServices } from '#/components/reports/TemplateServices'

export const Route = createFileRoute('/$businessSlug/reports/templates/')({
  component: TemplatesPage,
})

function TemplatesPage() {
  const { business } = Route.useRouteContext()
  const canManageTemplates = useCan('templates.manage')

  const { data: custom } = useSuspenseQuery(
    convexQuery(api.customTemplates.list, { businessId: business._id }),
  )
  // Owners only (the page is): which services each template is the form for.
  const { data: jobTypes } = useQuery(
    convexQuery(api.jobTypes.manage, { businessId: business._id }),
  )
  const { data: settings } = useQuery(
    convexQuery(api.templateSettings.list, { businessId: business._id }),
  )
  const offeredTypes = (jobTypes?.types ?? []).filter((type) => type.offered)
  const servicesBy = new Map<string, Array<string>>()
  for (const type of offeredTypes) {
    // A built-in's services under its id, one of the business's own under
    // its template's.
    const key = type.report === 'custom' ? type.customTemplateId : type.report
    if (!key || key === 'none') continue
    servicesBy.set(key, [...(servicesBy.get(key) ?? []), type.name])
  }
  const templateNames = new Map(custom.map((t) => [t._id as string, t.name]))
  const hidden = new Set(
    (settings ?? []).filter((row) => row.hidden).map((row) => row.templateRef),
  )

  if (!canManageTemplates) {
    return (
      <>
        <PageHeader
          businessId={business._id}
          businessSlug={business.slug}
          kicker="Reports"
          title="Templates"
        />
        <div className="px-4 pt-4 pb-6">
          <EmptyState
            title="Owners only"
            body="Ask a business owner to create or edit report templates."
          />
        </div>
      </>
    )
  }

  return (
    <>
      <PageHeader
        businessId={business._id}
        businessSlug={business.slug}
        kicker="Reports"
        title="Templates"
      />

      <div className="px-4 pt-4 pb-6">
        <h2 className="section-label mb-2">Built-in</h2>
        <div className="flex flex-col gap-2.5">
          {CREATABLE_TEMPLATES.map((template) => {
            const id = template.id as TemplateId
            // The business's own versions of it that some service now makes.
            const replacements = custom
              .filter(
                (t) =>
                  t.clonedFrom === id &&
                  t.archivedAt === undefined &&
                  (servicesBy.get(t._id)?.length ?? 0) > 0,
              )
              .map((t) => ({
                name: t.name,
                services: servicesBy.get(t._id) ?? [],
              }))
            return (
              <BuiltinRow
                key={template.id}
                businessId={business._id}
                // Only the creatable built-ins — `'custom'` is a marker
                // `resolveReportTemplate` produces, never a source, and a
                // retired template is not offered to edit.
                templateId={id}
                name={template.name}
                legalBasis={template.legalBasis}
                blurb={template.blurb}
                services={servicesBy.get(id) ?? []}
                replacements={replacements}
                hidden={hidden.has(id)}
                templateNames={templateNames}
              />
            )
          })}
        </div>

        <h2 className="section-label mt-6 mb-2">Custom</h2>
        {custom.length === 0 ? (
          <EmptyState
            title="No custom templates yet"
            body="Tap Edit on a built-in to make your own version, choose the job types it’s for, and change it however you like."
          />
        ) : (
          <div className="flex flex-col gap-2.5">
            {custom.map((t) => (
              <CustomRow
                key={t._id}
                businessId={business._id}
                template={t}
                services={servicesBy.get(t._id) ?? []}
                templateNames={templateNames}
              />
            ))}
          </div>
        )}
      </div>
    </>
  )
}

/** "Rodents, Ants and 3 more": a line, not a paragraph. */
function serviceList(names: ReadonlyArray<string>): string {
  if (names.length <= 3) return names.join(', ')
  return `${names.slice(0, 2).join(', ')} and ${names.length - 2} more`
}

function BuiltinRow({
  businessId,
  templateId,
  name,
  legalBasis,
  blurb,
  services,
  replacements,
  hidden,
  templateNames,
}: {
  businessId: Id<'businesses'>
  templateId: TemplateId
  name: string
  legalBasis: string
  blurb: string
  /** Job types that make this built-in now. */
  services: Array<string>
  replacements: Array<{ name: string; services: Array<string> }>
  hidden: boolean
  templateNames: ReadonlyMap<string, string>
}) {
  const [sheetOpen, setSheetOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [confirmRestore, setConfirmRestore] = useState(false)
  const hydrated = useHydrated()

  const convexRestore = useConvexMutation(api.customTemplates.restoreStandard)
  const restore = useMutation({
    mutationFn: (args: {
      businessId: Id<'businesses'>
      sourceTemplateId: TemplateId
    }) => convexRestore(args),
    onSuccess: () => setConfirmRestore(false),
  })
  const replacedServices = replacements.flatMap((r) => r.services)

  return (
    <div className="rounded-2xl border border-hairline bg-surface p-3.5 shadow-elevation">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-row-title text-ink">{name}</span>
        <span className="shrink-0 rounded-full bg-surface-2 px-2 py-0.5 text-[11px] font-semibold text-muted">
          {legalBasis}
        </span>
      </div>
      <p className="mt-1 text-body text-muted">{blurb}</p>

      {(replacements.length > 0 || hidden) && (
        <div className="mt-2.5 rounded-xl bg-surface-2 px-3 py-2">
          {replacements.map((r) => (
            <p key={r.name} className="text-caption text-ink-2">
              Replaced by <span className="font-semibold">{r.name}</span> for{' '}
              {serviceList(r.services)}
            </p>
          ))}
          {hidden && (
            <p className="text-caption text-ink-2">
              Hidden from the report picker
            </p>
          )}
        </div>
      )}

      <div className="mt-3 flex gap-2">
        {/* Settings first: it is the answer to almost every reason an owner
            opens this page, and editing makes a copy that stops receiving
            corrections to the wording they are required to reproduce. */}
        <button
          type="button"
          onClick={() => setSettingsOpen(true)}
          className={`${NEUTRAL_BUTTON_COMPACT} flex-1`}
        >
          Settings
        </button>
        <button
          type="button"
          onClick={() => setSheetOpen(true)}
          className={`${SECONDARY_BUTTON_COMPACT} flex-1`}
        >
          Edit
        </button>
      </div>
      {(replacedServices.length > 0 || hidden) && (
        <button
          type="button"
          disabled={!hydrated}
          onClick={() => {
            restore.reset()
            setConfirmRestore(true)
          }}
          className={`${LINK_BUTTON_COMPACT} mt-2 w-full`}
        >
          Restore standard form
        </button>
      )}

      <ConfirmDialog
        open={confirmRestore}
        onOpenChange={setConfirmRestore}
        title={`Restore ${name}?`}
        body={
          replacedServices.length > 0
            ? `${serviceList(replacedServices)} will start ${name} again, and it’s back in the report picker. Your own versions are kept.`
            : `${name} is back in the report picker.`
        }
        confirm="Restore"
        cancel="Keep mine"
        onConfirm={() =>
          restore.mutate({ businessId, sourceTemplateId: templateId })
        }
        closeOnConfirm={false}
        pending={restore.isPending}
        pendingLabel="Restoring…"
        error={
          restore.isError
            ? describeError(restore.error, {
                offline:
                  'Could not restore: this device is offline. Try again when you have signal.',
                default: 'Could not restore. Check your signal and try again.',
              })
            : null
        }
      />
      <TemplateSettingsSheet
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        businessId={businessId}
        templateId={templateId}
      />
      <EditBuiltinSheet
        businessId={businessId}
        sourceTemplateId={templateId}
        sourceName={name}
        usedBy={services}
        templateNames={templateNames}
        open={sheetOpen}
        onClose={() => setSheetOpen(false)}
      />
    </div>
  )
}

/** Edit and duplicate make something new, so they say "copy", not "save". */
const COPY_ERROR = {
  TEMPLATE_RETIRED:
    'This template has been retired, so it can no longer be copied.',
  NOT_FOUND:
    'Could not copy: this template has been deleted since the page opened.',
  JOB_TYPE_NOT_FOUND:
    'Could not make the copy: one of those job types is no longer on your list. Choose again.',
  TEMPLATE_ARCHIVED:
    'This template is archived, so job types can’t use it. Unarchive it first.',
  offline:
    'Could not make the copy: this device is offline. Try again when you have signal.',
  default: 'Could not make the copy. Check your signal and try again.',
}

/**
 * "Edit" on a built-in. The built-in itself never changes — reports signed on
 * it must keep its words — so this makes the business's own version, and
 * hands it the job types that make the built-in now (ticked, to change), so
 * from then on those jobs start the business's version. Ticked by default,
 * the built-in also leaves the report picker. "Restore standard form" undoes
 * both.
 */
function EditBuiltinSheet({
  businessId,
  sourceTemplateId,
  sourceName,
  usedBy,
  templateNames,
  open,
  onClose,
}: {
  businessId: Id<'businesses'>
  sourceTemplateId: TemplateId
  sourceName: string
  usedBy: Array<string>
  templateNames: ReadonlyMap<string, string>
  open: boolean
  onClose: () => void
}) {
  const { business } = Route.useRouteContext()
  const [name, setName] = useState(`Our ${sourceName}`)
  // Until changed, the job types on the built-in now: read when the list
  // lands, which may be after the sheet first rendered.
  const [picked, setPicked] = useState<Array<string> | null>(null)
  const services = picked ?? usedBy
  const [hide, setHide] = useState(true)
  const hydrated = useHydrated()
  const navigate = useNavigate()

  const convexClone = useConvexMutation(api.customTemplates.cloneBuiltin)
  const convexHide = useConvexMutation(api.templateSettings.setHidden)
  const clone = useMutation({
    mutationFn: async (args: {
      businessId: Id<'businesses'>
      sourceTemplateId: TemplateId
      name: string
      services: Array<string>
      hide: boolean
    }) => {
      const { hide: hideIt, ...rest } = args
      const templateId = await convexClone(rest)
      // The copy is made; hiding the built-in is a second, smaller step. Not
      // done, the built-in row says it is still in the picker and Settings
      // can hide it, so the copy is not thrown away over it.
      if (hideIt) {
        await convexHide({
          businessId: args.businessId,
          templateRef: args.sourceTemplateId,
          hidden: true,
        }).catch(() => undefined)
      }
      return templateId
    },
    onSuccess: (templateId) => {
      setPicked(null)
      onClose()
      navigate({
        to: '/$businessSlug/reports/templates/$templateId',
        params: { businessSlug: business.slug, templateId },
      })
    },
  })

  return (
    <SheetShell open={open} onClose={onClose}>
      <form
        className={`${SHEET_BODY} pt-3`}
        onSubmit={(e) => {
          e.preventDefault()
          clone.mutate({ businessId, sourceTemplateId, name, services, hide })
        }}
      >
        <Drawer.Title className="pr-10 text-sheet-title text-ink">
          Edit {sourceName}
        </Drawer.Title>
        <p className="mt-1 text-body text-muted">
          You’ll edit your own version: change any question, answer or wording.
          The standard form stays as it is, so reports already written on it are
          unaffected.
        </p>
        <label className="mt-4 flex flex-col gap-1.5">
          <span className="section-label">Name</span>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
            className={`${FIELD} w-full`}
          />
        </label>
        <TemplateServices
          businessId={businessId}
          value={services}
          onChange={setPicked}
          label="Use it for these job types"
          description="Each job type ticked starts your version instead of the standard form. You can change this any time."
          templateNames={templateNames}
        />
        <button
          type="button"
          aria-pressed={hide}
          onClick={() => setHide((on) => !on)}
          className="mt-4 flex w-full items-start gap-2.5 rounded-xl border border-hairline bg-surface-2 px-3 py-2.5 text-left"
        >
          <TickBox on={hide} />
          <span className="min-w-0 flex-1">
            <span className="block text-body text-ink">
              Hide {sourceName} from the report picker
            </span>
            <span className="block text-caption text-muted">
              A job type still on it keeps suggesting it.
            </span>
          </span>
        </button>
        {/* A failed copy used to leave the sheet open with nothing said. */}
        <FormAlert
          error={clone.isError ? clone.error : null}
          copy={COPY_ERROR}
          className="mt-4"
        />
        <button
          type="submit"
          disabled={clone.isPending || !hydrated}
          className={`${PRIMARY_BUTTON} mt-5 w-full`}
        >
          {clone.isPending ? 'Making your version…' : 'Make my version'}
        </button>
      </form>
    </SheetShell>
  )
}

type CustomTemplateRow = {
  _id: Id<'customReportTemplates'>
  name: string
  shortName: string
  legalBasis: string
  archivedAt?: number
}

function CustomRow({
  businessId,
  template,
  services,
  templateNames,
}: {
  businessId: Id<'businesses'>
  template: CustomTemplateRow
  services: Array<string>
  templateNames: ReadonlyMap<string, string>
}) {
  const { business } = Route.useRouteContext()
  const [duplicateOpen, setDuplicateOpen] = useState(false)
  const [defaultOpen, setDefaultOpen] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)

  const convexArchive = useConvexMutation(api.customTemplates.archive)
  const convexUnarchive = useConvexMutation(api.customTemplates.unarchive)
  const convexRemove = useConvexMutation(api.customTemplates.remove)

  const archive = useMutation({
    mutationFn: (args: {
      businessId: Id<'businesses'>
      templateId: Id<'customReportTemplates'>
    }) => convexArchive(args),
  })
  const unarchive = useMutation({
    mutationFn: (args: {
      businessId: Id<'businesses'>
      templateId: Id<'customReportTemplates'>
    }) => convexUnarchive(args),
  })
  const remove = useMutation({
    mutationFn: (args: {
      businessId: Id<'businesses'>
      templateId: Id<'customReportTemplates'>
    }) => convexRemove(args),
  })
  const hydrated = useHydrated()
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [confirmArchive, setConfirmArchive] = useState(false)
  const convexSetServices = useConvexMutation(api.customTemplates.setServices)
  // Archive and unarchive are one tap each: either is undone right here, by
  // the button that takes its place. Delete is not, so it asks.
  const failed = archive.error ?? unarchive.error

  async function deleteTemplate() {
    try {
      await remove.mutateAsync({ businessId, templateId: template._id })
      setConfirmDelete(false)
    } catch (error) {
      // The mutation is the one place that knows whether a report uses this
      // template, so Delete always tries, and archives when it may not.
      if (errorCode(error) !== 'TEMPLATE_IN_USE') return
      try {
        // Deleting was asked for, so its job types go back to their standard
        // form as a delete would, rather than waiting on an archived
        // template. First, while it can still be anyone's form.
        if (services.length > 0) {
          await convexSetServices({
            businessId,
            templateId: template._id,
            services: [],
          })
        }
        await archive.mutateAsync({ businessId, templateId: template._id })
      } catch {
        remove.reset()
        setConfirmDelete(false)
        setNotice(
          'In use by an existing report, so it can’t be deleted, and archiving it didn’t finish. Check your signal and try again.',
        )
        return
      }
      remove.reset()
      setConfirmDelete(false)
      setNotice('In use by an existing report — archived instead of deleted.')
    }
  }

  return (
    <div className="rounded-2xl border border-hairline bg-surface p-3.5 shadow-elevation">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-row-title text-ink">{template.name}</span>
        <div className="flex shrink-0 items-center gap-1.5">
          {template.archivedAt && (
            <span className="rounded-full border border-amber-line bg-amber-bg px-2 py-0.5 text-[11px] font-semibold text-amber-ink">
              Archived
            </span>
          )}
          <span className="rounded-full bg-surface-2 px-2 py-0.5 text-[11px] font-semibold text-muted">
            {template.legalBasis}
          </span>
        </div>
      </div>

      {notice && (
        <p role="status" className="mt-1.5 text-caption text-amber-ink">
          {notice}
        </p>
      )}
      <FormAlert
        className="mt-2"
        error={failed}
        copy={{
          default:
            'Could not change this template. Check your signal and try again.',
        }}
      />

      {!template.archivedAt && (
        <button
          type="button"
          disabled={!hydrated}
          onClick={() => setDefaultOpen(true)}
          className={`${LINK_BUTTON_COMPACT} mt-3 w-full px-3`}
        >
          <span className="block truncate">
            {services.length > 0
              ? `Default for ${serviceList(services)}`
              : 'Make default for a job type'}
          </span>
        </button>
      )}

      <div className="mt-3 flex gap-2">
        <Link
          to="/$businessSlug/reports/templates/$templateId"
          params={{ businessSlug: business.slug, templateId: template._id }}
          className={`${SECONDARY_BUTTON_COMPACT} flex flex-1 items-center justify-center`}
        >
          Edit
        </Link>
        <button
          type="button"
          aria-label={`Duplicate ${template.name}`}
          disabled={!hydrated}
          onClick={() => setDuplicateOpen(true)}
          className="flex size-11 items-center justify-center rounded-xl bg-surface-2 text-ink-2 transition active:scale-[.95] disabled:opacity-50"
        >
          <Copy size={16} strokeWidth={2} />
        </button>
        {template.archivedAt ? (
          <button
            type="button"
            aria-label={`Unarchive ${template.name}`}
            disabled={!hydrated || unarchive.isPending}
            onClick={() => {
              archive.reset()
              unarchive.mutate({ businessId, templateId: template._id })
            }}
            className="flex size-11 items-center justify-center rounded-xl bg-surface-2 text-ink-2 transition active:scale-[.95] disabled:opacity-50"
          >
            <ArchiveRestore size={16} strokeWidth={2} />
          </button>
        ) : (
          <button
            type="button"
            aria-label={`Archive ${template.name}`}
            disabled={!hydrated || archive.isPending}
            onClick={() => {
              unarchive.reset()
              setNotice(null)
              // A default for some job types asks first: archived, they
              // suggest no report until it is back.
              if (services.length > 0) setConfirmArchive(true)
              else archive.mutate({ businessId, templateId: template._id })
            }}
            className="flex size-11 items-center justify-center rounded-xl bg-surface-2 text-ink-2 transition active:scale-[.95] disabled:opacity-50"
          >
            <Archive size={16} strokeWidth={2} />
          </button>
        )}
        <button
          type="button"
          aria-label={`Delete ${template.name}`}
          disabled={!hydrated || remove.isPending}
          onClick={() => {
            remove.reset()
            setConfirmDelete(true)
          }}
          className="flex size-11 items-center justify-center rounded-xl bg-surface-2 text-ink-2 transition active:scale-[.95] disabled:opacity-50"
        >
          <Trash2 size={16} strokeWidth={2} />
        </button>
      </div>

      <ConfirmDialog
        open={confirmArchive}
        onOpenChange={setConfirmArchive}
        title={`Archive ${template.name}?`}
        body={`${serviceList(services)} will suggest no report until it’s back. To give them their standard form instead, untick them under Default for.`}
        confirm="Archive"
        cancel="Keep it"
        onConfirm={() =>
          archive.mutate(
            { businessId, templateId: template._id },
            { onSuccess: () => setConfirmArchive(false) },
          )
        }
        closeOnConfirm={false}
        pending={archive.isPending}
        pendingLabel="Archiving…"
      />

      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={`Delete ${template.name}?`}
        body={
          services.length > 0
            ? `It can’t be brought back. ${serviceList(services)} go back to the form they used before. If a report already uses it, it’s archived instead, so that report keeps its form.`
            : 'It can’t be brought back. If a report already uses it, it’s archived instead, so that report keeps its form.'
        }
        confirm="Delete"
        cancel="Keep it"
        onConfirm={() => void deleteTemplate()}
        closeOnConfirm={false}
        pending={remove.isPending || archive.isPending}
        pendingLabel="Deleting…"
        error={
          remove.isError && errorCode(remove.error) !== 'TEMPLATE_IN_USE'
            ? describeError(remove.error, {
                default:
                  'Could not delete this template. Check your signal and try again.',
              })
            : null
        }
      />

      <DefaultSheet
        businessId={businessId}
        templateId={template._id}
        name={template.name}
        current={services}
        templateNames={templateNames}
        open={defaultOpen}
        onClose={() => setDefaultOpen(false)}
      />

      <DuplicateSheet
        businessId={businessId}
        templateId={template._id}
        templateNames={templateNames}
        defaultName={`${template.name} (Copy)`}
        open={duplicateOpen}
        onClose={() => setDuplicateOpen(false)}
      />
    </div>
  )
}

function DuplicateSheet({
  businessId,
  templateId,
  defaultName,
  templateNames,
  open,
  onClose,
}: {
  businessId: Id<'businesses'>
  templateId: Id<'customReportTemplates'>
  defaultName: string
  templateNames: ReadonlyMap<string, string>
  open: boolean
  onClose: () => void
}) {
  const [name, setName] = useState(defaultName)
  const [services, setServices] = useState<Array<string>>([])
  const hydrated = useHydrated()

  const convexDuplicate = useConvexMutation(api.customTemplates.duplicate)
  const duplicate = useMutation({
    mutationFn: (args: {
      businessId: Id<'businesses'>
      templateId: Id<'customReportTemplates'>
      name: string
      services: Array<string>
    }) => convexDuplicate(args),
    onSuccess: () => {
      setServices([])
      onClose()
    },
  })

  return (
    <SheetShell open={open} onClose={onClose}>
      <form
        className={`${SHEET_BODY} pt-3`}
        onSubmit={(e) => {
          e.preventDefault()
          duplicate.mutate({ businessId, templateId, name, services })
        }}
      >
        <Drawer.Title className="pr-10 text-sheet-title text-ink">
          Duplicate template
        </Drawer.Title>
        <label className="mt-4 flex flex-col gap-1.5">
          <span className="section-label">Name</span>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
            className={`${FIELD} w-full`}
          />
        </label>
        <TemplateServices
          businessId={businessId}
          value={services}
          onChange={setServices}
          templateNames={templateNames}
        />
        <FormAlert
          error={duplicate.isError ? duplicate.error : null}
          copy={COPY_ERROR}
          className="mt-4"
        />
        <button
          type="submit"
          disabled={duplicate.isPending || !hydrated}
          className={`${PRIMARY_BUTTON} mt-5 w-full`}
        >
          {duplicate.isPending ? 'Duplicating…' : 'Duplicate'}
        </button>
      </form>
    </SheetShell>
  )
}

/**
 * Which job types start this template: the business's own "default". Exactly
 * what is ticked — one left out goes back to its standard form, which is how
 * a default is taken away.
 */
function DefaultSheet({
  businessId,
  templateId,
  name,
  current,
  templateNames,
  open,
  onClose,
}: {
  businessId: Id<'businesses'>
  templateId: Id<'customReportTemplates'>
  name: string
  current: Array<string>
  templateNames: ReadonlyMap<string, string>
  open: boolean
  onClose: () => void
}) {
  const [picked, setPicked] = useState<Array<string> | null>(null)
  const value = picked ?? current
  const hydrated = useHydrated()

  const convexSet = useConvexMutation(api.customTemplates.setServices)
  const save = useMutation({
    mutationFn: (args: {
      businessId: Id<'businesses'>
      templateId: Id<'customReportTemplates'>
      services: Array<string>
    }) => convexSet(args),
    onSuccess: () => {
      setPicked(null)
      onClose()
    },
  })

  return (
    <SheetShell
      open={open}
      onClose={() => {
        setPicked(null)
        save.reset()
        onClose()
      }}
    >
      <form
        className={`${SHEET_BODY} pt-3`}
        onSubmit={(e) => {
          e.preventDefault()
          save.mutate({ businessId, templateId, services: value })
        }}
      >
        <Drawer.Title className="pr-10 text-sheet-title text-ink">
          Default for job types
        </Drawer.Title>
        <p className="mt-1 text-body text-muted">
          A job type starts {name} instead of its standard form. Untick one to
          put its standard form back. Reports already written are unaffected.
        </p>
        <TemplateServices
          businessId={businessId}
          value={value}
          onChange={setPicked}
          label="Job types"
          templateNames={templateNames}
        />
        <FormAlert
          error={save.isError ? save.error : null}
          copy={{
            JOB_TYPE_NOT_FOUND:
              'One of those job types is no longer on your list. Choose again.',
            TEMPLATE_ARCHIVED:
              'This template is archived, so job types can’t use it. Unarchive it first.',
            offline:
              'Could not save: this device is offline. Try again when you have signal.',
            default: 'Could not save. Check your signal and try again.',
          }}
          className="mt-4"
        />
        <button
          type="submit"
          disabled={save.isPending || !hydrated}
          className={`${PRIMARY_BUTTON} mt-5 w-full`}
        >
          {save.isPending ? 'Saving…' : 'Save'}
        </button>
      </form>
    </SheetShell>
  )
}
