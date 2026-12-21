import {
  Component,
  Suspense,
  lazy,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react'
import { flushSync } from 'react-dom'
import type { ErrorInfo, ReactNode, Ref, RefObject } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { convexQuery, useConvexMutation } from '@convex-dev/react-query'
import { Drawer } from 'vaul'
import {
  SHEET_BODY,
  SHEET_BODY_ABOVE_FOOTER,
  SHEET_FOOTER,
  SheetShell,
  useSheetLock,
} from '#/components/primitives/Sheet'
import { CalendarOff, Camera, Pencil, Repeat, Trash2 } from 'lucide-react'
import { awayWords, useAwayOn } from '#/lib/leaveDays'
import { AwayNote, onLeaveLabel } from './AwayNote'
import { api } from '../../../convex/_generated/api'
import { Combobox } from '#/components/primitives/Combobox'
import { StatusPill } from '#/components/primitives/StatusPill'
import {
  StatusPicker,
  StatusPillButton,
} from '#/components/primitives/StatusPicker'
import { JOB_STATUS } from '#/lib/statusColours'
import { Segmented } from '#/components/primitives/Segmented'
import {
  formatDuration,
  formatJobDate,
  formatJobMoney,
  formatTime,
  formatWhen,
} from '#/lib/format'
import { JobTypePicker, canonicalJobTypes } from './JobTypePicker'
import { useJobTypes } from '#/lib/useJobTypes'
import { WeatherGlyph } from './WeatherGlyph'
import { WeatherCredit } from './WeatherCredit'
import { isWet, isWindy, useWeather } from '#/lib/weather'
import { useHydrated } from '#/lib/useHydrated'
import { propertyOptions } from '#/lib/propertyOptions'
import type { PickableProperty } from '#/lib/propertyOptions'
// A type only: the reports code itself stays in its own chunk (`loadReports`).
import type { FixedVisit } from '#/components/reports/NewReport'
import { sitesWithClients } from '#/lib/directory'
import { rq } from '#/lib/routeQueries'
import { prepareUpload } from '#/lib/images/prepareUpload'
import {
  personLabel,
  roleLabel,
  useAssigneeOptions,
  whoMayStop,
} from '#/lib/assignees'
import { OffViewNote } from './OffViewNote'
import { KeptJobView, NotKeptJob, useKeptJob } from './KeptJobView'
import { OutboxItemBody } from './OutboxItemSheet'
import { useBookedOnSheet, useOutboxReadable } from '#/lib/outbox/useOutbox'
import { liveLockOf } from '#/lib/outbox/bookAsNew'
import { OUTBOX_ENABLED } from '#/lib/outbox/outboxSet'
import type { NewClientArgs } from '#/components/clients/NewClientFields'
import { BookedOnPanel } from './BookedOn'
import { useRouteContext } from '@tanstack/react-router'
import { SOMEONE_ELSES_JOB, lockedNotice } from '#/lib/offline/keptJob'
import { useHandOverBody } from '#/lib/offline/useKept'
import { useLineDown } from '#/lib/offline/useLineDown'
import { editSaveWaits } from '#/lib/editSaveWaits'
import { editTriggerLabel, jobEditChoices } from '#/lib/jobEditChoices'
import type { JobEditTarget } from '#/lib/jobEditChoices'
import type { BodyLanding } from '#/lib/offline/useKept'
import { JobEditChooser } from './JobEditChooser'
import type { JobRecordEdit, RecordEditTarget } from './JobRecordEdit'
import { JobTimeFields, useJobTimes } from './JobTimeFields'
import { PropertyHistory } from './PropertyHistory'
import { JobActivitySection } from './JobActivity'
import {
  JobClientRow,
  JobContactButtons,
  JobContacts,
  JobNoteStrip,
} from './JobSheetHead'
import { jobNoteLine } from '#/lib/jobNoteLine'
import { cardActionsFor, cardButtonsFor } from '#/lib/jobCardActions'
import { mapsUrl } from '#/lib/maps'
import { nextVisit } from '#/lib/jobHistory'
import { Bone, RowPending, SheetPending } from '#/components/shell/Pending'
import { dayKeyOf, timeKeyOf, zonedDateTimeToUtc } from '../../../convex/lib/dates'
import { detailsLocked } from '../../../convex/lib/jobStatus'
import { paymentAsk } from '#/lib/payments'
import { describeInterval } from '../../../convex/lib/recurrence'
import type { Interval } from '../../../convex/lib/recurrence'
import type { Role } from '../../../convex/lib/capabilities'
import { MAX_WORK_ORDER_LENGTH } from '../../../convex/lib/workOrder'
import { joinJobTypes, splitJobTypes } from '../../../convex/lib/jobTypes'
import { contactToCall, siteContactOf } from '../../../convex/lib/siteContact'
import {
  DEFAULT_INTERVAL,
  RecurrenceFields,
  intervalFromDraft,
} from './RecurrenceFields'
import type { IntervalDraft } from './RecurrenceFields'
import type { Id } from '../../../convex/_generated/dataModel'
import { PRIMARY_BUTTON_COMPACT, SECONDARY_BUTTON_COMPACT } from '#/components/primitives/buttons'
import { FIELD } from '#/components/forms/FormField'
import { ConfirmDialog } from '#/components/settings/ConfirmDialog'
import { DeleteButton } from '#/components/primitives/DeleteButton'
import { DetailRow, DetailRows } from '#/components/primitives/DetailRow'
import { convexCode, describeError } from '#/components/forms/describeError'
import type { ErrorCopy } from '#/components/forms/describeError'
import { FormAlert } from '#/components/forms/FormAlert'
import { LoadFailed } from '#/components/primitives/EmptyState'
import { alsoGoingFullLabel } from '#/lib/jobPeople'
import { MAX_ALSO_GOING } from '../../../convex/lib/jobPeople'
import { useAccess, useCan } from '#/lib/access'
import { isOffline } from '#/lib/online'

/**
 * Loaded on demand, not with the schedule.
 *
 * This sheet is reachable only after two taps — open a job, then "Make
 * recurring" — but a static import pulls it, `RecurrenceFields` and the whole
 * interval model into the chunk the Schedule route hydrates from. That is
 * bytes on the critical path of the screen a technician opens most, to render
 * something almost nobody opens on any given visit, and it measurably delayed
 * the moment the day's view switcher became clickable.
 */
const MakeRecurringSheet = lazy(() =>
  import('./MakeRecurringSheet').then((m) => ({
    default: m.MakeRecurringSheet,
  })),
)

/** Changing a Recurring Job's service: on demand, as Make recurring is. */
const RepeatJobTypeSheet = lazy(() =>
  import('./RepeatJobTypeSheet').then((m) => ({
    default: m.RepeatJobTypeSheet,
  })),
)

/**
 * A job's notes and reports, loaded on demand for the same reason, by a far
 * wider margin. The notes bring the rich-text editor (`NoteEditor`, ~411 KB
 * of ProseMirror) and the reports bring every report template (~116 KB).
 * The sheet itself mounts with the Schedule even when no job is open, so as
 * static imports both sat in the route's import graph. The server's preload
 * hints stop a level short of them, so the browser only found them once the
 * route's code ran, and the whole page waited on a second round of fetches:
 * on a production build it hydrated ~0.7 s after `load`, right as
 * `NoteEditor` landed, to draw a screen with neither on it. Now it is ~70 ms.
 *
 * `JobDetailBody` asks for both as a job opens, so they load while the job
 * itself is still on its way rather than after it arrives.
 */
const loadNotes = () => import('#/components/notes/JobNotesSection')
const loadReports = () => import('#/components/reports/InlineReports')

const JobNotesSection = lazy(() =>
  loadNotes().then((m) => ({ default: m.JobNotesSection })),
)
const InlineReportsSection = lazy(() =>
  loadReports().then((m) => ({ default: m.InlineReportsSection })),
)
const StartReportButtons = lazy(() =>
  loadReports().then((m) => ({ default: m.StartReportButtons })),
)

/** The Payment section, loaded on demand for the same reason. */
const loadPayment = () => import('./JobPayment')
const JobPaymentSection = lazy(() =>
  loadPayment().then((m) => ({ default: m.JobPaymentSection })),
)

/** The Google review section, loaded on demand for the same reason: only a
 * job that is done shows it. */
const JobReviewSection = lazy(() =>
  import('./JobReview').then((m) => ({ default: m.JobReviewSection })),
)

/** A job is asked about once done, as `reviews.recordAsk` requires. */
const REVIEWABLE = new Set(['completed', 'invoiced', 'paid'])

/**
 * Edit → Client details and Property details: the client sheet's own forms
 * (JobRecordEdit), loaded on demand for the same reason, and asked for as a
 * job opens so they are in hand by the time a row is chosen.
 */
const loadRecordEdit = () => import('./JobRecordEdit')
const LazyJobRecordEdit = lazy(() =>
  loadRecordEdit().then((m) => ({ default: m.JobRecordEdit })),
)

/**
 * "Booked on Jane Nguyen"'s Open Jane Nguyen (2c-J J3): the client's own
 * sheet over the job's, loaded only once asked for, as Xero's pages load
 * it. A static import would bring the client sheet's notes and reports
 * into the Schedule's first chunk (jobSheetImports.test.ts).
 */
const ClientSheet = lazy(() =>
  import('#/components/clients/ClientSheet').then((m) => ({
    default: m.ClientSheet,
  })),
)

/**
 * What the job sheet is editing: the job, or its client or property as they
 * were when chosen. `fromChooser`: chosen in the Edit sheet, so its title
 * takes focus. `codeReady`: the form's code was in hand then, so it is drawn
 * straight away rather than through `lazy`, which waits a render even with
 * the code there — and keeps that way, since swapping one for the other
 * would draw the form afresh and lose what was typed.
 */
type EditTarget = ({ what: 'job' } | RecordEditTarget) & {
  fromChooser?: boolean
  codeReady?: boolean
}

/**
 * Saving an edit is two writes: the job's own fields, then — if the person
 * also asked for it to repeat — the conversion into a series. The second can
 * fail on its own, and when it does the first has ALREADY committed. There is
 * no transaction spanning them and nothing to roll back to.
 *
 * "Could not save these changes" is then a lie in the one direction that
 * matters: the changes did save, and only the repeat did not. Someone who
 * believes the message re-enters edits that are already stored, and never
 * learns the job is still a one-off. The message has to say which half won.
 */
const REPEAT_STEP_FAILED = 'REPEAT_STEP_FAILED'

type SettableStatus =
  | 'pending'
  | 'booked'
  | 'completed'
  | 'invoiced'
  | 'cancelled'

// "Recurring" is excluded for good: only the recurrence engine creates it, the
// server refuses it from anyone, and a job that leaves it can never return
// (convex/lib/jobStatus.ts). A recurring job still opens this menu — its pill
// says Recurring, and every choice here moves it out. Labels come from the
// one status definition (src/lib/statusColours.ts), like the pill's.

const STATUS_MENU: ReadonlyArray<SettableStatus> = [
  'pending',
  'booked',
  'completed',
  'invoiced',
  'cancelled',
]

/** Paid is offered beside these, and is answered by the Payment section. */
const STATUS_MENU_WITH_PAID: ReadonlyArray<SettableStatus | 'paid'> = [
  'pending',
  'booked',
  'completed',
  'invoiced',
  'paid',
  'cancelled',
]

/**
 * What the sheet shows under its head, one at a time (`Segmented`), as a
 * client's sheet does: the visit itself (its report and photos, payment,
 * details, contacts and Delete), its notes, and its history (earlier visits
 * here, and every change to the job).
 */
export type JobTab = 'visit' | 'notes' | 'history'

const JOB_TABS: Array<{ value: JobTab; label: string }> = [
  { value: 'visit', label: 'Visit' },
  { value: 'notes', label: 'Notes' },
  { value: 'history', label: 'History' },
]

export function JobDetailSheet({
  businessId,
  businessSlug,
  timezone,
  jobId,
  outboxId = null,
  canReassign,
  canDelete,
  onClose,
  onSent,
  opensOn = 'visit',
}: {
  businessId: Id<'businesses'>
  businessSlug: string
  timezone: string
  jobId: string | null
  /**
   * A booking on this phone, not sent yet (`?outboxId=`, its `localId`),
   * when no job is open: opened only once the page has hydrated and the
   * phone's bookings have been read, so the server and a hydrating render
   * draw the sheet closed.
   */
  outboxId?: string | null
  canReassign: boolean
  /** `clients.manage`: the owner and contractors. Offers Delete on a job
   * they may edit (the server's `canEdit`). */
  canDelete: boolean
  onClose: () => void
  /**
   * The booking open (`outboxId`) was sent: the page's way of opening its
   * job in the same sheet, replacing `?outboxId=` with `?jobId=` (plan
   * §9.5). Without it the sheet stays on the booking, "Sent".
   */
  onSent?: (jobId: string) => void
  /** The tab a job opens on: History from Settings → Activity, whose lines
   * are changes to it; Visit everywhere else. */
  opensOn?: JobTab
}) {
  const outboxReadable = useOutboxReadable()
  const itemOpen = jobId === null && outboxId !== null && outboxReadable
  // How the booking's body stood as it was sent: the job handed over to
  // lands there, in the same sheet, so nothing moves (plan §9.5).
  const [landing, setLanding] = useState<{
    jobId: string
    body: BodyLanding | null
  } | null>(null)
  const closed = jobId === null && outboxId === null
  useEffect(() => {
    if (closed) setLanding(null)
  }, [closed])
  return (
    <SheetShell open={jobId !== null || itemOpen} onClose={onClose}>

      {/* Mounted only with a real id, so the query never needs a skip
          sentinel and its key is always well-formed. `key` forces a
          fresh instance per job so `editing`/`confirmCancelOpen` never
          leak from one job into another. */}
      {jobId !== null && (
        <JobDetailBody
          key={jobId}
          businessId={businessId}
          businessSlug={businessSlug}
          timezone={timezone}
          jobId={jobId as Id<'jobs'>}
          canReassign={canReassign}
          canDelete={canDelete}
          onClose={onClose}
          landing={landing?.jobId === jobId ? landing.body : null}
          opensOn={opensOn}
        />
      )}
      {itemOpen && (
        <OutboxItemBody
          key={`outbox:${outboxId}`}
          businessId={businessId}
          localId={outboxId}
          timezone={timezone}
          onSent={
            onSent &&
            ((sentAs, body) => {
              setLanding({ jobId: sentAs, body })
              onSent(sentAs)
            })
          }
          onClose={onClose}
        />
      )}
    </SheetShell>
  )
}

function JobDetailBody({
  businessId,
  businessSlug,
  timezone,
  jobId,
  canReassign,
  canDelete,
  onClose,
  landing,
  opensOn,
}: {
  businessId: Id<'businesses'>
  businessSlug: string
  timezone: string
  jobId: Id<'jobs'>
  canReassign: boolean
  canDelete: boolean
  onClose: () => void
  /** Handed over from a booking's sheet: how its body stood. */
  landing: BodyLanding | null
  opensOn: JobTab
}) {
  const jobQuery = useQuery(convexQuery(api.jobs.get, { businessId, jobId }))
  const job = jobQuery.data
  // With no answer yet, and the line down or the answer late, the job as
  // its day lists it, read-only, until the answer comes (KeptJobView).
  const kept = useKeptJob(
    businessId,
    jobId,
    job === undefined && !jobQuery.isError,
  )
  // The sheet's one scrolling body, for the job from its day and then the
  // live sheet in its place: scrolled where it was, and as tall, so no Call
  // moves when PestM8 answers (useHandOverBody).
  const body = useHandOverBody(
    job === undefined &&
      !jobQuery.isError &&
      kept.state === 'kept' &&
      kept.day !== null,
    landing,
  )
  // Everyone going beside the lead. Read as possibly absent: a backend older
  // than shared jobs sends no such field.
  const alsoGoingHere: ReadonlyArray<{
    _id: Id<'memberships'>
    colour: string
  }> =
    (
      job as
        | { alsoGoing?: Array<{ _id: Id<'memberships'>; colour: string }> }
        | null
        | undefined
    )?.alsoGoing ?? []
  // Anyone on it on leave that day (R6b), on work still to do: said under
  // who is going, in red, as on its card. The job stays where it is.
  const awayHere = useAwayOn(
    job && ['pending', 'booked', 'recurring'].includes(job.status)
      ? [job.assignedMembershipId, ...alsoGoingHere.map((p) => p._id)]
      : [],
    job ? dayKeyOf(job.scheduledAt, timezone) : '',
  )
  // Who is doing it, by name: the job carries the person's id and colour, and
  // the roster (read by every member, and open already on the Schedule) their
  // name.
  const rosterQuery = useQuery(
    convexQuery(api.memberships.listForBusiness, { businessId }),
  )
  const [confirmCancelOpen, setConfirmCancelOpen] = useState(false)
  const [confirmStopRepeatingOpen, setConfirmStopRepeatingOpen] = useState(false)
  const [makeRecurringOpen, setMakeRecurringOpen] = useState(false)
  const [repeatTypeOpen, setRepeatTypeOpen] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState<'job' | 'series' | null>(
    null,
  )
  const [editing, setEditing] = useState<EditTarget | null>(null)
  const [chooserOpen, setChooserOpen] = useState(false)
  // The client and property forms, once their code is in.
  const [RecordEdit, setRecordEdit] = useState<typeof JobRecordEdit | null>(
    null,
  )
  const [statusOpen, setStatusOpen] = useState(false)
  const statusButton = useRef<HTMLButtonElement>(null)
  // Picking Completed or Paid goes on to the Payment section: its heading,
  // not the pill, is where focus goes as the status sheet finishes closing.
  const paymentHeading = useRef<HTMLHeadingElement>(null)
  const toPayment = useRef(false)
  const [paymentAsked, setPaymentAsked] = useState(0)
  const statusReturn = useMemo<RefObject<HTMLElement | null>>(
    () => ({
      get current() {
        return (
          (toPayment.current && paymentHeading.current) || statusButton.current
        )
      },
    }),
    [],
  )
  const editButton = useRef<HTMLButtonElement>(null)
  const editTitle = useRef<HTMLHeadingElement>(null)
  const sheetTitle = useRef<HTMLHeadingElement>(null)
  // A row was chosen in the Edit sheet: its form's title, not Edit, is where
  // focus goes as the sheet finishes closing. Reset each time it opens.
  const chose = useRef(false)
  // A form was left by Cancel or Save: focus goes back to Edit.
  const backToEdit = useRef(false)
  // Read as the Edit sheet finishes closing (SheetShell), not when it was
  // told to close. With Edit gone meanwhile (the job invoiced from the
  // office, or deleted), to the sheet's title.
  const chooserReturn = useMemo<RefObject<HTMLElement | null>>(
    () => ({
      get current() {
        return (
          (chose.current && editTitle.current) ||
          editButton.current ||
          sheetTitle.current
        )
      },
    }),
    [],
  )
  const hydrated = useHydrated()

  // Which part of the job is shown. Kept here, above the edit forms, so Edit
  // → Save comes back to the same tab, as on a client's sheet.
  const [tab, setTab] = useState<JobTab>(opensOn)
  // Where the tabs sit in the sheet's body when not stuck to its top (the
  // foot of the gap above them): a tab chosen while they are stuck shows its
  // part from its start, not from however far down the last one was read,
  // with the tabs left exactly where they were stuck.
  const tabsAt = useRef<HTMLDivElement>(null)
  // How tall the part shown under the tabs is drawn at least, so a shorter
  // one doesn't shrink the sheet (as tall as what is in it) and pull the
  // tabs, and "See all notes", down from under the thumb: whatever of the sheet
  // was below the tabs when one was chosen.
  const [panelFloor, setPanelFloor] = useState(0)
  const chooseTab = (next: JobTab) => {
    const mark = tabsAt.current
    const scroller = mark?.parentElement
    const bar = mark?.nextElementSibling
    if (mark && scroller && bar) {
      const at =
        mark.getBoundingClientRect().bottom -
        scroller.getBoundingClientRect().top +
        scroller.scrollTop
      const scrollTop = Math.min(scroller.scrollTop, at)
      setPanelFloor(
        Math.max(
          0,
          scrollTop +
            scroller.clientHeight -
            (at + bar.getBoundingClientRect().height),
        ),
      )
      scroller.scrollTop = scrollTop
    }
    setTab(next)
  }
  const panelStyle = panelFloor > 0 ? { minHeight: panelFloor } : undefined
  // The job's client, their own sheet over the job's (`JobClientRow`), kept
  // mounted once opened so it slides away as it closes.
  const [clientSheet, setClientSheet] = useState<{ id: string | null } | null>(
    null,
  )
  const clientRow = useRef<HTMLButtonElement>(null)
  // The note strip's: the two lists the Notes tab reads, so one subscription
  // each, asked for as the job's site is known.
  const siteNotes = useQuery(
    convexQuery(
      api.notes.listForProperty,
      job ? { businessId, propertyId: job.propertyId } : 'skip',
    ),
  )
  const visitNotes = useQuery(
    convexQuery(api.notes.listForJob, { businessId, jobId }),
  )
  const noteLine = jobNoteLine(siteNotes.data?.site, visitNotes.data)
  // Held as it was while the Notes tab is open: a note typed there saves as
  // it goes, and a strip above the tabs that changed with it would move the
  // note being written. It catches up as another tab is chosen.
  const [heldLine, setHeldLine] = useState(noteLine)
  if (tab !== 'notes' && heldLine !== noteLine) setHeldLine(noteLine)
  const stripLine = tab === 'notes' ? heldLine : noteLine

  // Its "Book as a new client instead" (2c-J J4): the sheet's own call,
  // `jobs.update` with the client typed and nothing else, for the job this
  // sheet shows, as whoever is signed in and working; online only, failing
  // fast with no signal, never through the outbox.
  const convexBookAsNew = useConvexMutation(api.jobs.update)
  const bookAsNew = useMutation({
    mutationFn: async (newClient: NewClientArgs) => {
      if (isOffline()) throw new Error('offline')
      await convexBookAsNew({ businessId, jobId, newClient })
    },
  })
  // A report on the job is a refusal the sheet can see before any tap: its
  // Report & photos card's own query (`JobReports`), so one subscription.
  // Only with keeping on, where the panel can be.
  const reportsHere = useQuery(
    convexQuery(
      api.reports.listByProperty,
      OUTBOX_ENABLED && job
        ? { businessId, propertyId: job.propertyId }
        : 'skip',
    ),
  )
  // A booking sent from this phone that the server moved onto a client the
  // business had (2c-J J3): "Booked on Jane Nguyen" under the Property
  // card, the live sheet's and the kept copy's alike, decided as the job is
  // first known here and kept for the opening. Which visit, and whose: one
  // the office has put on another client since says nothing of a move.
  const bookedOn = useBookedOnSheet(
    businessId,
    job
      ? {
          _id: job._id,
          recurrenceId: job.recurrenceId,
          scheduledAt: job.scheduledAt,
          occurrenceAt: job.occurrenceAt,
          ...(job.property?.client && {
            clientId: job.property.client._id,
            clientName: job.property.client.name,
          }),
          // Where it is, for "Book as a new client instead": at another of
          // the client's sites than it was booked at, or at the address
          // typed on a client with the name typed (a lost tap's).
          propertyId: job.propertyId,
          ...(job.property && {
            site: {
              addressLine: job.property.addressLine,
              suburb: job.property.suburb,
              postcode: job.property.postcode,
            },
          }),
        }
      : kept.state === 'kept' && kept.day
        ? {
            _id: kept.day.row._id,
            recurrenceId: kept.day.row.recurrenceId,
            scheduledAt: kept.day.row.scheduledAt,
            occurrenceAt: kept.day.row.occurrenceAt,
            clientName: kept.day.row.clientName,
          }
        : null,
    // The kept copy has no line to PestM8, and doesn't know who may edit.
    // What the sheet shows of why the server would refuse it, as it shows
    // the job (a Recurring Job's visit, invoiced, paid, with a report), said
    // in its place; the button greyed while its reports are still asked for.
    // The site's reports too, for one on another job booked with it there.
    job
      ? {
          canEdit: job.canEdit,
          locked: liveLockOf(job, reportsHere.data),
          reports: reportsHere.data,
          asking: reportsHere.data === undefined && !reportsHere.isError,
          send: bookAsNew.mutateAsync,
        }
      : null,
  )
  // Its Open Jane Nguyen: their sheet over this one, kept mounted once
  // opened so it slides away as it closes.
  const [bookedOnClient, setBookedOnClient] = useState<{
    id: string | null
  } | null>(null)
  const bookedOnPanel = bookedOn && (
    <BookedOnPanel
      words={bookedOn.words}
      done={bookedOn.done}
      failed={bookedOn.failed}
      // No job from PestM8: the copy kept on the phone, the line down.
      kept={!job}
      businessSlug={businessSlug}
      onGotIt={bookedOn.gotIt}
      onOpenClient={() => setBookedOnClient({ id: bookedOn.words.clientId })}
      bookAsNew={bookedOn.bookAsNew}
    />
  )

  // Asked for as the job opens, and again at Edit should that have failed;
  // a failure is said by the form's own boundary, once a row is chosen.
  const loadRecordForms = () => {
    loadRecordEdit().then(
      (m) => setRecordEdit(() => m.JobRecordEdit),
      () => {},
    )
  }

  // The notes and reports sections render only once `job` has arrived. Asking
  // for their code now lets it load alongside the job rather than after it.
  useEffect(() => {
    void loadNotes()
    void loadReports()
    void loadPayment()
    loadRecordForms()
  }, [])

  // What Edit offers: the job, its client, its property (lib/jobEditChoices).
  const choices = job ? jobEditChoices(job) : []
  // Gone from under it (the job invoiced from the office, say), the Edit
  // sheet closes, as Edit itself goes.
  if (chooserOpen && choices.length < 2) setChooserOpen(false)

  const openEdit = () => {
    loadRecordForms()
    if (choices.length > 1) {
      chose.current = false
      setChooserOpen(true)
    } else {
      setEditing({ what: 'job' })
    }
  }

  /** The record a row edits, as it is now: kept as it was from here on. */
  const targetOf = (target: JobEditTarget): EditTarget | null => {
    const property = job?.property
    if (target === 'job') return { what: 'job' }
    if (target === 'client') {
      return property?.client
        ? {
            what: 'client',
            client: property.client,
            contactPerson: job?.contactPerson?.name ?? '',
          }
        : null
    }
    if (!property) return null
    const { client, ...site } = property
    return { what: 'property', property: site, clientKind: client?.kind ?? 'person' }
  }

  const choose = (target: JobEditTarget) => {
    const next = targetOf(target)
    chose.current = next !== null
    setChooserOpen(false)
    if (next) {
      setEditing({ ...next, fromChooser: true, codeReady: RecordEdit !== null })
    }
  }

  const leaveEdit = () => {
    backToEdit.current = true
    setEditing(null)
  }
  // Back from a form, focus goes to Edit; with Edit gone (the job invoiced
  // meanwhile), to the sheet's title.
  useEffect(() => {
    if (editing !== null || !backToEdit.current) return
    backToEdit.current = false
    const to = editButton.current ?? sheetTitle.current
    to?.focus()
  }, [editing])

  // None of these close the sheet on success — a status change from the
  // status sheet is a quick in-place toggle, not a "finish and leave"
  // commitment the way the old dedicated buttons were.
  const convexComplete = useConvexMutation(api.jobs.complete)
  const complete = useMutation({
    mutationFn: (args: { businessId: Id<'businesses'>; jobId: Id<'jobs'> }) =>
      convexComplete(args),
  })

  const convexCancel = useConvexMutation(api.jobs.cancel)
  const cancel = useMutation({
    mutationFn: (args: { businessId: Id<'businesses'>; jobId: Id<'jobs'> }) =>
      convexCancel(args),
  })

  // Both close the sheet: what it showed is in the Recycle bin now.
  const convexDeleteJob = useConvexMutation(api.bin.deleteJob)
  const convexDeleteSeries = useConvexMutation(api.bin.deleteSeries)
  const remove = useMutation({
    mutationFn: (args: {
      businessId: Id<'businesses'>
      jobId: Id<'jobs'>
      what: 'job' | 'series'
    }) =>
      args.what === 'job'
        ? convexDeleteJob({ businessId: args.businessId, jobId: args.jobId })
        : convexDeleteSeries({ businessId: args.businessId, jobId: args.jobId }),
    onSuccess: onClose,
  })

  const convexStopRepeating = useConvexMutation(api.recurrences.stopFromJob)
  const stopRepeating = useMutation({
    // Never waits for signal (design guide, Saving rule 6): held, it would
    // cancel the visits still to come, whoever goes on them, after the
    // person had given up on it.
    mutationFn: (args: { businessId: Id<'businesses'>; jobId: Id<'jobs'> }) => {
      if (isOffline()) throw new Error('offline')
      return convexStopRepeating(args)
    },
    onSuccess: () => setConfirmStopRepeatingOpen(false),
  })

  // Sets any status without a dedicated mutation — pending, booked or
  // invoiced — via the generic patch mutation. `complete`/`cancel` stay separate above
  // since they're dedicated mutations with their own semantics.
  const convexUpdate = useConvexMutation(api.jobs.update)
  const setStatus = useMutation({
    mutationFn: (args: {
      businessId: Id<'businesses'>
      jobId: Id<'jobs'>
      status: 'pending' | 'booked' | 'invoiced'
    }) => convexUpdate(args),
  })

  function selectStatus(next: SettableStatus | 'paid') {
    if (!job || next === job.status) return
    // A refusal belongs to the choice that caused it, not the next one.
    complete.reset()
    setStatus.reset()
    cancel.reset()
    if (next === 'cancelled') {
      // Cancelling is the one destructive-feeling choice here — the only
      // one that gets a confirmation, not the others.
      setConfirmCancelOpen(true)
      return
    }
    if (next === 'paid') {
      // Nobody sets Paid: recording the money does. This goes and asks, on
      // the Visit tab, where Payment is.
      toPayment.current = true
      setTab('visit')
      setPaymentAsked((asked) => asked + 1)
      return
    }
    if (next === 'completed') {
      complete.mutate(
        { businessId, jobId: job._id },
        {
          // Only once it has saved: a refusal is said up by the status, and
          // the sheet has to stay there to be read. The section may also
          // only have come with the status.
          onSuccess: () => {
            toPayment.current = true
            // Payment is on the Visit tab, shown before it takes focus.
            flushSync(() => setTab('visit'))
            paymentHeading.current?.focus()
          },
          onError: toReportIfAsked,
        },
      )
      return
    }
    setStatus.mutate(
      { businessId, jobId: job._id, status: next },
      { onError: toReportIfAsked },
    )
  }

  // "Finalise this job's report first" names the report as the way out, so
  // the report is shown: a job opened on History (from Settings → Activity)
  // has it on the Visit tab.
  function toReportIfAsked(error: unknown) {
    if (convexCode(error) === 'REPORT_REQUIRED') setTab('visit')
  }

  // The person at a business client's site, listed in Contacts beside the
  // client's own line (Prompt 6.3). Null for a person client, who is their
  // own site contact.
  const siteContact = job?.property
    ? siteContactOf({
        clientKind: job.property.client?.kind,
        siteContactName: job.property.siteContactName,
        siteContactPhone: job.property.siteContactPhone,
      })
    : null
  // A business client's contact person (convex/lib/contactPerson.ts): who to
  // ask for, with their own Call and Text when they have a number. Absent
  // from a backend older than it, and null for a person client.
  const contactPerson = job?.contactPerson ?? null
  const client = job?.property?.client
  // Who the job's own Call and Text reach, and who to ask for when they
  // answer: the job card's rule (`contactToCall`), so the sheet's Call rings
  // whoever the card's did. Email stays the client's.
  const callee = job
    ? contactToCall({
        clientKind: client?.kind,
        clientName: client?.name ?? '',
        clientPhone: client?.phone,
        siteContactName: job.property?.siteContactName,
        siteContactPhone: job.property?.siteContactPhone,
        contactPersonName: contactPerson?.name,
        contactPersonPhone: contactPerson?.phone,
      })
    : null
  // The site's Map where the job card has one: not on a visit still to book,
  // nor a cancelled job (`cardActionsFor`).
  const offersMap =
    job?.property != null &&
    cardButtonsFor(cardActionsFor(job, timezone, Date.now())).map &&
    mapsUrl(job.property) !== null

  // The Edit sheet, first in whatever is drawn below, so it is one instance
  // through the swap to a form and slides away over the form it opened.
  const payAsk = job
    ? paymentAsk(
        job,
        dayKeyOf(job.scheduledAt, timezone),
        dayKeyOf(Date.now(), timezone),
      )
    : 'none'
  // Money before the work: a deposit on a booking, behind a tap, by whoever
  // could take payment for it on the day and can see what it costs. A job
  // with no price has nothing to take part of.
  const canDeposit =
    job !== null &&
    job !== undefined &&
    job.canEdit &&
    !job.pricesHidden &&
    job.price > 0 &&
    (job.status === 'booked' || job.status === 'pending')

  const chooser = job ? (
    <JobEditChooser
      key="edit-chooser"
      open={chooserOpen && choices.length > 1}
      onClose={() => setChooserOpen(false)}
      description={
        job.jobNumber !== undefined
          ? `Job #${job.jobNumber} · ${job.jobType}`
          : job.jobType
      }
      choices={choices}
      onChoose={choose}
      returnFocusRef={chooserReturn}
    />
  ) : null

  if (job && editing?.what === 'job') {
    // Edit mode is the form and nothing else, its Save and Cancel pinned
    // below it, and the sheet locked against a swipe (useSheetLock).
    return (
      <>
        {chooser}
        <JobEditForm
          businessId={businessId}
          timezone={timezone}
          job={job}
          canReassign={canReassign}
          onDone={leaveEdit}
          header={
            <>
              <p className="section-label mb-0.5 mr-10">
                {job.jobNumber !== undefined
                  ? `Editing job #${job.jobNumber}`
                  : 'Editing job'}
              </p>
              <Drawer.Title
                ref={editTitle}
                tabIndex={-1}
                className="mr-10 text-sheet-title text-ink outline-none"
              >
                {job.jobType}
              </Drawer.Title>
            </>
          }
        />
      </>
    )
  }

  if (job && editing && editing.what !== 'job') {
    // Its client or property: the client sheet's own form, carried on with
    // the record as chosen whatever happens to the job meanwhile (only a job
    // gone takes it down). Taken down, its lock would go, and what was typed
    // with it, without "Discard your changes?".
    const header = <RecordEditHeader target={editing} titleRef={editTitle} />
    const props = {
      businessId,
      target: editing,
      header,
      titleRef: editTitle,
      focusTitle: editing.fromChooser,
      onDone: leaveEdit,
    }
    return (
      <>
        {chooser}
        <EditLoadBoundary header={header} onCancel={leaveEdit}>
          {editing.codeReady && RecordEdit ? (
            <RecordEdit {...props} />
          ) : (
            <Suspense fallback={<SheetPending title={header} />}>
              <LazyJobRecordEdit {...props} />
            </Suspense>
          )}
        </EditLoadBoundary>
      </>
    )
  }

  return (
    <>
      {chooser}
      {job ? (
        <div
          ref={body.ref}
          style={body.style}
          className={`${SHEET_BODY} scroll-pt-16 pt-3`}
        >
          {/* A short, sayable number — the opaque Convex id is useless over
              the phone or on a paper docket (older jobs predate this field
              and simply have none). */}
          <div className="flex items-center justify-between gap-2">
            {job.jobNumber !== undefined && (
              <p className="section-label mb-0.5">Job #{job.jobNumber}</p>
            )}
            {job.canEdit && !detailsLocked(job.status) && (
              <button
                ref={editButton}
                type="button"
                // Always "Edit job…": what else it offers comes after.
                aria-label={editTriggerLabel(choices)}
                aria-haspopup={choices.length > 1 ? 'dialog' : undefined}
                disabled={!hydrated}
                onClick={openEdit}
                className="relative tap-target mr-8 flex items-center gap-1 text-caption font-semibold text-blue"
              >
                <Pencil size={13} strokeWidth={2} />
                Edit
              </button>
            )}
          </div>
          <Drawer.Title
            ref={sheetTitle}
            tabIndex={-1}
            className="text-sheet-title text-ink outline-none"
          >
            {job.jobType}
          </Drawer.Title>

          <div className="mt-2 flex items-center gap-2">
            {/* Read access can be granted without edit rights, so the menu
                is driven by the server's canEdit, not by role. An invoiced
                job keeps its menu: moving it back out is how its details
                reopen for editing. A paid one doesn't: taking the payment
                back is how, and that's in the Payment section. */}
            {job.canEdit && job.status !== 'paid' ? (
              <StatusPillButton
                pill={<StatusPill status={job.status} />}
                ariaLabel="Change job status"
                disabled={!hydrated}
                buttonRef={statusButton}
                onClick={() => {
                  toPayment.current = false
                  setStatusOpen(true)
                }}
              />
            ) : (
              <StatusPill status={job.status} />
            )}
            {/* Each part kept whole, so a narrow screen breaks the line
                at a "·" and never leaves "min" alone under the pill. */}
            <span className="text-body text-muted">
              <span className="whitespace-nowrap">
                {formatJobDate(
                  dayKeyOf(job.scheduledAt, timezone),
                  dayKeyOf(Date.now(), timezone),
                )}
              </span>{' '}
              <span className="whitespace-nowrap">
                · {formatTime(job.scheduledAt, timezone)}
              </span>{' '}
              <span className="whitespace-nowrap">
                · {formatDuration(job.durationMinutes)}
              </span>
            </span>
          </div>

          {/* Who is going, and that it repeats: read here, changed in Edit
              and in Details. It used to show only inside the edit form. */}
          <div className="mt-2 flex min-h-5 flex-wrap items-center gap-x-3 gap-y-1 text-caption text-ink-2">
            <span className="flex items-center gap-1.5">
              <span
                aria-hidden
                className="size-2.5 shrink-0 rounded-full"
                style={{ backgroundColor: job.assignee?.colour }}
              />
              <span className="sr-only">
                {alsoGoingHere.length > 0 ? 'Technicians: ' : 'Technician: '}
              </span>
              <TechnicianName
                roster={rosterQuery.data}
                membershipId={job.assignedMembershipId}
              />
            </span>
            {/* Everyone also going, each with their own dot (a shared job). */}
            {alsoGoingHere.map((person, i, all) => (
              <span key={person._id} className="flex items-center gap-1.5">
                <span
                  aria-hidden
                  className="size-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: person.colour }}
                />
                <span className="sr-only">
                  {i === all.length - 1 ? 'and ' : ', '}
                </span>
                <TechnicianName
                  roster={rosterQuery.data}
                  membershipId={person._id}
                />
              </span>
            ))}
            {job.recurrence?.active && (
              <span className="flex items-center gap-1">
                <Repeat
                  aria-hidden
                  size={13}
                  strokeWidth={2}
                  className="text-muted"
                />
                {describeInterval(job.recurrence.interval)}
              </span>
            )}
          </div>

          {awayHere.length > 0 && (
            <p className="mt-2 flex items-start gap-1.5 text-caption font-semibold text-red-ink">
              <CalendarOff
                size={14}
                strokeWidth={2}
                aria-hidden
                className="mt-[2px] shrink-0"
              />
              {awayWords(awayHere)} this day
            </p>
          )}

          {/* Why it can't be changed, beside what can't be: the Edit above
              is gone for both. These used to sit under everything else. */}
          {!job.canEdit && (
            <p className="mt-3 rounded-xl border border-amber-line bg-amber-bg px-3 py-2.5 text-caption text-amber-ink">
              {SOMEONE_ELSES_JOB}
            </p>
          )}
          {detailsLocked(job.status) && (
            <p className="mt-3 rounded-xl border border-hairline bg-surface-2 px-3 py-2.5 text-caption text-ink-2">
              {lockedNotice(job.status)}
            </p>
          )}

          {/* The business asked to be stopped here. Said where the tap
              happened, and naming the way out — the report section is
              directly below. */}
          <FormAlert
            className="mt-2"
            error={complete.isError ? complete.error : null}
            copy={{
              REPORT_REQUIRED:
                'Finalise this job’s report first — your business asks for one before a job is marked complete.',
              default:
                'Could not mark this job complete. Check your signal and try again.',
            }}
          />
          <FormAlert
            className="mt-2"
            error={setStatus.isError ? setStatus.error : null}
            copy={{
              REPORT_REQUIRED:
                'Finalise this job’s report first — your business asks for one before a job is marked invoiced.',
              default:
                'Could not change this job’s status. Check your signal and try again.',
            }}
          />
          <FormAlert
            className="mt-2"
            error={cancel.isError ? cancel.error : null}
            copy={{
              default:
                'Could not cancel this job. Check your signal and try again.',
            }}
          />

          {/* Whose job it is and where, then the job's own Call, Text, Email
              and Map, as its card has them. The client's row opens their
              sheet over this one. */}
          <JobClientRow
            name={client?.name ?? ''}
            clientNumber={client?.clientNumber}
            address={{
              addressLine: job.property?.addressLine,
              suburb: job.property?.suburb,
              state: job.property?.state,
              postcode: job.property?.postcode,
            }}
            askFor={callee?.askFor}
            siteContactName={
              siteContact && !siteContact.phone ? siteContact.name : undefined
            }
            onOpen={client ? () => setClientSheet({ id: client._id }) : undefined}
            disabled={!hydrated}
            ref={clientRow}
          />
          <JobContactButtons
            callName={callee?.name ?? ''}
            phone={callee?.phone}
            clientName={client?.name ?? ''}
            email={client?.email || undefined}
            address={job.property ?? {}}
            map={offersMap}
          />

          {/* Under who to call, never above: everything to its end stays
              where the kept copy has it. */}
          {bookedOnPanel}

          {stripLine !== undefined && (
            <JobNoteStrip
              text={stripLine}
              onAllNotes={() => chooseTab('notes')}
              disabled={!hydrated}
            />
          )}

          {/* The gap above the tabs, whose foot is where they sit when not
              stuck (`chooseTab`). */}
          <div ref={tabsAt} aria-hidden className="h-3" />
          {/* Stuck to the very top of the sheet's body once scrolled to (its
              `pt-3` taken back: a sticky bar sticks inside the padding), on
              the sheet's own canvas and clear of its ✕, so nothing scrolls
              under the ✕ (a price used to: "$22⊗"). */}
          <div className="sticky -top-3 z-20 -mx-4 bg-canvas px-4 py-2">
            <div className="mr-9">
              <Segmented
                label="Job"
                value={tab}
                onChange={chooseTab}
                disabled={!hydrated}
                options={JOB_TABS}
              />
            </div>
          </div>

          {/* Every part stays drawn, hidden while another is shown: a note
              being written, a payment half recorded and the Payment the
              status menu sends someone to all keep while the tabs change. */}
          <div
            role="tabpanel"
            aria-label="Visit"
            hidden={tab !== 'visit'}
            style={panelStyle}
          >
            {/* What this visit produces: its report, and the photos taken on
                it, in one card. */}
            <JobReports
              businessId={businessId}
              businessSlug={businessSlug}
              visit={{
                propertyId: job.propertyId,
                jobId: job._id,
                jobType: job.jobType,
                clientName: job.property?.client?.name ?? '',
                suburb: job.property?.suburb ?? '',
                scheduledAt: job.scheduledAt,
                jobNumber: job.jobNumber,
              }}
              timezone={timezone}
              photos={
                <JobPhotos
                  businessId={businessId}
                  jobId={job._id}
                  canEdit={job.canEdit}
                />
              }
            />
            {/* The last thing that happens at the door. */}
            <Suspense
              fallback={
                payAsk === 'none' && job.status !== 'paid' ? null : (
                  <SectionLoading label="Payment" />
                )
              }
            >
              <JobPaymentSection
                businessId={businessId}
                timezone={timezone}
                job={job}
                ask={payAsk}
                roster={rosterQuery.data}
                asked={paymentAsked}
                headingRef={paymentHeading}
                canDeposit={canDeposit}
              />
            </Suspense>
            {/* Once the work is done: a text asking for a Google review. */}
            {REVIEWABLE.has(job.status) && (
              <Suspense fallback={null}>
                <JobReviewSection
                  businessId={businessId}
                  businessSlug={businessSlug}
                  jobId={job._id}
                  timezone={timezone}
                />
              </Suspense>
            )}
            {/* The job's own facts, one row each. Price, the work order and
                "One-off" used to take a card apiece. */}
            <Section label="Details" flush>
              <DetailRows>
                <DetailRow label="Price" value={formatJobMoney(job)} />
                {/* The client's reference, read out at a site's sign-in desk
                    and needed on the invoice. A business client without one
                    is said so, so a missing PO is noticed before the job is
                    invoiced rather than when the invoice bounces. */}
                {(job.workOrder !== undefined ||
                  job.property?.client?.kind === 'business') && (
                  <DetailRow
                    label="Work order"
                    value={
                      job.workOrder !== undefined ? (
                        <span className="select-text">{job.workOrder}</span>
                      ) : (
                        <span className="font-normal text-muted">
                          None recorded
                        </span>
                      )
                    }
                  />
                )}
                <RepeatsRow
                  businessId={businessId}
                  timezone={timezone}
                  job={job}
                  roster={rosterQuery.data}
                  disabled={!hydrated}
                  onStop={() => setConfirmStopRepeatingOpen(true)}
                  onMake={() => setMakeRecurringOpen(true)}
                  onChangeType={() => setRepeatTypeOpen(true)}
                />
                {/* Weather for this property on this day, not the day in
                    general — two jobs on the same day can be in different
                    suburbs. */}
                <WeatherRow
                  businessId={businessId}
                  state={job.property?.state ?? ''}
                  suburb={job.property?.suburb ?? ''}
                  postcode={job.property?.postcode ?? ''}
                  dayKey={dayKeyInZone(job.scheduledAt, timezone)}
                  todayKey={dayKeyInZone(Date.now(), timezone)}
                />
              </DetailRows>
            </Section>
            <JobContacts
              siteContact={siteContact}
              contactPerson={contactPerson}
              client={{
                name: client?.name ?? '',
                phone: client?.phone || undefined,
                email: client?.email || undefined,
              }}
            />

            {canDelete && offersDelete(job) && (
              <>
                <DeleteButton
                  disabled={!hydrated}
                  onClick={() => setConfirmDelete('job')}
                >
                  Delete job
                </DeleteButton>
                {job.recurrence && (
                  <DeleteButton
                    className="mt-2"
                    disabled={!hydrated}
                    onClick={() => setConfirmDelete('series')}
                  >
                    Delete this recurring service
                  </DeleteButton>
                )}
                {/* Here, not in the dialog: it closes as Delete is pressed. */}
                <FormAlert
                  className="mt-2"
                  error={remove.isError ? remove.error : null}
                  copy={DELETE_COPY}
                />
              </>
            )}
          </div>

          {/* Every note, what to know before going in first, then this
              visit's. Its own boundary, so the rest of the sheet draws while
              the editor's code arrives, and in the section's own loading
              state. */}
          <div
            role="tabpanel"
            aria-label="Notes"
            hidden={tab !== 'notes'}
            style={panelStyle}
          >
            <Suspense fallback={<SectionLoading label="Notes" />}>
              <JobNotesSection
                businessId={businessId}
                businessSlug={businessSlug}
                timezone={timezone}
                jobId={job._id}
                propertyId={job.propertyId}
                addressLine={job.property?.addressLine ?? ''}
                canWriteVisitNote={job.canEdit}
              />
            </Suspense>
          </div>

          {/* The address's visits before this one, then every change to
              this job. Settings → Activity opens a job here. */}
          <div
            role="tabpanel"
            aria-label="History"
            hidden={tab !== 'history'}
            style={panelStyle}
          >
            <PropertyHistory
              businessId={businessId}
              businessSlug={businessSlug}
              timezone={timezone}
              job={job}
              addressLine={job.property?.addressLine ?? ''}
              clientName={job.property?.client?.name ?? ''}
            />

            {/* Who changed this job, and how. */}
            <JobActivitySection
              businessId={businessId}
              jobId={job._id}
              timezone={timezone}
            />
          </div>

          <ConfirmDialog
            open={confirmDelete === 'job'}
            onOpenChange={(open) => !open && setConfirmDelete(null)}
            title="Delete this job?"
            body={
              <>
                {job.jobType} on {formatWhen(job.scheduledAt, timezone)} goes
                to the Recycle bin with its notes and draft reports. The
                business owner can restore it from Settings → Recycle bin for
                30 days. Finalised reports are kept in Reports.
              </>
            }
            cancel="Keep job"
            confirm="Delete job"
            pending={remove.isPending}
            pendingLabel="Deleting…"
            onConfirm={() =>
              remove.mutate({ businessId, jobId: job._id, what: 'job' })
            }
          />
          <ConfirmDialog
            open={confirmDelete === 'series'}
            onOpenChange={(open) => !open && setConfirmDelete(null)}
            title="Delete this recurring service?"
            body={
              <>
                Every visit of it, past and future, goes to the Recycle bin
                with their notes and draft reports, and no more are booked.
                The business owner can restore it from Settings → Recycle bin
                for 30 days. Finalised reports are kept in Reports.
              </>
            }
            cancel="Keep service"
            confirm="Delete"
            pending={remove.isPending}
            pendingLabel="Deleting…"
            onConfirm={() =>
              remove.mutate({ businessId, jobId: job._id, what: 'series' })
            }
          />

          <StatusPicker
            open={statusOpen}
            onClose={() => setStatusOpen(false)}
            title="Job status"
            description={
              job.jobNumber !== undefined
                ? `Job #${job.jobNumber} · ${job.jobType}`
                : job.jobType
            }
            choices={(payAsk === 'none'
              ? STATUS_MENU
              : STATUS_MENU_WITH_PAID
            ).map((option) => ({
              value: option,
              pill: <StatusPill status={option} />,
              meaning: JOB_STATUS[option].meaning,
            }))}
            value={job.status}
            onChoose={(next) => {
              setStatusOpen(false)
              selectStatus(next)
            }}
            returnFocusRef={statusReturn}
          />

          <ConfirmDialog
            open={confirmCancelOpen}
            onOpenChange={setConfirmCancelOpen}
            title="Cancel this job?"
            body={
              <>
                {job.jobType} for {job.property?.client?.name} at{' '}
                {formatTime(job.scheduledAt, timezone)} won’t happen as booked.
                Nothing is deleted — the visit stays in the schedule marked
                cancelled, and you can reopen it as booked any time.
              </>
            }
            cancel="Keep job"
            confirm="Cancel job"
            pending={cancel.isPending}
            pendingLabel="Cancelling…"
            // Back to the pill it was chosen from, which the status sheet
            // has closed away from under the dialog.
            returnFocus={() => statusButton.current}
            onConfirm={() => cancel.mutate({ businessId, jobId: job._id })}
          />

          {/* Nothing to show while it loads: the sheet is closed until the
              person asks for it, and its own open animation is the feedback. */}
          <Suspense fallback={null}>
            {makeRecurringOpen && (
              <MakeRecurringSheet
                open
                onClose={() => setMakeRecurringOpen(false)}
                businessId={businessId}
                timezone={timezone}
                job={job}
              />
            )}
            {repeatTypeOpen && job.recurrence?.jobType !== undefined && (
              <RepeatJobTypeSheet
                open
                onClose={() => setRepeatTypeOpen(false)}
                businessId={businessId}
                recurrenceId={job.recurrence._id}
                jobType={job.recurrence.jobType}
              />
            )}
          </Suspense>

          <ConfirmDialog
            open={confirmStopRepeatingOpen}
            onOpenChange={(open) => {
              setConfirmStopRepeatingOpen(open)
              if (!open) stopRepeating.reset()
            }}
            title="Stop repeating this service?"
            body={
              <>
                This visit stays booked as shown. The series’ other future
                visits that haven’t started are cancelled — they stay in the
                schedule marked cancelled, and no more are booked. Past and
                completed visits are not affected.
              </>
            }
            cancel="Keep repeating"
            confirm="Stop repeating"
            // A refusal is said here: closed on the tap, it went unsaid, and
            // the Recurring Job simply carried on.
            closeOnConfirm={false}
            pending={stopRepeating.isPending}
            pendingLabel="Stopping…"
            error={
              stopRepeating.isError
                ? describeError(stopRepeating.error, STOP_REPEATING_ERROR_COPY)
                : null
            }
            onConfirm={() => stopRepeating.mutate({ businessId, jobId: job._id })}
          />
        </div>
      ) : job === null ? (
        <div className="px-4 py-10">
          {/* Where focus goes should the Edit sheet close as the job goes. */}
          <Drawer.Title
            ref={sheetTitle}
            tabIndex={-1}
            className="text-sheet-title text-ink outline-none"
          >
            Not found
          </Drawer.Title>
          <p className="mt-1 text-body text-muted">
            This job does not exist, or you do not have access to it.
          </p>
        </div>
      ) : jobQuery.isError ? (
        <div className="px-4 py-10">
          <Drawer.Title className="text-sheet-title text-ink">Job</Drawer.Title>
          <LoadFailed
            className="mt-3"
            what="this job"
            onRetry={() => void jobQuery.refetch()}
          />
        </div>
      ) : kept.state === 'kept' && kept.day ? (
        // The live sheet's own body, so the live sheet lands in it.
        <div
          ref={body.ref}
          style={body.style}
          className={`${SHEET_BODY} scroll-pt-16 pt-3`}
        >
          <KeptJobView
            job={kept.day.row}
            asOf={kept.day.asOf}
            down={kept.down}
            timezone={timezone}
            roster={rosterQuery.data}
            head={kept.head}
            bookedOn={bookedOnPanel}
          />
        </div>
      ) : kept.state === 'not-kept' ? (
        <NotKeptJob />
      ) : (
        // The sheet's own shape while the job loads, so it opens at its
        // height instead of opening short and jumping up.
        <SheetPending
          title={<Drawer.Title className="sr-only">Job</Drawer.Title>}
        />
      )}
      {bookedOnClient !== null && (
        <Suspense fallback={null}>
          <BookedOnClientSheet
            businessId={businessId}
            businessSlug={businessSlug}
            timezone={timezone}
            clientId={bookedOnClient.id}
            onClose={() => setBookedOnClient({ id: null })}
          />
        </Suspense>
      )}
      {/* The client's row's: their sheet, as "Booked on"'s Open opens it. */}
      {clientSheet !== null && (
        <Suspense fallback={null}>
          <BookedOnClientSheet
            businessId={businessId}
            businessSlug={businessSlug}
            timezone={timezone}
            clientId={clientSheet.id}
            onClose={() => setClientSheet({ id: null })}
            returnFocusRef={clientRow}
          />
        </Suspense>
      )}
    </>
  )
}

/**
 * The client a "Booked on" panel's Open {client} opens (2c-J J3): their own
 * sheet, over the job's, as Clients opens it.
 */
function BookedOnClientSheet({
  businessId,
  businessSlug,
  timezone,
  clientId,
  onClose,
  returnFocusRef,
}: {
  businessId: Id<'businesses'>
  businessSlug: string
  timezone: string
  clientId: string | null
  onClose: () => void
  /** What focus goes back to once it has closed (the job's client row). */
  returnFocusRef?: RefObject<HTMLElement | null>
}) {
  const businessState = useRouteContext({
    from: '/$businessSlug',
    select: (context) => context.business.state,
  })
  const canManageClients = useCan('clients.manage')
  const canRenumber = useCan('business.manage')
  return (
    <ClientSheet
      businessId={businessId}
      timezone={timezone}
      businessSlug={businessSlug}
      businessState={businessState}
      canManageClients={canManageClients}
      canRenumber={canRenumber}
      clientId={clientId}
      onClose={onClose}
      returnFocusRef={returnFocusRef}
    />
  )
}

/**
 * The heading of a client's or property's edit from the job sheet: what is
 * being edited, its name, and how far the change reaches. The same over the
 * form, its loading and its could-not-load, so the sheet keeps its title and
 * focus has somewhere to land in each.
 */
function RecordEditHeader({
  target,
  titleRef,
}: {
  target: RecordEditTarget
  titleRef: Ref<HTMLHeadingElement>
}) {
  const client = target.what === 'client' ? target.client : null
  return (
    <>
      <p className="section-label mb-0.5 mr-10 tabular-nums">
        {client === null
          ? 'Editing property'
          : client.clientNumber !== undefined
            ? `Editing client #${client.clientNumber}`
            : 'Editing client'}
      </p>
      <Drawer.Title
        ref={titleRef}
        tabIndex={-1}
        className="mr-10 text-sheet-title text-ink outline-none"
      >
        {client?.name ??
          (target.what === 'property' ? target.property.addressLine : '')}
      </Drawer.Title>
      <p className="mr-10 mt-1 text-caption text-ink-2">
        {client === null
          ? 'Changes every job at this property, not just this one — its notes, history and recurring services stay with it. Booked at the wrong property? Cancel, and change Property in Job details.'
          : `Changes ${client.name} on all ${client.kind === 'business' ? 'its' : 'their'} jobs, not just this one. Finalised reports keep what they printed.`}
      </p>
    </>
  )
}

/**
 * The client or property form's code not arriving — no signal before the
 * app had kept it, or a deploy since this page loaded that replaced it.
 * React.lazy remembers the failure, so only a reload tries again.
 */
class EditLoadBoundary extends Component<
  { header: ReactNode; onCancel: () => void; children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false }

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true }
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    console.error(
      'The client or property form failed to load',
      error,
      info.componentStack,
    )
  }

  render() {
    if (!this.state.failed) return this.props.children
    return (
      <>
        <div className={`${SHEET_BODY_ABOVE_FOOTER} pt-3`}>
          {this.props.header}
          <p role="alert" className="mt-3 text-caption text-amber-ink">
            Could not open this form. Reload PestM8 when you have signal.
          </p>
        </div>
        <div className={SHEET_FOOTER}>
          <button
            type="button"
            onClick={this.props.onCancel}
            className={`${SECONDARY_BUTTON_COMPACT} w-full`}
          >
            Cancel
          </button>
        </div>
      </>
    )
  }
}

/**
 * Every job field except status (that stays on the dropdown above — a quick
 * toggle, not a form field). Reuses `NewJobSheet.tsx`'s exact widgets rather
 * than inventing new ones: the searchable `Combobox` for property and job
 * type, a native `<select>` for the assignee, a `date` input, the start and
 * end (`JobTimeFields`), a plain number input for price. Unlike a new job,
 * the property starts on the job's own — that is context, not a default.
 */
function JobEditForm({
  businessId,
  timezone,
  job,
  canReassign,
  onDone,
  header,
}: {
  businessId: Id<'businesses'>
  timezone: string
  /** The sheet's own heading, drawn above the fields. */
  header: React.ReactNode
  job: {
    _id: Id<'jobs'>
    propertyId: Id<'properties'>
    jobType: string
    price: number
    pricesHidden?: boolean
    scheduledAt: number
    durationMinutes: number
    assignedMembershipId: Id<'memberships'>
    /** Everyone going beside the lead. Absent from an older backend. */
    alsoGoing?: Array<{ _id: Id<'memberships'> }>
    workOrder?: string
    recurrence: { _id: Id<'recurrences'>; interval: Interval; active: boolean } | null
    /** Where it is now, with its client: what the Property field says
     * while every other site is still on its way. */
    property?: PickableProperty | null
  }
  canReassign: boolean
  onDone: () => void
}) {
  // Every site with its client, from the slim directory (`clients.directory`)
  // in the shape `properties.list` had.
  const { data: properties } = useQuery({
    ...rq.directory(businessId),
    select: sitesWithClients,
  })
  const { data: members } = useQuery(
    convexQuery(api.memberships.listForBusiness, { businessId }),
  )

  const jobTypeList = useJobTypes(businessId).entries
  const [propertyId, setPropertyId] = useState<string>(job.propertyId)
  const [openedAt] = useState(() => Date.now())
  // Until the directory is in, the job's own site is the one option: the
  // field shows its client and address, not the id it holds, which is what
  // the picker falls back to for a value it has no option for. A business
  // with a thousand clients takes a moment to load, and a form that opened
  // reading "k57d…" looked broken.
  const propertyOptionList = useMemo(
    () =>
      propertyOptions(properties ?? (job.property ? [job.property] : []), {
        timezone,
        now: openedAt,
      }),
    [properties, job.property, timezone, openedAt],
  )
  // One service or several (lib/jobTypes.ts); a job saved before there
  // could be several reads back as its one.
  const [jobTypes, setJobTypes] = useState(() =>
    canonicalJobTypes(splitJobTypes(job.jobType), jobTypeList),
  )
  const [jobTypeMissing, setJobTypeMissing] = useState(false)
  const jobTypeTrigger = useRef<HTMLButtonElement>(null)
  // Seeded from the tenant's own timezone, not the viewer's browser zone —
  // matching what `formatTime` already displays elsewhere in this sheet, so
  // opening the edit form never shows a different time than the read view did.
  const [date, setDate] = useState(dayKeyOf(job.scheduledAt, timezone))
  // The end as the job's card shows it: the instant it ends, read in the
  // business's zone, so a job across a clock change opens on its real end.
  const times = useJobTimes({
    start: timeKeyOf(job.scheduledAt, timezone),
    end: timeKeyOf(job.scheduledAt + job.durationMinutes * 60_000, timezone),
    length: job.durationMinutes,
  })
  const [price, setPrice] = useState(String(job.price / 100))
  const [assignee, setAssignee] = useState<string>(job.assignedMembershipId)
  // Everyone going beside the lead (a shared job), as the form opened with
  // them, and as they are now.
  const [openedAlsoGoing] = useState<Array<string>>(() =>
    (job.alsoGoing ?? []).map((person) => person._id),
  )
  const [alsoGoing, setAlsoGoing] = useState<Array<string>>(openedAlsoGoing)
  // What the form opened with, held still: `job` is live, and comparing
  // against it would send this form's stale value over a work order someone
  // else set while it was open.
  const [openedWorkOrder] = useState(job.workOrder ?? '')
  const [workOrder, setWorkOrder] = useState(openedWorkOrder)
  const { options: assignees } = useAssigneeOptions(members)
  const access = useAccess()
  // Who is on leave on the day it is booked for (R6b): said beside their
  // name, and under the field. Never a stop.
  const awayRows = useAwayOn(
    (members ?? []).map((m) => m._id),
    date,
  )
  const awayThatDay = useMemo(
    () => new Set<string>(awayRows.map((row) => row.membershipId)),
    [awayRows],
  )
  // Who may go beside the lead: whoever this person may book, but not the
  // lead — and whoever is on it already, bookable by them or not, so they
  // can be taken off (the server asks only about someone added).
  const alsoGoingOptions = useMemo(() => {
    const bookable = assignees.filter((m) => m._id !== assignee)
    // Whoever is on it now — also going, or leading it before this edit —
    // bookable by this person or not, so they are named and can be taken off.
    const already = [...openedAlsoGoing, job.assignedMembershipId as string]
      .filter((id) => id !== assignee && !bookable.some((m) => m._id === id))
      .map((id) => {
        const member = members?.find((m) => m._id === id)
        return member
          ? {
              value: id,
              label: personLabel(member),
              detail: roleLabel(member.role),
            }
          : { value: id, label: 'No longer on the team' }
      })
    return [
      ...bookable.map((m) => ({
        value: m._id,
        label: personLabel(m),
        detail: awayThatDay.has(m._id) ? 'On leave' : roleLabel(m.role),
      })),
      ...already,
    ]
  }, [
    assignees,
    assignee,
    openedAlsoGoing,
    members,
    job.assignedMembershipId,
    awayThatDay,
  ])
  // Everyone also going as it will be saved: never the lead. Derived rather
  // than pruned when the lead changes, so changing it there and back loses
  // nobody.
  // Someone also going made lead: the lead they replace takes their place,
  // as the server does, rather than leaving the job without a word.
  const promoted =
    assignee !== job.assignedMembershipId && openedAlsoGoing.includes(assignee)
  const alsoGoingNow = [
    ...new Set([
      ...alsoGoing,
      ...(promoted ? [job.assignedMembershipId as string] : []),
    ]),
  ].filter((id) => id !== assignee)
  // Who may lead it: whoever this person may book, and whoever leads it now
  // — a contractor also going on the owner's job may not book the owner, and
  // without the owner in the list the select would show the contractor as
  // its lead.
  const leadOptions = useMemo(() => {
    if (assignees.some((m) => m._id === job.assignedMembershipId)) {
      return assignees
    }
    const current = members?.find((m) => m._id === job.assignedMembershipId)
    return current ? [current, ...assignees] : assignees
  }, [assignees, members, job.assignedMembershipId])
  const leadName = (() => {
    if (assignee === access.membershipId) return 'you'
    const lead = members?.find((m) => m._id === assignee)
    return lead ? personLabel(lead) : 'the lead'
  })()
  const [repeats, setRepeats] = useState(false)
  const [interval, setInterval] = useState<IntervalDraft>(DEFAULT_INTERVAL)
  const hasActiveRecurrence = job.recurrence?.active ?? false
  // See the same guard in NewJobSheet: an interval that does not parse must
  // not silently become "leave it a one-off" — Save would report success
  // having quietly dropped the only change the person came here to make.
  const recurrence = repeats ? intervalFromDraft(interval) : null
  const intervalIncomplete = repeats && recurrence === null

  const hydrated = useHydrated()
  const formId = useId()

  // What the form opened with, to tell whether anything has changed since:
  // the sheet asks before a close throws a change away (useSheetLock).
  const [opened] = useState(() => ({
    propertyId: job.propertyId,
    jobType: joinJobTypes(
      canonicalJobTypes(splitJobTypes(job.jobType), jobTypeList),
    ),
    date: dayKeyOf(job.scheduledAt, timezone),
    price: String(job.price / 100),
    assignee: job.assignedMembershipId,
  }))
  const alsoGoingChanged =
    alsoGoingNow.length !== openedAlsoGoing.length ||
    alsoGoingNow.some((id) => !openedAlsoGoing.includes(id))
  const changed =
    propertyId !== opened.propertyId ||
    joinJobTypes(jobTypes) !== opened.jobType ||
    date !== opened.date ||
    times.changed ||
    (!job.pricesHidden && price !== opened.price) ||
    assignee !== opened.assignee ||
    alsoGoingChanged ||
    workOrder.trim() !== openedWorkOrder ||
    repeats

  const convexUpdate = useConvexMutation(api.jobs.update)
  const convexConvert = useConvexMutation(api.recurrences.convertJobToRecurring)
  const save = useMutation({
    mutationFn: async (args: {
      businessId: Id<'businesses'>
      jobId: Id<'jobs'>
      propertyId: Id<'properties'>
      jobType: string
      price: number
      scheduledAt: number
      durationMinutes: number
      assignedMembershipId: Id<'memberships'>
      workOrder: string | undefined
      alsoGoing: Array<Id<'memberships'>> | undefined
      repeat: Interval | null
    }) => {
      const { repeat: nextRepeat, ...patch } = args
      await convexUpdate(patch)
      // convertJobToRecurring re-reads the job's own fields from the database
      // rather than trusting these client-passed values, so it always anchors
      // on whatever was just saved above, not stale pre-edit values.
      if (!hasActiveRecurrence && nextRepeat) {
        try {
          await convexConvert({
            businessId: patch.businessId,
            jobId: patch.jobId,
            intervalCount: nextRepeat.count,
            intervalUnit: nextRepeat.unit,
          })
        } catch {
          // The patch above is committed. Say so.
          throw new Error(REPEAT_STEP_FAILED)
        }
      }
    },
    onSuccess: onDone,
  })
  // Not "Discard your changes?" while it saves: a save waiting for signal
  // still lands, so they would not be discarded. ✕ just closes the sheet.
  useSheetLock(changed && !save.isPending)
  const lineDown = useLineDown()
  const lineDownId = useId()

  return (
    <>
    <div className={`${SHEET_BODY_ABOVE_FOOTER} pt-3`}>
    {header}
    <form
      id={formId}
      className="mt-3 flex flex-col gap-3 pb-2"
      onSubmit={(e) => {
        e.preventDefault()
        if (intervalIncomplete) return
        if (jobTypes.length === 0) {
          setJobTypeMissing(true)
          jobTypeTrigger.current?.focus()
          return
        }
        const durationMinutes = times.lengthOn(date, timezone)
        if (durationMinutes === null) {
          times.refuse()
          return
        }
        const [hh, mm] = times.start.split(':').map(Number)
        const scheduledAt = zonedDateTimeToUtc(date, hh, mm, timezone)

        save.mutate({
          businessId,
          jobId: job._id,
          propertyId: propertyId as Id<'properties'>,
          jobType: joinJobTypes(jobTypes),
          price: Math.round(Number(price || '0') * 100),
          scheduledAt,
          durationMinutes,
          assignedMembershipId: assignee as Id<'memberships'>,
          // Sent only when changed ('' clears it). Every other edit then
          // leaves it out entirely, so rescheduling a job never depends on
          // the server knowing this field.
          workOrder:
            workOrder.trim() === openedWorkOrder
              ? undefined
              : workOrder.trim(),
              // The whole list, and only when it changed: this form's additions
              // and removals applied to the job as it is now, so someone another
              // person added while this was open is not taken off by it.
              alsoGoing: alsoGoingChanged
                ? (withEdits(
                    (job.alsoGoing ?? []).map((person) => person._id),
                    openedAlsoGoing,
                    alsoGoingNow,
                  ).filter((id) => id !== assignee) as Array<Id<'memberships'>>)
                : undefined,
          repeat: recurrence,
        })
      }}
    >
      <EditField label="Property">
        <Combobox
          value={propertyId}
          onChange={setPropertyId}
          options={propertyOptionList}
          placeholder="Search by name, address, phone or email"
          // Searched before the other sites have arrived, a miss is not
          // an answer yet.
          noMatchLabel={
            properties ? 'No properties match' : 'Loading properties…'
          }
          ariaLabel="Property"
        />
      </EditField>

      <EditField label="Work order">
        <input
          value={workOrder}
          onChange={(e) => setWorkOrder(e.target.value)}
          maxLength={MAX_WORK_ORDER_LENGTH}
          autoCapitalize="characters"
          autoCorrect="off"
          autoComplete="off"
          spellCheck={false}
          placeholder="None"
          className={`${FIELD} w-full`}
        />
      </EditField>

      <div className="flex flex-col gap-1.5">
        <EditField label="Job type">
          <JobTypePicker
            jobTypes={jobTypeList}
            value={jobTypes}
            onChange={(next) => {
              setJobTypes(next)
              if (next.length > 0) setJobTypeMissing(false)
            }}
            invalid={jobTypeMissing}
            errorId="edit-job-type-error"
            triggerRef={jobTypeTrigger}
          />
        </EditField>
        {/* Outside the <label>: inside it, this would become the field's name. */}
        {jobTypeMissing && (
          <p
            id="edit-job-type-error"
            role="alert"
            className="text-caption text-red-ink"
          >
            Choose at least one job type.
          </p>
        )}
      </div>

      {/* Only the people the server will accept are offered (`bookable`,
          which jobs.update enforces through the same `canDispatchTo`). With
          nobody to move it to but its own assignee — a subcontractor on their
          own job, the owner working inside one's account — it reads as plain
          text instead of a control they'd be rejected for using. */}
      <EditField label="Assigned to">
            {canReassign && leadOptions.length > 1 ? (
          <select
            value={assignee}
            onChange={(e) => setAssignee(e.target.value)}
            className={`${FIELD} w-full`}
          >
                {leadOptions.map((m) => (
              <option key={m._id} value={m._id}>
                {onLeaveLabel(personLabel(m), awayThatDay.has(m._id))}
              </option>
            ))}
          </select>
        ) : (
          <p className="flex h-12 w-full items-center rounded-xl bg-surface-3 px-3.5 text-[16px] text-ink">
            {(() => {
              const current = members?.find(
                (m) => m._id === job.assignedMembershipId,
              )
              return current ? personLabel(current) : 'Assigned technician'
            })()}
          </p>
        )}
            {/* Only once who is going is actually changing — the lead, or
            someone (this person, say) taken off: an existing job that is
            already someone else's is not news. */}
            {(assignee !== job.assignedMembershipId || alsoGoingChanged) && (
              <OffViewNote
                assignee={assignee}
                people={leadOptions}
                alsoGoing={alsoGoingNow}
              />
        )}
        <AwayNote
          people={[assignee, ...alsoGoingNow]}
          dayKey={date}
          timezone={timezone}
        />
      </EditField>

          {/* Everyone going beside the lead: a job two people work together.
          Offered only who this person may book, like "Assigned to" — and
          whoever is already on it, so they can be taken off. Nothing to offer
          (a subcontractor on their own job), no field. */}
          {alsoGoingOptions.length > 0 && (
            <EditField label="Also going">
              <Combobox
                multiple
                value={alsoGoingNow}
                // Up to the server's limit: a sixth tick is not taken, and the
                // sheet says why.
                max={MAX_ALSO_GOING}
                fullLabel={alsoGoingFullLabel(leadName, MAX_ALSO_GOING)}
                onChange={(next) => setAlsoGoing(next.slice(0, MAX_ALSO_GOING))}
                options={alsoGoingOptions}
                title="Also going"
                description={`Everyone working this job with ${leadName}, up to ${MAX_ALSO_GOING}. They see it on their schedule, and can do everything on it that ${leadName} can.`}
                placeholder="Search the team"
                emptyLabel="Nobody else"
                ariaLabel="Also going"
              />
            </EditField>
          )}

      {/* As New Job asks it: the date on its own row, then the start and
          end side by side. A date can't be saved empty. */}
      <EditField label="Date">
        <input
          type="date"
          required
          value={date}
          onChange={(e) => setDate(e.target.value)}
          className={`${FIELD} w-full`}
        />
      </EditField>

      <JobTimeFields
        times={times}
        dayKey={date}
        timezone={timezone}
        idPrefix="edit-job"
      />

      {/* No box for a figure they were never shown. An input seeded from a
          redacted price sends a placeholder back as if it were real, and the
          server drops it — but an empty Price field that silently does
          nothing is its own kind of lie. */}
      {!job.pricesHidden && (
        <EditField label="Price (AUD)">
          <input
            type="number"
            min="0"
            step="0.01"
            inputMode="decimal"
            value={price}
            onChange={(e) => setPrice(e.target.value)}
            className={`${FIELD} w-full`}
          />
        </EditField>
      )}

      <EditFieldGroup label="Repeat">
        {hasActiveRecurrence ? (
          <>
            <p className="flex h-12 w-full items-center rounded-xl bg-surface-3 px-3.5 text-[16px] text-ink">
              {job.recurrence
                ? describeInterval(job.recurrence.interval)
                : 'Repeating'}
            </p>
            <p className="mt-1.5 text-caption text-muted">
              To change how often this repeats, save or cancel this, use “Stop
              repeating” on the job, and set up a new series.
            </p>
          </>
        ) : (
          <>
            <Segmented
              kind="choice"
              label="Repeat"
              value={repeats ? 'repeats' : 'once'}
              onChange={(v: string) => setRepeats(v === 'repeats')}
              disabled={!hydrated}
              options={[
                { value: 'once', label: 'One-off' },
                { value: 'repeats', label: 'Recurring Job' },
              ]}
            />
            {repeats && (
              <div className="mt-2">
                <RecurrenceFields
                  value={interval}
                  onChange={setInterval}
                  idPrefix="edit-job-repeat"
                />
              </div>
            )}
          </>
        )}
      </EditFieldGroup>

    </form>
    </div>

    {/* Pinned below the fields, so Save is always in reach — with the
        keyboard up, a long form's end is a long way down — and a failed
        save says why just above it, where it is seen. */}
    <div className={`${SHEET_FOOTER} flex flex-col gap-2`}>
        {save.isError &&
          (save.error.message === REPEAT_STEP_FAILED ? (
            <FormAlert>
              Your changes were saved, but this job was not made recurring. Use
              “Make recurring” on the job to try again.
            </FormAlert>
          ) : (
            <FormAlert error={save.error} copy={EDIT_ERROR_COPY} />
          ))}
      {lineDown && (
        <p id={lineDownId} className="text-caption text-ink-2">
          {editSaveWaits('job')[lineDown]}
        </p>
      )}
      <div className="flex gap-2">
      <button
        type="button"
        // Not while it saves: the form would close and the save land
        // anyway, a cancel that did not cancel.
        disabled={save.isPending}
        onClick={onDone}
        className={`${SECONDARY_BUTTON_COMPACT} flex-1`}
      >
        Cancel
      </button>
      <button
        type="submit"
        form={formId}
        disabled={save.isPending || !hydrated || intervalIncomplete}
        aria-describedby={lineDown ? lineDownId : undefined}
        className={`${PRIMARY_BUTTON_COMPACT} flex-1`}
      >
        {save.isPending ? 'Saving…' : 'Save'}
      </button>
      </div>
    </div>
    </>
  )
}

function EditField({
  label,
  children,
}: {
  label: string
  children: React.ReactNode
}) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="section-label">{label}</span>
      {children}
    </label>
  )
}
/**
 * Like `EditField`, but for a composite control rather than a single input.
 *
 * A `<label>` names exactly ONE control. Wrapping a group of them — a
 * segmented toggle, a number box, a unit select and a line of help text —
 * makes every descendant inherit the group's entire text as its accessible
 * name: the "One-off" tab came out called "Repeat Repeat Every 3 weeks,
 * starting from this job's date", which is both wrong for a screen reader and
 * ambiguous for anything matching controls by name. A labelled group is what
 * this shape actually is.
 */
function EditFieldGroup({
  label,
  children,
}: {
  label: string
  children: React.ReactNode
}) {
  return (
    <div role="group" aria-label={label} className="flex flex-col gap-1.5">
      {/* Already announced by the group's own name. */}
      <span className="section-label" aria-hidden="true">
        {label}
      </span>
      {children}
    </div>
  )
}

function dayKeyInZone(ts: number, timezone: string) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(ts))
}

function WeatherRow({
  businessId,
  state,
  suburb,
  postcode,
  dayKey,
  todayKey,
}: {
  businessId: Id<'businesses'>
  state: string
  suburb: string
  postcode: string
  dayKey: string
  todayKey: string
}) {
  // Deliberately its own call rather than reading a map handed down from the
  // schedule: a job reached by deep link (the notes editor links by `jobId`
  // with no date) can sit on a different day from the one the schedule is
  // showing, and its property can be in a different state from the business.
  // The query is cached and keyed per day, so when the days do coincide this
  // costs nothing.
  const weather = useWeather(businessId, state, todayKey, [
    { dayKey, suburb, postcode },
  ])
  const cell = weather.cell(suburb, postcode, dayKey)

  // Absent outside the forecast window, which is most of a year — showing an
  // empty weather row for a job in March would read as "fine". A pending or
  // failed lookup is likewise silent here: unlike the schedule card, this
  // row has no fixed slot to hold open.
  if (cell.status !== 'ready') return null
  const day = cell.weather

  const wet = isWet(day)
  const windy = isWindy(day)

  return (
    <DetailRow
      label="Weather"
      value={
        <span className="inline-flex items-center gap-1.5">
          <WeatherGlyph weather={day} size={16} />
          <span>
            {day.suburb}
            {day.partial && ' · rest of today'}
            {day.maxTempC !== undefined && ` · ${Math.round(day.maxTempC)}°`}
            {day.minTempC !== undefined && ` / ${Math.round(day.minTempC)}°`}
            {day.rainMm !== undefined && ` · ${day.rainMm.toFixed(1)} mm`}
            {day.windKmh !== undefined && ` · ${Math.round(day.windKmh)} km/h`}
          </span>
        </span>
      }
      below={
        <>
          {/* What it means for this job, not just what the numbers are. */}
          {wet && (
            <p className="text-caption text-amber-ink">
              Rain forecast — an external treatment applied on this visit may
              wash off.
            </p>
          )}
          {!wet && windy && (
            <p className="text-caption text-amber-ink">
              Windy — expect spray drift on exposed applications.
            </p>
          )}
          <WeatherCredit className="mt-0.5" />
        </>
      }
    />
  )
}

/**
 * How often the job comes round, and when next: the series' next visit still
 * to come. Stopping it, or making a one-off repeat, starts here too — setting
 * up a standing arrangement is not editing the job's details, and it asks
 * its own question.
 */
/**
 * Whether the sheet offers Delete. Its own flag, not `canEdit`: "View and
 * edit" for other people's jobs changes them but never deletes one. An older
 * backend sends none, and `canEdit` then meant the same.
 */
function offersDelete(job: { canEdit: boolean; canDelete?: boolean }) {
  return job.canDelete ?? job.canEdit
}

function RepeatsRow({
  businessId,
  timezone,
  job,
  roster,
  disabled,
  onStop,
  onMake,
  onChangeType,
}: {
  businessId: Id<'businesses'>
  timezone: string
  job: {
    _id: Id<'jobs'>
    propertyId: Id<'properties'>
    scheduledAt: number
    status: string
    jobType: string
    recurrenceId?: Id<'recurrences'>
    canEdit: boolean
    /** May make it recurring: books its lead on every visit, so only
     * someone who may book them. Absent from an older backend. */
    canRepeat?: boolean
    recurrence: {
      interval: Interval
      active: boolean
      /** Who leads the Recurring Job. Absent from an older backend. */
      leadMembershipId?: Id<'memberships'>
      /** May stop the whole Recurring Job, not just change this visit.
       * Absent from an older backend, which offered it on `canEdit`. */
      canStop?: boolean
      /** What its visits are for now. Absent from an older backend. */
      jobType?: string
      /** The visit it started from, when that was for something else (a
       * termite barrier, before its warranty inspections). Absent from an
       * older backend. */
      startedWith?: {
        jobId: Id<'jobs'>
        jobType: string
        scheduledAt: number
      } | null
    } | null
  }
  /** Who leads it, by name, where the stop isn't theirs to make. */
  roster: ReadonlyArray<RosterPerson> | undefined
  disabled: boolean
  onStop: () => void
  onMake: () => void
  onChangeType: () => void
}) {
  // The same visits the History section reads, so one subscription.
  const { data: visits } = useQuery(
    convexQuery(api.properties.jobHistory, {
      businessId,
      propertyId: job.propertyId,
    }),
  )
  const [now] = useState(() => Date.now())
  // The signed-in person, in another member's account or not.
  const selfId = useAccess().membershipId
  const changeable = job.canEdit && !detailsLocked(job.status)

  if (!job.recurrence?.active) {
    return (
      <DetailRow
        label="Repeats"
        value="One-off"
        below={
          changeable &&
          (job.canRepeat ?? true) && (
            <button
              type="button"
              disabled={disabled}
              onClick={onMake}
              className="relative tap-target text-caption font-semibold text-blue disabled:opacity-50"
            >
              Make recurring
            </button>
          )
        }
      />
    )
  }

  const next = visits && nextVisit(job, visits, now)
  const startedWith = job.recurrence.startedWith
  const repeatType = job.recurrence.jobType
  // Changing what it books is the whole Recurring Job's, as stopping it is.
  const mayChangeSeries = job.recurrence.canStop ?? true
  return (
    <DetailRow
      label="Repeats"
      value={describeInterval(job.recurrence.interval)}
      sub={
        next &&
        `Next ${formatJobDate(dayKeyOf(next.scheduledAt, timezone), dayKeyOf(now, timezone))}`
      }
      below={
        <>
          {/* Cancelling one visit is not the same as ending a contract, so
              the distinction is spelled out rather than implied. */}
          {/* What it follows, so nobody has to remember that this client
              had a barrier put in a year ago. */}
          {startedWith && startedWith.jobId !== job._id && (
            <p className="mb-1.5 text-caption text-ink-2">
              Follows {startedWith.jobType},{' '}
              {formatJobDate(
                dayKeyOf(startedWith.scheduledAt, timezone),
                dayKeyOf(now, timezone),
              )}
            </p>
          )}
          {repeatType !== undefined && (
            <p className="mb-1.5 text-caption text-ink-2">
              Repeat visits are for {repeatType}
              {changeable && mayChangeSeries && (
                <>
                  {' · '}
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={onChangeType}
                    className="relative tap-target font-semibold text-blue disabled:opacity-50"
                  >
                    Change
                  </button>
                </>
              )}
            </p>
          )}
          <p className="text-caption text-ink-2">
            Future visits are booked automatically. Cancelling this one leaves
            the rest in place.
          </p>
          {changeable &&
            ((job.recurrence.canStop ?? true) ? (
              <button
                type="button"
                disabled={disabled}
                onClick={onStop}
                className="relative tap-target mt-2 text-caption font-semibold text-red disabled:opacity-50"
              >
                Stop repeating
              </button>
            ) : (
              // This visit is theirs to change, the Recurring Job isn't:
              // say whose it is rather than offer a stop the server refuses.
              // Once the roster says who, so the line never changes under
              // the reader.
              roster && (
                <p className="mt-2 text-caption text-ink-2">
                  {whoMayStop(job.recurrence.leadMembershipId, roster, selfId)}
                </p>
              )
            ))}
        </>
      }
    />
  )
}

type RosterPerson = { _id: Id<'memberships'>; name: string; role: Role }

/** Stopping a Recurring Job, refused — in words (`describeError`). */
const STOP_REPEATING_ERROR_COPY: ErrorCopy = {
  NO_ACCESS:
    'Could not stop it: it isn’t yours to stop. Ask whoever leads this Recurring Job, or the business owner.',
  NOT_RECURRING:
    'Could not stop it: this visit no longer repeats. Close it and look again.',
  NOT_FOUND:
    'Could not stop it: this Recurring Job has been deleted since you opened it. Close it and look again.',
  offline:
    'Could not stop it: this device is offline. Try again when you have signal.',
  default: 'Could not stop it repeating. Check your signal and try again.',
}

/** The assignee's name from the roster: a placeholder until it arrives, and
 * said plainly for someone since removed from the team. */
function TechnicianName({
  roster,
  membershipId,
}: {
  roster: ReadonlyArray<{ _id: Id<'memberships'>; name: string; role: Role }> | undefined
  membershipId: Id<'memberships'>
}) {
  if (roster === undefined) return <Bone className="h-3.5 w-24" />
  const person = roster.find((m) => m._id === membershipId)
  return <span>{person ? personLabel(person) : 'No longer on the team'}</span>
}

/**
 * What this visit produced: its report, a way to start one, and its photos,
 * in one card. Drawn by the shared `InlineReportsSection`, which the client
 * sheet uses too. The address's other reports are in its history now, each
 * under the visit it came from (`PropertyHistory`).
 */
function JobReports({
  businessId,
  businessSlug,
  visit,
  timezone,
  photos,
}: {
  businessId: Id<'businesses'>
  businessSlug: string
  /** The job, as the report picker shows it (`FixedVisit`). */
  visit: FixedVisit
  timezone: string
  photos: React.ReactNode
}) {
  const { propertyId, jobId } = visit
  const reportsQuery = useQuery(
    convexQuery(api.reports.listByProperty, { businessId, propertyId }),
  )

  // `undefined` while the query is out, so the section shows its loading
  // row rather than "no reports for this visit yet" about reports it has not
  // looked for.
  const forThisJob = reportsQuery.data?.filter((r) => r.jobId === jobId)

  // The boundary sits inside, not around this component, so the query above
  // is already out while the section's code loads.
  return (
    <Suspense fallback={<SectionLoading label={REPORT_AND_PHOTOS} />}>
      <InlineReportsSection
        businessSlug={businessSlug}
        timezone={timezone}
        label={REPORT_AND_PHOTOS}
        reports={forThisJob}
        failed={reportsQuery.isError}
        onRetry={() => void reportsQuery.refetch()}
        empty="Nothing yet for this visit."
        action={
          <StartReportButtons
            businessId={businessId}
            businessSlug={businessSlug}
            timezone={timezone}
            visit={visit}
            // Reports that could not be read still leave the visit's forms
            // a tap away; the section says what failed.
            reportCount={
              forThisJob?.length ?? (reportsQuery.isError ? 0 : undefined)
            }
          />
        }
        footer={photos}
      />
    </Suspense>
  )
}

const REPORT_AND_PHOTOS = 'Report & photos'

/**
 * A notes or reports section while its code is still on the way: the heading
 * and card each draws while its own query is out, so the sheet neither blanks
 * nor reads "nothing yet" before the section has looked.
 */
function SectionLoading({ label }: { label: string }) {
  return (
    <section className="mt-6">
      <h3 className="section-label mb-2">{label}</h3>
      <div className="overflow-hidden rounded-2xl border border-hairline bg-surface shadow-elevation">
        <RowPending label={`Loading ${label.toLowerCase()}`} />
      </div>
    </section>
  )
}

type JobPhoto = { _id: Id<'jobPhotos'>; caption?: string; order: number; url: string | null }

/** Quick site reference photos — deliberately simpler than a report's
 * gallery (no cover flag, no annotation): this is "here's what I found",
 * not evidence for a compliance document. The foot of the Report & photos
 * card; nothing at all for someone who can't add one when there are none. */
function JobPhotos({
  businessId,
  jobId,
  canEdit,
}: {
  businessId: Id<'businesses'>
  jobId: Id<'jobs'>
  canEdit: boolean
}) {
  const input = useRef<HTMLInputElement>(null)
  const addButton = useRef<HTMLButtonElement>(null)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const [confirmRemove, setConfirmRemove] = useState<JobPhoto | null>(null)
  const hydrated = useHydrated()

  const { data } = useQuery(convexQuery(api.jobs.photos, { businessId, jobId }))
  const photos = (data ?? []) as Array<JobPhoto>

  const getUploadUrl = useConvexMutation(api.jobs.generateUploadUrl)
  const convexAdd = useConvexMutation(api.jobs.addPhoto)
  const add = useMutation({
    mutationFn: (args: {
      businessId: Id<'businesses'>
      jobId: Id<'jobs'>
      storageId: Id<'_storage'>
    }) => convexAdd(args),
  })
  const convexRemove = useConvexMutation(api.jobs.removePhoto)
  const remove = useMutation({
    mutationFn: (args: {
      businessId: Id<'businesses'>
      jobId: Id<'jobs'>
      photoId: Id<'jobPhotos'>
    }) => convexRemove(args),
  })

  async function onPick(files: Array<File>) {
    setBusy(true)
    setFailed(false)
    try {
      for (const file of files) {
        const image = await prepareUpload(file)
        const uploadUrl = await getUploadUrl({ businessId })
        const res = await fetch(uploadUrl, {
          method: 'POST',
          headers: { 'Content-Type': image.blob.type },
          body: image.blob,
        })
        if (!res.ok) throw new Error('upload failed')
        const { storageId } = (await res.json()) as { storageId: string }
        await add.mutateAsync({ businessId, jobId, storageId: storageId as Id<'_storage'> })
      }
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }

  if (!canEdit && photos.length === 0) return null

  return (
    <div className="border-t border-hairline p-2.5">
      {photos.length > 0 && (
        <div className="mb-3 grid grid-cols-3 gap-2">
          {photos.map((photo, index) => (
            <div key={photo._id} className="relative">
              <img
                src={photo.url ?? undefined}
                alt=""
                className="aspect-square w-full rounded-lg object-cover"
              />
              {canEdit && (
                <button
                  type="button"
                  aria-label={`Remove photo ${index + 1} of ${photos.length}`}
                  disabled={!hydrated || remove.isPending}
                  onClick={() => {
                    remove.reset()
                    setConfirmRemove(photo)
                  }}
                  className="tap-target absolute right-1 top-1 flex size-6 items-center justify-center rounded-full bg-black/50 text-white transition active:scale-[.95]"
                >
                  <Trash2 size={12} strokeWidth={2.4} />
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      {canEdit && (
        <>
          <button
            ref={addButton}
            type="button"
            disabled={busy}
            onClick={() => input.current?.click()}
            className={`${SECONDARY_BUTTON_COMPACT} flex w-full items-center justify-center gap-2`}
          >
            <Camera size={16} strokeWidth={2} />
            {busy ? 'Uploading…' : 'Add photos'}
          </button>
          <input
            ref={input}
            type="file"
            accept="image/*"
            multiple
            className="hidden"
            onChange={(e) => {
              const files = e.target.files ? Array.from(e.target.files) : []
              e.target.value = ''
              if (files.length > 0) void onPick(files)
            }}
          />
          {failed && (
            <p role="alert" className="mt-2 text-caption text-amber-ink">
              Upload failed. Check your signal and try again.
            </p>
          )}
          <ConfirmDialog
            open={confirmRemove !== null}
            onOpenChange={(open) => !open && setConfirmRemove(null)}
            title="Remove this photo?"
            body="It comes off this job for everyone who can see it, and can’t be brought back."
            confirm="Remove"
            cancel="Keep it"
            closeOnConfirm={false}
            pending={remove.isPending}
            pendingLabel="Removing…"
            error={
              remove.isError
                ? 'Could not remove the photo. Check your signal and try again.'
                : null
            }
            // The photo's own button goes with it; Add photos is the next
            // thing in the section.
            returnFocus={(confirmed) => (confirmed ? addButton.current : null)}
            onConfirm={() => {
              if (!confirmRemove) return
              remove.mutate(
                { businessId, jobId, photoId: confirmRemove._id },
                { onSuccess: () => setConfirmRemove(null) },
              )
            }}
          />
        </>
      )}
    </div>
  )
}

function Section({
  label,
  children,
  flush = false,
}: {
  label: string
  children: React.ReactNode
  /** Rows that run to the card's edges, each padding itself. */
  flush?: boolean
}) {
  return (
    <section className="mt-6">
      <h3 className="section-label mb-2">{label}</h3>
      <div
        className={`overflow-hidden rounded-2xl border border-hairline bg-surface shadow-elevation ${flush ? '' : 'p-3.5'}`}
      >
        {children}
      </div>
    </section>
  )
}

/** Deleting a job or its series, refused — in words. */
/** A failed edit, in words (`describeError`). */
const EDIT_ERROR_COPY: ErrorCopy = {
  TOO_MANY_PEOPLE: `Could not save: a job can have up to ${MAX_ALSO_GOING} people also going. Take someone off and try again.`,
  INVALID_ASSIGNEE:
    'Could not save: someone on this job is no longer on the team. Take them off and try again.',
  NO_ACCESS:
    'Could not save: your access does not cover someone you added. Ask the business owner.',
  default: 'Could not save these changes. Check your signal and try again.',
}

/**
 * `now`, with the additions and removals this form made (`opened` → `mine`)
 * applied to it — so a change someone else saved meanwhile survives.
 */
function withEdits(
  now: ReadonlyArray<string>,
  opened: ReadonlyArray<string>,
  mine: ReadonlyArray<string>,
): Array<string> {
  const added = mine.filter((id) => !opened.includes(id))
  const removed = opened.filter((id) => !mine.includes(id))
  return [...new Set([...now, ...added])].filter((id) => !removed.includes(id))
}

const DELETE_COPY: ErrorCopy = {
  offline:
    'Could not delete: this device is offline. Try again when you have signal.',
  NOT_FOUND:
    'Could not delete: it has changed since you opened this. Close it and look again.',
  NO_ACCESS:
    'Could not delete: your access does not cover this. Ask the business owner.',
  TOO_MUCH_TO_DELETE:
    'Could not delete: there are too many visits to move to the Recycle bin at once. Ask the business owner.',
  default: 'Could not delete. Check your signal and try again.',
}
