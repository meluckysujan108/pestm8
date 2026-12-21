import { LeaveBoard } from '#/components/schedule/LeaveBoard'
import { LeaveDaysProvider } from '#/lib/leaveDays'
import { LeaveSettings } from '#/components/settings/LeaveSettings'
import { Profiler, useEffect, useId, useRef, useState } from 'react'
import type { ComponentType, ReactNode } from 'react'
import { ErrorComponent, useRouteContext } from '@tanstack/react-router'
import { ErrorScreen as AppErrorScreen } from '#/components/shell/ErrorScreen'
import {
  PageReachNotice,
  ReachNotice,
} from '#/components/shell/ConnectionNotice'
import { KeptCopyNote } from '#/components/shell/KeptCopyNote'
import { NotKeptDay } from '#/components/schedule/NotKeptDay'
import { KeptJobView, NotKeptJob } from '#/components/schedule/KeptJobView'
import { JobPaymentSection } from '#/components/schedule/JobPayment'
import { paymentSaveKey } from '#/lib/payments'
import type { PaymentAsk, PaymentsTab } from '#/lib/payments'
import { PaymentsView } from '#/components/payments/PaymentsView'
import { FiguresScopeNote } from '#/components/shell/FiguresScopeNote'
import { ViewMenu } from '#/components/shell/ViewMenu'
import {
  KeptClientView,
  NotKeptClient,
} from '#/components/clients/KeptClientView'
import {
  clientRows,
  normaliseDirectory,
  sitesWithClients,
} from '#/lib/directory'
import type { Directory } from '#/lib/directory'
import { propertyOptions } from '#/lib/propertyOptions'
import { Combobox } from '#/components/primitives/Combobox'
import { useMatchIndex } from '#/lib/useMatchIndex'
import { MATCH_BIZ, MATCH_CAPPED_BIZ, TEN_K_BIZ } from './matchFixtures'
import {
  MERGE_BIZ,
  MERGE_LOADING_BIZ,
  MERGE_NEW_JANE,
  MERGE_NEW_RITA,
} from './mergeFixtures'
import {
  SITE_BIZ,
  SITE_OTHER_BIZ,
  SITE_STREET_BIZ,
  SITE_UNCHECKED_BIZ,
} from './siteWorkFixtures'
import { SHEET_MATCH_BIZ, SHEET_SITE_BIZ } from './sheetCheckFixtures'
import { NewPropertySheet } from '#/components/clients/NewPropertySheet'
import { clientCountLabel, directoryCount } from '#/lib/offline/keptClients'
import { ScheduleNotKept } from '#/components/schedule/ScheduleNotKept'
import { RecurringDueNote } from '#/components/schedule/RecurringDueNote'
import { WeekStrip } from '#/components/schedule/WeekStrip'
import { WeekDay, WeekSummary, WeekView } from '#/components/schedule/WeekView'
import { SidebarProvider } from '#/components/ui/sidebar'
import {
  formatDayLabel,
  formatJobDate,
  formatMonthLabel,
  formatWeekRange,
  startOfWeekKey,
} from '#/lib/format'
import { SCHEDULE_VIEW_OPTIONS } from '#/lib/scheduleViews'
import type { KeptNote } from '#/lib/offline/useKept'
import type { ScheduleView } from '#/lib/scheduleViews'
import { publishReachNotice } from '#/lib/reach'
import type { ReachNoticeModel } from '#/lib/reach'
import { MobileDock } from '#/components/shell/MobileDock'
import { SetupGuideCard } from '#/components/onboarding/SetupGuide'
import { ReportPreview } from '#/components/onboarding/ReportPreview'
import { ConfirmDialog } from '#/components/settings/ConfirmDialog'
import { EmailInput } from '#/components/forms/EmailInput'
import { JobCard } from '#/components/schedule/JobCard'
import { ToggleControl } from '#/components/reports/fields/controls'
import type { WeatherCell } from '#/lib/weather'
import { RecurringServices } from '#/components/schedule/RecurringServices'
import {
  RecurringFilterButton,
  RecurringSummary,
  RecurringView,
} from '#/components/schedule/RecurringView'
import { useBusinessDay } from '#/lib/useBusinessDay'
import { JobDetailSheet } from '#/components/schedule/JobDetailSheet'
import { MakeRecurringSheet } from '#/components/schedule/MakeRecurringSheet'
import { RepeatJobTypeSheet } from '#/components/schedule/RepeatJobTypeSheet'
import { JobActivitySection } from '#/components/schedule/JobActivity'
import { ActivityFeed } from '#/components/settings/ActivityFeed'
import type { ActivityFilters, ActivitySort } from '#/lib/activityView'
import {
  NewJobNotOnPhone,
  NewJobSheet,
} from '#/components/schedule/NewJobSheet'
import { OutboxGroup } from '#/components/schedule/OutboxGroup'
import { OutboxItemView } from '#/components/schedule/OutboxItemSheet'
import {
  DISCARD_ITEM,
  discardCascade,
  outboxFooter,
} from '#/lib/outbox/outboxInset'
import type { InsetFacts } from '#/lib/outbox/outboxInset'
import { DayAgendaPanel } from '#/components/schedule/DayAgendaPanel'
import { keeper } from '#/lib/offline/keeper'
import { outbox } from '#/lib/outbox/outbox'
import { keepOutboxItem, peekOutbox } from '#/lib/outbox/outboxStore'
import type { OutboxItem } from '#/lib/outbox/outboxItem'
import type { OutboxDay } from '#/lib/outbox/useOutbox'
import { useBookedOnSheet } from '#/lib/outbox/useOutbox'
import { BookedOnPanel } from '#/components/schedule/BookedOn'
import { countsOf, outboxHeading } from '#/lib/outbox/outboxRules'
import { useOnPhoneLine } from '#/lib/outbox/useOnPhone'
import {
  UNREADABLE_QUESTION,
  signOutFailedWords,
  signOutQuestion,
  switchQuestion,
} from '#/lib/outbox/leaveAsk'
import type { LeaveQuestion } from '#/lib/outbox/leaveAsk'
import { NoBusiness } from '#/components/onboarding/NoBusiness'
import { OutboxOnPhoneLine } from '#/components/auth/OutboxOnPhoneLine'
import { FIELD } from '#/components/forms/FormField'
import { dayKeyOf } from '../../convex/lib/dates'
import {
  AFTER_WAITING,
  DOUBLE_BOOKED,
  DOUBLE_BOOKED_MORE_AT,
  DOUBLE_BOOKED_SEVERAL,
  FOR_SUBI,
  FOR_SUBI_ROKEBY,
  HARNESS_TOKEN,
  MADE,
  MATCHED_NEEDS_LOOK,
  MATCHED_NEW_SITE,
  MATCHED_SEVERAL,
  AFTER_MOVED_PARENT,
  BOOKED_ON_DEPENDANT,
  BOOKED_ON_HARRIET,
  BOOKED_ON_NEW_SITE,
  BOOKED_ON_SERIES,
  BOOK_AS_NEW_BIZ,
  BOOK_AS_NEW_CHAIN,
  BOOK_AS_NEW_DONE,
  BOOK_AS_NEW_FAILS,
  BOOK_AS_NEW_KEPT,
  BOOK_AS_NEW_REFUSED,
  BOOK_AS_NEW_SERIES_CHAIN,
  BOOK_AS_NEW_WAITING,
  FLAG_BIZ,
  MOVED_PARENT_HELD,
  REPEATS,
  SENDING,
  SENT,
  TO_SEND,
  WAITING,
  laterAt,
  outboxDayOf,
  outboxListOf,
} from './outboxFixtures'
import { OutboxVisits } from '#/components/clients/OutboxVisits'
import { BusinessSwitcher } from '#/components/shell/BusinessSwitcher'
import { JobTimeFields, useJobTimes } from '#/components/schedule/JobTimeFields'
import { ClientSheet } from '#/components/clients/ClientSheet'
import { RecycleBinList } from '#/components/settings/RecycleBin'
import { JobTypesSection } from '#/components/settings/JobTypesSection'
import { TemplateServices } from '#/components/reports/TemplateServices'
import { PaymentMethodsSection } from '#/components/settings/PaymentMethodsSection'
import { ReviewAsksSection } from '#/components/settings/ReviewAsksSection'
import { ReviewPageSection } from '#/components/settings/ReviewPageSection'
import { ReviewSettingsSection } from '#/components/settings/ReviewSettingsSection'
import { ReportSettingsForm } from '#/components/settings/ReportSettingsForm'
import { BusinessSection } from '#/components/settings/BusinessSection'
import { LicenceFields } from '#/components/settings/LicenceFields'
import { StagedLicenceFiles } from '#/components/settings/StagedLicenceFiles'
import type { StagedFiles } from '#/components/settings/StagedLicenceFiles'
import type { LicenceDraft } from '#/components/settings/LicenceFields'
import { ReportSigning } from '#/components/reports/fields/ReportSigning'
import { AnnotationEditor } from '#/components/reports/fields/AnnotationEditor'
import { SignatureRow } from '#/components/reports/fields/SignatureRow'
import { MySignature } from '#/components/settings/MySignature'
import { keepSignature } from '#/lib/signature/kept'
import { seedRootState } from '#/lib/rootState'
import { FinaliseSheet } from '#/components/reports/FinaliseSheet'
import { TemplateSettingsSheet } from '#/components/reports/TemplateSettingsSheet'
import { SendSheet } from '#/components/reports/SendSheet'
import { FinishedReport } from '#/components/reports/FinishedReport'
import { ReportEmails } from '#/components/reports/ReportEmails'
import type {
  FinishedHeader,
  FinishedView,
} from '#/components/reports/FinishedReport'
import { ReportsLibrary } from '#/components/reports/ReportsLibrary'
import { NewReportSheet } from '#/components/reports/NewReport'
import {
  InlineReportsSection,
  StartReportButtons,
} from '#/components/reports/InlineReports'
import { JobListFilterButton } from '#/components/schedule/JobListFilterButton'
import type { JobListFilterChange } from '#/components/schedule/JobListFilterButton'
import type {
  ReportFilters,
  Segment,
} from '#/components/reports/ReportsLibrary'
import { fieldsOf, getTemplate } from '#/lib/reportTemplates'
import {
  treatmentTableOf,
  usualRowsForTable,
} from '#/lib/reportTemplates/usualTreatment'
import { FieldRenderer } from '#/components/reports/fields/FieldRenderer'
import { JOB_TYPES_MANAGE } from './jobTypeFixtures'
import { resolveReportTemplate } from '#/lib/reportTemplates/resolve'
import { SHEET_BODY, Sheet, SheetShell } from '#/components/primitives/Sheet'
import { Segmented } from '#/components/primitives/Segmented'
import { SearchBox } from '#/components/primitives/SearchBox'
import { LoadMore } from '#/components/primitives/LoadMore'
import { CardCells, ListPending } from '#/components/shell/Pending'
import { useRevealMore } from '#/lib/useRevealMore'
import {
  EmptyState,
  EmptyStateButton,
  NoMatches,
} from '#/components/primitives/EmptyState'
import { StatusPill } from '#/components/primitives/StatusPill'
import {
  ScheduleFilterButton,
  WeekFilterButton,
} from '#/components/schedule/ScheduleFilterButton'
import type { JobRow } from '#/components/schedule/JobCard'
import { DaySummary, SummaryLine } from '#/components/schedule/DaySummary'
import { ClientFilterButton } from '#/components/clients/ClientFilterButton'
import type { ClientSort } from '#/components/clients/ClientFilterButton'
import { clientFacets } from '../../convex/lib/clientFacets'
import {
  useQuery,
  useQueryClient,
  useSuspenseQuery,
} from '@tanstack/react-query'
import { api } from '../../convex/_generated/api'
import { ClientCard } from '#/components/clients/ClientCard'
import {
  filterClientRows,
  searchClientRows,
  useClientFilters,
} from '#/lib/clientFilters'
import type { ClientFilterSearch } from '#/lib/clientFilters'
import { usePagedList } from '#/lib/usePagedList'
import { CLIENTS_PAGE, clientsFirstPage, rq } from '#/lib/routeQueries'
import { FormAlert } from '#/components/forms/FormAlert'
import { SwitchBanner } from '#/components/shell/SwitchBanner'
import { AccessProvider, useAccess } from '#/lib/access'
import type { Id } from '../../convex/_generated/dataModel'
import {
  BackLink,
  DANGER_ROW_CLASS,
  DangerGroup,
  FieldRow,
  SaveBar,
  SettingsBody,
  SettingsGroup,
  SettingsLinkRow,
  SettingsRow,
  RowBadge,
} from '#/components/settings/ui'
import {
  KeyRound,
  Palette,
  Plug,
  Repeat,
  ShieldCheck,
  User,
  Users,
} from 'lucide-react'
import {
  isOnJob,
  recurringSortOf,
  useScheduleFilters,
} from '#/lib/scheduleFilters'
import { goingAlongCount } from '#/lib/jobPeople'
import type { ListOf } from '#/lib/jobPeople'
import type { RecurringSort, ScheduleFilterSearch } from '#/lib/scheduleFilters'
import { InstallSteps } from '#/components/install/InstallSteps'
import { InstallSettings } from '#/components/install/InstallSettings'
import { InstallCardView } from '#/components/install/InstallCard'
import { InstallSheet } from '#/components/install/InstallSheet'
import { InstallLink } from '#/components/install/InstallLink'
import { PRIMARY_BUTTON } from '#/components/primitives/buttons'
import { XeroSection } from '#/components/xero/XeroPage'
import type { XeroSearch } from '#/components/xero/XeroPage'
import { MatchSection } from '#/components/xero/MatchReview'
import type { MatchFilter } from '#/components/xero/xeroCopy'
import { MemberXero } from '#/components/xero/MemberXero'
import { XeroLineRows } from '#/components/xero/ClientXeroLines'
import { XeroBadge, xeroRowValue } from '#/components/xero/XeroBadge'
import { DetailRow, DetailRows } from '#/components/primitives/DetailRow'
import { UndoDialog, useUndoImport } from '#/components/clients/import/undo'
import { MemberSettings } from '#/components/settings/MemberAccessRow'
import type { Member } from '#/components/settings/MemberAccessRow'
import type { InstallMethod } from '#/lib/installMethod'
import type { InstallProgress } from '#/lib/installPrompt'
import {
  BIZ,
  FLAGGED_JOB_NOTES,
  JOBS,
  MEMBERS,
  NOT_LEAD,
  PAYMENT_JOBS,
  SAMPLE_LOGO,
  TZ,
  addDays,
  finishedReport,
  notePreviewOf,
  perthTodayKey,
  reportPickerVisit,
  resolveFixture,
  scheduleWeek,
  state,
} from './fixtures'
import { EVERY_XERO_LINE, TWO_XERO_LINES, XERO_BIZ } from './xeroFixtures'
import { PHONE_BIZ } from './phoneContactsFixtures'
import { PhoneContactsSection } from '#/components/phoneContacts/PhoneContactsPage'
import { ANALYTICS_SPECIMENS } from './analyticsSpecimens'
import {
  BUSY_CLIENT_ID,
  BUSY_JOB_ID,
  BUSY_PROJECTED,
  BUSY_SERIES,
  busyServices,
} from './busyFixtures'

const bizId = BIZ as never

function Phone({ children }: { children: ReactNode }) {
  return (
    <div className="mx-auto min-h-screen w-full max-w-[460px] bg-canvas">
      {children}
    </div>
  )
}

function Header({ kicker, title }: { kicker?: string; title: string }) {
  // PageHeader needs the sidebar provider; this is its markup, for context only.
  return (
    <header className="chrome-blur sticky top-0 z-30 flex items-end justify-between gap-3 border-b border-hairline px-4 pb-3 pt-3">
      <div className="min-w-0 flex-1">
        {kicker && <p className="section-label mb-0.5 truncate">{kicker}</p>}
        <h1 className="truncate text-page-title text-ink">{title}</h1>
      </div>
    </header>
  )
}

function Dock() {
  return (
    <Phone>
      <Header kicker="Swan River Pest Co" title="Job" />
      <div className="p-4 text-body text-muted">
        On the Job page (behind More). Which tab is lit?
      </div>
      <MobileDock businessSlug="demo" unreadNotes={2} overdueJobs={3} />
    </Phone>
  )
}

function JobCards() {
  return (
    <Phone>
      <Header kicker="Friday 26 September" title="Schedule" />
      <div className="flex flex-col gap-3 p-4">
        {JOBS.map((job) => (
          <JobCard
            key={job._id}
            job={job as never}
            timezone={TZ}
            onOpen={() => {}}
            hideTechnician
            // The last card has the hop from the job before it as well as a
            // Contact line, so the two are seen stacked beside the price.
            travel={job._id === 'j5' ? '≈ 4 km → Leederville' : undefined}
          />
        ))}
      </div>
    </Phone>
  )
}

/**
 * One card in each state of its forecast: on its way, then the forecasts it
 * can land as. The placeholder must be the height of every one of them, or
 * the day's cards jump as the forecast arrives (`data-weather` names each,
 * for measuring).
 */
const CARD_WEATHER: Array<[string, WeatherCell]> = [
  ['pending', { status: 'pending' }],
  [
    'ready',
    {
      status: 'ready',
      weather: {
        suburb: 'Subiaco',
        code: 2,
        maxTempC: 24.4,
        minTempC: 13.1,
        rainMm: 0.4,
        windKmh: 18,
      },
    },
  ],
  [
    'ready-long',
    {
      status: 'ready',
      weather: {
        suburb: 'Subiaco',
        code: 85,
        maxTempC: -3.6,
        minTempC: -12.2,
        rainMm: 112.5,
        windKmh: 104,
        partial: true,
      },
    },
  ],
  [
    'ready-sparse',
    { status: 'ready', weather: { suburb: 'Subiaco', maxTempC: 9 } },
  ],
]

function JobCardWeather() {
  return (
    <Phone>
      <Header kicker="Friday 26 September" title="Schedule" />
      <div className="flex flex-col gap-3 p-4">
        {CARD_WEATHER.map(([name, cell]) => (
          <div key={name} data-weather={name}>
            <h2 className="section-label mb-2">{name}</h2>
            <JobCard
              job={JOBS[1] as never}
              weather={cell}
              timezone={TZ}
              onOpen={() => {}}
              hideTechnician
            />
          </div>
        ))}
      </div>
    </Phone>
  )
}

function jobDetail(jobId: string) {
  return function JobDetail() {
    return (
      <Phone>
        {/* The edit form asks who may be booked, which reads access. */}
        <AccessProvider businessId={bizId}>
          <Header title="Schedule" />
          <JobDetailSheet
            businessId={bizId}
            businessSlug="demo"
            timezone={TZ}
            jobId={jobId}
            canReassign
            canDelete
            onClose={() => {}}
          />
        </AccessProvider>
      </Phone>
    )
  }
}

/** A job with no note and one service. */
const JobDetail = jobDetail('j2')

/**
 * A job's Activity alone, as the foot of its sheet draws it
 * (`activityFixtures`): the owner's busy job, the same job as Kevin reads it
 * with no figures, one changed more often than it reads, and a job booked
 * before its history began.
 */
function activity(jobId: string) {
  return function ActivitySpecimen() {
    return (
      <Phone>
        <div className="px-4 pb-6">
          <JobActivitySection
            businessId={bizId}
            jobId={jobId as Id<'jobs'>}
            timezone={TZ}
          />
        </div>
      </Phone>
    )
  }
}

/**
 * The owner's Settings → Activity (`activityFixtures`, by business): a busy
 * business with more to load, the same narrowed to Kevin's changes, a short
 * history read to its end, nothing yet, the reader's own changes with
 * nothing in them, a failed read, and the first page on its way. With
 * Filter and sort: Kevin's price and payment changes in the last 7 days, the
 * busy one oldest first (where its history began, at the top), and today's
 * deletes and restores by Kevin, of which there are none.
 */
function activityFeed(
  businessId: string,
  initial: Omit<ActivityFilters, 'sort'> & { sort?: ActivitySort } = {},
) {
  return function ActivityFeedSpecimen() {
    const [filters, setFilters] = useState<ActivityFilters>({
      sort: 'newest',
      ...initial,
    })
    return (
      <Phone>
        <Header kicker="Settings" title="Activity" />
        <SettingsBody>
          <ActivityFeed
            businessId={businessId as Id<'businesses'>}
            businessSlug="demo"
            timezone={TZ}
            viewerId="m_owner"
            today={perthTodayKey()}
            filters={filters}
            onFilters={setFilters}
          />
        </SettingsBody>
      </Phone>
    )
  }
}

/**
 * The Payment section alone, as the sheet draws it, one job per state
 * (`paymentFixtures`). `press` taps through to a state that takes a tap, once
 * the section has drawn.
 */
function payment(
  jobId: string,
  opts: {
    status?: string
    ask?: PaymentAsk
    press?: ReadonlyArray<string>
    kind?: 'person' | 'business'
    canDeposit?: boolean
  } = {},
) {
  return function PaymentSpecimen() {
    const heading = useRef<HTMLHeadingElement>(null)
    const frame = useRef<HTMLDivElement>(null)
    useEffect(() => {
      let at = 0
      let tries = 0
      // StrictMode runs this twice, and a tile pressed twice is off again.
      let stopped = false
      const step = () => {
        const name = opts.press?.[at]
        if (stopped || name === undefined || tries > 80) return
        tries += 1
        const button = [
          ...(frame.current?.querySelectorAll('button') ?? []),
        ].find((b) => b.textContent.startsWith(name))
        if (button) {
          button.click()
          at += 1
        }
        window.setTimeout(step, 60)
      }
      const first = window.setTimeout(step, 0)
      return () => {
        stopped = true
        window.clearTimeout(first)
      }
    }, [])
    return (
      <Phone>
        <div ref={frame} className="px-4 pb-6">
          <JobPaymentSection
            businessId={bizId}
            timezone={TZ}
            job={{
              _id: jobId as never,
              status: opts.status ?? 'booked',
              canEdit: true,
              property: {
                client: { name: 'Jan Morris', kind: opts.kind ?? 'person' },
              },
            }}
            ask={opts.ask ?? 'open'}
            roster={MEMBERS as never}
            asked={0}
            headingRef={heading}
            canDeposit={opts.canDeposit}
          />
        </div>
      </Phone>
    )
  }
}

/**
 * The Payments page under its header, on one tab, for one sample business
 * (`paymentFixtures`): `biz_pay` two people's money, `biz_pay_empty` nothing
 * waiting, `biz_pay_hidden` someone who cannot see prices. `press` taps a
 * button by its words once the page has drawn.
 */
function paymentsPage(
  tab: PaymentsTab,
  opts: { biz?: string; press?: string; view?: 'mine' } = {},
) {
  return function PaymentsSpecimen() {
    state.view = opts.view ?? 'everyone'
    const [shown, setShown] = useState<{
      tab: PaymentsTab
      month: string | undefined
    }>({ tab, month: undefined })
    const frame = useRef<HTMLDivElement>(null)
    useEffect(() => {
      let tries = 0
      let stopped = false
      const step = () => {
        if (stopped || opts.press === undefined || tries > 80) return
        tries += 1
        const button = [
          ...(frame.current?.querySelectorAll('button:not([disabled])') ?? []),
        ].find((b) => b.textContent === opts.press)
        if (button instanceof HTMLButtonElement) button.click()
        else window.setTimeout(step, 60)
      }
      const first = window.setTimeout(step, 0)
      return () => {
        stopped = true
        window.clearTimeout(first)
      }
    }, [])
    return (
      <Phone>
        <AccessProvider businessId={bizId}>
          <div ref={frame}>
            <Header kicker="Pest M8 Pest Control" title="Payments" />
            <PaymentsView
              business={{ _id: (opts.biz ?? 'biz_pay') as never, timezone: TZ }}
              tab={shown.tab}
              month={shown.month}
              onTab={(next) => setShown((was) => ({ ...was, tab: next }))}
              onMonth={(next) => setShown((was) => ({ ...was, month: next }))}
              onOpenJob={() => {}}
            />
          </div>
        </AccessProvider>
      </Phone>
    )
  }
}

const PaymentsOwing = paymentsPage('owing')
const PaymentsToBill = paymentsPage('toBill')
const PaymentsPaid = paymentsPage('paid')
const PaymentsEmpty = paymentsPage('owing', { biz: 'biz_pay_empty' })
const PaymentsPaidEmpty = paymentsPage('paid', { biz: 'biz_pay_empty' })
const PaymentsHidden = paymentsPage('toBill', { biz: 'biz_pay_hidden' })
const PaymentsPaidHidden = paymentsPage('paid', { biz: 'biz_pay_hidden' })
const PaymentsCountsFrom = paymentsPage('owing', { press: 'Count them' })
const PaymentsHanded = paymentsPage('owing', { press: 'Mark handed over' })
/** The owner in My jobs, where every device opens: his own figures, said so. */
const PaymentsMine = paymentsPage('owing', {
  biz: 'biz_pay_mine',
  view: 'mine',
})

/**
 * The view menu beside the +, in My jobs, where every device opens: the
 * owner's, with an account to work in; and Kevin's, a subcontractor allowed
 * to see all jobs, with Overview and My jobs alone. The shot opens it.
 */
function viewMenu(technician: boolean) {
  return function ViewMenuSpecimen() {
    state.technician = technician
    state.view = 'mine'
    return (
      <Phone>
        <AccessProvider businessId={bizId}>
          <header className="chrome-blur sticky top-0 z-30 flex items-end justify-between gap-3 border-b border-hairline px-4 pb-3 pt-3">
            <div className="min-w-0 flex-1">
              <p className="section-label mb-0.5 truncate">
                Pest M8 Pest Control
              </p>
              <h1 className="truncate text-page-title text-ink">My jobs</h1>
            </div>
            <ViewMenu businessId={bizId} businessSlug="pest-m8" />
          </header>
        </AccessProvider>
      </Phone>
    )
  }
}
const ViewMenuOwner = viewMenu(false)
const ViewMenuKevin = viewMenu(true)

/**
 * The owner's view menu with no signal, Overview tapped: refused before
 * anything is asked, and said under the list with the menu still open
 * (`NeedsSignal`, lib/useSetView.ts).
 */
function ViewMenuNoSignal() {
  return (
    <NoSignal>
      <ViewMenuOwner />
    </NoSignal>
  )
}

/** Analytics' note in My jobs with no signal, Switch to Overview tapped. */
function FiguresScopeNoSignal() {
  state.technician = false
  state.view = 'mine'
  return (
    <NoSignal>
      <Phone>
        <AccessProvider businessId={bizId}>
          <div className="p-4">
            <FiguresScopeNote businessId={bizId} scope="assignee" />
          </div>
        </AccessProvider>
      </Phone>
    </NoSignal>
  )
}

const PaymentAskSpecimen = payment('pay_ask')
const PaymentCard = payment('pay_ask', { press: ['Card'] })
const PaymentInvoice = payment('pay_ask', { press: ['Invoice'] })
const PaymentOther = payment('pay_ask', { press: ['Other', 'Cheque'] })
const PaymentNoCharge = payment('pay_ask', { press: ['Other', 'No charge'] })
const PaymentBusiness = payment('pay_ask', { kind: 'business' })
const PaymentRecorded = payment('pay_recorded', { status: 'paid', ask: 'none' })
const PaymentNoChargeDone = payment('pay_nocharge', {
  status: 'paid',
  ask: 'none',
})
const PaymentInvoiced = payment('pay_invoiced', {
  status: 'invoiced',
  ask: 'onTap',
})
const PaymentInvoicedOpen = payment('pay_invoiced', {
  status: 'invoiced',
  ask: 'onTap',
  press: ['Record a payment', 'Transfer'],
})
const PaymentPart = payment('pay_part', { status: 'invoiced', ask: 'onTap' })
const PaymentPartOpen = payment('pay_part', {
  status: 'invoiced',
  ask: 'onTap',
  press: ['Record a payment', 'Card'],
})
const PaymentHandOver = payment('pay_handover', { status: 'paid', ask: 'none' })
const PaymentHanded = payment('pay_handed', { status: 'paid', ask: 'none' })
const PaymentHandOverSheet = payment('pay_recorded', {
  status: 'paid',
  ask: 'none',
  press: ['Mark to hand over'],
})
const PaymentTwo = payment('pay_two', { status: 'paid', ask: 'none' })
const PaymentOver = payment('pay_over', { status: 'paid', ask: 'none' })
const PaymentHidden = payment('pay_hidden', { press: ['Card'] })
const PaymentHiddenDone = payment('pay_hidden_done', {
  status: 'paid',
  ask: 'none',
})
const PaymentNoPrice = payment('pay_noprice')
// A booking still ahead: a deposit behind a tap, then the form without
// Invoice or No charge.
const PaymentDeposit = payment('pay_ask', { ask: 'none', canDeposit: true })
const PaymentDepositOpen = payment('pay_ask', {
  ask: 'none',
  canDeposit: true,
  press: ['Record a deposit', 'Transfer'],
})
const PaymentLoading = payment('pay_loading')
// What the owner offers: no cheques, and Card naming their machine.
const PaymentOffered = payment('pay_square')
const PaymentOfferedOther = payment('pay_square', { press: ['Other'] })
/**
 * The sheet opened again with a payment still out: the save a second tap
 * must not repeat. Never answered, so it stays out.
 */
function PaymentStillSaving() {
  const client = useQueryClient()
  useEffect(() => {
    void client
      .getMutationCache()
      .build(client, {
        mutationKey: paymentSaveKey('pay_ask'),
        mutationFn: () => new Promise(() => {}),
      })
      .execute(undefined)
  }, [client])
  return <PaymentAskSpecimen />
}
function PaymentNoSignal() {
  return (
    <NoSignal>
      <PaymentCard />
    </NoSignal>
  )
}

/** One card for each thing the price's line can say. */
function JobCardsPayment() {
  return (
    <Phone>
      <Header kicker="Friday 26 September" title="Schedule" />
      <div className="flex flex-col gap-3 p-4">
        {PAYMENT_JOBS.map((job) => (
          <JobCard
            key={job._id}
            job={job as never}
            timezone={TZ}
            onOpen={() => {}}
            hideTechnician
          />
        ))}
      </div>
    </Phone>
  )
}

/** A job for three services, with a note. */
const JobDetailServices = jobDetail('j1')
/** A business job with a contact person and no site contact. */
const JobDetailContact = jobDetail('j5')
/** The job with no signal: Edit → Client details says the save waits. */
function JobDetailNoSignal() {
  return (
    <NoSignal>
      <JobDetail />
    </NoSignal>
  )
}

function JobDetailLoading() {
  return (
    <Phone>
      {/* Its "Booked on" panel reads the phone's bookings as the person's
          own, which reads access (2c-J J3), as every route's sheet does. */}
      <AccessProvider businessId={bizId}>
        <Header title="Schedule" />
        <JobDetailSheet
          businessId={bizId}
          businessSlug="demo"
          timezone={TZ}
          jobId="loading"
          canReassign
          canDelete
          onClose={() => {}}
        />
      </AccessProvider>
    </Phone>
  )
}

/** A card booked for Kevin on a day of his leave (R6b): the red line. */
function JobCardOnLeave() {
  const scheduledAt = Date.now() + 6 * 86_400_000
  return (
    <Phone>
      <LeaveDaysProvider businessId={bizId} timezone={TZ}>
        <Header kicker="Next week" title="Schedule" />
        <div className="flex flex-col gap-3 p-4">
          {JOBS.slice(0, 2).map((job, i) => (
            <JobCard
              key={job._id}
              job={
                {
                  ...job,
                  status: 'booked',
                  scheduledAt: scheduledAt + i * 3_600_000,
                  assignedMembershipId: i === 0 ? 'm_kev' : 'm_owner',
                } as never
              }
              timezone={TZ}
              onOpen={() => {}}
              hideTechnician
            />
          ))}
        </div>
      </LeaveDaysProvider>
    </Phone>
  )
}

/** New Job on a day Kevin is on leave (R6b): the picker says so. */
function NewJobOnLeave() {
  const day = new Date(Date.now() + 6 * 86_400_000).toISOString().slice(0, 10)
  return (
    <Phone>
      <AccessProvider businessId={bizId}>
        <LeaveDaysProvider businessId={bizId} timezone={TZ}>
          <Header title="Schedule" />
          <NewJobSheet
            businessId={bizId}
            dayKey={day}
            timezone={TZ}
            open
            onClose={() => {}}
          />
        </LeaveDaysProvider>
      </AccessProvider>
    </Phone>
  )
}

/** New Job as the Schedule's + opens it: nothing chosen yet. */
function NewJob() {
  const day = useBusinessDay(TZ).key
  return (
    <Phone>
      <AccessProvider businessId={bizId}>
        <Header title="Schedule" />
        <NewJobSheet
          businessId={bizId}
          dayKey={day}
          timezone={TZ}
          open
          onClose={() => {}}
        />
      </AccessProvider>
    </Phone>
  )
}

/**
 * New Job over a client book of its own (`matchFixtures.ts`), for searching
 * for the caller: the email or number a caller gives finds them, and a
 * number nobody has is the way in to a new client. The shoot plan types
 * into the Property picker (`newjob-picker-*`).
 */
function NewJobOver({ businessId }: { businessId: string }) {
  const day = useBusinessDay(TZ).key
  return (
    <Phone>
      <AccessProvider businessId={businessId as never}>
        <Header title="Schedule" />
        <NewJobSheet
          businessId={businessId as never}
          dayKey={day}
          timezone={TZ}
          open
          onClose={() => {}}
        />
      </AccessProvider>
    </Phone>
  )
}

function NewJobPickerMatch() {
  return <NewJobOver businessId={MATCH_BIZ} />
}

/** The same with no signal: the way in to a new client says newer clients
 * show when there is signal. */
function NewJobPickerNoMatchOffline() {
  return (
    <NoSignal>
      <NewJobOver businessId={MATCH_BIZ} />
    </NoSignal>
  )
}

/**
 * New Job over 10,000 clients and 11,000 sites, for timing on a real old
 * iPhone over the LAN (`?s=newjob-picker-10k`, Safari's Web Inspector open
 * for the console). Logged, as the plan's M0 asks:
 *
 * - the match index, built once as the page opens: here, through the same
 *   `useMatchIndex` New Job calls, so the sheet finds it built;
 * - every commit New Job makes (a React `Profiler`): its mount, then each
 *   keystroke's two, the field's at once and the list's a moment behind,
 *   labelled with what the search holds;
 * - a push: `push10k()` in the console hands the sheet a new answer, as a
 *   live change does, and its commits are labelled "push".
 *
 * Served by `pnpm ui:harness`, React's development build: the Profiler
 * times only there (a production build of React leaves it out), and slower
 * than the app's own build, so each figure is an upper bound. Its shot is
 * only for the record.
 */
function NewJobPicker10k() {
  const day = useBusinessDay(TZ).key
  return (
    <Phone>
      <AccessProvider businessId={TEN_K_BIZ as never}>
        <Header title="Schedule" />
        <TenKTimings>
          <NewJobSheet
            businessId={TEN_K_BIZ as never}
            dayKey={day}
            timezone={TZ}
            open
            onClose={() => {}}
          />
        </TenKTimings>
      </AccessProvider>
    </Phone>
  )
}

/** What the next commits are for: "push" from `push10k()` until a commit
 * has landed, else what the Property picker's search holds. */
let tenKPushing = false
let tenKIndexLogged = false

function TenKTimings({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient()
  const directoryQuery = rq.directory(TEN_K_BIZ as never)
  const { data: directory } = useSuspenseQuery({
    ...directoryQuery,
    select: normaliseDirectory,
  })
  const { data: members } = useSuspenseQuery(rq.roster(TEN_K_BIZ as never))
  const business = useRouteContext({
    from: '/$businessSlug',
    select: (context) => context.business,
  })
  const access = useAccess()
  const t0 = performance.now()
  const index = useMatchIndex(directory, business, members, access)
  const built = performance.now() - t0
  if (!tenKIndexLogged) {
    tenKIndexLogged = true
    console.info(
      `[harness] 10k: match index of ${index.clients.size} clients and ${directory.sites.length} sites built in ${Math.round(built)} ms`,
    )
  }
  useEffect(() => {
    const target = window as unknown as { push10k?: () => void }
    target.push10k = () => {
      tenKPushing = true
      // A new answer object, as a live change brings: everything built from
      // it is built again.
      queryClient.setQueryData(directoryQuery.queryKey, (old: unknown) =>
        old ? { ...(old as Directory) } : old,
      )
    }
    console.info('[harness] 10k: type in Property; push10k() for a push')
    return () => {
      delete target.push10k
    }
  }, [queryClient, directoryQuery.queryKey])
  return (
    <Profiler
      id="new-job"
      onRender={(_id, phase, actualDuration) => {
        const search = document.querySelector<HTMLInputElement>(
          '[data-combobox-search] input',
        )
        const what = tenKPushing
          ? 'push'
          : search
            ? `search “${search.value}”`
            : 'sheet'
        if (tenKPushing && phase !== 'mount') tenKPushing = false
        console.info(
          `[harness] 10k: ${phase} (${what}) ${actualDuration.toFixed(1)} ms`,
        )
      }}
    >
      {children}
    </Profiler>
  )
}

/**
 * A picker row with two quieter lines joined: what is booked there, decided
 * as the row first shows (`detailOf`, from `jobs.openWork` once it is on
 * the phone), before its own "Added …". Opened by the shoot plan.
 */
function NewJobPickerDetailTwo() {
  const { data } = useQuery(rq.directory(MATCH_BIZ as never))
  const today = perthTodayKey()
  const [value, setValue] = useState('')
  const options = data
    ? propertyOptions(sitesWithClients(data), { timezone: TZ, now: Date.now() })
    : []
  const lines: Record<string, string> = {
    p_jane: `Booked ${formatJobDate(addDays(today, 2), today)}`,
    p_rw2: `Repeats every 3 months, next ${formatJobDate(addDays(today, 40), today)}`,
    p_lisa: `Last visit ${formatJobDate(addDays(today, -12), today)}`,
  }
  return (
    <Phone>
      <Header title="Schedule" />
      <div className="px-4 pt-4">
        <label className="flex flex-col gap-1.5">
          <span className="section-label">Property</span>
          <Combobox
            value={value}
            onChange={setValue}
            options={options}
            detailOf={(id) => lines[id]}
            placeholder="Search by name, address, phone or email"
            emptyLabel="Choose a client and address"
            noMatchLabel="No client or address matches."
            ariaLabel="Property"
          />
        </label>
      </div>
    </Phone>
  )
}

const NO_CLIENT_FACETS = {
  suburbs: [],
  tags: [],
  statuses: { active: 0, lead: 0, inactive: 0 },
}

/** The Clients page's search box with its filter icon beside it. */
function ClientsSearchRow({
  value = '',
  children,
}: {
  value?: string
  children: ReactNode
}) {
  return (
    <div className="flex items-center gap-3 px-4 pt-3">
      <div className="flex min-w-0 flex-1">
        <SearchBox
          value={value}
          onChange={() => {}}
          label="Search clients by name, address, phone or email"
          placeholder="Name, address, phone or #number"
        />
      </div>
      {children}
    </div>
  )
}

/**
 * The Clients page's filter icon, its address held here: what the route
 * keeps in `?type=`, `?status=`, `?tag=`, `?suburb=` and `?sort=`.
 */
function HarnessClientFilter({
  facets,
  total,
  rows,
  initial = {},
  initialSort = 'newest',
}: {
  facets: Parameters<typeof ClientFilterButton>[0]['facets']
  total?: number
  rows?: Parameters<typeof ClientFilterButton>[0]['rows']
  initial?: ClientFilterSearch
  initialSort?: ClientSort
}) {
  const [search, setSearch] = useState<ClientFilterSearch>(initial)
  const [sort, setSort] = useState<ClientSort>(initialSort)
  const filters = useClientFilters(search, setSearch)
  return (
    <ClientFilterButton
      facets={facets}
      total={total}
      rows={rows}
      values={filters}
      setKind={filters.setKind}
      setStatus={filters.setStatus}
      setTag={filters.setTag}
      setSuburb={filters.setSuburb}
      filtersOn={filters.filtersOn}
      onClear={filters.clearFilters}
      sort={sort}
      onSortChange={setSort}
    />
  )
}

/**
 * The Clients page filtered to its commercial clients, A–Z: the count says
 * how many of the whole book that leaves, in the line it always has, and
 * the icon is blue with one filter on. Every client is here, so the sheet
 * counts each choice among what the others let through.
 */
function ClientsFiltered() {
  const { data } = useQuery(rq.directory(bizId))
  const [search, setSearch] = useState<ClientFilterSearch>({
    type: 'commercial',
  })
  const [sort, setSort] = useState<ClientSort>('az')
  const filters = useClientFilters(search, setSearch)
  const rows = data
    ? clientRows(data).sort((a, b) =>
        sort === 'az'
          ? a.client.name.localeCompare(b.client.name)
          : b.client.createdAt - a.client.createdAt,
      )
    : []
  const shown = filterClientRows(rows, filters)
  return (
    <Phone>
      <Header
        kicker={
          data
            ? `${shown.length} of ${clientCountLabel(directoryCount(data))}`
            : '\u00a0'
        }
        title="Clients"
      />
      <ClientsSearchRow>
        <ClientFilterButton
          facets={clientFacets(rows)}
          rows={rows}
          values={filters}
          setKind={filters.setKind}
          setStatus={filters.setStatus}
          setTag={filters.setTag}
          setSuburb={filters.setSuburb}
          filtersOn={filters.filtersOn}
          onClear={filters.clearFilters}
          sort={sort}
          onSortChange={setSort}
        />
      </ClientsSearchRow>
      <section className="px-4 pb-6 pt-3">
        <div className="flex flex-col gap-2.5 md:grid md:grid-cols-2 md:items-stretch">
          {shown.slice(0, CLIENTS_PAGE).map((row) => (
            <ClientCard
              key={row.client._id}
              client={row.client}
              properties={row.properties}
              onOpen={() => {}}
            />
          ))}
        </div>
      </section>
    </Phone>
  )
}

/** The Clients page searched by a client's own mobile, as the route draws
 * it with every client to search: their card, found by the number. */
function ClientsSearchPhone() {
  const { data } = useQuery(rq.directory(MATCH_BIZ as never))
  const term = '0491 570 156'
  const rows = data ? searchClientRows(clientRows(data), term, '08') : []
  return (
    <Phone>
      <Header
        kicker={
          data
            ? `${rows.length} of ${clientCountLabel(directoryCount(data))}`
            : '\u00a0'
        }
        title="Clients"
      />
      <ClientsSearchRow value={term}>
        <HarnessClientFilter facets={clientFacets(rows)} rows={rows} />
      </ClientsSearchRow>
      <section className="px-4 pb-6 pt-3">
        <div className="flex flex-col gap-2.5 md:grid md:grid-cols-2 md:items-stretch">
          {rows.map((row) => (
            <ClientCard
              key={row.client._id}
              client={row.client}
              properties={row.properties}
              onOpen={() => {}}
            />
          ))}
        </div>
      </section>
    </Phone>
  )
}

/**
 * PestM8 heard from lately, as on a phone with signal: the harness has no
 * socket, so without this the keeper would count every answer as maybe
 * behind (`mayBeBehind`), and New Job's check at Book would say "From the
 * clients on this phone…" in every shot. One specimen to a page load.
 */
function LineLive({ children }: { children: ReactNode }) {
  useState(() => {
    keeper.lineLive = () => true
    return null
  })
  return children
}

/** The client list as last known right at 9:42am today, for the line the
 * check at Book ends with when it may be behind. The harness keeps no copy
 * to take the time from. One specimen to a page load. */
function ListAsOf942({ children }: { children: ReactNode }) {
  useState(() => {
    const at = perthAt(perthTodayKey(), '09:42')
    keeper.asOf = () => at
    return null
  })
  return children
}

/**
 * Is the caller already a client? (the matching plan's M3, 1 Nov 2026). New
 * Job over the small book, the shoot plan typing a caller into New client:
 * the line under a field as it is left, and the rows at Book.
 */
function NewJobMatch() {
  return (
    <LineLive>
      <NewJobOver businessId={MATCH_BIZ} />
    </LineLive>
  )
}

/** The same with no signal, from the copy on the phone: the rows end with
 * when it was last known right. */
function NewJobMatchOffline() {
  return (
    <NoSignal>
      <ListAsOf942>
        <NewJobOver businessId={MATCH_BIZ} />
      </ListAsOf942>
    </NoSignal>
  )
}

/** Over a book past the directory's limit: the rows say only the newest
 * clients are on the phone. */
function NewJobMatchCapped() {
  return (
    <LineLive>
      <NewJobOver businessId={MATCH_CAPPED_BIZ} />
    </LineLive>
  )
}

/**
 * Is this site already booked? (the matching plan's M5). New
 * Job over the small book with work booked at its sites
 * (`siteWorkFixtures.ts`): the shoot plan chooses a site, or types a
 * caller, then presses Book.
 */
function NewJobSiteWork() {
  return (
    <LineLive>
      <NewJobOver businessId={SITE_BIZ} />
    </LineLive>
  )
}

/** 12 Wattle St booked by someone else: the row says its date alone. */
function NewJobSiteWorkOther() {
  return (
    <LineLive>
      <NewJobOver businessId={SITE_OTHER_BIZ} />
    </LineLive>
  )
}

/** A new client typed on the street of a site booked tomorrow, which no
 * match row names: the site's own row, with Book at 3/12 Ocean Pde,
 * Cottesloe and Open #123, and its foot, "Book there, or …". */
function NewJobSiteWorkStreet() {
  return (
    <LineLive>
      <NewJobOver businessId={SITE_STREET_BIZ} />
    </LineLive>
  )
}

/** Nothing of what is booked at each site on the phone: a row of the
 * panel says the site couldn't be checked, so the first press says so,
 * once Book has waited a moment (OPEN_WORK_WAIT_MS) for the answer with
 * signal. */
function NewJobSiteWorkUnchecked() {
  return (
    <LineLive>
      <NewJobOver businessId={SITE_UNCHECKED_BIZ} />
    </LineLive>
  )
}

/**
 * What the server found as the booking went (the matching plan's M7):
 * Nadia Hussain, added on another phone since this one's client list was read.
 * Book waits 3 s for the list to hold her, which it never does here, so the
 * row says where to find her instead, with no fix, and "And 2 more"; the
 * panel ends "PestM8 found this when saving.", and FormAlert says nothing.
 */
function NewJobSheetRefusedMatch() {
  return (
    <LineLive>
      <NewJobOver businessId={SHEET_MATCH_BIZ} />
    </LineLive>
  )
}

/** Jane Nguyen's 12 Wattle St, booked tomorrow by the person (#124) and
 * the day after by someone else since the phone's copy was read: the
 * person's own with Open #124, someone else's by its date alone. */
function NewJobSheetRefusedSite() {
  return (
    <LineLive>
      <NewJobOver businessId={SHEET_SITE_BIZ} />
    </LineLive>
  )
}

/** Clients → New client, refused for Nadia Hussain: Open Nadia Hussain by the
 * server's id, though the list on the phone doesn't hold her. */
function NewPropertySheetRefused() {
  return (
    <LineLive>
      <Phone>
        <AccessProvider businessId={SHEET_MATCH_BIZ as never}>
          <Header title="Clients" />
          <NewPropertySheet
            businessId={SHEET_MATCH_BIZ as never}
            open
            onClose={() => {}}
            onOpenClient={() => {}}
          />
        </AccessProvider>
      </Phone>
    </LineLive>
  )
}

/** Clients → New client over the small book: every fix is Open {client}. */
function NewPropertyMatch() {
  return (
    <LineLive>
      <Phone>
        <AccessProvider businessId={MATCH_BIZ as never}>
          <Header title="Clients" />
          <NewPropertySheet
            businessId={MATCH_BIZ as never}
            open
            onClose={() => {}}
            onOpenClient={() => {}}
          />
        </AccessProvider>
      </Phone>
    </LineLive>
  )
}

/**
 * A client's sheet opened from Clients → New client on an address that is
 * one of theirs already: Add property holds it, and at Add says "Already has
 * this site", with Use 220 Hay St.
 */
function ClientSheetAddSiteOwnDup() {
  state.technician = false
  state.actingAs = false
  return (
    <Phone>
      <AccessProvider businessId={bizId}>
        <Header title="Clients" />
        <ClientSheet
          businessId={bizId}
          timezone={TZ}
          businessSlug="demo"
          businessState="WA"
          canManageClients
          clientId="c1"
          fromNewClient={{
            addSite: {
              addressLine: '220 Hay Street',
              suburb: 'Subiaco',
              state: 'WA',
              postcode: '6008',
            },
          }}
          onClose={() => {}}
        />
      </AccessProvider>
    </Phone>
  )
}

/**
 * Jane Nguyen, booked yesterday as a new client past her own record from
 * last year and past J. Nguyen's at her address (mergeFixtures.ts), opened
 * by the owner: her two possible-duplicate lines under Call, Text and
 * Email, newest first, each with Merge… and Not the same, the one for her
 * namesake naming them by number from the client list in memory (as the
 * Schedule's loader leaves it); and, at the foot of Details, Merge into…,
 * whose list puts the ones alike first.
 */
function ClientSheetMerge({
  clientId = MERGE_NEW_JANE,
  businessId = MERGE_BIZ,
}: {
  clientId?: string
  businessId?: string
}) {
  state.technician = false
  state.actingAs = false
  useQuery(rq.directory(businessId as never))
  return (
    <Phone>
      <AccessProvider businessId={businessId as never}>
        <Header title="Clients" />
        <ClientSheet
          businessId={businessId as never}
          timezone={TZ}
          businessSlug="demo"
          businessState="WA"
          canManageClients
          clientId={clientId}
          onClose={() => {}}
        />
      </AccessProvider>
    </Phone>
  )
}

/** Rita Brown, booked past an archived record of hers: the line's Merge…
 * greyed out, saying why, and Not the same. */
function ClientSheetMergeArchived() {
  return <ClientSheetMerge clientId={MERGE_NEW_RITA} />
}

/** The same sheet with the client list not answered yet: Merge into…'s
 * list on its placeholder, bones shaped as its rows, and the lines naming
 * the others bare, with no number to hand. */
function ClientSheetMergeLoading() {
  return <ClientSheetMerge businessId={MERGE_LOADING_BIZ} />
}

/** Jane Nguyen's sheet with no signal: a line's Merge…, or a row of Merge
 * into…'s list, says so at once. */
function ClientSheetMergeNoSignal() {
  return (
    <NoSignal>
      <ClientSheetMerge />
    </NoSignal>
  )
}

/**
 * The phone saying it has no network, as `isOffline()` reads it
 * (lib/online.ts), from before anything inside renders. One specimen to a
 * page load, so it never reaches another.
 */
function NoSignal({ children }: { children: ReactNode }) {
  useState(() =>
    Object.defineProperty(navigator, 'onLine', {
      configurable: true,
      get: () => false,
    }),
  )
  return children
}

/** New Job with no signal: the caption above Book job says the booking
 * goes when there is signal. */
function NewJobNoSignal() {
  return (
    <NoSignal>
      <NewJob />
    </NoSignal>
  )
}

/**
 * Someone signed in, and the phone's bookings read: with keeping switched
 * on (the harness's build has it), New Job would keep a booking on the
 * phone, and says so above Book job.
 */
function KeepsOnPhone({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false)
  useEffect(() => {
    seedRootState({ token: HARNESS_TOKEN, theme: 'system' })
    void peekOutbox().then(() => setReady(true))
  }, [])
  return ready ? children : null
}

/** PestM8 not answering: the socket down long enough to count, as the
 * keeper says once it has been 8 s on screen. One specimen to a page load. */
function Unreachable({ children }: { children: ReactNode }) {
  useState(() => {
    keeper.downReason = () => 'unreachable'
    return null
  })
  return children
}

/** New Job with no signal, where the booking would be kept on the phone. */
function NewJobKeptNoSignal() {
  return (
    <NoSignal>
      <KeepsOnPhone>
        <NewJob />
      </KeepsOnPhone>
    </NoSignal>
  )
}

/** The same with PestM8 not answering. */
function NewJobKeptUnreachable() {
  return (
    <Unreachable>
      <KeepsOnPhone>
        <NewJob />
      </KeepsOnPhone>
    </Unreachable>
  )
}

/** New Job with the line down and nothing of it on the phone. */
function NewJobNotOnPhoneSheet() {
  return (
    <Phone>
      <Header title="Schedule" />
      <SheetShell open onClose={() => {}}>
        <NewJobNotOnPhone />
      </SheetShell>
    </Phone>
  )
}

/** The sidebar's business switcher with no signal, after a tap on a
 * business this phone holds nothing of. */
function BusinessSwitchNoSignal() {
  return (
    <NoSignal>
      <Phone>
        <AccessProvider businessId={bizId}>
          <div className="w-64 p-2">
            <BusinessSwitcher
              current={{ _id: bizId, name: 'Swan River Pest Co', slug: 'demo' }}
              membership={{ role: 'owner', colour: '#0A84FF' }}
            />
          </div>
        </AccessProvider>
      </Phone>
    </NoSignal>
  )
}

/** A job's start and end: as New Job opens, a job of a few hours, and an
 * end before the start once the field has been left. */
function JobTimes() {
  const day = useBusinessDay(TZ).key
  return (
    <Phone>
      <div className="flex flex-col gap-6 px-4 pt-4 pb-6">
        <TimesSample day={day} />
        <TimesSample day={day} end="12:30" />
        <TimesSample day={day} end="08:30" left />
      </div>
    </Phone>
  )
}

function TimesSample({
  day,
  end,
  left = false,
}: {
  day: string
  end?: string
  left?: boolean
}) {
  const times = useJobTimes({ start: '09:00', end: '10:00', length: 60 })
  const [set, setSet] = useState(false)
  useEffect(() => {
    if (set) return
    setSet(true)
    if (end) times.changeEnd(end)
    if (left) times.reveal()
  }, [set, end, left, times])
  return (
    <JobTimeFields
      times={times}
      dayKey={day}
      timezone={TZ}
      idPrefix={`sample-${end ?? 'opened'}`}
    />
  )
}

function Client({ owes = false }: { owes?: boolean } = {}) {
  state.technician = false
  state.actingAs = false
  state.clientOwes = owes
  return (
    <Phone>
      {/* The sheet's Xero line asks who is looking (Release 3). */}
      <AccessProvider businessId={bizId}>
        <Header title="Client" />
        <ClientSheet
          businessId={bizId}
          timezone={TZ}
          businessSlug="demo"
          businessState="WA"
          canManageClients
          clientId="c1"
          onClose={() => {}}
        />
      </AccessProvider>
    </Phone>
  )
}

/** The same client owing money: their Jobs tab opens on What they owe,
 * two bills (one part paid) and a job done with a deposit on it. */
function ClientOwingSpecimen() {
  return <Client owes />
}

/** The busy commercial client (busyFixtures.ts). */
function ClientBusy() {
  state.technician = false
  state.actingAs = false
  return (
    <Phone>
      <AccessProvider businessId={bizId}>
        <Header title="Clients" />
        <ClientSheet
          businessId={bizId}
          timezone={TZ}
          businessSlug="demo"
          businessState="WA"
          canManageClients
          clientId={BUSY_CLIENT_ID}
          onClose={() => {}}
        />
      </AccessProvider>
    </Phone>
  )
}

const JobDetailBusy = jobDetail(BUSY_JOB_ID)

/**
 * Make recurring on a termite barrier done 400 days ago (Dec 2026): what the
 * repeats are for, and the repeat already missed, offered to book.
 */
function MakeRecurringLate() {
  return (
    <Phone>
      <AccessProvider businessId={bizId}>
        <Header title="Schedule" />
        <MakeRecurringSheet
          open
          onClose={() => {}}
          businessId={bizId}
          timezone={TZ}
          job={{
            _id: 'j_barrier' as never,
            jobType: 'Termite Barrier',
            price: 240000,
            scheduledAt: Date.now() - 400 * 24 * 60 * 60 * 1000,
          }}
        />
      </AccessProvider>
    </Phone>
  )
}

/** A running Recurring Job's service, being changed from one of its visits. */
function RepeatJobType() {
  return (
    <Phone>
      <Header title="Schedule" />
      <RepeatJobTypeSheet
        open
        onClose={() => {}}
        businessId={bizId}
        recurrenceId={'r2' as never}
        jobType="Termite Inspection"
      />
    </Phone>
  )
}

/** The Recurring Job view's markup over the busy client's projections. */
/** The Recurring Job page by service: one card per service, the weekly one
 * opened. */
function RecurringServicesBusy() {
  const day = useBusinessDay(TZ)
  return (
    <Phone>
      <Header kicker="Job" title="Recurring Job" />
      <section className="px-4 pt-3 pb-6">
        <RecurringServices
          data={busyServices() as never}
          day={day}
          roster={MEMBERS as never}
          businessSlug="demo"
          onOpenJob={() => {}}
        />
      </section>
    </Phone>
  )
}

/**
 * The Schedule's Recurring view (6 Nov 2026): the Job section's Recurring
 * Job, the same component (`RecurringView`), under the week strip, the
 * Schedule's heading and its View switch, as the page draws it on a phone.
 */
function scheduleRecurring(byDate: boolean) {
  return function ScheduleRecurring() {
    const today = perthTodayKey()
    const weekStart = startOfWeekKey(today)
    const filters = useHarnessFilters([])
    const [sort, setSort] = useState<RecurringSort>(recurringSortOf(undefined))
    return (
      <Phone>
        <AccessProvider businessId={bizId}>
          <Header kicker={formatMonthLabel(today)} title="Schedule" />
          <div className="border-b border-hairline bg-chrome">
            <div className="flex items-center justify-between px-3 pt-2">
              <span className="size-8" />
              <span className="text-body font-semibold text-blue">Today</span>
              <span className="size-8" />
            </div>
            <WeekStrip
              startKey={weekStart}
              selectedKey={today}
              todayKey={today}
              load={scheduleWeek(weekStart)}
              onSelect={() => {}}
            />
          </div>
          <section className="px-4 pt-4 pb-6">
            <div className="mb-3 flex min-h-9 items-center justify-between gap-3">
              <Segmented
                label="View"
                value="recurring"
                options={SCHEDULE_VIEW_OPTIONS}
                onChange={() => {}}
              />
              <RecurringFilterButton
                business={{ _id: bizId, timezone: TZ }}
                members={MEMBERS}
                staffId={filters.staffId}
                onStaffChange={filters.setStaffId}
                onClear={filters.clear}
                sort={sort}
                onSortChange={setSort}
                byDate={byDate}
              />
            </div>
            <div className="mb-3 min-w-0">
              <h2 className="section-label truncate">Recurring Jobs</h2>
              <RecurringSummary
                business={{ _id: bizId, timezone: TZ }}
                staffId={filters.staffId}
              />
            </div>
            <RecurringView
              business={{
                _id: bizId,
                slug: 'demo',
                state: 'WA',
                timezone: TZ,
              }}
              byDate={byDate}
              onByDateChange={() => {}}
              onOpenJob={() => {}}
              bar={false}
              staffId={filters.staffId}
              sort={sort}
              onClearFilters={filters.clear}
            />
          </section>
        </AccessProvider>
      </Phone>
    )
  }
}

function RecurringBusy() {
  return (
    <Phone>
      <Header kicker="Job" title="Recurring Job" />
      <section className="px-4 pt-3 pb-6">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-hairline bg-surface px-4 py-3 shadow-elevation">
          <span className="flex items-center gap-2">
            <Repeat size={18} strokeWidth={1.7} className="text-ink-2" />
            <span className="text-row-title tabular-nums text-ink">
              {BUSY_SERIES.length} Recurring Jobs
            </span>
          </span>
          <span className="text-caption tabular-nums text-muted">
            {BUSY_PROJECTED.length} visits booked in the next 6 months
          </span>
        </div>
        <div className="flex flex-col gap-2.5">
          {BUSY_PROJECTED.map((job) => (
            <JobCard
              key={job._id}
              job={job as never}
              timezone={TZ}
              hideActions
              onOpen={() => {}}
            />
          ))}
        </div>
      </section>
    </Phone>
  )
}

/** The technician's own pad: turned on a phone held upright, with their
 * saved signature one tap away. */
function Sign() {
  return (
    <Phone>
      <ReportSigning
        open
        onClose={() => {}}
        businessId={bizId}
        reportId={'r1' as never}
        slot="technician"
        label="Technician's Signature"
        ownSignature
        onSigned={() => {}}
      />
    </Phone>
  )
}

/** A client's pad, which asks their name: upright, where the keyboard fits,
 * with the statement they are agreeing to above it. */
function SignClient() {
  return (
    <Phone>
      <ReportSigning
        open
        onClose={() => {}}
        businessId={bizId}
        reportId={'r1' as never}
        slot="client"
        label="Client Signature"
        statement="The Client acknowledges receipt of this Certificate of Installation and agrees to maintain the property in accordance with the recommendations to preserve system effectiveness and warranty."
        askName
        ownSignature={false}
        onSigned={() => {}}
      />
    </Phone>
  )
}

/** A report photo, drawn rather than shipped: the annotator's stand-in. */
const ANNOTATE_PHOTO =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="480" viewBox="0 0 640 480"><rect width="640" height="480" fill="#c9b79c"/><rect y="360" width="640" height="120" fill="#8a7a63"/><path d="M180 120 l40 60 l-30 50 l50 70" stroke="#5b4a35" stroke-width="6" fill="none"/></svg>',
  )

/** The photo annotator over a photo, ready to be drawn on. */
function Annotate() {
  return (
    <AnnotationEditor
      imageUrl={ANNOTATE_PHOTO}
      onSave={() => {}}
      onCancel={() => {}}
    />
  )
}

/** The photo annotator when the photo did not load on either try
 * (`editableImage.ts`): it says so, and offers Try again. */
function AnnotateLoadFailed() {
  return (
    <AnnotationEditor
      imageUrl="/__harness/no-such-photo.jpg"
      onSave={() => {}}
      onCancel={() => {}}
    />
  )
}

/** The technician's own slot on the form, with a saved signature: one tap
 * signs with it, or they draw instead. */
function SignRowSaved() {
  return (
    <Phone>
      <div className="p-4">
        <SignatureRow
          businessId={bizId}
          reportId={'r_unsigned' as never}
          slot="technician"
          label="Technician's Signature"
          ownSignature
          onSigned={() => {}}
        />
      </div>
    </Phone>
  )
}

/** A drawing this phone kept because it could not be saved: the form offers
 * it until it is saved or discarded. */
function SignRowWaiting() {
  const [ready, setReady] = useState(false)
  useEffect(() => {
    void (async () => {
      // A drawing is kept as the signed-in person's: a stand-in session,
      // whose token says only who it is.
      seedRootState({
        token: `x.${btoa(JSON.stringify({ sub: 'harness-user' }))}.x`,
        theme: 'system',
      })
      const canvas = document.createElement('canvas')
      canvas.width = 600
      canvas.height = 180
      const ctx = canvas.getContext('2d')
      if (ctx) {
        ctx.strokeStyle = '#1C1C1E'
        ctx.lineWidth = 6
        ctx.lineCap = 'round'
        ctx.beginPath()
        ctx.moveTo(30, 130)
        ctx.bezierCurveTo(120, 20, 180, 20, 240, 110)
        ctx.bezierCurveTo(300, 170, 380, 160, 460, 60)
        ctx.bezierCurveTo(500, 30, 540, 70, 570, 90)
        ctx.stroke()
      }
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, 'image/png'),
      )
      if (blob) {
        await keepSignature({
          reportId: 'r_waiting',
          slot: 'technician',
          png: await blob.arrayBuffer(),
          strokes: {
            version: 1,
            pad: { width: 600, height: 180 },
            strokes: [],
          },
          // Drawn at 10:42 this morning, with no signal under the house.
          drawnAt: new Date().setHours(10, 42, 0, 0),
          keepAsMine: false,
        })
      }
      setReady(true)
    })()
  }, [])
  return (
    <Phone>
      <div className="p-4">
        {ready && (
          <SignatureRow
            businessId={bizId}
            reportId={'r_waiting' as never}
            slot="technician"
            label="Technician's Signature"
            ownSignature
            onSigned={() => {}}
          />
        )}
      </div>
    </Phone>
  )
}

/** Settings → My signature, with one saved. */
function MySignatureSpecimen() {
  return (
    <Phone>
      <MySignature businessId={bizId} />
    </Phone>
  )
}

function SheetPrimitive() {
  return (
    <Phone>
      <Sheet open onClose={() => {}} title="Choose a product">
        <ul className="divide-y divide-hairline overflow-hidden rounded-2xl bg-surface">
          {[
            'Termidor HE',
            'Advion Cockroach Gel',
            'Demand CS',
            'Contrac Blox',
          ].map((p) => (
            <li key={p} className="px-3.5 py-3 text-body text-ink">
              {p}
            </li>
          ))}
        </ul>
      </Sheet>
    </Phone>
  )
}

function Warnings() {
  return (
    <Phone>
      <AccessProvider businessId={bizId}>
        <SwitchBanner businessId={bizId} />
      </AccessProvider>
      <div className="flex flex-col gap-4 p-4">
        <p className="section-label">Amber box (as used in 27 places)</p>
        <p className="rounded-xl border border-amber-line bg-amber-bg px-3 py-2 text-caption text-amber-ink">
          Finalise this job’s report first — your business asks for one before a
          job is marked complete.
        </p>
        <p className="section-label">FormAlert (already fixed)</p>
        <FormAlert>
          Finalise this job’s report first — your business asks for one before a
          job is marked complete.
        </FormAlert>
      </div>
    </Phone>
  )
}

/**
 * The route's filters (`useScheduleFilters`), their address a `useState`:
 * the hook itself, so a specimen filters as the page does.
 */
function useHarnessFilters(
  jobs: Array<JobRow>,
  initial: ScheduleFilterSearch = {},
  defaultStaffId = 'all',
) {
  const [search, setSearch] = useState(initial)
  return useScheduleFilters({
    jobs,
    search,
    onSearchChange: setSearch,
    defaultStaffId,
  })
}

function Filters() {
  const scheduleFilters = useHarnessFilters(JOBS as never)
  const [seg, setSeg] = useState('day')
  const [q, setQ] = useState('crawley')
  return (
    <Phone>
      <div className="flex flex-col gap-4 p-4">
        <p className="section-label">Segmented</p>
        <Segmented
          label="View"
          value={seg}
          onChange={setSeg}
          options={[
            { value: 'day', label: 'Day' },
            { value: 'week', label: 'Week' },
            { value: 'month', label: 'Month' },
          ]}
        />
        <p className="section-label">Schedule filters</p>
        <ScheduleFilterButton
          jobs={JOBS as never}
          members={MEMBERS}
          filters={scheduleFilters}
        />
        <p className="section-label">Client filters</p>
        <HarnessClientFilter
          facets={clientFacets([
            {
              client: { status: 'lead', tags: ['GPC', 'Real estate'] },
              properties: [{ suburb: 'Subiaco' }],
            },
            { client: { tags: ['GPC'] }, properties: [{ suburb: 'Crawley' }] },
          ])}
          total={2}
        />
        <p className="section-label">Search box</p>
        <SearchBox value={q} onChange={setQ} label="Search clients" />
        <p className="section-label">Status pills</p>
        <div className="flex flex-wrap gap-2">
          {[
            'recurring',
            'pending',
            'booked',
            'completed',
            'invoiced',
            'paid',
            'cancelled',
          ].map((s) => (
            <StatusPill key={s} status={s} />
          ))}
        </div>
      </div>
    </Phone>
  )
}

function Settings() {
  return (
    <Phone>
      <header className="chrome-blur sticky top-0 z-30 border-b border-hairline px-4 pb-3 pt-3">
        <BackLink
          to="/$businessSlug/settings"
          params={{ businessSlug: 'demo' }}
        >
          Settings
        </BackLink>
        <h1 className="truncate text-page-title text-ink">My details</h1>
      </header>
      <SettingsBody>
        <SettingsGroup title="You">
          <SettingsLinkRow
            to="/"
            icon={User}
            title="My details"
            value="Terence"
          />
          <SettingsLinkRow
            to="/"
            icon={KeyRound}
            tint="green"
            title="Licences & insurance"
            badge={<RowBadge tone="amber">Expiring</RowBadge>}
          />
          <SettingsLinkRow
            to="/"
            icon={ShieldCheck}
            tint="grey"
            title="Two-step sign-in"
            value="Off"
          />
        </SettingsGroup>
        <SettingsGroup title="Business" footer="Only the owner sees these.">
          <SettingsLinkRow
            to="/"
            icon={Users}
            tint="orange"
            title="Team"
            value="3 people"
          />
          <SettingsRow
            icon={Palette}
            tint="red"
            title="Appearance"
            value="System"
          />
        </SettingsGroup>
        <SettingsGroup title="Your details">
          <FieldRow id="n" label="Name">
            <input
              id="n"
              defaultValue="Terence Walsh"
              className="h-11 w-full rounded-xl bg-surface-3 px-3 text-body text-ink outline-none focus:ring-2 focus:ring-blue"
            />
          </FieldRow>
        </SettingsGroup>
        <DangerGroup>
          <button type="button" className={DANGER_ROW_CLASS}>
            Sign out
          </button>
        </DangerGroup>
        <SaveBar visible pending={false} label="Save" />
      </SettingsBody>
    </Phone>
  )
}

function ErrorScreen() {
  return (
    <Phone>
      {new URLSearchParams(location.search).get('old') ? (
        <ErrorComponent
          error={new Error('[CONVEX Q(jobs:listDay)] Server Error')}
        />
      ) : (
        <AppErrorScreen
          error={new Error('[CONVEX Q(jobs:listDay)] Server Error')}
          reset={() => {}}
        />
      )}
    </Phone>
  )
}

/**
 * The "Could not reach PestM8" notice over the schedule's header: Try again
 * first, Reload once that hasn't helped (with a save waiting), and offline.
 */
function reach(
  props: Pick<
    Parameters<typeof ReachNotice>[0],
    'online' | 'waitingToSave' | 'action'
  > &
    Partial<Pick<Parameters<typeof ReachNotice>[0], 'updated' | 'outbox'>>,
) {
  return function Reach() {
    return (
      <Phone>
        <Header kicker="October 2026" title="Schedule" />
        <div className="space-y-3 p-4">
          {[0, 1, 2].map((card) => (
            <div key={card} className="h-40 rounded-2xl bg-surface" />
          ))}
        </div>
        <ReachNotice
          updated={null}
          {...props}
          onTry={() => {}}
          onReload={() => {}}
          onDismiss={() => {}}
        />
      </Phone>
    )
  }
}

/**
 * The Schedule on a phone as the page draws it, from props: the header (its
 * markup, as `Header`), the week strip, the "Updated" note under it, and the
 * day or week below. Nothing here reads the phone's copy; `note` says what
 * the page's `useKeptNote` would have.
 */
function KeptSchedule({
  note,
  view,
  heading,
  summary = <SummaryLine />,
  filterButton,
  children,
}: {
  note: Pick<KeptNote, 'phase' | 'tone' | 'asOf'>
  view: ScheduleView
  heading: string
  /** The line under the heading (`SummaryLine`), its height kept. */
  summary?: ReactNode
  /** The Job view's filters, at the end of the switch's row. */
  filterButton?: ReactNode
  children: ReactNode
}) {
  const today = perthTodayKey()
  const weekStart = startOfWeekKey(today)
  return (
    <Phone>
      <Header kicker={formatMonthLabel(today)} title="Schedule" />
      <div className="border-b border-hairline bg-chrome">
        <div className="flex items-center justify-between px-3 pt-2">
          <span className="size-8" />
          <span className="text-body font-semibold text-blue">Today</span>
          <span className="size-8" />
        </div>
        <WeekStrip
          startKey={weekStart}
          selectedKey={today}
          todayKey={today}
          load={scheduleWeek(weekStart)}
          onSelect={() => {}}
        />
      </div>
      <KeptCopyNote {...note} timezone={TZ} todayKey={today} />
      <section className="px-4 pt-4 pb-6">
        <div className="mb-3 flex min-h-9 items-center justify-between gap-3">
          <Segmented
            label="View"
            value={view}
            options={SCHEDULE_VIEW_OPTIONS}
            onChange={() => {}}
          />
          {filterButton}
        </div>
        <div className="mb-3 min-w-0">
          <h2 className="section-label truncate">{heading}</h2>
          {summary}
        </div>
        {children}
      </section>
    </Phone>
  )
}

/** A time of day on `dayKey`, in Perth: the business's clock. */
function perthAt(dayKey: string, time: string): number {
  return Date.parse(`${dayKey}T${time}:00+08:00`)
}

/**
 * A technician's day on the phone (6 Nov 2026): the View switch with the
 * filters' icon at the end of its row, blue with "1" since the phone opens
 * on their own jobs, then the heading and its one line, "2 of 4 jobs".
 * `schedule-day-filters-open` taps it. `schedule-day-sorted` opens on
 * everyone's Termite Inspections, by suburb.
 */
function scheduleDayFilters(initial: ScheduleFilterSearch = {}) {
  return function ScheduleDayFilters() {
    return <DayFilters initial={initial} />
  }
}

function DayFilters({ initial }: { initial: ScheduleFilterSearch }) {
  const today = perthTodayKey()
  const jobs = JOBS as never as Array<JobRow>
  const filters = useHarnessFilters(jobs, initial, jobs[0].assignedMembershipId)
  return (
    <KeptSchedule
      note={{ phase: 'hidden', tone: 'live', asOf: null }}
      view="job"
      heading={formatDayLabel(today)}
      summary={
        <DaySummary
          jobs={jobs}
          shown={filters.filteredJobs}
          timezone={TZ}
          todayKey={today}
        />
      }
      filterButton={
        <ScheduleFilterButton jobs={jobs} members={MEMBERS} filters={filters} />
      }
    >
      <div className="flex flex-col gap-2.5">
        {filters.filteredJobs.map((job) => (
          <JobCard
            key={job._id}
            job={job}
            timezone={TZ}
            onOpen={() => {}}
            hideTechnician
          />
        ))}
      </div>
    </KeptSchedule>
  )
}

/**
 * A job someone else leads, on the list of one person going along (Dec
 * 2026): the line under the suburb, the stripe in both colours, and the
 * day's "· 1 with Terence". `schedule-day-going-along` is Kevin's My jobs;
 * `schedule-day-chosen` is Overview with Kevin chosen in the filter, whose
 * sheet (`-open`) says "1 with Kevin" under Terence and "1 with Terence"
 * under Kevin.
 */
function scheduleGoingAlong(chosen: boolean) {
  return function ScheduleGoingAlong() {
    return <GoingAlongDay chosen={chosen} />
  }
}

function GoingAlongDay({ chosen }: { chosen: boolean }) {
  const today = perthTodayKey()
  const all = JOBS as never as Array<JobRow>
  const jobs = chosen ? all : all.filter((job) => isOnJob(job, 'm_kev'))
  const filters = useHarnessFilters(jobs, chosen ? { staff: 'm_kev' } : {})
  const listOf: ListOf = {
    membershipId: 'm_kev',
    name: chosen ? 'Kevin' : null,
  }
  return (
    <KeptSchedule
      note={{ phase: 'hidden', tone: 'live', asOf: null }}
      view="job"
      heading={formatDayLabel(today)}
      summary={
        <DaySummary
          jobs={jobs}
          shown={filters.filteredJobs}
          timezone={TZ}
          todayKey={today}
          withOthers={goingAlongCount(filters.filteredJobs, listOf)}
        />
      }
      filterButton={
        <ScheduleFilterButton
          jobs={jobs}
          members={MEMBERS}
          filters={filters}
          hideStaff={!chosen}
        />
      }
    >
      <div className="flex flex-col gap-2.5">
        {filters.filteredJobs.map((job) => (
          <JobCard
            key={job._id}
            job={job}
            timezone={TZ}
            onOpen={() => {}}
            hideTechnician
            listOf={listOf}
          />
        ))}
      </div>
    </KeptSchedule>
  )
}

/**
 * Today, opened with no signal from the copy kept on the phone, written
 * yesterday evening: the note, and the day's recurring visits, which a copy
 * from before the day has none of, said from the week's count.
 */
function ScheduleKeptDay() {
  const today = perthTodayKey()
  return (
    <KeptSchedule
      note={{
        phase: 'shown',
        tone: 'no-signal',
        asOf: perthAt(addDays(today, -1), '17:10'),
      }}
      view="job"
      heading={formatDayLabel(today)}
    >
      <div className="mb-3">
        <RecurringDueNote count={2} businessSlug="demo" kept />
      </div>
      <div className="flex flex-col gap-2.5">
        {JOBS.filter((job) => job.status !== 'recurring').map((job) => (
          <JobCard
            key={job._id}
            job={job as never}
            timezone={TZ}
            onOpen={() => {}}
            hideTechnician
          />
        ))}
      </div>
    </KeptSchedule>
  )
}

/** This week, from the copy kept on the phone, with the socket down: the
 * note's "Could not reach PestM8" and a time earlier today. */
function ScheduleKeptWeek() {
  const today = perthTodayKey()
  const weekStart = startOfWeekKey(today)
  return (
    <KeptSchedule
      note={{
        phase: 'shown',
        tone: 'unreachable',
        asOf: perthAt(today, '07:42'),
      }}
      view="week"
      heading={formatWeekRange(weekStart)}
    >
      <WeekView
        businessId={bizId}
        businessSlug="demo"
        timezone={TZ}
        weekStart={weekStart}
        todayKey={today}
        focusKey={today}
        week={scheduleWeek(weekStart)}
        showTeam
        onOpenJob={() => {}}
        onOpenDay={() => {}}
      />
    </KeptSchedule>
  )
}

/**
 * The Week View with its filter (6 Nov 2026): Kevin's week, his jobs and
 * his due visits, the line "1 of 4 jobs". `schedule-week-filters-open` taps
 * the icon.
 */
function ScheduleWeekFilters() {
  const today = perthTodayKey()
  const weekStart = startOfWeekKey(today)
  const filters = useHarnessFilters([], { staff: 'm_kev' })
  return (
    <KeptSchedule
      note={{ phase: 'hidden', tone: 'live', asOf: null }}
      view="week"
      heading={formatWeekRange(weekStart)}
      summary={
        <WeekSummary
          businessId={bizId}
          weekStart={weekStart}
          timezone={TZ}
          week={scheduleWeek(weekStart)}
          staffId={filters.staffId}
        />
      }
      filterButton={
        <WeekFilterButton
          businessId={bizId}
          weekStart={weekStart}
          timezone={TZ}
          members={MEMBERS}
          filters={filters}
        />
      }
    >
      <WeekView
        businessId={bizId}
        businessSlug="demo"
        timezone={TZ}
        weekStart={weekStart}
        todayKey={today}
        focusKey={today}
        week={scheduleWeek(weekStart)}
        showTeam
        staffId={filters.staffId}
        onOpenJob={() => {}}
        onOpenDay={() => {}}
      />
    </KeptSchedule>
  )
}

/** A day three weeks out, asked for with no signal: the phone keeps this
 * week and next, so the list's place says so, with the way back. */
function ScheduleNotKeptDay() {
  const asked = addDays(perthTodayKey(), 21)
  return (
    <KeptSchedule
      note={{
        phase: 'shown',
        tone: 'no-signal',
        asOf: perthAt(perthTodayKey(), '07:42'),
      }}
      view="job"
      heading={formatDayLabel(asked)}
    >
      <NotKeptDay label={formatDayLabel(asked)} onToday={() => {}} />
    </KeptSchedule>
  )
}

/** The Schedule with no signal and nothing of this week on the phone. */
function ScheduleNotKeptPage() {
  return (
    <Phone>
      <SidebarProvider className="block min-h-0">
        <AccessProvider businessId={bizId}>
          <ScheduleNotKept
            businessId={bizId}
            businessSlug="demo"
            kicker={formatMonthLabel(perthTodayKey())}
            title="Schedule"
          />
        </AccessProvider>
      </SidebarProvider>
    </Phone>
  )
}

/**
 * Today with no signal, two bookings on the phone under the day's cards:
 * one not sent yet, one sent as the signal went and not answered.
 */
function ScheduleOutboxDay() {
  const today = perthTodayKey()
  return (
    <OutboxSchedule
      heading={formatDayLabel(today)}
      day={outboxDayOf([{ items: [WAITING, SENDING] }])}
      jobs={JOBS.filter((job) => job.status !== 'recurring').slice(0, 2)}
    />
  )
}

/**
 * Back with signal: one booking sent, its slot now the real job, #1046,
 * Pending, kept where it was until the day is drawn afresh; the other
 * still not sent yet.
 */
function ScheduleOutboxLatched() {
  const today = perthTodayKey()
  return (
    <OutboxSchedule
      heading={formatDayLabel(today)}
      note="hidden"
      day={outboxDayOf(
        [
          { items: [TO_SEND, WAITING] },
          { items: [SENT, WAITING], rows: [MADE], dayLive: true },
        ],
        today,
        true,
      )}
      jobs={JOBS.filter((job) => job.status !== 'recurring').slice(0, 2)}
    />
  )
}

/** A day with bookings on the phone and no jobs: no "This day is clear.". */
function ScheduleOutboxOnly() {
  const day = addDays(perthTodayKey(), 2)
  const later = {
    ...WAITING,
    booking: { ...WAITING.booking, scheduledAt: laterAt(2) },
  }
  return (
    <OutboxSchedule
      heading={formatDayLabel(day)}
      day={outboxDayOf([{ items: [later] }], day)}
      dayShown={day}
      jobs={[]}
    />
  )
}

/**
 * Today with no jobs: a booking of another day that needs a look, in
 * today's group with its date, and after it one saved by a newer PestM8,
 * a card of its own (plan D13).
 */
function ScheduleOutboxTodayForeign() {
  const today = perthTodayKey()
  const look: OutboxItem = {
    ...WAITING,
    localId: 'harness-look',
    state: 'needsLook',
    problem: { code: 'INVALID_ASSIGNEE' },
    booking: { ...WAITING.booking, scheduledAt: laterAt(3) },
  }
  const foreign: OutboxItem = { ...SENDING, localId: 'harness-newer', v: 2 }
  const drawn = outboxDayOf([{ items: [look] }])
  return (
    <OutboxSchedule
      heading={formatDayLabel(today)}
      day={{
        ...drawn,
        foreign: [foreign],
        heading: outboxHeading(countsOf([look, foreign])),
      }}
      jobs={[]}
    />
  )
}

/** The Schedule's day on a phone with its "Not sent yet" group, as the page
 * draws it (the route's own markup; `KeptSchedule` above it). */
function OutboxSchedule({
  heading,
  day,
  jobs,
  dayShown = perthTodayKey(),
  note = 'shown',
}: {
  heading: string
  day: OutboxDay
  jobs: Array<(typeof JOBS)[number]>
  dayShown?: string
  note?: 'shown' | 'hidden'
}) {
  const grid = 'flex flex-col gap-2.5 md:grid md:grid-cols-2 md:items-stretch'
  return (
    <KeptSchedule
      note={{
        phase: note,
        tone: 'no-signal',
        asOf: perthAt(perthTodayKey(), '07:42'),
      }}
      view="job"
      heading={heading}
    >
      {jobs.length > 0 && (
        <div className={grid}>
          {jobs.map((job) => (
            <JobCard
              key={job._id}
              job={job as never}
              timezone={TZ}
              onOpen={() => {}}
              hideTechnician
              dayShown={dayShown}
            />
          ))}
        </div>
      )}
      <OutboxGroup
        day={day}
        timezone={TZ}
        dayShown={dayShown}
        onOpenItem={() => {}}
        onOpenJob={() => {}}
        weatherOf={() => ({ status: 'outOfWindow' })}
        grid={grid}
        className={jobs.length > 0 ? 'mt-6' : ''}
      />
    </KeptSchedule>
  )
}

/**
 * Bookings kept in this browser's outbox for a shot, as New Job keeps them,
 * and the outbox read: so the real screens find them there. Fixed keys, so a
 * shot taken again keeps the same ones.
 */
function WithBookings({
  items,
  children,
}: {
  items: Array<OutboxItem>
  children: ReactNode
}) {
  const [ready, setReady] = useState(false)
  useEffect(() => {
    seedRootState({ token: HARNESS_TOKEN, theme: 'system' })
    void (async () => {
      for (const item of items) await keepOutboxItem(item)
      outbox.start(() => null)
      await outbox.refresh()
      setReady(true)
    })()
  }, [items])
  return ready ? children : null
}

const AGENDA_BOOKINGS = [WAITING, SENDING]

/** A desktop's day agenda with the two bookings on the phone under its
 * cards, drawn by the panel itself from the outbox. */
function AgendaOutbox() {
  const today = perthTodayKey()
  const jobs = JOBS.filter((job) => job.status !== 'recurring') as never
  const filters = useHarnessFilters(jobs)
  return (
    <div className="min-h-screen bg-canvas p-4">
      <AccessProvider businessId={bizId}>
        <WithBookings items={AGENDA_BOOKINGS}>
          <DayAgendaPanel
            businessId={bizId}
            businessSlug="demo"
            state="WA"
            timezone={TZ}
            selectedKey={today}
            todayKey={today}
            jobs={jobs}
            members={MEMBERS}
            view="job"
            onViewChange={() => {}}
            filters={filters}
            onOpenJob={() => {}}
            onOpenItem={() => {}}
          />
        </WithBookings>
      </AccessProvider>
    </div>
  )
}

/**
 * A booking of the phone's on a clear day of this week (the harness's are
 * two, three, five and six days from today either way, `scheduleDay`), the
 * nearest ahead where the week has one.
 */
const ON_CLEAR_DAY: OutboxItem = (() => {
  const today = perthTodayKey()
  const weekStart = startOfWeekKey(today)
  const weekEnd = addDays(weekStart, 6)
  const days =
    [2, 3, 5, 6, -2, -3, -5, -6].find((n) => {
      const key = dayKeyOf(laterAt(n, 10), TZ)
      return key >= weekStart && key <= weekEnd
    }) ?? 2
  return {
    ...WAITING,
    localId: 'harness-week',
    requestId: '00000000-0000-4000-8000-0000000000a1',
    booking: { ...WAITING.booking, scheduledAt: laterAt(days, 10) },
    display: {
      ...WAITING.display,
      clientName: 'Priya Raman',
      addressLine: '17 Alma Rd',
      suburb: 'Mount Lawley',
      postcode: '6050',
    },
  }
})()

const WEEK_BOOKINGS = [WAITING, SENDING, ON_CLEAR_DAY]

/**
 * The Week View with bookings on the phone and no signal (plan §9.3):
 * today's two under its jobs, each a block with its chip where the status
 * goes, and a clear day with one, which draws no "No jobs". Drawn by the
 * view itself, from the outbox.
 */
function WeekOutbox() {
  const today = perthTodayKey()
  const weekStart = startOfWeekKey(today)
  return (
    <AccessProvider businessId={bizId}>
      <KeptSchedule
        note={{
          phase: 'shown',
          tone: 'no-signal',
          asOf: perthAt(today, '07:42'),
        }}
        view="week"
        heading={formatWeekRange(weekStart)}
      >
        <WithBookings items={WEEK_BOOKINGS}>
          <WeekView
            businessId={bizId}
            businessSlug="demo"
            timezone={TZ}
            weekStart={weekStart}
            todayKey={today}
            focusKey={today}
            week={scheduleWeek(weekStart)}
            showTeam
            onOpenJob={() => {}}
            onOpenDay={() => {}}
            outbox={{
              onOpenItem: () => {},
              redrawKey: 'harness',
              mineOnly: null,
            }}
          />
        </WithBookings>
      </KeptSchedule>
    </AccessProvider>
  )
}

/**
 * Today in the week, back with signal: one booking sent, its slot now the
 * real job, #1046, Pending, kept under the day's jobs until the week is
 * drawn afresh (and not in their time order, where it would push every
 * block under it down); the other still not sent yet.
 */
function WeekOutboxLatched() {
  const today = perthTodayKey()
  const weekStart = startOfWeekKey(today)
  return (
    <KeptSchedule
      note={{ phase: 'hidden', tone: 'live', asOf: null }}
      view="week"
      heading={formatWeekRange(weekStart)}
    >
      <div className="flex flex-col gap-3">
        <WeekDay
          initials
          dayKey={today}
          phase="today"
          businessSlug="demo"
          timezone={TZ}
          committed={
            [...JOBS.filter((job) => job.status !== 'recurring'), MADE] as never
          }
          dueHere={[]}
          carried={[]}
          recurringCount={0}
          onOpenJob={() => {}}
          onOpenDay={() => {}}
          outboxDay={outboxDayOf(
            [
              { items: [TO_SEND, WAITING] },
              { items: [SENT, WAITING], rows: [MADE], dayLive: true },
            ],
            today,
            true,
          )}
          onOpenItem={() => {}}
        />
      </div>
    </KeptSchedule>
  )
}

/**
 * The Job tab with no signal (plan part 2c §9.8): the bookings on the phone
 * in a group of their own above the list, of every day, each card dated and
 * its people named as the list's own are, over the list's placeholder: the
 * list itself isn't kept on the phone. The route's own markup.
 */
function JobTabOutbox() {
  const later: OutboxItem = {
    ...WAITING,
    booking: { ...WAITING.booking, scheduledAt: laterAt(2) },
  }
  const list = outboxListOf<JobRow>([{ items: [later, SENDING] }])
  return (
    <Phone>
      <Header title="Jobs" />
      <div className="px-4 pt-3">
        <div className="flex min-h-9 items-center justify-between gap-3">
          <div className="shrink-0 whitespace-nowrap">
            <Segmented
              label="View"
              value="job"
              options={[
                { value: 'job', label: 'Job' },
                { value: 'recurring', label: 'Recurring Job' },
              ]}
              onChange={() => {}}
            />
          </div>
          <JobListFilterButton
            status={undefined}
            staffId="all"
            sort="booked"
            members={MEMBERS}
            showStaff
            onChange={() => {}}
          />
        </div>
      </div>
      <section className="px-4 pt-3 pb-6">
        <p className="mb-3 min-h-5 text-caption tabular-nums text-muted" />
        <OutboxGroup
          day={{
            slots: list.slots.map((slot) => ({
              ...slot,
              row: slot.real ?? slot.card,
            })),
            hidden: list.hidden,
            heading: list.heading,
            lineLive: list.lineLive,
          }}
          timezone={TZ}
          onOpenItem={() => {}}
          onOpenJob={() => {}}
          weatherOf={() => ({ status: 'outOfWindow' })}
          grid="flex flex-col gap-2.5 md:grid md:grid-cols-2 md:items-stretch xl:grid-cols-3"
          className="mb-6"
        />
        <ListPending label="Loading jobs" count={3} columns={3} size="job" />
      </section>
    </Phone>
  )
}

const SUBI_BOOKINGS = [FOR_SUBI, FOR_SUBI_ROKEBY]

/**
 * A client's Jobs tab with two of their bookings on the phone (plan §9.8):
 * at the end of "Coming up", in "Nothing booked."'s place, headed as a
 * day's group is, each with its chip where the status pill goes and its
 * site, the client having two. The live sheet (the `client` specimen's
 * client), drawn from the outbox itself.
 */
function ClientJobsOutbox() {
  state.technician = false
  state.actingAs = false
  return (
    <Phone>
      <AccessProvider businessId={bizId}>
        <Header title="Clients" />
        <WithBookings items={SUBI_BOOKINGS}>
          <ClientSheet
            businessId={bizId}
            timezone={TZ}
            businessSlug="demo"
            businessState="WA"
            canManageClients
            clientId="c1"
            onClose={() => {}}
          />
        </WithBookings>
      </AccessProvider>
    </Phone>
  )
}

/** A booking of the person's for their other business (the switcher's
 * second row). */
const FOR_HILLS: OutboxItem = {
  ...WAITING,
  localId: 'harness-hills',
  requestId: '00000000-0000-4000-8000-0000000000a2',
  businessId: 'biz_hills' as never,
  businessName: 'Hills Pest & Termite',
}

/**
 * What leaving asks of the bookings on this phone (plan §11.1–§11.2), as
 * `OutboxLeaveGuard`'s one ConfirmDialog asks it, over Settings' Sign out.
 */
function LeaveConfirm({ question }: { question: LeaveQuestion | null }) {
  return (
    <Phone>
      <Header title="Settings" />
      <SettingsBody>
        <DangerGroup>
          <button type="button" className={DANGER_ROW_CLASS}>
            Sign out
          </button>
        </DangerGroup>
      </SettingsBody>
      {question && (
        <ConfirmDialog
          open
          onOpenChange={() => {}}
          {...question}
          onConfirm={() => {}}
          labelInset
        />
      )}
    </Phone>
  )
}

const LEAVE_CONFIRMS: Record<string, () => ReactNode> = {
  // Two of Swan River's, one sent with no answer yet.
  'leave-confirm-signout': () => (
    <LeaveConfirm question={signOutQuestion([WAITING, SENDING], BIZ)} />
  ),
  // One of them another business's.
  'leave-confirm-signout-other-business': () => (
    <LeaveConfirm question={signOutQuestion([WAITING, FOR_HILLS], BIZ)} />
  ),
  // Switching business with two of this one's (X7).
  'leave-confirm-switch': () => (
    <LeaveConfirm question={switchQuestion([WAITING, SENDING], Date.now())} />
  ),
  // …of a business whose name runs "Stay in …" past two lines at 375px:
  // held to two, ending "…", the body naming it in full.
  'leave-confirm-switch-long-name': () => (
    <LeaveConfirm
      question={switchQuestion(
        [
          {
            ...WAITING,
            businessName: 'Allpest Pest Control & Termite Management',
          },
          {
            ...SENDING,
            businessName: 'Allpest Pest Control & Termite Management',
          },
        ],
        Date.now(),
      )}
    />
  ),
  // The phone's storage not read in 3 s: never a plain yes (S2, F4).
  'leave-confirm-unreadable': () => (
    <LeaveConfirm question={UNREADABLE_QUESTION} />
  ),
}

/** Settings' Sign out after its request failed, two bookings already
 * discarded by its confirm, which stand (plan D27). */
function SignOutFailedDiscarded() {
  return (
    <Phone>
      <Header title="Settings" />
      <SettingsBody>
        <DangerGroup>
          <div className="px-3.5 py-3">
            <FormAlert>{signOutFailedWords(2)}</FormAlert>
          </div>
          <button type="button" className={DANGER_ROW_CLASS}>
            Sign out
          </button>
        </DangerGroup>
      </SettingsBody>
    </Phone>
  )
}

/** The no-business screen with no signal; `signout-offline-nobusiness`
 * taps its Sign out, which says so and does nothing else (S20). */
function SignOutOfflineNoBusiness() {
  return (
    <NoSignal>
      <NoBusiness email="kevin@swanriverpest.example" />
    </NoSignal>
  )
}

/**
 * The sign-in screen with two bookings of Terence's on the phone, not sent
 * yet (plan §11.4): the line under the title says whose they are, and that
 * signing in as anyone else discards them, over the line saying what
 * PestM8 is, which gives way to it. The form is the page's markup, Add to
 * Home Screen included (as an iPhone in Safari has it); the line is
 * `OutboxOnPhoneLine` itself, reading the phone (`useOnPhoneLine`).
 */
function LoginOutboxLine() {
  return (
    <WithBookings items={AGENDA_BOOKINGS}>
      <LoginOutboxLinePage />
    </WithBookings>
  )
}

function LoginOutboxLinePage() {
  const line = useOnPhoneLine()
  const id = useId()
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-[460px] flex-col justify-center px-6">
      <div className="mb-8">
        <p className="section-label mb-2">PestM8</p>
        <h1 className="text-page-title text-ink">Sign in</h1>
        <div className="relative mt-2">
          <p
            className={
              line === null
                ? 'text-body text-muted'
                : 'invisible text-body text-muted'
            }
          >
            Scheduling and compliance reporting for Australian pest control.
          </p>
          <OutboxOnPhoneLine line={line} id={id} over />
        </div>
      </div>
      <form className="flex flex-col gap-3">
        {['Email', 'Password'].map((label) => (
          <label key={label} className="flex flex-col gap-1.5">
            <span className="section-label">{label}</span>
            <input
              type={label === 'Email' ? 'email' : 'password'}
              className={FIELD}
            />
          </label>
        ))}
        <button
          type="button"
          aria-describedby={line === null ? undefined : id}
          className={`${PRIMARY_BUTTON} mt-2`}
        >
          Sign in
        </button>
        <span className="flex min-h-11 items-center justify-center text-body text-blue">
          Forgot password?
        </span>
        <InstallLink method="ios-safari" />
      </form>
    </main>
  )
}

/** Working in Kevin's account with two of Terence's own bookings held on
 * the phone: the banner is where they show (plan §11.5). */
function SwitchBannerOutbox() {
  state.actingAs = true
  return (
    <WithBookings items={AGENDA_BOOKINGS}>
      <Warnings />
    </WithBookings>
  )
}

const SWITCHER_BOOKINGS = [FOR_HILLS]

/** The business switcher, opened (`switcher-outbox-row`), with one of the
 * person's bookings for Hills Pest & Termite on the phone: its row says
 * so, as they go once the person is back in it (X7). */
function SwitcherOutboxRow() {
  return (
    <Phone>
      <AccessProvider businessId={bizId}>
        <WithBookings items={SWITCHER_BOOKINGS}>
          <div className="w-64 p-2">
            <BusinessSwitcher
              current={{ _id: bizId, name: 'Swan River Pest Co', slug: 'demo' }}
              membership={{ role: 'owner', colour: '#0A84FF' }}
            />
          </div>
        </WithBookings>
      </AccessProvider>
    </Phone>
  )
}

/**
 * A booking on the phone opened from its card (plan part 2c §9.5), in one
 * state: `OutboxItemView` as `OutboxItemBody` draws it, from what the
 * sender would say of it (`facts`), with its footer's fix and Discard.
 */
function OutboxSheet({
  item,
  facts = {},
  roster = MEMBERS,
  children,
}: {
  item: OutboxItem
  facts?: Partial<InsetFacts>
  roster?: ReadonlyArray<(typeof MEMBERS)[number]>
  children?: ReactNode
}) {
  const now = Date.now()
  return (
    <Phone>
      <Header title="Schedule" />
      <SheetShell open onClose={() => {}}>
        <OutboxItemView
          facts={{
            item,
            lineLive: false,
            held: null,
            sendingHere: false,
            sendingElsewhere: false,
            storageTrouble: false,
            timezone: TZ,
            todayKey: perthTodayKey(),
            ...facts,
          }}
          footer={outboxFooter(item, { now, mayHaveGone: false })}
          roster={roster as never}
          down={null}
          seesPrices
        >
          {children}
        </OutboxItemView>
      </SheetShell>
    </Phone>
  )
}

// ── "Booked on {client}" (2c-J J3) ───────────────────────────────────────

/** The day's jobs flagged in these shots: Harriet Cole's, moved onto her
 * by the server's rule, and the Noodle House's, booked on a booking that
 * was. */
const FLAGGED_JOBS: ReadonlyMap<string, string> = new Map([
  ['j1', BOOKED_ON_HARRIET.localId],
  ['j5', BOOKED_ON_DEPENDANT[1].localId],
])

/**
 * Today back with signal, drawn afresh: the cards of jobs the server's rule
 * moved onto a client the business had say so under the suburb, "Booked on
 * Harriet Cole", in amber with the Info glyph; Daniel Price's, booked as
 * typed, doesn't. Each flagged job's Note row starts with who rang, as the
 * notes it went with do (`FLAGGED_JOB_NOTES`), so the card is as tall as
 * it would be. The route's own markup.
 */
function FlagBookedOn() {
  const today = perthTodayKey()
  const jobs = JOBS.filter((job) => ['j1', 'j3', 'j5'].includes(job._id)).map(
    (job) =>
      FLAGGED_JOBS.has(job._id) && job._id in FLAGGED_JOB_NOTES
        ? { ...job, notePreview: notePreviewOf(FLAGGED_JOB_NOTES[job._id]) }
        : job,
  )
  return (
    <KeptSchedule
      note={{ phase: 'hidden', tone: 'live', asOf: null }}
      view="job"
      heading={formatDayLabel(today)}
    >
      <div className="flex flex-col gap-2.5 md:grid md:grid-cols-2 md:items-stretch">
        {jobs.map((job) => (
          <JobCard
            key={job._id}
            job={job as never}
            timezone={TZ}
            onOpen={() => {}}
            hideTechnician
            dayShown={today}
            bookedOn={FLAGGED_JOBS.has(job._id)}
          />
        ))}
      </div>
    </KeptSchedule>
  )
}

/** The same in the Week View: the line under a block's service and suburb.
 * Check the name column keeps its width and the line truncates. */
function FlagBookedOnWeek() {
  const today = perthTodayKey()
  const weekStart = startOfWeekKey(today)
  return (
    <KeptSchedule
      note={{ phase: 'hidden', tone: 'live', asOf: null }}
      view="week"
      heading={formatWeekRange(weekStart)}
    >
      <div className="flex flex-col gap-3">
        <WeekDay
          initials
          dayKey={today}
          phase="today"
          businessSlug="demo"
          timezone={TZ}
          committed={JOBS.filter((job) => job.status !== 'recurring') as never}
          dueHere={[]}
          carried={[]}
          recurringCount={0}
          onOpenJob={() => {}}
          onOpenDay={() => {}}
          bookedOn={FLAGGED_JOBS}
        />
      </div>
    </KeptSchedule>
  )
}

/**
 * A flagged job's sheet, as the Schedule opens it: the real sheet, its
 * "Booked on {client}" under the Property card read from the bookings kept
 * on this phone (`items`, in a business of their own: `FLAG_BIZ`, or
 * `businessId`). The shoot plan brings the panel into view.
 */
function flaggedSheet(
  jobId: string,
  items: Array<OutboxItem>,
  businessId: string = FLAG_BIZ,
) {
  return function FlaggedSheet() {
    return (
      <Phone>
        <AccessProvider businessId={businessId as never}>
          <Header title="Schedule" />
          <WithBookings items={items}>
            <JobDetailSheet
              businessId={businessId as never}
              businessSlug="demo"
              timezone={TZ}
              jobId={jobId}
              canReassign
              canDelete
              onClose={() => {}}
            />
          </WithBookings>
        </AccessProvider>
      </Phone>
    )
  }
}

const FLAG_SHEETS: Record<string, () => ReactNode> = {
  // At her own site, the address typed: why, what was typed, and that the
  // caller's number is in the notes; Got it and Open Harriet Cole, and Book
  // as a new client instead under them (2c-J J4).
  'outbox-flag-booked-on-sheet': flaggedSheet('j1', [BOOKED_ON_HARRIET]),
  // At a new site of his, found by his name and mobile; Book as a new
  // client instead.
  'outbox-flag-new-site': flaggedSheet('j3', [BOOKED_ON_NEW_SITE]),
  // Booked on a booking that was moved: that one's words, its caller line
  // in this job's notes too, and the longest Open {client} there is. Check
  // it wraps inside its button at 390.
  'outbox-flag-dependant': flaggedSheet('j5', BOOKED_ON_DEPENDANT),
  // A Recurring Job's first visit: Open the Recurring Job.
  'outbox-flag-series': flaggedSheet('j2', [BOOKED_ON_SERIES]),
  // Book as a new client instead (2c-J J4), each in a business of its own
  // (`BOOK_AS_NEW_BIZ`). At the new site the move made, a second job booked
  // on it and both sent: the button, in a row of its own, and (the shoot
  // plan taps it) the question for both.
  'outbox-flag-book-as-new': flaggedSheet(
    'j3',
    BOOK_AS_NEW_CHAIN,
    BOOK_AS_NEW_BIZ.chain,
  ),
  // At her own site, alone: tapped and confirmed, put back: greyed, and
  // its words say she's on a new client now.
  'outbox-flag-book-as-new-done': flaggedSheet(
    'j1',
    BOOK_AS_NEW_DONE,
    BOOK_AS_NEW_BIZ.done,
  ),
  // The same with no answer from PestM8: the reason in the question, then
  // under the panel once it's closed, the button kept.
  'outbox-flag-book-as-new-failed': flaggedSheet(
    'j1',
    BOOK_AS_NEW_FAILS,
    BOOK_AS_NEW_BIZ.failed,
  ),
  // Its second job still on the phone: the line in the button's place.
  'outbox-flag-chain-waiting': flaggedSheet(
    'j3',
    BOOK_AS_NEW_WAITING,
    BOOK_AS_NEW_BIZ.waiting,
  ),
  // A Recurring Job booked on it: no row, Got it and Open Daniel Price
  // alone, as before J4.
  'outbox-flag-series-chain': flaggedSheet(
    'j3',
    BOOK_AS_NEW_SERIES_CHAIN,
    BOOK_AS_NEW_BIZ.series,
  ),
  // Refused before, other jobs at the site booked on him the same way.
  'outbox-flag-refused': flaggedSheet(
    'j3',
    BOOK_AS_NEW_REFUSED,
    BOOK_AS_NEW_BIZ.refused,
  ),
}

/** Needing a look, for `code`. */
function lookingAt(item: OutboxItem, code: string): OutboxItem {
  return { ...item, state: 'needsLook', problem: { code } }
}

/** A Recurring Job booked offline for yesterday morning, its first visit
 * gone by before it was sent. */
const LATE_SERIES: OutboxItem = lookingAt(
  {
    ...WAITING,
    kind: 'series',
    booking: {
      ...WAITING.booking,
      scheduledAt: laterAt(-1, 8),
      repeat: { count: 3, unit: 'month' },
    },
    createdAt: laterAt(-1, 7),
  },
  'FIRST_VISIT_PAST',
)

const OUTBOX_SHEETS: Record<string, () => ReactNode> = {
  // Waiting with no signal; going now; sent as the signal went; sent by an
  // earlier page and not answered (locked); being sent from another tab;
  // and the phone's storage not answering.
  'outbox-sheet-waiting': () => <OutboxSheet item={WAITING} />,
  'outbox-sheet-sending': () => (
    <OutboxSheet item={SENDING} facts={{ lineLive: true, sendingHere: true }} />
  ),
  'outbox-sheet-sending-dead-line': () => (
    <OutboxSheet item={SENDING} facts={{ sendingHere: true }} />
  ),
  'outbox-sheet-locked': () => (
    <OutboxSheet item={SENDING} facts={{ lineLive: true }} />
  ),
  'outbox-sheet-other-tab': () => (
    <OutboxSheet
      item={SENDING}
      facts={{ lineLive: true, sendingElsewhere: true }}
    />
  ),
  'outbox-sheet-storage': () => (
    <OutboxSheet
      item={WAITING}
      facts={{ lineLive: true, storageTrouble: true }}
    />
  ),
  // Needing a look: its lead removed from the team; its client deleted; a
  // Recurring Job's first visit gone by; the server refusing three times;
  // and kept on the phone four days with no signal.
  'outbox-sheet-needs-look-assignee': () => (
    <OutboxSheet
      item={lookingAt(SENDING, 'INVALID_ASSIGNEE')}
      facts={{ lineLive: true }}
      roster={MEMBERS.filter((member) => member._id !== 'm_kev')}
    />
  ),
  'outbox-sheet-site-gone': () => (
    <OutboxSheet
      item={lookingAt(SENDING, 'NOT_FOUND')}
      facts={{ lineLive: true }}
    />
  ),
  'outbox-sheet-first-visit-past': () => (
    <OutboxSheet item={LATE_SERIES} facts={{ lineLive: true }} />
  ),
  'outbox-sheet-server': () => (
    <OutboxSheet
      item={lookingAt(WAITING, 'SERVER')}
      facts={{ lineLive: true }}
    />
  ),
  'outbox-sheet-stale': () => (
    <OutboxSheet
      item={lookingAt({ ...WAITING, createdAt: laterAt(-4, 15) }, 'STALE')}
      facts={{ lineLive: true }}
    />
  ),
  // Part 2c-J. Refused by the checks it carried: work at the site (one
  // job, several, and a Recurring Job), with Send and Edit; and a client
  // the caller may be, with Book on her or as a new client.
  'outbox-sheet-double-booked': () => (
    <OutboxSheet item={DOUBLE_BOOKED} facts={{ lineLive: true }} />
  ),
  'outbox-sheet-double-booked-several': () => (
    <OutboxSheet item={DOUBLE_BOOKED_SEVERAL} facts={{ lineLive: true }} />
  ),
  'outbox-sheet-repeats': () => (
    <OutboxSheet item={REPEATS} facts={{ lineLive: true }} />
  ),
  'outbox-sheet-matched-needs-look': () => (
    <OutboxSheet item={MATCHED_NEEDS_LOOK} facts={{ lineLive: true }} />
  ),
  // Refused again after a Send: "More at …"; refused for three clients and
  // more (the tallest footer); and a new site of a client chosen, which she
  // has already: Book at this site.
  'outbox-sheet-double-booked-more-at': () => (
    <OutboxSheet item={DOUBLE_BOOKED_MORE_AT} facts={{ lineLive: true }} />
  ),
  'outbox-sheet-matched-several': () => (
    <OutboxSheet item={MATCHED_SEVERAL} facts={{ lineLive: true }} />
  ),
  'outbox-sheet-matched-new-site': () => (
    <OutboxSheet item={MATCHED_NEW_SITE} facts={{ lineLive: true }} />
  ),
  // Saved by a newer PestM8: its chip, its line and Discard alone.
  'outbox-sheet-foreign': () => (
    <OutboxSheet item={{ ...WAITING, v: 2 }} facts={{ lineLive: true }} />
  ),
  // Part 2c-I. A second job booked on the client the first makes, held
  // while that one needs a look; and the first's Discard, which takes the
  // second with it, asked once for both.
  'outbox-sheet-held-parent': () => (
    <OutboxSheet
      item={AFTER_WAITING}
      facts={{
        lineLive: true,
        held: 'parent',
        parentClient: WAITING.display.clientName,
      }}
    />
  ),
  // Part 2c-J. The same, beside another booked on that client that was sent
  // and never answered: it goes once PestM8 knows whether that one was.
  'outbox-sheet-held-sibling': () => (
    <OutboxSheet
      item={AFTER_WAITING}
      facts={{
        lineLive: true,
        held: 'sibling',
        parentClient: WAITING.display.clientName,
      }}
    />
  ),
  // Part 2c-J J3. The same behind a first booking the server's rule moved
  // onto a client the business had, then held for work at her site: its
  // card hers now. And that first one's own sheet: the server's words for
  // her site, with Send, Discard and Edit.
  'outbox-sheet-held-parent-moved': () => (
    <OutboxSheet
      item={AFTER_MOVED_PARENT}
      facts={{
        lineLive: true,
        held: 'parent',
        parentClient: MOVED_PARENT_HELD.display.clientName,
      }}
    />
  ),
  'outbox-sheet-moved-parent-held': () => (
    <OutboxSheet item={MOVED_PARENT_HELD} facts={{ lineLive: true }} />
  ),
  'outbox-discard-cascade': () => {
    const words = discardCascade(1, WAITING.display.clientName)
    return (
      <OutboxSheet item={WAITING}>
        <ConfirmDialog
          open
          onOpenChange={() => {}}
          title={words.title}
          body={words.body}
          confirm={words.confirm}
          cancel={words.cancel}
          onConfirm={() => {}}
        />
      </OutboxSheet>
    )
  },
  // Discard, asked first.
  'outbox-discard-confirm': () => (
    <OutboxSheet item={WAITING}>
      <ConfirmDialog
        open
        onOpenChange={() => {}}
        title={DISCARD_ITEM.title}
        body={DISCARD_ITEM.body}
        confirm={DISCARD_ITEM.confirm}
        cancel={DISCARD_ITEM.cancel}
        onConfirm={() => {}}
      />
    </OutboxSheet>
  ),
}

/** Marta Kowalski's booking, not sent yet, on the phone (2c-I). */
const UNSENT_CLIENT_BOOKINGS = [WAITING]

/**
 * New Job with no signal while a booking for a new client is on the phone
 * (2c-I): the Property picker opens on "Added recently" with that client at
 * its top, "Not sent yet" under them, as a second job can be booked on
 * them. The shoot plan opens the picker.
 */
function NewJobPickerUnsentClient() {
  return (
    <NoSignal>
      <WithBookings items={UNSENT_CLIENT_BOOKINGS}>
        <NewJob />
      </WithBookings>
    </NoSignal>
  )
}

/** Edit of a booking on the phone: New Job opened on it, the date a field. */
function NewJobEditItem() {
  const day = useBusinessDay(TZ).key
  return (
    <Phone>
      <AccessProvider businessId={bizId}>
        <Header title="Schedule" />
        <NewJobSheet
          businessId={bizId}
          dayKey={day}
          timezone={TZ}
          open
          onClose={() => {}}
          item={WAITING}
        />
      </AccessProvider>
    </Phone>
  )
}

/** A sample job as `jobs.listDay` lists it, which is what the job sheet
 * shows with no answer from PestM8 (KeptJobView). */
function keptDayRow(id: string, extra: Record<string, unknown> = {}) {
  const job = JOBS.find((each) => each._id === id)
  return { alsoGoing: [], businessId: BIZ, ...job, ...extra } as never
}

/**
 * A business's job opened with no signal, from the day the phone kept
 * yesterday evening, laid out as the live sheet down to the property: the
 * site contact's Call and Text and head office's Call, Text and Email, as
 * the live sheet lists them, the Map under them, then the line saying so,
 * the note and the work order.
 */
function JobSheetKept() {
  return (
    <Phone>
      <Header title="Schedule" />
      <SheetShell open onClose={() => {}}>
        {/* In the sheet's own body, as the job sheet draws it. */}
        <div className={`${SHEET_BODY} pt-3`}>
          <KeptJobView
            job={keptDayRow('j2', {
              workOrder: 'PO 88213',
              notePreview:
                'Side gate code 4471 · Priya has the key to the store room.',
            })}
            asOf={perthAt(addDays(perthTodayKey(), -1), '17:10')}
            down="no-signal"
            timezone={TZ}
            roster={MEMBERS as never}
            head={{ readOnly: false, clientNumber: 1916 }}
          />
        </div>
      </SheetShell>
    </Phone>
  )
}

/**
 * Harriet Cole's job opened with no signal, from the day the phone kept
 * yesterday evening, flagged "Booked on Harriet Cole" (2c-J J4): the panel
 * as the sheet draws it on the copy kept on the phone (no live sheet, so
 * `useBookedOnSheet` with no `live`), Book as a new client instead's row
 * the line saying it waits for signal.
 */
function JobSheetKeptBookedOn() {
  return (
    <Phone>
      <AccessProvider businessId={BOOK_AS_NEW_BIZ.kept as never}>
        <Header title="Schedule" />
        <WithBookings items={BOOK_AS_NEW_KEPT}>
          <SheetShell open onClose={() => {}}>
            <div className={`${SHEET_BODY} pt-3`}>
              <KeptBookedOnView />
            </div>
          </SheetShell>
        </WithBookings>
      </AccessProvider>
    </Phone>
  )
}

function KeptBookedOnView() {
  const job = JOBS.find((each) => each._id === 'j1')!
  const bookedOn = useBookedOnSheet(BOOK_AS_NEW_BIZ.kept as never, {
    _id: job._id,
    scheduledAt: job.scheduledAt,
    clientName: job.clientName,
  })
  return (
    <KeptJobView
      job={keptDayRow('j1', {
        businessId: BOOK_AS_NEW_BIZ.kept,
        notePreview: notePreviewOf(FLAGGED_JOB_NOTES.j1),
      })}
      asOf={perthAt(addDays(perthTodayKey(), -1), '17:10')}
      down="no-signal"
      timezone={TZ}
      roster={MEMBERS as never}
      head={{ readOnly: false, clientNumber: 1041 }}
      bookedOn={
        bookedOn && (
          <BookedOnPanel
            words={bookedOn.words}
            done={bookedOn.done}
            failed={bookedOn.failed}
            kept
            businessSlug="demo"
            onGotIt={bookedOn.gotIt}
            onOpenClient={() => {}}
            bookAsNew={bookedOn.bookAsNew}
          />
        )
      }
    />
  )
}

/** A job opened with no signal that no day the phone holds lists. */
function JobSheetNotKept() {
  return (
    <Phone>
      <Header title="Schedule" />
      <SheetShell open onClose={() => {}}>
        <NotKeptJob />
      </SheetShell>
    </Phone>
  )
}

/**
 * A business client opened with no signal, from the copy of the client list
 * kept yesterday evening: Call, Text and Email (from a day the phone kept
 * with a visit of theirs) where the live sheet has them, the line saying so
 * under them, each site with Map and the first's site contact, and what
 * opens when there is signal. The client the `client` specimen opens, so
 * the two sit side by side.
 */
function ClientSheetKept({ booked = false }: { booked?: boolean }) {
  const createdAt = Date.now() - 400 * 24 * 60 * 60 * 1000
  return (
    <Phone>
      <Header title="Clients" />
      <SheetShell open onClose={() => {}}>
        {/* In the sheet's own body, as the client sheet draws it. */}
        <div className={`${SHEET_BODY} pt-3`}>
          <KeptClientView
            client={
              {
                _id: 'c1',
                _creationTime: createdAt,
                name: 'Subi Café Group',
                kind: 'business',
                phone: '08 9381 2200',
                abn: '51824753556',
                clientNumber: 1916,
                status: 'active',
                createdAt,
              } as never
            }
            sites={
              [
                {
                  _id: 'p1',
                  clientId: 'c1',
                  addressLine: '220 Hay St',
                  suburb: 'Subiaco',
                  postcode: '6008',
                  siteContactName: 'Priya',
                  siteContactPhone: '0433 111 222',
                  createdAt,
                },
                {
                  _id: 'p2',
                  clientId: 'c1',
                  addressLine: '9 Rokeby Rd',
                  suburb: 'Subiaco',
                  postcode: '6008',
                  createdAt,
                },
              ] as never
            }
            asOf={perthAt(addDays(perthTodayKey(), -1), '17:10')}
            down="no-signal"
            timezone={TZ}
            email="ops@subicafe.example"
            unsent={
              booked ? (
                <OutboxVisits
                  list={outboxListOf<{
                    _id: string
                    scheduledAt: number
                    status: string
                    jobType: string
                  }>([{ items: SUBI_BOOKINGS }])}
                  businessSlug="demo"
                  timezone={TZ}
                  siteOf={(slot) => slot.item.display.addressLine}
                  className="-mx-3.5 -mb-2.5 border-t border-hairline-2"
                />
              ) : undefined
            }
            onBook={booked ? () => {} : undefined}
          />
        </div>
      </SheetShell>
    </Phone>
  )
}

/**
 * The client sheet kept on the phone, with no signal, and two of their
 * bookings on it (plan §9.8): Book a job under the line saying why, as the
 * live sheet has it, for a booking kept on the phone; and the bookings
 * under the Details card's Jobs row, whose own line stays.
 */
function ClientSheetKeptOutbox() {
  return <ClientSheetKept booked />
}

/** A client opened with no signal that the phone's client list doesn't
 * have. */
function ClientSheetNotKept() {
  return (
    <Phone>
      <Header title="Clients" />
      <SheetShell open onClose={() => {}}>
        <NotKeptClient />
      </SheetShell>
    </Phone>
  )
}

/**
 * The Clients page with no signal, as the route draws it then: every client
 * from the copy kept on the phone (`clients.directory`), counted and
 * filtered from what it holds, newest first, with the note under the search
 * box. The route needs the router, so this is its page, drawn from props.
 * With `notice`, what ConnectionNotice would have decided once the line has
 * been down a while, drawn by the page's own rule (`PageReachNotice`): the
 * note says no signal, so a notice waiting only on reads gives way to it,
 * and one with a change waiting to save shows its band, fixed under the
 * header, over the note's first line.
 */
function ClientsKept({ notice }: { notice?: ReachNoticeModel }) {
  const { data } = useQuery(rq.directory(bizId))
  const rows = data
    ? clientRows(data).sort(
        (a, b) =>
          b.client.createdAt - a.client.createdAt ||
          b.client._creationTime - a.client._creationTime,
      )
    : []
  const today = perthTodayKey()
  return (
    <Phone>
      <Header
        kicker={data ? clientCountLabel(directoryCount(data)) : '\u00a0'}
        title="Clients"
      />
      <ClientsSearchRow>
        <HarnessClientFilter facets={clientFacets(rows)} rows={rows} />
      </ClientsSearchRow>
      <KeptCopyNote
        phase="shown"
        tone="no-signal"
        asOf={perthAt(today, '07:42')}
        timezone={TZ}
        todayKey={today}
      />
      <section className="px-4 pb-6 pt-3">
        <div className="flex flex-col gap-2.5 md:grid md:grid-cols-2 md:items-stretch">
          {rows.slice(0, CLIENTS_PAGE).map((row) => (
            <ClientCard
              key={row.client._id}
              client={row.client}
              properties={row.properties}
              onOpen={() => {}}
            />
          ))}
        </div>
      </section>
      {notice && <PageReachNotice notice={notice} />}
    </Phone>
  )
}

/** ConnectionNotice's word once the line has been down a while: only reads
 * waiting, and a change waiting to save too. */
const NO_SIGNAL_READING: ReachNoticeModel = {
  online: false,
  waitingToSave: false,
  updated: '7:42am',
  action: 'try',
  onTry: () => {},
  onReload: () => {},
  onDismiss: () => {},
}
const NO_SIGNAL_SAVING: ReachNoticeModel = {
  ...NO_SIGNAL_READING,
  waitingToSave: true,
}

/** A change waiting to save (a job booked with no signal): the band shows
 * over the note, since only it says so. */
function ClientsKeptNotice() {
  return <ClientsKept notice={NO_SIGNAL_SAVING} />
}

/** Only reads waiting: the band gives way to the note, which says the same,
 * so the page looks as `clients-kept` does; scrolled until the note is out
 * of sight (`clients-kept-notice-held-scrolled`), the band is back. */
function ClientsKeptNoticeHeld() {
  return <ClientsKept notice={NO_SIGNAL_READING} />
}

/**
 * The notice as a phone with no signal shows it over an open sheet, under
 * the grab handle and above the kept view's head: what ConnectionNotice
 * publishes once the line has been down a while. Over a kept view only with
 * a change waiting to save; with only reads waiting it gives way to the
 * view's own line, so the sheet looks as `jobsheet-kept` does.
 */
const NO_SIGNAL_IN_SHEET: ReachNoticeModel = {
  ...NO_SIGNAL_SAVING,
  updated: '5:10pm',
}
const NO_SIGNAL_READING_IN_SHEET: ReachNoticeModel = {
  ...NO_SIGNAL_IN_SHEET,
  waitingToSave: false,
}

function JobSheetKeptNotice() {
  publishReachNotice(NO_SIGNAL_IN_SHEET)
  return <JobSheetKept />
}

function JobSheetKeptNoticeHeld() {
  publishReachNotice(NO_SIGNAL_READING_IN_SHEET)
  return <JobSheetKept />
}

function ClientSheetKeptNotice() {
  publishReachNotice(NO_SIGNAL_IN_SHEET)
  return <ClientSheetKept />
}

/**
 * The notice's copy at the top of an open sheet, under the grab handle: the
 * real Sheet, drawing what ConnectionNotice would have published.
 */
const REACH_IN_SHEET: ReachNoticeModel = {
  online: true,
  waitingToSave: true,
  updated: null,
  action: 'try',
  onTry: () => {},
  onReload: () => {},
  onDismiss: () => {},
}

function ReachInSheet() {
  publishReachNotice(REACH_IN_SHEET)
  return <SheetPrimitive />
}

function Empty() {
  return (
    <Phone>
      <Header kicker="Swan River Pest Co" title="Products" />
      <div className="p-4">
        <EmptyState
          title="No products yet"
          body="Add the chemicals you use, with their label and safety data sheet."
          action={
            <EmptyStateButton onClick={() => {}}>
              Add a product
            </EmptyStateButton>
          }
        />
      </div>
    </Phone>
  )
}

function Acting() {
  state.actingAs = true
  return <Warnings />
}

/**
 * The end of a long list, in each of its states: more to come (on the Job
 * tab it loads by itself as it comes near), a page loading (its bones in the
 * list's own grid, the button saying so), and the button alone (Reports and
 * Notes). Nothing here loads: `onLoadMore` does nothing.
 */
function LoadMoreStates() {
  const job = (i: number) => (
    <JobCard
      key={JOBS[i]._id}
      job={JOBS[i] as never}
      timezone={TZ}
      onOpen={() => {}}
    />
  )
  return (
    <Phone>
      <Header kicker="148 jobs" title="Job" />
      <section className="px-4 pb-6 pt-4">
        <h2 className="section-label mb-2">More to come</h2>
        <div className="flex flex-col gap-2.5">{job(4)}</div>
        <LoadMore
          canLoadMore
          loading={false}
          onLoadMore={() => {}}
          noun="jobs"
          shown={24}
        />

        <h2 className="section-label mb-2 mt-6">Loading the next page</h2>
        <div className="flex flex-col gap-2.5">
          {job(2)}
          <CardCells count={1} size="job" />
        </div>
        <LoadMore
          canLoadMore={false}
          loading
          onLoadMore={() => {}}
          noun="jobs"
          shown={24}
        />

        <h2 className="section-label mb-2 mt-6">The button alone</h2>
        <div className="flex flex-col gap-2.5">
          <div className="rounded-2xl border border-hairline bg-surface p-3.5 shadow-elevation">
            <p className="text-row-title text-ink">Pest Management Report</p>
            <p className="mt-0.5 text-body text-ink-2">Harriet Cole</p>
            <p className="mt-0.5 text-caption text-muted">Crawley</p>
          </div>
        </div>
        <LoadMore
          auto={false}
          canLoadMore
          loading={false}
          onLoadMore={() => {}}
          noun="reports"
          shown={25}
        />
      </section>
    </Phone>
  )
}

const LIVE_ROWS = Array.from({ length: 200 }, (_, i) => i + 1)

/**
 * LoadMore driving a list, to try by hand: ten at a time, the next ten
 * arriving by themselves as the end comes near, eight times, and then only
 * when Show more is tapped (which starts another eight). It opens with
 * several steps already loaded — a short page is "near" its end at once,
 * and keeps loading until it is not.
 */
function LoadMoreLive() {
  const reveal = useRevealMore(LIVE_ROWS, 10, '')
  return (
    <Phone>
      <Header kicker="200 clients" title="Clients" />
      <section className="px-4 pb-6 pt-4">
        <div className="flex flex-col gap-2.5">
          {reveal.visible.map((n) => (
            <div
              key={n}
              className="rounded-2xl border border-hairline bg-surface p-3.5 shadow-elevation"
            >
              <p className="text-row-title text-ink">Client {n}</p>
            </div>
          ))}
        </div>
        <LoadMore
          canLoadMore={reveal.canLoadMore}
          loading={false}
          onLoadMore={reveal.loadMore}
          noun="clients"
          shown={reveal.visible.length}
        />
      </section>
    </Phone>
  )
}

/**
 * The Clients page as it opens: the whole book's count and filters
 * (`clients.overview`), the newest clients' first page — a strata client
 * whose sites run past what a card is sent ("50+ properties"), someone with
 * no site yet — and Show more for the rest. The route needs the router, so
 * this is its list, drawn as the route draws it.
 */
function ClientsList() {
  const { data: overview } = useQuery(rq.clientOverview(bizId))
  const paged = usePagedList({
    query: api.clients.page,
    args: { businessId: bizId },
    first: clientsFirstPage(bizId),
    pageSize: CLIENTS_PAGE,
  })
  return (
    <Phone>
      <Header
        kicker={overview && `${overview.total} clients`}
        title="Clients"
      />
      <ClientsSearchRow>
        <HarnessClientFilter
          facets={overview ?? NO_CLIENT_FACETS}
          total={overview?.total}
        />
      </ClientsSearchRow>
      <section className="px-4 pb-6 pt-3">
        <div className="flex flex-col gap-2.5 md:grid md:grid-cols-2 md:items-stretch">
          {paged.rows.map((row) => (
            <ClientCard
              key={row.client._id}
              client={row.client}
              properties={row.properties}
              propertiesCapped={row.propertiesCapped}
              onOpen={() => {}}
            />
          ))}
        </div>
        <LoadMore
          canLoadMore={paged.canLoadMore}
          loading={paged.loadingMore}
          onLoadMore={paged.loadMore}
          noun="clients"
          shown={paged.rows.length}
        />
      </section>
    </Phone>
  )
}

/** What `reports.counts` answers for the harness's three reports and two
 * deleted ones. */
const REPORT_COUNTS = {
  all: 3,
  draft: 1,
  finalised: 1,
  sent: 1,
  trash: 2,
  capped: false,
  scope: 'business' as 'business' | 'team' | 'own',
}

/**
 * The Reports page as the route draws it, minus the router: the count over
 * the title, the library, and Recently deleted as a page of its own.
 */
function ReportsPageMock({
  initialSegment = 'all',
  initialFilters = { sort: 'updated' },
  counts = REPORT_COUNTS,
}: {
  initialSegment?: Segment
  initialFilters?: ReportFilters
  counts?: typeof REPORT_COUNTS
}) {
  const [segment, setSegment] = useState<Segment>(initialSegment)
  const [filters, setFilters] = useState<ReportFilters>(initialFilters)
  const [query, setQuery] = useState('')
  const inTrash = segment === 'trash'
  return (
    <Phone>
      <AccessProvider businessId={bizId}>
        {inTrash ? (
          <FinishedHeaderMock
            title="Recently deleted"
            back={
              <button
                type="button"
                onClick={() => setSegment('all')}
                className="relative tap-target -ml-1.5 mb-0.5 inline-flex min-h-7 items-center gap-0.5 text-body font-medium text-blue"
              >
                ‹ Reports
              </button>
            }
          />
        ) : (
          <Header
            kicker={`${counts.all} ${counts.all === 1 ? 'report' : 'reports'}`}
            title="Reports"
          />
        )}
        <ReportsLibrary
          businessId={bizId}
          businessSlug="demo"
          timezone="Australia/Perth"
          today={perthTodayKey()}
          segment={segment}
          query={query}
          filters={filters}
          counts={counts}
          onSegment={setSegment}
          onQuery={setQuery}
          onFilters={setFilters}
          onOpenTrash={() => setSegment('trash')}
          onNewReport={() => {}}
        />
      </AccessProvider>
    </Phone>
  )
}

/**
 * The Reports library with its filters live: a form chosen and the newest
 * first, so the icon is blue with its count and the line says the order.
 */
function ReportsFiltered() {
  state.technician = false
  state.view = 'everyone'
  return (
    <ReportsPageMock
      initialFilters={{ form: 'serviceReport', sort: 'newest' }}
    />
  )
}

/** The owner in My jobs: the line that says whose these are, with the way
 * back to everyone's. */
/**
 * New report over Reports, at Harriet Cole's: a Rodents visit today, so the
 * Pest Service Report is suggested for it, and the bait-station check
 * finished there last visit; then the business's own templates, then the
 * standard forms.
 */
function ReportPicker() {
  state.reportPicker = true
  return (
    <Phone>
      <AccessProvider businessId={bizId}>
        <Header kicker="12 reports" title="Reports" />
        <NewReportSheet
          open
          onClose={() => {}}
          businessId={bizId}
          businessSlug="demo"
          timezone={TZ}
          initialPropertyId="p_j1"
        />
      </AccessProvider>
    </Phone>
  )
}

/** The same picker from a job's sheet: the client and visit fixed. */
function ReportPickerJob() {
  state.reportPicker = true
  const visit = reportPickerVisit()
  return (
    <Phone>
      <AccessProvider businessId={bizId}>
        <Header title="Schedule" />
        <NewReportSheet
          open
          onClose={() => {}}
          businessId={bizId}
          businessSlug="demo"
          timezone={TZ}
          fixed={{
            propertyId: 'p_j1' as never,
            jobId: visit._id as never,
            jobType: visit.jobType,
            clientName: 'Harriet Cole',
            suburb: 'Crawley',
            scheduledAt: visit.scheduledAt,
            jobNumber: visit.jobNumber,
          }}
        />
      </AccessProvider>
    </Phone>
  )
}

/**
 * A job's report section when one of its services is on the business's own
 * template (Settings → Job types): Bait Stations starts the bait-station
 * check in one tap, beside the Pest Service Report its other service needs.
 */
function ReportStartCustom() {
  state.reportPicker = true
  const visit = reportPickerVisit()
  return (
    <Phone>
      <AccessProvider businessId={bizId}>
        <Header title="Schedule" />
        <div className="px-4">
          <InlineReportsSection
            businessSlug="demo"
            timezone={TZ}
            label="Reports"
            reports={[]}
            empty="No reports for this visit yet."
            action={
              <StartReportButtons
                businessId={bizId}
                businessSlug="demo"
                timezone={TZ}
                visit={{
                  propertyId: 'p_j1' as never,
                  jobId: visit._id as never,
                  jobType: 'General Pest Control, Bait Stations',
                  clientName: 'Harriet Cole',
                  suburb: 'Crawley',
                  scheduledAt: visit.scheduledAt,
                  jobNumber: visit.jobNumber,
                }}
                reportCount={0}
              />
            }
          />
        </div>
      </AccessProvider>
    </Phone>
  )
}

/** Opened with nobody chosen yet: the templates wait, and say why. */
function ReportPickerChoose() {
  state.reportPicker = false
  return (
    <Phone>
      <AccessProvider businessId={bizId}>
        <Header kicker="12 reports" title="Reports" />
        <NewReportSheet
          open
          onClose={() => {}}
          businessId={bizId}
          businessSlug="demo"
          timezone={TZ}
        />
      </AccessProvider>
    </Phone>
  )
}

function ReportsMine() {
  state.technician = false
  state.view = 'mine'
  return <ReportsPageMock counts={{ ...REPORT_COUNTS, scope: 'own' }} />
}

/**
 * The Job section's switch row on the Job view, with its filter icon live:
 * Completed, latest visit first, Kevin's.
 */
function JobsFiltered() {
  const [filters, setFilters] = useState<{
    status?: JobListFilterChange['status']
    staff?: string
    sort?: 'visit'
  }>({ status: 'completed', staff: 'm_kev', sort: 'visit' })
  const change = (next: JobListFilterChange) =>
    setFilters((prev) => ({ ...prev, ...next }))
  return (
    <Phone>
      <Header title="Jobs" />
      <div className="px-4 pt-3">
        <div className="flex min-h-9 items-center justify-between gap-3">
          <div className="shrink-0 whitespace-nowrap">
            <Segmented
              label="View"
              value="job"
              options={[
                { value: 'job', label: 'Job' },
                { value: 'recurring', label: 'Recurring Job' },
              ]}
              onChange={() => {}}
            />
          </div>
          <JobListFilterButton
            status={filters.status}
            staffId={filters.staff ?? 'all'}
            sort={filters.sort ?? 'booked'}
            members={MEMBERS}
            showStaff
            onChange={change}
          />
        </div>
      </div>
      <section className="px-4 pt-3 pb-6">
        <p className="mb-3 min-h-5 text-caption tabular-nums text-muted">
          4 jobs · newest 200
        </p>
      </section>
    </Phone>
  )
}

function reportsList(segment: Segment, technician = false) {
  return function ReportsList() {
    state.technician = technician
    state.view = technician ? null : 'everyone'
    return (
      <ReportsPageMock
        initialSegment={segment}
        counts={technician ? { ...REPORT_COUNTS, scope: 'own' } : REPORT_COUNTS}
      />
    )
  }
}

/** A finalised report's header, as `PageHeader` draws it (which needs the
 * sidebar's provider): the way back, the title, and the "⋯". */
function FinishedHeaderMock({ title, back, action }: FinishedHeader) {
  return (
    <header className="chrome-bar sticky top-0 z-30 flex items-end justify-between gap-3 border-b border-hairline px-4 pb-3 pt-3">
      <div className="min-w-0 flex-1">
        {back}
        <h1 className="truncate text-page-title text-ink">{title}</h1>
      </div>
      {action && (
        <div className="flex shrink-0 items-center gap-2">{action}</div>
      )}
    </header>
  )
}

/** A finished report's Email list, in each state a send can be in: on its
 * way, sent, to someone new, stuck, failed, refused before approval was
 * retired, and with email not set up. */
function EmailStates() {
  return (
    <Phone>
      <div className="flex flex-col gap-4 px-4 py-4">
        {[
          'r_sending',
          'r_sent',
          'r_new',
          'r_stuck',
          'r_failed',
          'r_refused',
          'r_setup',
        ].map((id) => (
          <ReportEmails
            key={id}
            businessId={bizId}
            reportId={id as never}
            hydrated
            client={null}
            fileName="pest-service-report-30-sloan-drive-leda-2026-09-30"
            onSendAgain={() => {}}
          />
        ))}
      </div>
    </Phone>
  )
}

/**
 * A finished report's page, as the owner sees it. `id` picks its sends and
 * activity from the fixtures; `report` changes what the report itself says.
 */
function finished(
  id: string,
  report: Record<string, unknown> = {},
  view?: FinishedView,
) {
  return function Finished() {
    const [open, setOpen] = useState<FinishedView | undefined>(view)
    return (
      <Phone>
        <FinishedReport
          businessId={bizId}
          businessSlug="demo"
          report={finishedReport(id, report) as never}
          ownsRecords
          hydrated
          view={open}
          onView={setOpen}
          onCloseView={() => setOpen(undefined)}
          onDeleted={() => {}}
          renderHeader={(header) => <FinishedHeaderMock {...header} />}
        />
      </Phone>
    )
  }
}

function Guide() {
  return (
    <Phone>
      <AccessProvider businessId={bizId}>
        <Header kicker="September" title="Schedule" />
        <SetupGuideCard
          businessId={bizId}
          businessSlug="demo"
          onBookJob={() => {}}
        />
      </AccessProvider>
    </Phone>
  )
}

function Confirm() {
  return (
    <Phone>
      <Header title="Clients" />
      <ConfirmDialog
        open
        onOpenChange={() => {}}
        title="Remove Priya Raman?"
        body="They are this client’s primary contact. The next contact becomes primary."
        cancel="Keep contact"
        confirm="Remove"
        onConfirm={() => {}}
      />
    </Phone>
  )
}

function Inputs() {
  const [email, setEmail] = useState('priya@subicafe.example')
  return (
    <Phone>
      <div className="p-4">
        <SettingsGroup title="Business details">
          <FieldRow id="e" label="Email">
            <EmailInput id="e" value={email} onChange={setEmail} />
          </FieldRow>
        </SettingsGroup>
      </div>
    </Phone>
  )
}

function NoMatchesDemo() {
  return (
    <Phone>
      <Header kicker="12 clients" title="Clients" />
      <div className="p-4">
        <NoMatches
          term="crawly"
          hint="Try a different name, address or filter."
          clearLabel="Clear search"
          onClear={() => {}}
        />
      </div>
    </Phone>
  )
}

const SERVICE = getTemplate('serviceReport')

/**
 * The Service Report as the builder resolves a draft of it, and so as the
 * lock sheet is handed it: while client signatures are off, without the
 * client's pad.
 */
const SERVICE_DRAFT = resolveReportTemplate({
  template: 'serviceReport',
  templateVersion: SERVICE.version,
  status: 'draft',
})

/**
 * The sheet that locks a report, at its email note. The report id picks the
 * fixture (`deliveries:known`): `r_nomail` is a deployment with no email set
 * up. The client's copy can be switched off here, as in the app.
 */
function LockSheet({
  reportId,
  answers,
  clientEmail,
}: {
  reportId: string
  answers: Record<string, unknown>
  clientEmail?: string
}) {
  const [data, setData] = useState<Record<string, unknown>>({
    serviceDate: '2026-09-29',
    safeToStart: true,
    nextVisit: '3 Months',
    ...answers,
  })
  return (
    <Phone>
      <FinaliseSheet
        session={1}
        businessId={bizId}
        reportId={reportId as never}
        open
        onClose={() => {}}
        onConfirm={() => {}}
        pending={false}
        template={SERVICE_DRAFT}
        data={data}
        context={{ client: { name: 'Jane Nguyen', email: clientEmail } }}
        signedSlots={['technician']}
        photoCount={3}
        onAnswer={(key, value) =>
          setData((prev) => ({ ...prev, [key]: value }))
        }
      />
    </Phone>
  )
}

function Lock() {
  return (
    <LockSheet
      reportId="r_lock"
      answers={{ sendCopy: true }}
      clientEmail="jane@gmail.com"
    />
  )
}

/** A strata manager nobody has on file: emailed with the client, and the
 * sheet asks for a second look before the lock. */
function LockNewAddress() {
  return (
    <LockSheet
      reportId="r_lock"
      answers={{ sendCopy: true, emailReportTo: ['strata@harbourside.com.au'] }}
      clientEmail="jane@gmail.com"
    />
  )
}

function LockNoEmail() {
  return (
    <LockSheet
      reportId="r_lock"
      answers={{ sendCopy: false }}
      clientEmail={undefined}
    />
  )
}

/** A report with more photos than an email carries: the sheet says the email
 * goes as a copy with smaller photos before the lock sends it. */
function LockBig() {
  return (
    <LockSheet
      reportId="r_big"
      answers={{ sendCopy: true }}
      clientEmail="jane@gmail.com"
    />
  )
}

function Send({
  reportId = 'r_lock',
  clientEmail = 'jane@gmail.com',
  data = { sendCopy: true },
}: {
  reportId?: string
  clientEmail?: string
  data?: Record<string, unknown>
}) {
  return (
    <Phone>
      <SendSheet
        open
        onClose={() => {}}
        businessId={bizId}
        reportId={reportId as never}
        template={SERVICE}
        data={data}
        clientEmail={clientEmail}
        clientName="Jane Nguyen"
        subject="Service Report — 30 Sloan Drive, Leda — 29 Sept 2026"
      />
    </Phone>
  )
}

/** A client with no email on their record: the address field is already
 * there, and typing one offers to keep it on the record. */
function SendNoClientEmail() {
  return <Send reportId="r_noclientmail" clientEmail="" data={{}} />
}

/** The same sheet for a 53-photo job: the email goes as a copy with smaller
 * photos, and the sheet says so before Send. */
function SendBig() {
  return <Send reportId="r_big" />
}

/** A form's own settings: only the technician's pad can be required. */
function FormSettings() {
  return (
    <Phone>
      <TemplateSettingsSheet
        open
        onClose={() => {}}
        businessId={bizId}
        templateId="serviceReport"
      />
    </Phone>
  )
}

/** Settings → Reports: the business copy, and no approval switch — anyone
 * may email a report anywhere, and the copy is how the owner sees it. */
function ReportSettings() {
  return (
    <Phone>
      <Header kicker="Settings" title="Reports" />
      <SettingsBody>
        <ReportSettingsForm
          businessId={bizId}
          businessSlug="demo"
          businessName="Pest M8 Pest Control"
        />
      </SettingsBody>
    </Phone>
  )
}

/** Settings → Business, for the Letterhead's logos. `slug` picks which:
 * both logos, no dark version, or no logo at all (fixtures.ts). */
function Letterhead({ slug }: { slug: 'both' | 'nodark' | 'nologo' }) {
  const business = resolveFixture('businesses:getBySlug', { slug })
  return (
    <Phone>
      <Header kicker="Settings" title="Business" />
      <SettingsBody>
        <BusinessSection business={business as never} />
      </SettingsBody>
    </Phone>
  )
}

/** Set-up's likeness of the top of a report, its logo box the PDF's shape. */
function ReportPreviewSpecimen() {
  return (
    <Phone>
      <div className="p-4">
        <ReportPreview
          name="Pest M8 Pest Control"
          logoUrl={SAMPLE_LOGO}
          email="info@pestm8.com.au"
          phone="1800 737 868"
          abn="51 824 753 556"
          state="WA"
          licenceNumber="PMT 4132"
          focus={null}
        />
      </div>
    </Phone>
  )
}

/**
 * Yes/No on the form, in every state: unanswered, the fine answer (green),
 * the problem answer (red) whichever word it is, and a question that names
 * no problem answer (ink).
 */
function YesNoSpecimen() {
  const rows: Array<[string, boolean | undefined, boolean | undefined]> = [
    ['Spill Kit Available', true, false],
    ['MSDS on site', true, false],
    ['PPE (for Technicians)', false, false],
    ['First Aid Kit on site', undefined, false],
    ['Termite activity found', true, true],
    ['Termite activity found', false, true],
    ['Client home during the visit', true, undefined],
  ]
  return (
    <Phone>
      <div className="flex flex-col gap-1 p-4">
        {rows.map(([label, value, flaggedValue], i) => (
          <div
            key={i}
            className="flex items-center justify-between gap-3 border-b border-hairline-2 py-2"
          >
            <span className="text-body text-ink">{label}</span>
            <ToggleControl
              field={{
                kind: 'toggle',
                key: `t${i}`,
                label,
                ...(flaggedValue === undefined ? {} : { flaggedValue }),
              }}
              value={value}
              onChange={() => {}}
              ctx={{} as never}
            />
          </div>
        ))}
      </div>
    </Phone>
  )
}

/**
 * A new General Pest Control report's treatment table, started from the
 * service's usual treatment: marked as a suggestion until it is passed.
 */
function UsualSuggestedSpecimen() {
  const table = treatmentTableOf(getTemplate('serviceReport'))!
  const gpc = JOB_TYPES_MANAGE.types.find(
    (type) => type.name === 'General Pest Control',
  )
  const usual = gpc && 'usual' in gpc ? gpc.usual : []
  const [rows, setRows] = useState<unknown>(() =>
    usualRowsForTable(table, usual),
  )
  return (
    <Phone>
      <div className="p-4">
        <FieldRenderer
          field={table}
          value={rows}
          onChange={setRows}
          photoContext={{ businessId: 'b' as never, reportId: 'r' as never }}
          suggestion="usual"
        />
      </div>
    </Phone>
  )
}

/** A report's technician, and the people beside them (R5): Terence names
 * himself and Kevin, who went too; Sam is on the team but not the job. */
function technicianSpecimen(form: 'serviceReport' | 'timberPestInspection') {
  return function TechniciansSpecimen() {
    const field = fieldsOf(getTemplate(form)).find(
      (candidate) => candidate.kind === 'member',
    )!
    const [named, setNamed] = useState<unknown>('m_ter')
    const [also, setAlso] = useState<Array<string>>(['m_kev'])
    return (
      <Phone>
        <div className="p-4">
          <FieldRenderer
            field={field}
            value={named}
            onChange={setNamed}
            photoContext={{
              businessId: 'b' as never,
              reportId: 'r' as never,
              roster: [
                {
                  id: 'm_ter',
                  name: 'Terence Van Der Walt (Licence 00000)',
                  addable: true,
                },
                {
                  id: 'm_kev',
                  name: 'Kevin Edgar (Licence 00000)',
                  addable: true,
                },
                { id: 'm_sam', name: 'Sam Nguyen', addable: true },
              ],
              also: { value: also, set: setAlso },
            }}
          />
        </div>
      </Phone>
    )
  }
}

/** The Schedule's leave notice and strip (R6). */
function LeaveBoardSpecimen() {
  return (
    <Phone>
      <AccessProvider businessId={bizId}>
        <LeaveBoard
          businessId={bizId}
          today={new Date().toISOString().slice(0, 10)}
          onSeeJobs={() => {}}
        />
      </AccessProvider>
    </Phone>
  )
}

/** Settings → Leave, as the owner sees it (R6). */
function LeaveSettingsSpecimen() {
  return (
    <Phone>
      <header className="chrome-blur sticky top-0 z-30 border-b border-hairline px-4 pb-3 pt-3">
        <BackLink
          to="/$businessSlug/settings"
          params={{ businessSlug: 'demo' }}
        >
          Settings
        </BackLink>
        <h1 className="truncate text-page-title text-ink">Leave</h1>
      </header>
      <AccessProvider businessId={bizId}>
        <SettingsBody>
          <LeaveSettings
            businessId={bizId}
            today={new Date().toISOString().slice(0, 10)}
          />
        </SettingsBody>
      </AccessProvider>
    </Phone>
  )
}

/** Settings → Job types, with the real client's services and typed-in ones. */
function JobTypes() {
  return (
    <Phone>
      <header className="chrome-blur sticky top-0 z-30 border-b border-hairline px-4 pb-3 pt-3">
        <BackLink
          to="/$businessSlug/settings"
          params={{ businessSlug: 'demo' }}
        >
          Settings
        </BackLink>
        <h1 className="truncate text-page-title text-ink">Job types</h1>
      </header>
      <AccessProvider businessId={bizId}>
        <SettingsBody>
          <JobTypesSection businessId={bizId} />
        </SettingsBody>
      </AccessProvider>
    </Phone>
  )
}

/** Templates → Edit on a built-in: the job types the copy is used for. */
function TemplateServicesSpecimen() {
  const [picked, setPicked] = useState<Array<string>>(['Ants', 'Bait Stations'])
  return (
    <Phone>
      <div className="px-4 pt-4">
        <h1 className="text-sheet-title text-ink">Edit Pest Service Report</h1>
        <p className="mt-1 text-body text-muted">
          You’ll edit your own version: change any question, answer or wording.
          The standard form stays as it is, so reports already written on it are
          unaffected.
        </p>
        <TemplateServices
          businessId={bizId}
          value={picked}
          onChange={setPicked}
          label="Use it for these job types"
          templateNames={new Map([['ct_rodent', 'Rodent Bait Station Check']])}
        />
      </div>
    </Phone>
  )
}

/**
 * Settings → Payments: cheques turned off and the machine named, or (`one`)
 * the last way left on, whose switch can't go.
 */
function PaymentSettings({ one = false }: { one?: boolean } = {}) {
  state.oneMethodLeft = one
  return (
    <Phone>
      <header className="chrome-blur sticky top-0 z-30 border-b border-hairline px-4 pb-3 pt-3">
        <BackLink
          to="/$businessSlug/settings"
          params={{ businessSlug: 'demo' }}
        >
          Settings
        </BackLink>
        <h1 className="truncate text-page-title text-ink">Payments</h1>
      </header>
      <AccessProvider businessId={bizId}>
        <SettingsBody>
          <PaymentMethodsSection businessId={bizId} />
        </SettingsBody>
      </AccessProvider>
    </Phone>
  )
}

function PaymentSettingsOne() {
  return <PaymentSettings one />
}

/**
 * Settings → Reviews: the Business Profile's link and the standard message,
 * or (`custom`) the owner's own words and a link that isn't Google's.
 */
function ReviewSettings({ custom = false }: { custom?: boolean } = {}) {
  state.reviewsCustom = custom
  state.reviewsGated = false
  return (
    <Phone>
      <header className="chrome-blur sticky top-0 z-30 border-b border-hairline px-4 pb-3 pt-3">
        <BackLink
          to="/$businessSlug/settings"
          params={{ businessSlug: 'demo' }}
        >
          Settings
        </BackLink>
        <h1 className="truncate text-page-title text-ink">Reviews</h1>
      </header>
      <AccessProvider businessId={bizId}>
        <SettingsBody>
          <ReviewSettingsSection businessId={bizId} businessSlug="demo" />
          <ReviewAsksSection businessId={bizId} timezone="Australia/Perth" />
        </SettingsBody>
      </AccessProvider>
    </Phone>
  )
}

function ReviewSettingsCustom() {
  return <ReviewSettings custom />
}

/**
 * Settings → Reviews → Feedback page: the standard page, or (`gated`) one
 * that hides Google from 1–3 stars, with its warning, a green button and
 * its own heading.
 */
function ReviewPageSettings({ gated = false }: { gated?: boolean } = {}) {
  state.reviewsCustom = false
  state.reviewsGated = gated
  return (
    <Phone>
      <header className="chrome-blur sticky top-0 z-30 border-b border-hairline px-4 pb-3 pt-3">
        <BackLink
          to="/$businessSlug/settings/reviews"
          params={{ businessSlug: 'demo' }}
        >
          Reviews
        </BackLink>
        <h1 className="truncate text-page-title text-ink">Feedback page</h1>
      </header>
      <AccessProvider businessId={bizId}>
        <SettingsBody>
          <ReviewPageSection businessId={bizId} />
        </SettingsBody>
      </AccessProvider>
    </Phone>
  )
}

function ReviewPageSettingsGated() {
  return <ReviewPageSettings gated />
}

function RecycleBin() {
  return (
    <Phone>
      <Header kicker="Settings" title="Recycle bin" />
      <SettingsBody>
        <RecycleBinList businessId={bizId} timezone={TZ} />
      </SettingsBody>
    </Phone>
  )
}

/** A card's photo, drawn rather than shipped: the thumbnail's stand-in. */
const CARD_PHOTO =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 86 54"><rect width="86" height="54" rx="4" fill="#2f7d4f"/><rect x="6" y="8" width="20" height="26" rx="2" fill="#cfe8d8"/><rect x="32" y="10" width="44" height="5" rx="2" fill="#e8f3ec"/><rect x="32" y="20" width="36" height="4" rx="2" fill="#bfe0cb"/><rect x="32" y="28" width="30" height="4" rx="2" fill="#bfe0cb"/></svg>',
  )

/**
 * Add new: the details and the files picked with them — a photo and a PDF
 * held until Add, each with a way to take it off.
 */
function LicenceAdd() {
  const [draft, setDraft] = useState<LicenceDraft>({
    name: 'Public liability insurance',
    number: 'PL-2026-118',
    expiresOn: '2027-04-17',
  })
  const staged: StagedFiles = {
    files: [
      {
        id: 'a',
        blob: new Blob([new Uint8Array(312_000)]),
        type: { kind: 'image', contentType: 'image/jpeg' },
        fileName: 'Card front.png',
        previewUrl: CARD_PHOTO,
      },
      {
        id: 'b',
        blob: new Blob([new Uint8Array(1_240_000)]),
        type: { kind: 'pdf', contentType: 'application/pdf' },
        fileName: 'Certificate of currency.pdf',
        previewUrl: null,
      },
    ],
    preparing: null,
    pickError: null,
    leftOut: 0,
    pick: async () => {},
    remove: () => {},
  }
  return (
    <Phone>
      <header className="chrome-blur sticky top-0 z-30 border-b border-hairline px-4 pb-3 pt-3">
        <BackLink
          to="/$businessSlug/settings/licence"
          params={{ businessSlug: 'demo' }}
        >
          Licences & insurance
        </BackLink>
        <h1 className="truncate text-page-title text-ink">Add new</h1>
      </header>
      <SettingsBody>
        <SettingsGroup title="Details">
          <LicenceFields draft={draft} onChange={setDraft} />
        </SettingsGroup>
        <StagedLicenceFiles staged={staged} uploading={null} locked={false} />
        <SaveBar visible pending={false} label="Add" />
      </SettingsBody>
    </Phone>
  )
}

/** Every device's install steps, as Settings → Install app draws them. The
 * harness is a desktop browser, so each is pinned rather than detected. */
const INSTALL_STATES: Array<{
  label: string
  method: InstallMethod
  canPrompt?: boolean
  progress?: InstallProgress
}> = [
  { label: 'iPhone, Safari', method: 'ios-safari' },
  { label: 'iPhone, Chrome', method: 'ios-browser' },
  { label: 'iPhone, in Gmail', method: 'ios-in-app' },
  {
    label: 'Android, Chrome offering',
    method: 'android-chrome',
    canPrompt: true,
  },
  { label: 'Android, Chrome', method: 'android-chrome' },
  { label: 'Android, Samsung Internet', method: 'android-samsung' },
  { label: 'Android, in an app', method: 'android-in-app' },
  { label: 'Computer, Chrome', method: 'desktop-chromium' },
  { label: 'Mac, Safari', method: 'mac-safari' },
  { label: 'Firefox on a computer', method: 'unsupported' },
  {
    label: 'Android, accepted, installing',
    method: 'android-chrome',
    progress: 'installing',
  },
  {
    label: 'Android, just installed',
    method: 'android-chrome',
    progress: 'installed',
  },
  { label: 'The installed app', method: 'installed' },
]

function Install() {
  return (
    <Phone>
      <Header kicker="Settings" title="Install app" />
      <SettingsBody>
        {INSTALL_STATES.map((device) => (
          <SettingsGroup key={device.label} title={device.label}>
            <div className="px-3.5 py-3.5">
              <InstallSteps
                method={device.method}
                canPrompt={device.canPrompt ?? false}
                progress={device.progress ?? null}
                onInstall={() => {}}
              />
            </div>
          </SettingsGroup>
        ))}
      </SettingsBody>
    </Phone>
  )
}

function InstallSettingsPage() {
  return (
    <Phone>
      <header className="chrome-blur sticky top-0 z-30 border-b border-hairline px-4 pb-3 pt-3">
        <BackLink
          to="/$businessSlug/settings"
          params={{ businessSlug: 'demo' }}
        >
          Settings
        </BackLink>
        <h1 className="truncate text-page-title text-ink">Install app</h1>
      </header>
      <InstallSettings method="ios-safari" />
    </Phone>
  )
}

function InstallCardSpecimen() {
  return (
    <Phone>
      <Header kicker="September 2026" title="My jobs" />
      <div className="pb-3">
        <InstallCardView
          canPrompt={false}
          onAction={() => {}}
          onDismiss={() => {}}
        />
        <InstallCardView canPrompt onAction={() => {}} onDismiss={() => {}} />
      </div>
      <div className="px-4 text-caption text-grey-ink">
        Above: an iPhone (Show me how), then Android once Chrome has offered its
        prompt (Install PestM8). The week strip and the day follow.
      </div>
    </Phone>
  )
}

function InstallSheetSpecimen() {
  return (
    <Phone>
      <InstallSheet open onClose={() => {}} method="ios-safari" />
    </Phone>
  )
}

function InstallLinkSpecimen() {
  return (
    <Phone>
      <main className="flex w-full flex-col px-6 pt-16">
        <p className="section-label mb-2">PestM8</p>
        <h1 className="text-page-title text-ink">Sign in</h1>
        <p className="mb-8 mt-2 text-body text-muted">
          Scheduling and compliance reporting for Australian pest control.
        </p>
        <div className="flex flex-col gap-3">
          <button type="button" className={`${PRIMARY_BUTTON} mt-2`}>
            Sign in
          </button>
          <span className="flex min-h-11 items-center justify-center text-body text-blue">
            Forgot password?
          </span>
          <InstallLink method="ios-safari" />
        </div>
      </main>
    </Phone>
  )
}

/** A Settings page's header as `PageHeader` draws it (which needs the
 * sidebar's provider): "‹ Settings" (or `back`) over the title. */
function SettingsHeader({
  title,
  back = 'Settings',
}: {
  title: string
  back?: string
}) {
  return (
    <header className="chrome-blur sticky top-0 z-30 border-b border-hairline px-4 pb-3 pt-3">
      <BackLink to="/$businessSlug/settings" params={{ businessSlug: 'demo' }}>
        {back}
      </BackLink>
      <h1 className="truncate text-page-title text-ink">{title}</h1>
    </header>
  )
}

/**
 * Settings → Phone contacts, in one state: the business id picks
 * `phoneContacts.list`'s answer (phoneContactsFixtures.ts). The owner's,
 * unless `technician` or `switched` says otherwise.
 */
function phoneContactsPage(
  businessId: string,
  opts: { technician?: boolean; switched?: boolean } = {},
) {
  return function PhoneContactsSpecimen() {
    state.technician = opts.technician ?? false
    state.actingAs = opts.switched ?? false
    return (
      <Phone>
        <AccessProvider businessId={businessId as never}>
          <SettingsHeader title="Phone contacts" />
          <SettingsBody>
            <PhoneContactsSection
              business={{
                _id: businessId as never,
                slug: 'demo',
                name: 'Pest M8 Pest Control',
                timezone: 'Australia/Perth',
              }}
            />
          </SettingsBody>
        </AccessProvider>
      </Phone>
    )
  }
}

/**
 * Settings → Xero (`kind="business"`) or My Xero (`"member"`), in one state:
 * the business id picks `xero.status`'s answer (xeroFixtures.ts). My Xero is
 * a subcontractor's unless `owner` says otherwise.
 */
function xeroPage(
  kind: 'business' | 'member',
  businessId: string,
  opts: { owner?: boolean; switched?: boolean; search?: XeroSearch } = {},
) {
  return function XeroSpecimen() {
    state.technician = !(opts.owner ?? kind === 'business')
    state.actingAs = opts.switched ?? false
    return (
      <Phone>
        <AccessProvider businessId={businessId as never}>
          <SettingsHeader title={kind === 'business' ? 'Xero' : 'My Xero'} />
          <SettingsBody>
            <XeroSection
              kind={kind}
              business={{
                _id: businessId as never,
                slug: 'demo',
                name: 'Pest M8 Pest Control',
                state: 'WA',
              }}
              search={opts.search ?? {}}
              onSearchDone={() => {}}
            />
          </SettingsBody>
        </AccessProvider>
      </Phone>
    )
  }
}

/**
 * Settings → Xero → Match your clients (or My Xero's), opened on one list:
 * the business id picks `xero.status`'s answer and the lists'
 * (xeroFixtures.ts). The chips work, as the page's address would.
 * `noClientEdits`: someone who can't change clients (no Merge).
 */
function matchPage(
  kind: 'business' | 'member',
  businessId: string,
  opts: {
    filter?: MatchFilter
    owner?: boolean
    switched?: boolean
    noClientEdits?: boolean
  } = {},
) {
  return function MatchSpecimen() {
    state.technician = !(opts.owner ?? kind === 'business')
    state.actingAs = opts.switched ?? false
    state.noClientEdits = opts.noClientEdits ?? false
    const [filter, setFilter] = useState<MatchFilter>(opts.filter ?? 'review')
    return (
      <Phone>
        <AccessProvider businessId={businessId as never}>
          <SettingsHeader
            title="Match your clients"
            back={kind === 'business' ? 'Xero' : 'My Xero'}
          />
          <SettingsBody>
            <MatchSection
              kind={kind}
              business={{
                _id: businessId as never,
                slug: 'demo',
                name: 'Pest M8 Pest Control',
                state: 'WA',
              }}
              filter={filter}
              onFilter={setFilter}
            />
          </SettingsBody>
        </AccessProvider>
      </Phone>
    )
  }
}

/** Team → a member, as the owner reads it: their Xero line among the rest. */
const KEVIN: Member = {
  _id: 'm_kev' as never,
  name: 'Kevin Doyle',
  email: 'kevin@doylepest.example',
  role: 'subcontractor',
  grants: {
    switchInto: null,
    clientDirectory: false,
    prices: false,
    otherSchedules: false,
    editOthers: false,
  },
  canManage: true,
  canSetRole: true,
  bookable: true,
  parentMembershipId: null,
  licenceNumber: 'TECH-8821',
  colour: '#FF3B30',
  status: 'active',
  canSetColour: false,
  twoStepOn: false,
  licenceCount: 0,
}

function TeamMember() {
  state.technician = false
  return (
    <Phone>
      <AccessProvider businessId={bizId}>
        <SettingsHeader title="Kevin Doyle" />
        <SettingsBody>
          <MemberSettings
            businessId={bizId}
            timezone={TZ}
            member={KEVIN}
            onRemoved={() => {}}
          />
        </SettingsBody>
      </AccessProvider>
    </Phone>
  )
}

/** The Team page's Xero line in each state: connected, needing a reconnect,
 * and nothing connected. */
function TeamMemberXero() {
  state.technician = false
  return (
    <Phone>
      <AccessProvider businessId={bizId}>
        <SettingsHeader title="Team" />
        <SettingsBody>
          {[
            ['m_kev', 'Kevin Doyle'],
            ['m_sam', 'Sam Nguyen'],
            ['m_new', 'Mia Torres'],
          ].map(([id, name]) => (
            <MemberXero
              key={id}
              businessId={bizId}
              membershipId={id as never}
              name={name}
              role="subcontractor"
              active
              timezone={TZ}
            />
          ))}
        </SettingsBody>
      </AccessProvider>
    </Phone>
  )
}

/**
 * A client sheet's Xero row in every state it can be in (Release 3), each
 * in a Details card of its own under the state's name, then a client in two
 * organisations. The owner looking, so Send PestM8’s details is offered.
 */
function ClientXeroLinesSpecimen() {
  state.technician = false
  state.actingAs = false
  const card =
    'overflow-hidden rounded-2xl border border-hairline bg-surface shadow-elevation'
  return (
    <Phone>
      <AccessProvider businessId={bizId}>
        <Header kicker="Client #118" title="Subi Café Group" />
        <div className="px-4 pb-8">
          {EVERY_XERO_LINE.map(({ title, line, canEditClient }) => (
            <section key={title} className="mt-6">
              <h3 className="section-label mb-2">{title}</h3>
              <div className={card}>
                <DetailRows>
                  <DetailRow label="Email" value="ops@subicafe.example" />
                  <XeroLineRows
                    businessId={bizId}
                    businessSlug="demo"
                    clientId={'c1' as never}
                    clientName="Subi Café Group"
                    timezone={TZ}
                    lines={[line] as never}
                    canEditClient={canEditClient}
                  />
                </DetailRows>
              </div>
            </section>
          ))}
          <section className="mt-6">
            <h3 className="section-label mb-2">Two organisations</h3>
            <div className={card}>
              <DetailRows>
                <XeroLineRows
                  businessId={bizId}
                  businessSlug="demo"
                  clientId={'c1' as never}
                  clientName="Subi Café Group"
                  timezone={TZ}
                  lines={TWO_XERO_LINES as never}
                />
              </DetailRows>
            </div>
          </section>
        </div>
      </AccessProvider>
    </Phone>
  )
}

/** One Xero row of the Settings hub, as it reads `xero.status`. */
function HubXeroRow({
  businessId,
  note,
}: {
  businessId: string
  note: string
}) {
  const status = useQuery(rq.xeroStatus(businessId as never)).data
  const view = status?.business ?? null
  return (
    <SettingsLinkRow
      to="/"
      icon={Plug}
      tint="blue"
      title="Xero"
      subtitle={note}
      value={xeroRowValue(view)}
      badge={<XeroBadge view={view} />}
    />
  )
}

/** The hub's Xero row with each badge it can carry, the one that matters
 * most winning: Reconnect, then to check, then different, then none. */
function XeroHubBadges() {
  state.technician = false
  state.actingAs = false
  return (
    <Phone>
      <AccessProvider businessId={bizId}>
        <SettingsHeader title="Settings" />
        <SettingsBody>
          <SettingsGroup title="Business">
            <HubXeroRow
              businessId={XERO_BIZ.reconnect}
              note="Needs reconnecting"
            />
            <HubXeroRow businessId={XERO_BIZ.syncing} note="Some to check" />
            <HubXeroRow
              businessId={XERO_BIZ.syncPaused}
              note="Some different in Xero"
            />
            <HubXeroRow businessId={XERO_BIZ.synced} note="All in step" />
            <HubXeroRow businessId={XERO_BIZ.none} note="Not connected" />
          </SettingsGroup>
        </SettingsBody>
      </AccessProvider>
    </Phone>
  )
}

/** An import's Undo, asked, for an import some of whose clients have
 * reached Xero (`xeroSync.importNote` answers 3). */
function ImportUndoXero() {
  const undo = useUndoImport(bizId)
  const { ask } = undo
  useEffect(() => {
    ask('imp_1' as never)
  }, [ask])
  return (
    <Phone>
      <Header title="Import clients" />
      <UndoDialog undo={undo} />
    </Phone>
  )
}

export const SPECIMENS: Partial<Record<string, ComponentType>> = {
  'phone-contacts': phoneContactsPage(PHONE_BIZ.some),
  'phone-contacts-empty': phoneContactsPage(PHONE_BIZ.none),
  'phone-contacts-link': phoneContactsPage(PHONE_BIZ.none),
  'phone-contacts-full': phoneContactsPage(PHONE_BIZ.full),
  'phone-contacts-remove': phoneContactsPage(PHONE_BIZ.some),
  'phone-contacts-unconfigured': phoneContactsPage(PHONE_BIZ.unconfigured),
  'phone-contacts-loading': phoneContactsPage(PHONE_BIZ.loading),
  'phone-contacts-technician': phoneContactsPage(PHONE_BIZ.some, {
    technician: true,
  }),
  xero: xeroPage('business', XERO_BIZ.none),
  'xero-connected': xeroPage('business', XERO_BIZ.connected),
  'xero-reconnect': xeroPage('business', XERO_BIZ.reconnect),
  'xero-leftover': xeroPage('business', XERO_BIZ.leftover),
  'xero-unconfigured': xeroPage('business', XERO_BIZ.unconfigured),
  'xero-demo': xeroPage('business', XERO_BIZ.demo),
  'xero-two-step': xeroPage('business', XERO_BIZ.twoStepOff),
  'xero-two-step-suggested': xeroPage('business', XERO_BIZ.twoStepSuggested),
  'my-xero-two-step-suggested': xeroPage('member', XERO_BIZ.twoStepSuggested),
  'xero-loading': xeroPage('business', XERO_BIZ.loading),
  'xero-finishing': xeroPage('business', XERO_BIZ.none, {
    search: { finish: 'harness' },
  }),
  'xero-returned': xeroPage('business', XERO_BIZ.none, {
    search: { xero: 'member_org' },
  }),
  'xero-owners-only': xeroPage('business', XERO_BIZ.none, { owner: false }),
  'my-xero': xeroPage('member', XERO_BIZ.none),
  'my-xero-connected': xeroPage('member', XERO_BIZ.connected),
  'my-xero-reconnect': xeroPage('member', XERO_BIZ.reconnect),
  'my-xero-returned': xeroPage('member', XERO_BIZ.none, {
    search: { xero: 'business_org' },
  }),
  'my-xero-owner': xeroPage('member', XERO_BIZ.none, { owner: true }),
  'my-xero-switched': xeroPage('member', XERO_BIZ.none, { switched: true }),
  // Release 2: the contacts read and matched, on the Xero page and on the
  // match page it leads to.
  'xero-match-reading': xeroPage('business', XERO_BIZ.matchReading),
  'xero-match-ready': xeroPage('business', XERO_BIZ.matchReady),
  'xero-match-failed': xeroPage('business', XERO_BIZ.matchFailed),
  'my-xero-match-reading': xeroPage('member', XERO_BIZ.matchReading),
  'my-xero-match-ready': xeroPage('member', XERO_BIZ.matchReady),
  'my-xero-match-failed': xeroPage('member', XERO_BIZ.matchFailed),
  'xero-match': matchPage('business', XERO_BIZ.matchReady),
  'xero-match-matched': matchPage('business', XERO_BIZ.matchReady, {
    filter: 'matched',
  }),
  'xero-match-new': matchPage('business', XERO_BIZ.matchReady, {
    filter: 'new',
  }),
  'xero-match-different': matchPage('business', XERO_BIZ.matchReady, {
    filter: 'separate',
  }),
  'xero-match-clean': matchPage('business', XERO_BIZ.matchClean),
  'xero-match-page-reading': matchPage('business', XERO_BIZ.matchReading),
  'xero-match-page-failed': matchPage('business', XERO_BIZ.matchFailed),
  'xero-match-loading': matchPage('business', XERO_BIZ.loading),
  'xero-match-not-connected': matchPage('business', XERO_BIZ.none),
  'xero-match-owners-only': matchPage('business', XERO_BIZ.matchReady, {
    owner: false,
  }),
  'my-xero-match': matchPage('member', XERO_BIZ.matchReady),
  // A read past believing, a My Xero never read, Xero paused (no retry)
  // and over its limit, a connection to reconnect first, a long list, a
  // list that won't load, and the match page's doors.
  'xero-match-stopped': xeroPage('business', XERO_BIZ.matchStopped),
  'my-xero-match-not-read': xeroPage('member', XERO_BIZ.matchStopped),
  'xero-match-paused': xeroPage('business', XERO_BIZ.matchPaused),
  'my-xero-match-rate-limited': xeroPage('member', XERO_BIZ.matchPaused),
  'xero-match-page-reconnect': matchPage('business', XERO_BIZ.matchReconnect),
  'my-xero-match-page-reconnect': matchPage('member', XERO_BIZ.matchReconnect),
  'xero-match-paged': matchPage('business', XERO_BIZ.matchPaged, {
    filter: 'matched',
  }),
  'xero-match-load-failed': matchPage('business', XERO_BIZ.matchListFails),
  // The same customer (2026-10-16): Keep both's list, and a subcontractor
  // who can't change clients, whose Same customer sheet can't merge.
  'xero-match-shared': matchPage('business', XERO_BIZ.matchReady, {
    filter: 'shared',
  }),
  'my-xero-match-no-merge': matchPage('member', XERO_BIZ.matchReady, {
    noClientEdits: true,
  }),
  'xero-match-unconfigured': matchPage('business', XERO_BIZ.unconfigured),
  'xero-match-demo': matchPage('business', XERO_BIZ.demo),
  'my-xero-match-owner': matchPage('member', XERO_BIZ.matchReady, {
    owner: true,
  }),
  'my-xero-match-switched': matchPage('member', XERO_BIZ.matchReady, {
    switched: true,
  }),
  // Release 3: syncing. The Xero page as it sends, the match page's Start
  // syncing (and after it), a client's Xero row in every state, the hub's
  // badges and an import's undo.
  'xero-syncing': xeroPage('business', XERO_BIZ.syncing),
  'xero-synced': xeroPage('business', XERO_BIZ.synced),
  'xero-sync-paused': xeroPage('business', XERO_BIZ.syncPaused),
  'xero-sync-day-limit': xeroPage('business', XERO_BIZ.syncDayLimit),
  'my-xero-syncing': xeroPage('member', XERO_BIZ.syncing),
  'my-xero-sync-day-limit': xeroPage('member', XERO_BIZ.syncDayLimit),
  'my-xero-sync-server': xeroPage('member', XERO_BIZ.synced),
  'xero-match-stale': matchPage('business', XERO_BIZ.matchStale),
  'xero-match-syncing': matchPage('business', XERO_BIZ.syncing),
  'my-xero-match-syncing': matchPage('member', XERO_BIZ.syncing),
  'client-xero-lines': ClientXeroLinesSpecimen,
  'xero-hub-badges': XeroHubBadges,
  'import-undo-xero': ImportUndoXero,
  'team-member': TeamMember,
  'team-member-xero': TeamMemberXero,
  jobtypes: JobTypes,
  'template-services': TemplateServicesSpecimen,
  'settings-payments': PaymentSettings,
  'settings-reviews': ReviewSettings,
  'settings-reviews-custom': ReviewSettingsCustom,
  'settings-review-page': ReviewPageSettings,
  'settings-review-page-gated': ReviewPageSettingsGated,
  'settings-payments-one': PaymentSettingsOne,
  install: Install,
  'install-settings': InstallSettingsPage,
  'install-card': InstallCardSpecimen,
  'install-sheet': InstallSheetSpecimen,
  'install-link': InstallLinkSpecimen,
  licenceadd: LicenceAdd,
  bin: RecycleBin,
  'report-settings': ReportSettings,
  letterhead: () => <Letterhead slug="both" />,
  'letterhead-nodark': () => <Letterhead slug="nodark" />,
  'letterhead-nologo': () => <Letterhead slug="nologo" />,
  'report-preview': ReportPreviewSpecimen,
  'yes-no': YesNoSpecimen,
  'usual-suggested': UsualSuggestedSpecimen,
  'leave-board': LeaveBoardSpecimen,
  'job-card-on-leave': JobCardOnLeave,
  'newjob-on-leave': NewJobOnLeave,
  'settings-leave': LeaveSettingsSpecimen,
  'report-technicians': technicianSpecimen('serviceReport'),
  'report-technicians-inspector': technicianSpecimen('timberPestInspection'),
  dock: Dock,
  jobcards: JobCards,
  'jobcard-weather': JobCardWeather,
  jobdetail: JobDetail,
  'jobcards-payment': JobCardsPayment,
  'jobdetail-paid': jobDetail('jp1'),
  activity: activity('ja1'),
  'settings-activity': activityFeed('biz_demo'),
  'settings-activity-kevin': activityFeed('biz_demo', { staffId: 'm_kev' }),
  'settings-activity-filtered': activityFeed('biz_demo', {
    staffId: 'm_kev',
    topic: 'money',
    when: '7d',
  }),
  'settings-activity-oldest': activityFeed('biz_demo', { sort: 'oldest' }),
  'settings-activity-none': activityFeed('biz_demo', {
    staffId: 'm_kev',
    topic: 'bin',
    when: 'today',
  }),
  'settings-activity-end': activityFeed('biz_act_end'),
  'settings-activity-empty': activityFeed('biz_act_empty'),
  'settings-activity-you': activityFeed('biz_act_empty', {
    staffId: 'm_owner',
  }),
  'settings-activity-failed': activityFeed('biz_act_fail'),
  'settings-activity-loading': activityFeed('biz_act_loading'),
  'activity-all': activity('ja1'),
  'activity-kevin': activity('ja2'),
  'activity-older': activity('j_old'),
  'activity-more': activity('ja3'),
  'activity-unmatch': activity('ja4'),
  'jobdetail-completed': jobDetail('jp3'),
  // A visit of a Recurring Job: the viewer's own, with Stop repeating; and
  // one Kevin leads, whose visit the viewer may change but not stop.
  'jobdetail-repeats': jobDetail('j4'),
  'jobdetail-repeats-not-lead': jobDetail(`j4${NOT_LEAD}`),
  'payment-ask': PaymentAskSpecimen,
  'payment-offered': PaymentOffered,
  'payment-offered-other': PaymentOfferedOther,
  'payment-card': PaymentCard,
  'payment-invoice': PaymentInvoice,
  'payment-other': PaymentOther,
  'payment-nocharge': PaymentNoCharge,
  'payment-business': PaymentBusiness,
  'payment-recorded': PaymentRecorded,
  'payment-nocharge-done': PaymentNoChargeDone,
  'payment-invoiced': PaymentInvoiced,
  'payment-invoiced-open': PaymentInvoicedOpen,
  'payment-part': PaymentPart,
  'payment-part-open': PaymentPartOpen,
  'payment-handover': PaymentHandOver,
  'payment-handed': PaymentHanded,
  'payment-handover-sheet': PaymentHandOverSheet,
  'payment-two': PaymentTwo,
  'payment-over': PaymentOver,
  'payment-hidden': PaymentHidden,
  'payment-hidden-done': PaymentHiddenDone,
  'payment-noprice': PaymentNoPrice,
  'payment-deposit': PaymentDeposit,
  'payment-deposit-open': PaymentDepositOpen,
  'payment-loading': PaymentLoading,
  'payment-nosignal': PaymentNoSignal,
  'payment-stillsaving': PaymentStillSaving,
  'payments-owing': PaymentsOwing,
  'payments-tobill': PaymentsToBill,
  'payments-paid': PaymentsPaid,
  'payments-empty': PaymentsEmpty,
  'payments-paid-empty': PaymentsPaidEmpty,
  'payments-hidden': PaymentsHidden,
  'payments-mine': PaymentsMine,
  'view-menu': ViewMenuOwner,
  'view-menu-kevin': ViewMenuKevin,
  'view-menu-no-signal': ViewMenuNoSignal,
  'figures-scope-no-signal': FiguresScopeNoSignal,
  'payments-paid-hidden': PaymentsPaidHidden,
  'payments-countsfrom': PaymentsCountsFrom,
  'payments-handed': PaymentsHanded,
  newjob: NewJob,
  'newjob-no-signal': NewJobNoSignal,
  'newjob-kept-no-signal': NewJobKeptNoSignal,
  'newjob-kept-unreachable': NewJobKeptUnreachable,
  'newjob-not-on-phone': NewJobNotOnPhoneSheet,
  'schedule-outbox-day': ScheduleOutboxDay,
  'schedule-outbox-latched': ScheduleOutboxLatched,
  'schedule-outbox-only': ScheduleOutboxOnly,
  'schedule-outbox-today-foreign': ScheduleOutboxTodayForeign,
  'week-outbox': WeekOutbox,
  'week-outbox-latched': WeekOutboxLatched,
  'jobtab-outbox': JobTabOutbox,
  'clientjobs-outbox': ClientJobsOutbox,
  ...LEAVE_CONFIRMS,
  'signout-offline-nobusiness': SignOutOfflineNoBusiness,
  'signout-failed-discarded': SignOutFailedDiscarded,
  'login-outbox-line': LoginOutboxLine,
  'switch-banner-outbox': SwitchBannerOutbox,
  'switcher-outbox-row': SwitcherOutboxRow,
  'agenda-outbox': AgendaOutbox,
  ...OUTBOX_SHEETS,
  'outbox-flag-booked-on': FlagBookedOn,
  'outbox-flag-week': FlagBookedOnWeek,
  ...FLAG_SHEETS,
  'newjob-edit-item': NewJobEditItem,
  'newjob-picker-unsent-client': NewJobPickerUnsentClient,
  // Search first (the matching plan's M2, 28 Oct 2026).
  'newjob-picker-email-match': NewJobPickerMatch,
  'newjob-picker-no-match-add': NewJobPickerMatch,
  'newjob-picker-no-match-offline': NewJobPickerNoMatchOffline,
  'newjob-picker-detail-two': NewJobPickerDetailTwo,
  'newjob-picker-10k': NewJobPicker10k,
  'clients-search-phone': ClientsSearchPhone,
  'clients-filtered': ClientsFiltered,
  // Is the caller already a client? (the matching plan's M3, 1 Nov 2026).
  'newjob-match-same-site': NewJobMatch,
  'newjob-match-same-contact': NewJobMatch,
  'newjob-match-similar-name': NewJobMatch,
  'newjob-match-other-name': NewJobMatch,
  'newjob-match-contact-person': NewJobMatch,
  'newjob-match-shared-blur': NewJobMatch,
  'newjob-match-landline-blur': NewJobMatch,
  'newjob-match-name-only': NewJobMatch,
  'newjob-match-near-address': NewJobMatch,
  'newjob-match-site-mode-own': NewJobMatch,
  'newjob-match-offline-asof': NewJobMatchOffline,
  'newjob-match-capped': NewJobMatchCapped,
  'newjob-match-mixed': NewJobMatch,
  'newjob-match-armed': NewJobMatch,
  'newjob-match-show-only': NewJobMatch,
  'newjob-match-name-line': NewJobMatch,
  'newjob-already-booked': NewJobSiteWork,
  'newjob-already-booked-series': NewJobSiteWork,
  'newjob-already-booked-other-member': NewJobSiteWorkOther,
  'newjob-already-booked-by-address': NewJobSiteWork,
  'newjob-already-booked-street': NewJobSiteWorkStreet,
  'newjob-already-repeats': NewJobSiteWork,
  'newjob-sitework-unchecked': NewJobSiteWorkUnchecked,
  'newjob-picker-detail-booked': NewJobSiteWork,
  'newjob-sheet-refused-match': NewJobSheetRefusedMatch,
  'newjob-sheet-refused-site': NewJobSheetRefusedSite,
  'newproperty-sheet-refused': NewPropertySheetRefused,
  'newproperty-match-open-client': NewPropertyMatch,
  'clientsheet-addsite-own-dup': ClientSheetAddSiteOwnDup,
  'clientsheet-maybe-same': ClientSheetMerge,
  'clientsheet-maybe-same-archived': ClientSheetMergeArchived,
  'clientsheet-merge-into': ClientSheetMerge,
  'clientsheet-merge-loading': ClientSheetMergeLoading,
  'clientsheet-merge-no-signal': ClientSheetMergeNoSignal,
  'newclient-order': NewPropertyMatch,
  'business-switch-no-signal': BusinessSwitchNoSignal,
  jobtimes: JobTimes,
  'jobdetail-services': JobDetailServices,
  'jobdetail-contact': JobDetailContact,
  'jobdetail-no-signal': JobDetailNoSignal,
  'jobdetail-loading': JobDetailLoading,
  client: Client,
  'client-owing': ClientOwingSpecimen,
  clientbusy: ClientBusy,
  jobdetailbusy: JobDetailBusy,
  recurringbusy: RecurringBusy,
  recurringservices: RecurringServicesBusy,
  'makerecurring-late': MakeRecurringLate,
  'repeat-jobtype': RepeatJobType,
  'schedule-day-filters': scheduleDayFilters(),
  'schedule-day-sorted': scheduleDayFilters({
    staff: 'all',
    service: 'Termite Inspection',
    sort: 'suburb',
  }),
  'schedule-day-going-along': scheduleGoingAlong(false),
  'schedule-day-chosen': scheduleGoingAlong(true),
  'schedule-week-filters': ScheduleWeekFilters,
  'schedule-recurring': scheduleRecurring(false),
  'schedule-recurring-date': scheduleRecurring(true),
  sign: Sign,
  annotate: Annotate,
  'annotate-load-failed': AnnotateLoadFailed,
  'sign-client': SignClient,
  'sign-row-saved': SignRowSaved,
  'sign-row-waiting': SignRowWaiting,
  'my-signature': MySignatureSpecimen,
  sheet: SheetPrimitive,
  warnings: Acting,
  filters: Filters,
  settings: Settings,
  error: ErrorScreen,
  reach: reach({ online: true, waitingToSave: false, action: 'try' }),
  'reach-reload': reach({
    online: true,
    waitingToSave: true,
    action: 'reload',
  }),
  'reach-offline': reach({
    online: false,
    waitingToSave: false,
    action: 'try',
  }),
  'reach-confirm': reach({
    online: true,
    waitingToSave: true,
    action: 'reload-confirm',
  }),
  'reach-sheet': ReachInSheet,
  // With the copy kept on the phone on screen, the notice says how old it is.
  'connection-notice-updated': reach({
    online: false,
    waitingToSave: false,
    action: 'try',
    updated: '9:42am',
  }),
  // A booking on the phone, not sent yet: when it goes (plan §11.5).
  'connection-notice-outbox': reach({
    online: true,
    waitingToSave: false,
    action: 'reload',
    outbox: { count: 1, held: null },
  }),
  // …with no signal, and another that needs a look first, whatever its day.
  'connection-notice-outbox-offline': reach({
    online: false,
    waitingToSave: false,
    action: 'try',
    outbox: { count: 2, held: null, needsLook: 1 },
  }),
  'schedule-kept-day': ScheduleKeptDay,
  'schedule-kept-week': ScheduleKeptWeek,
  'schedule-not-kept-day': ScheduleNotKeptDay,
  'schedule-not-kept-page': ScheduleNotKeptPage,
  'jobsheet-kept': JobSheetKept,
  'outbox-flag-kept-no-signal': JobSheetKeptBookedOn,
  'jobsheet-not-kept': JobSheetNotKept,
  'jobsheet-kept-notice': JobSheetKeptNotice,
  'jobsheet-kept-notice-held': JobSheetKeptNoticeHeld,
  'clients-kept': ClientsKept,
  'clients-kept-notice': ClientsKeptNotice,
  'clients-kept-notice-held': ClientsKeptNoticeHeld,
  'clientsheet-kept': ClientSheetKept,
  'clientsheet-kept-outbox': ClientSheetKeptOutbox,
  'clientsheet-kept-notice': ClientSheetKeptNotice,
  'clientsheet-not-kept': ClientSheetNotKept,
  empty: Empty,
  guide: Guide,
  confirm: Confirm,
  inputs: Inputs,
  nomatch: NoMatchesDemo,
  lock: Lock,
  'lock-new': LockNewAddress,
  'lock-noemail': LockNoEmail,
  'lock-big': LockBig,
  finished: finished('r_history', { emailedAt: 1 }),
  'finished-sending': finished('r_sending'),
  // Never emailed, and its PDF could not be drawn (the harness's action stub
  // answers null): the card's failed state.
  'finished-noemail': finished('r_none', { pdfUrl: null }),
  'finished-legacy': finished('r_legacy', { emailedAt: 1 }),
  'finished-big': finished('r_big', { emailedAt: 1 }),
  'finished-replaced': finished('r_sent', {
    emailedAt: 1,
    version: 2,
    supersededByReportId: 'r_v3',
    supersedesReportId: 'r_v1',
    amendmentReason: 'Wrong product recorded against the second treatment',
    canAmend: false,
  }),
  'finished-answers': finished('r_history', { emailedAt: 1 }, 'answers'),
  'finished-answers-replaced': finished(
    'r_sent',
    {
      emailedAt: 1,
      version: 2,
      supersededByReportId: 'r_v3',
      supersedesReportId: 'r_v1',
      amendmentReason: 'Wrong product recorded against the second treatment',
      canAmend: false,
    },
    'answers',
  ),
  emails: EmailStates,
  'send-noclientmail': SendNoClientEmail,
  // Locked, nothing sent, and the client has an address: one tap to email.
  'finished-notsent': finished('r_fresh'),
  send: Send,
  'send-big': SendBig,
  'form-settings': FormSettings,
  reports: reportsList('all'),
  'reports-filtered': ReportsFiltered,
  'reports-mine': ReportsMine,
  'report-picker': ReportPicker,
  'report-picker-job': ReportPickerJob,
  'report-start-custom': ReportStartCustom,
  'report-picker-choose': ReportPickerChoose,
  'jobs-filtered': JobsFiltered,
  'reports-deleted': reportsList('trash'),
  'reports-deleted-tech': reportsList('trash', true),
  loadmore: LoadMoreStates,
  'loadmore-live': LoadMoreLive,
  clients: ClientsList,
  ...ANALYTICS_SPECIMENS,
}
