import { Fragment } from 'react'
import { CalendarClock, CalendarOff, Repeat } from 'lucide-react'
import { formatJobDate, formatJobMoney, formatTimeRange } from '#/lib/format'
import { StatusPill } from '#/components/primitives/StatusPill'
import {
  ContactButtons,
  MapHoldButton,
} from '#/components/primitives/ContactButtons'
import {
  cardActionsFor,
  cardButtonsFor,
  isOverdueProjection,
} from '#/lib/jobCardActions'
import { mapsUrl } from '#/lib/maps'
import { describeInterval } from '../../../convex/lib/recurrence'
import { dayKeyOf } from '../../../convex/lib/dates'
import { contactToCall } from '../../../convex/lib/siteContact'
import { OVERDUE_CHIP } from '#/lib/statusColours'
import { WeatherStrip } from './WeatherStrip'
import { OutboxChip } from './OutboxChip'
import { BookedOnLine, useBookedOnShown } from './BookedOn'
import type { JobStatus } from '#/components/primitives/StatusPill'
import type { OutboxChip as OutboxChipKind } from '#/lib/outbox/outboxRules'
import type { WeatherCell } from '#/lib/weather'
import type { Interval } from '../../../convex/lib/recurrence'
import { everyoneOnJob, firstName, goingAlong, namesOf } from '#/lib/jobPeople'
import type { ListOf } from '#/lib/jobPeople'
import { awayWords, useAwayOn } from '#/lib/leaveDays'
import { paymentCardLine } from '#/lib/payments'
import type { CardPayment } from '#/lib/payments'

export type JobRow = {
  _id: string
  jobNumber?: number
  jobType: string
  price: number
  scheduledAt: number
  durationMinutes: number
  status: JobStatus
  /** Set when the work was finished. Absent from a job not finished yet. */
  completedAt?: number
  /** How a finished job was paid, or what's owing (`paymentOnCard`). Absent
   * until the work is done, and from a backend older than the line. */
  payment?: CardPayment
  pricesHidden?: boolean
  addressLine?: string
  suburb: string
  postcode?: string
  /** The property's state, so its suburb is found in the right one. Absent
   * from a backend older than it; the business's state stands in. */
  propertyState?: string
  clientName: string
  /** Absent from a backend older than the card's Call — then there is no
   * Call, rather than a broken one. */
  clientPhone?: string
  /** Absent from a backend older than the card's Email — then no Email. */
  clientEmail?: string
  /** With the site contact, who the card's Call and Text reach: a business
   * site's own number before the client's (Prompt 6.3). Absent from a backend
   * older than site contacts — then the card calls the client, as before. */
  clientKind?: 'person' | 'business'
  siteContactName?: string
  siteContactPhone?: string
  /** A business client's contact person: the card's Contact line, and who
   * Call rings when they have a number of their own. Absent from a backend
   * older than the line — then the card names nobody, as before. */
  contactPersonName?: string
  contactPersonPhone?: string
  assigneeColour: string
  assigneeName?: string
  assignedMembershipId: string
  /** Everyone going beside the lead, each in their own colour (a shared
   * job). Absent from a backend older than shared jobs. */
  alsoGoing?: Array<{ _id: string; name: string; colour: string }>
  recurrenceId?: string
  /** How often the visit's series repeats, while it runs. Absent for a
   * one-off, a stopped series, and on a backend older than the indicator. */
  repeats?: Interval
  /** The job's note in Notes — pinned, else the one edited last — as its
   * title and first lines (`jobNotePreview`). */
  notePreview?: string
}

/**
 * A label on the left, its value right-aligned against it: on one line, or
 * on two for a value that is often longer than the card is wide.
 */
function Row({
  label,
  lines = 1,
  children,
}: {
  label: string
  lines?: 1 | 2
  children: React.ReactNode
}) {
  return (
    <span
      className={`flex justify-between gap-3 py-[3px] ${lines === 1 ? 'items-center' : 'items-start'}`}
    >
      <span className="shrink-0 text-caption text-muted">{label}</span>
      <span
        className={`min-w-0 text-right text-caption font-semibold text-ink-2 ${lines === 1 ? 'truncate' : 'line-clamp-2 break-words'}`}
      >
        {children}
      </span>
    </span>
  )
}

/** What a leave can clash with: work not yet begun. */
const STILL_TO_DO: ReadonlySet<JobStatus> = new Set<JobStatus>([
  'pending',
  'booked',
  'recurring',
])

export function JobCard({
  job,
  weather = { status: 'outOfWindow' },
  timezone,
  travel,
  onOpen,
  hideTechnician = false,
  hideActions = false,
  dayShown,
  outbox,
  bookedOn,
  listOf = null,
}: {
  job: JobRow
  /** The forecast for the job's suburb, where there is one — within the
   * next two weeks. It is for the job's own day on the Job tab and the
   * Recurring Job view, and for the day on screen on the Schedule, which
   * includes an overdue visit carried forward to today. Without one
   * (further out, or not asked for) the card draws no strip. */
  weather?: WeatherCell
  timezone: string
  /** Hop from the previous job in the day, e.g. "≈ 8 km → Morley". */
  travel?: string | null
  onOpen: (jobId: string) => void
  /** The Schedule. Its side strip is already the technician's colour, and a
   * day is scanned for where and when, not who — in every view mode, not
   * only My jobs as before. The Job tab and the Recurring Job view
   * keep the name: a list across months without an assignee is less use. */
  hideTechnician?: boolean
  /** The Recurring Job view. Its cards are projections nobody has
   * committed to — no one to ring about them as arranged work, nowhere to
   * drive — so it offers no Call or Map at all, even on one whose day has
   * come. Everywhere else the job's own status decides (`cardActionsFor`). */
  hideActions?: boolean
  /**
   * The day the page is showing, when it shows one (the Schedule's day
   * key). The card then leaves out its Date row, since the heading says it —
   * unless the job is on another day, as a visit carried forward from a day
   * nobody opened is. Omitted (the Job tab, the Recurring Job view, lists
   * that span weeks) the card always says its date.
   */
  dayShown?: string
  /**
   * A booking on the phone, not sent yet (lib/outbox/), drawn as the card
   * its job will be (`outboxRow`): the chip where the job number and the
   * status pill are, in the same row, and its own way open. Everything else
   * is the card's, the series' interval on the right included.
   */
  outbox?: { chip: OutboxChipKind; lineLive: boolean; onOpen: () => void }
  /**
   * The job a booking sent from this phone made on a client the business
   * already had, moved there by the server's rule rather than made as typed
   * (2c-J J3, `useBookedOnCards`): "Booked on Jane Nguyen" under the
   * suburb. Undefined while the phone's bookings can't be read. Never on a
   * booking's own card (`outbox`), whose chip says what matters first.
   */
  bookedOn?: boolean
  /**
   * Whose work the list is, where it is one person's (`useListOf`): on a job
   * someone else leads that they are going on, the card says so under the
   * suburb ("Terence leads · you’re going too") and its stripe carries both
   * colours. Without it, such a job reads as the lead's job that leaked in.
   */
  listOf?: ListOf | null
}) {
  const flagShown = useBookedOnShown(outbox ? false : bookedOn)
  /**
   * The card is a frame, not a button. Opening the job is one button inside
   * it, holding everything that describes the job, so anything else that
   * acts — a call, a map — can sit beside it as a real control rather than
   * nested inside another (invalid HTML, and the outer click swallows the
   * inner one). The frame shrinks when that button is pressed, as the whole
   * card did when it was the button.
   *
   * The button runs to the frame's left edge, under the colour rail: the rail
   * is drawn over it and lets presses through, so the rail and the space
   * beside it still open the job, as they did when the card was one button.
   */
  const shell =
    'relative flex h-full w-full flex-col rounded-2xl border border-hairline bg-surface shadow-elevation transition has-[.job-card-open:active]:scale-[.99]'

  /**
   * Whether this is a projected visit whose day has passed. Derived here
   * rather than sent by the server: the card already knows the tenant's
   * timezone, and the answer changes at midnight without anything having to
   * re-query. The day it was due is in the Date row, which such a card
   * always has.
   */
  const now = Date.now()
  const overdue = isOverdueProjection(job, timezone, now)
  // The lead, then anyone also going (a shared job). A shared job names them
  // even where the rail usually says it alone: the rail has only the lead's
  // colour.
  const people = everyoneOnJob(job)
  const along = goingAlong(job, listOf)
  // The going-along line names the lead and the list's person, so a row of
  // the two of them again is left out; anyone else going still needs it.
  const showPeople =
    (!hideTechnician || people.length > 1) && !(along && people.length <= 2)
  // First names on a shared job, where full ones do not fit — unless two
  // share one, when only the full names tell them apart.
  const firsts = people.map((person) => firstName(person.name))
  const shortNames =
    people.length > 1 && new Set(firsts).size === firsts.length
      ? firsts
      : people.map((person) => person.name)

  // The day the job is booked for, in the tenant's zone. Compared with the
  // page's own day as two keys — no clock — so the server render and the
  // phone always agree on whether the row shows.
  const jobDay = dayKeyOf(job.scheduledAt, timezone)
  const showDate = dayShown === undefined || jobDay !== dayShown

  // Anyone on it who is on leave that day (R6b), on work still to do: the
  // job stays where it is, and the card says so in red.
  const away = useAwayOn(
    STILL_TO_DO.has(job.status)
      ? [
          job.assignedMembershipId,
          ...(job.alsoGoing ?? []).map((person) => person._id),
        ]
      : [],
    jobDay,
  )

  // What sits beside the open button (cardActionsFor, cardButtonsFor): on
  // committed work, Call, Text and Email along the bottom and the Map in the
  // corner; on a projection whose day has come, the three to book it;
  // otherwise nothing. Worked out here as well as inside ContactButtons so a
  // card with nothing to offer renders no empty row.
  const buttons = cardButtonsFor(
    hideActions ? 'none' : cardActionsFor(job, timezone, now),
  )
  // Call and Text ring whoever is at the site, where a business site has its
  // own number, then the contact person, where they have one
  // (convex/lib/siteContact.ts). Email stays the client's: an address is for
  // paperwork, and head office is who gets it. The heading stays the client's
  // name either way — it is whose job this is — and the Contact line beside
  // the price says who to ask for.
  const callee = contactToCall({
    clientKind: job.clientKind,
    clientName: job.clientName,
    clientPhone: job.clientPhone,
    siteContactName: job.siteContactName,
    siteContactPhone: job.siteContactPhone,
    contactPersonName: job.contactPersonName,
    contactPersonPhone: job.contactPersonPhone,
  })
  const phone = callee.phone
  const email = job.clientEmail || undefined
  const offersContact =
    buttons.contact && (phone !== undefined || email !== undefined)
  // Never beside the "Overdue" chip: that marks a projection, and a
  // projection has no Map. So the corner can sit at a fixed height below.
  const offersMap = buttons.map && mapsUrl(job) !== null
  // Blank on a property saved without a street, and on a backend older than
  // the line: then the card shows the suburb alone, as it once always did.
  const street = job.addressLine?.trim() ?? ''
  const paymentLine = paymentCardLine(
    job.status,
    job.payment,
    job.pricesHidden === true,
  )

  return (
    <div className={shell}>
      <span
        aria-hidden
        className="pointer-events-none absolute inset-y-0 left-0 w-1.5 rounded-l-2xl"
        style={
          along
            ? {
                backgroundImage: `linear-gradient(${along.leadColour} 50%, ${along.ownColour} 50%)`,
              }
            : { backgroundColor: job.assigneeColour }
        }
      />

      <div className="flex min-w-0 flex-1 flex-col">
        <button
          type="button"
          onClick={() => (outbox ? outbox.onOpen() : onOpen(job._id))}
          className="job-card-open flex min-w-0 flex-1 flex-col gap-3 rounded-2xl p-4 pl-6 text-left"
        >
          {/* A fixed height, so the corner Map below lines up with the suburb
              whatever the row holds. */}
          <span className="flex h-7 items-center justify-between gap-2">
            {/* Keeps its width: on a narrow card the indicator gives way, and
                truncates, rather than the status pill running over it. */}
            <span className="flex shrink-0 items-center gap-2">
              {outbox ? (
                <OutboxChip chip={outbox.chip} lineLive={outbox.lineLive} />
              ) : (
                <>
                  {job.jobNumber !== undefined && (
                    <span className="shrink-0 font-mono text-caption font-bold tabular-nums text-muted">
                      #{job.jobNumber}
                    </span>
                  )}
                  <StatusPill status={job.status} />
                </>
              )}
            </span>
            {/* Where the start time was: the time is in the Time row below,
                and the corner says instead whether this comes round again.
                Ink, not a hue — blue is Invoiced, and this marks a series,
                not a status. */}
            {job.repeats !== undefined && (
              <span className="inline-flex min-w-0 items-center gap-1 text-caption font-semibold text-ink-2">
                <Repeat
                  size={13}
                  strokeWidth={2}
                  aria-hidden
                  className="shrink-0"
                />
                <span className="truncate">
                  {describeInterval(job.repeats)}
                </span>
              </span>
            )}
          </span>

          {/* A projection carried forward from a day nobody opened. Its time and
              date are no longer today's: the chip says so, and the Date row
              (always shown for it, since its day is not the page's) says
              which day it was due. Ink, not a hue: see `--overdue` in
              styles.css. */}
          {overdue && (
            <span
              className={`inline-flex items-center gap-1.5 self-start rounded-full px-2.5 py-1 text-[12px] font-semibold ${OVERDUE_CHIP}`}
            >
              <CalendarClock size={13} strokeWidth={2} aria-hidden />
              Overdue
            </span>
          )}

          {/* Room on the right for the corner Map, which sits over this. */}
          <span className={`block min-w-0 ${offersMap ? 'pr-24' : ''}`}>
            <span className="block truncate text-sheet-title text-ink">
              {job.clientName}
            </span>
            {/* Street and suburb, one line. A long street gives way with "…"
                and the suburb, what a day is scanned for, always shows
                whole; it never wraps, so the card keeps its height and the
                Map stays level. The detail sheet prints it in full. */}
            <span
              className="mt-0.5 flex min-w-0 text-caption text-muted"
              title={street ? `${street}, ${job.suburb}` : undefined}
            >
              {/* The comma ends the street, so a cut takes it with it: the
                  "…" leaves room after itself, and a comma of the suburb's
                  own would float there ("Hig… , Midvale"). */}
              {street && (
                <span className="truncate">
                  {job.suburb ? `${street},` : street}
                </span>
              )}
              {job.suburb && (
                <span
                  className={
                    street ? 'max-w-full shrink-0 truncate pl-1' : 'truncate'
                  }
                >
                  {/* Read, not drawn (a flex item drops a leading space; the
                      padding draws it), so the line is read as one. */}
                  {street && ' '}
                  {job.suburb}
                </span>
              )}
            </span>
            {/* Wraps rather than cuts: beside the Map, "Terence leads ·
                Kevin’s going too" is wider than a phone leaves it. It breaks
                between its halves, never inside one, and the dot is kept
                with the lead's name. */}
            {along && (
              <span className="mt-0.5 block text-caption font-semibold text-ink-2">
                <span className="whitespace-nowrap">
                  <span
                    aria-hidden
                    className="mr-1.5 inline-block size-2 rounded-full align-middle"
                    style={{ backgroundColor: along.leadColour }}
                  />
                  {along.parts[0]} ·
                </span>{' '}
                <span className="whitespace-nowrap">{along.parts[1]}</span>
              </span>
            )}
            {/* Under the suburb, inside the block the Map is level with, so
                the Map stays where it is. */}
            {flagShown && <BookedOnLine clientName={job.clientName} />}
            {away.length > 0 && (
              <span className="mt-1 flex items-start gap-1.5 text-caption font-semibold text-red-ink">
                <CalendarOff
                  size={14}
                  strokeWidth={2}
                  aria-hidden
                  className="mt-[2px] shrink-0"
                />
                <span>{awayWords(away)} this day</span>
              </span>
            )}
          </span>

          <span className="block border-t border-hairline-2 pt-1.5">
            {/* Two lines: a job for general pest, termites and rodents
                names all three. */}
            <Row label="Service" lines={2}>
              {job.jobType}
            </Row>
            {showDate && (
              <Row label="Date">
                <time dateTime={jobDay}>
                  {formatJobDate(jobDay, dayKeyOf(now, timezone))}
                </time>
              </Row>
            )}
            <Row label="Time">
              {formatTimeRange(job.scheduledAt, job.durationMinutes, timezone)}
            </Row>
            {/* Off the Schedule's cards, where the rail's colour says whose job
                it is — which a screen reader cannot see, so it still says. */}
            {people.length > 0 && !showPeople && !along && (
              <span className="sr-only">
                {people.length > 1 ? 'Technicians' : 'Technician'}:{' '}
                {namesOf(people)}
              </span>
            )}
            {/* The start of the job's note, so "ring first" is seen on the
                day's list and not only by whoever opens the job. */}
            {job.notePreview && (
              <Row label="Note" lines={2}>
                {job.notePreview}
              </Row>
            )}
            {/* Everyone going, the lead first, each with their own dot. A
                shared job names them by first name: three full names do not
                fit beside the label. */}
            {people.length > 0 && showPeople && (
              <Row
                label={people.length > 1 ? 'Technicians' : 'Technician'}
                lines={people.length > 2 ? 2 : 1}
              >
                {/* Inline, so the row's two-line clamp applies to them. Each
                    dot is kept with its name (a dot left at the end of a line
                    reads as the wrong person's); a line breaks only at the
                    space between two people. */}
                {people.map((person, i) => (
                  <Fragment key={`${person.name}-${i}`}>
                    {i > 0 && ' '}
                    <span
                      className={
                        i < people.length - 1
                          ? 'mr-1.5 whitespace-nowrap'
                          : 'whitespace-nowrap'
                      }
                    >
                      <span
                        aria-hidden
                        className="mr-1.5 inline-block size-2 rounded-full align-middle"
                        style={{ backgroundColor: person.colour }}
                      />
                      {shortNames[i]}
                    </span>
                  </Fragment>
                ))}
              </Row>
            )}
          </span>

          <WeatherStrip cell={weather} />

          <span className="mt-auto flex items-end justify-between gap-2 border-t border-hairline-2 pt-3">
            <span className="min-w-0">
              {travel && (
                <span className="block truncate text-caption text-muted">
                  {travel}
                </span>
              )}
              {/* How it was paid, or what's still to come, beside the price
                  it is about. */}
              {paymentLine && (
                <span
                  className={`block truncate text-caption ${paymentLine.quiet ? 'text-muted' : 'font-semibold text-ink-2'}`}
                >
                  {paymentLine.text}
                </span>
              )}
              {/* Who to ask for, on the price's line: straight above Call,
                  Text and Email, so whoever holds Call knows who they are
                  ringing for. A business's contact person, or the site's;
                  never a person client, whose name is the heading. */}
              {callee.askFor && (
                <span className="block truncate text-caption">
                  <span className="text-muted">Contact</span>{' '}
                  <span className="font-semibold text-ink-2">
                    {callee.askFor}
                  </span>
                </span>
              )}
            </span>
            <span className="shrink-0 text-metric-sm leading-none text-ink">
              {formatJobMoney(job)}
            </span>
          </span>
        </button>

        {/* The Map, top right beside the name and suburb. A sibling laid over
            the open button, never inside it: a button in a button is invalid,
            and the outer one would swallow the hold. The spacer is the header
            row's fixed height, so it lands level with the name block. Here in the
            markup, between the two, so focus meets it where the eye does. */}
        {offersMap && (
          <div className="pointer-events-none absolute inset-x-0 top-0 flex flex-col gap-3 p-4 pl-6">
            <span aria-hidden className="h-7" />
            <div className="flex justify-end">
              <span className="pointer-events-auto">
                <MapHoldButton address={job} />
              </span>
            </div>
          </div>
        )}

        {offersContact && (
          <div className="px-4 pb-4 pl-6">
            {buttons.toBook && (
              <p className="mb-2 text-caption text-muted">
                Not booked yet — contact to book
              </p>
            )}
            <ContactButtons
              name={callee.name}
              emailName={job.clientName}
              phone={phone}
              email={email}
              show={['call', 'text', 'email']}
              toBook={buttons.toBook}
              variant="card"
            />
          </div>
        )}
      </div>
    </div>
  )
}
