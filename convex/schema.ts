import { defineSchema, defineTable } from 'convex/server'
import { v } from 'convex/values'
import { clientStatus } from './lib/clientRecord'
import { connectionEntry } from './lib/diagnostics'

/**
 * In the Recycle bin (convex/lib/bin.ts): what a client, property, job or
 * Recurring Job carries once someone has deleted it.
 *
 * `deletedAt` is the marker every reader checks — a binned row is left out
 * of every list, search, count and picker, and reads as not found when asked
 * for by id. It is set on the record that was deleted AND on everything that
 * went with it (a client's properties, their jobs, …), so no reader ever has
 * to look up a parent to know a row is binned.
 *
 * `binEntryId` says which delete put it there (`binEntries`), so Restore
 * brings back exactly that group — and not something deleted on its own
 * before or after, which keeps its own entry.
 *
 * Both absent on every live row. Optional, so adding them needs no
 * migration: every row already stored reads as live.
 */
const binFields = {
  deletedAt: v.optional(v.number()),
  binEntryId: v.optional(v.id('binEntries')),
}

/** Every row of `wipedClientRequests`, whichever kind of record it was. */
const wipedRequestFields = {
  businessId: v.id('businesses'),
  clientRequestId: v.string(),
  wipedAt: v.number(),
}

/**
 * How long after a review text the job sheet warns that the client was
 * already asked (Settings → Reviews; lib/reviews.ts `REVIEW_WARN_MS`).
 * Never a block: "Ask again" is always there.
 */
export const reviewWarnWithin = v.union(
  v.literal('threeMonths'),
  v.literal('sixMonths'),
  v.literal('oneYear'),
  v.literal('never'),
)

/**
 * The "How did we go?" page a review text's short link opens, as the
 * business changed it in Settings → Reviews → Feedback page
 * (lib/reviewPage.ts). Every field is optional: absent is the standard, so
 * a later change to a standard reaches every business that kept it.
 */
export const reviewPage = v.object({
  on: v.optional(v.boolean()),
  thanksFor: v.optional(v.array(v.number())),
  googleFor: v.optional(v.array(v.number())),
  buttonColour: v.optional(v.string()),
  starColour: v.optional(v.string()),
  background: v.optional(
    v.union(v.literal('light'), v.literal('dark'), v.literal('phone')),
  ),
  showLogo: v.optional(v.boolean()),
  showJob: v.optional(v.boolean()),
  thanksBox: v.optional(v.boolean()),
  sorryBox: v.optional(v.boolean()),
  callMe: v.optional(v.boolean()),
  comeBack: v.optional(v.boolean()),
  emailAbout: v.optional(
    v.union(v.literal('sorry'), v.literal('all'), v.literal('none')),
  ),
  /** Only the words the business changed, by their key
   * (`REVIEW_PAGE_WORDS`). */
  words: v.optional(v.record(v.string(), v.string())),
})

/**
 * `contractor` is new: a member who has a team of subcontractors, sees their
 * own jobs, dispatches to their team, and can be given read-write access to
 * their team's accounts. Widening a union is additive — every row already
 * stored is still valid — so this deploys ahead of anything that writes it.
 *
 * `subcontractor` is deliberately unchanged rather than renamed. A rename
 * would rewrite every membership row before any new code could read it, and
 * the old PWA would then fail to validate its own members mid-session.
 */
export const role = v.union(
  v.literal('owner'),
  v.literal('contractor'),
  v.literal('subcontractor'),
)

/**
 * The four per-person toggles, stored as one object rather than four columns.
 *
 * One object, because `recomputeGrants` in lib/capabilities.ts computes all
 * four together from the member and their parent: a grant is only ever valid
 * relative to who gave it, so writing one toggle without re-deriving the rest
 * is how a stale grant survives. The write matches the function.
 *
 * Absent means "legacy row, not migrated yet" — a single unambiguous check,
 * where four independent optional booleans would leave a half-written row
 * indistinguishable from a deliberately-all-off one.
 *
 * `switchInto` holds the CONTRACTOR'S id, not `true`. See the long note in
 * lib/capabilities.ts: an id names who granted it, so moving a subcontractor
 * to another team makes the grant inert by construction rather than by
 * remembering to run cleanup.
 */
export const grants = v.object({
  switchInto: v.union(v.null(), v.id('memberships')),
  clientDirectory: v.boolean(),
  prices: v.boolean(),
  otherSchedules: v.boolean(),
  /** "Other people's jobs: View and edit" (Nov 2026). Optional, read as
   * false: every row from before it, and every phone still sending the four
   * fields above, means "view only" at most. Nothing to migrate. */
  editOthers: v.optional(v.boolean()),
})
export const membershipStatus = v.union(
  v.literal('active'),
  v.literal('invited'),
  v.literal('removed'),
)

/**
 * What a person may set a job to: every status but `recurring`. `pending` is
 * where every job booked by hand starts.
 *
 * `inProgress` was retired on 2026-09-22. A deployment still holding rows
 * with it cannot take this schema until convex/migrations/jobStatusV1.ts has
 * run — its header has the sequence.
 */
export const settableJobStatus = v.union(
  v.literal('pending'),
  v.literal('booked'),
  v.literal('completed'),
  v.literal('invoiced'),
  v.literal('cancelled'),
)

/**
 * Every status a job somebody booked can be in: what a person can set, and
 * `paid`, which only its payments can set (convex/lib/jobStatus.ts). What the
 * Job tab lists and filters by, so a paid job is not lost from it.
 */
export const bookedJobStatus = v.union(
  ...settableJobStatus.members,
  v.literal('paid'),
)

/**
 * `recurring` marks a visit the recurrence engine projected onto the calendar
 * and nobody has acted on yet — the job-shaped equivalent of a draft order.
 * Only the engine writes it, and only when it inserts the visit; once a job
 * moves to any other status it can never move back (convex/lib/jobStatus.ts).
 */
export const jobStatus = v.union(
  v.literal('recurring'),
  ...bookedJobStatus.members,
)

/**
 * How a customer paid. `noCharge` is the one that moves no money: it is a
 * decision not to charge, recorded at $0 so that it says who made it.
 */
export const paymentMethod = v.union(
  v.literal('cash'),
  v.literal('card'),
  v.literal('bankTransfer'),
  v.literal('cheque'),
  v.literal('other'),
  v.literal('noCharge'),
)

/** One row of a service's usual treatment (`lib/usualTreatment.ts`). */
export const usualTreatmentRow = v.object({
  treatments: v.array(v.string()),
  products: v.array(v.string()),
  quantities: v.array(v.string()),
  methods: v.array(v.string()),
})

/** The ways of being paid a business may switch off (Settings → Payments). */
export const offerablePaymentMethod = v.union(
  v.literal('cash'),
  v.literal('card'),
  v.literal('bankTransfer'),
  v.literal('cheque'),
  v.literal('other'),
)

export const reportTemplate = v.union(
  v.literal('treatmentRecord'),
  v.literal('timberPestInspection'),
  v.literal('termiteManagementCert'),
  v.literal('serviceReport'),
  // A business-authored template — see `customReportTemplates` below. The 4
  // built-ins above never change; "editing" one clones it into one of these.
  v.literal('custom'),
)

export const reportStatus = v.union(v.literal('draft'), v.literal('finalised'))

/** Mirrors `OptionSetKey` in src/lib/reportTemplates/types.ts. */
export const optionSetKey = v.union(
  v.literal('treatments'),
  v.literal('products'),
  v.literal('quantities'),
  v.literal('methods'),
  v.literal('nextVisit'),
  v.literal('risks'),
  v.literal('riskActions'),
  v.literal('housekeeping'),
  v.literal('peoplePresent'),
  v.literal('wallConstruction'),
  v.literal('floorType'),
  v.literal('roofType'),
  v.literal('structureType'),
  v.literal('structureHeight'),
  v.literal('facade'),
  v.literal('topography'),
  v.literal('areasTreated'),
  v.literal('limitationFactors'),
  v.literal('noticeLocation'),
)

/** Mirrors `PrintSpec` — a closed shape we own, so validated strictly. */
export const printSpec = v.object({
  formName: v.string(),
  numbering: v.union(v.literal('numbered'), v.literal('unnumbered')),
  headings: v.optional(v.array(v.string())),
  standardsLine: v.optional(v.string()),
  cover: v.optional(
    v.object({ title: v.string(), subtitle: v.optional(v.string()) }),
  ),
  termsHeading: v.optional(v.string()),
  termsBreak: v.optional(v.boolean()),
  omitEmpty: v.optional(v.boolean()),
})

/**
 * The records a finalised report prints from, as they stood when it was
 * signed. See `reports.contextSnapshot`.
 */
export const reportContextSnapshot = v.object({
  capturedAt: v.number(),
  client: v.union(
    v.null(),
    v.object({
      name: v.string(),
      phone: v.optional(v.string()),
      email: v.optional(v.string()),
      address: v.optional(v.string()),
    }),
  ),
  property: v.union(
    v.null(),
    v.object({
      address: v.string(),
      addressLine: v.string(),
      suburb: v.string(),
      state: v.string(),
      postcode: v.string(),
    }),
  ),
  business: v.union(
    v.null(),
    v.object({
      name: v.string(),
      tradingName: v.optional(v.string()),
      brandName: v.optional(v.string()),
      website: v.optional(v.string()),
      address: v.optional(v.string()),
      addressLine: v.optional(v.string()),
      suburb: v.optional(v.string()),
      postcode: v.optional(v.string()),
      phone: v.optional(v.string()),
      email: v.optional(v.string()),
      abn: v.optional(v.string()),
      licenceNumber: v.optional(v.string()),
      logoStorageId: v.optional(v.id('_storage')),
    }),
  ),
  technician: v.union(
    v.null(),
    v.object({
      membershipId: v.id('memberships'),
      name: v.optional(v.string()),
      licence: v.optional(v.string()),
      phone: v.optional(v.string()),
      address: v.optional(v.string()),
    }),
  ),
  author: v.object({
    membershipId: v.id('memberships'),
    // Who submitted it, for the footer. Optional: reports finalised before
    // the footer printed a name have no record of it, and inventing one from
    // today's membership would credit whoever holds that row now.
    name: v.optional(v.string()),
    licenceNumber: v.optional(v.string()),
  }),
  // Membership id -> the name as printed, e.g. "K. Edgar (Licence 4132)".
  // Only the members a `member` field actually chose.
  roster: v.record(v.string(), v.string()),
  // Membership id -> the facts a row bound to that member field prints. Kept
  // per member, because a form can name two different people.
  members: v.optional(
    v.record(
      v.string(),
      v.object({
        name: v.optional(v.string()),
        licence: v.optional(v.string()),
        phone: v.optional(v.string()),
        address: v.optional(v.string()),
      }),
    ),
  ),
})

/**
 * The four fixed intervals a Recurring Job could be sold on before custom
 * ones existed. Retired by convex/migrations/recurringIntervalV1.ts, which
 * rewrites every row as an `intervalCount`/`intervalUnit` pair; kept here
 * only so rows written before that migration still validate, and so the
 * migration itself has a name for what it is reading. Nothing writes it.
 */
export const frequency = v.union(
  v.literal('monthly'),
  v.literal('quarterly'),
  v.literal('sixMonthly'),
  v.literal('yearly'),
)

/** How a Recurring Job's repeat interval is counted. */
export const intervalUnit = v.union(
  v.literal('day'),
  v.literal('week'),
  v.literal('month'),
  v.literal('year'),
)

/**
 * What a line of a job's Activity says was done (`jobActivity`). A job's own
 * writes keep the names `auditLog` gives them (`recordJobWrite` in jobs.ts);
 * the rest name what changed the job without anyone opening it.
 */
export const jobActivityAction = v.union(
  v.literal('job.create'),
  v.literal('job.update'),
  v.literal('job.complete'),
  v.literal('job.cancel'),
  v.literal('job.invoice'),
  v.literal('job.photo.add'),
  v.literal('job.photo.remove'),
  /** Put back onto a client made from what was typed: "Book as a new client
   * instead", for a booking the outbox moved onto a client already in the
   * book (jobs.ts `bookAsNewClient`). On the job tapped, and on each that
   * went with it. */
  v.literal('job.unmatch'),
  v.literal('payment.record'),
  v.literal('payment.remove'),
  v.literal('payment.handOver'),
  /** Made a Recurring Job from this visit. */
  v.literal('recurrence.convert'),
  /** Stopped its Recurring Job from this visit, which stays as a one-off. */
  v.literal('recurrence.leave'),
  /** A visit still to come, cancelled because its Recurring Job stopped. */
  v.literal('recurrence.stop'),
  /** Handed to someone else when its lead left the team, or was removed. */
  v.literal('membership.handOn'),
  /** Someone also going taken off it when they left the team, or were
   * removed. */
  v.literal('membership.takeOff'),
  v.literal('bin.delete'),
  v.literal('bin.restore'),
  /** Opened a text asking its client for a Google review (reviews.ts
   * `recordAsk`). Whether it was sent, the phone alone knows. */
  v.literal('review.ask'),
)

/**
 * What a line of a job's Activity is about, as Settings → Activity's "What
 * changed" filter asks (`activityTopics` in lib/jobActivityTopics.ts says
 * which a line is): booked; moved (its day, time or length); its status;
 * who's on it; its price or a payment; its details (service, site, work
 * order, photos); deleted or restored; its Recurring Job; a review text.
 */
export const jobActivityTopic = v.union(
  v.literal('booked'),
  v.literal('moved'),
  v.literal('status'),
  v.literal('people'),
  v.literal('money'),
  v.literal('details'),
  v.literal('bin'),
  v.literal('recurring'),
  v.literal('review'),
)

/**
 * One fact of a job as a write left it: what it was, and what it became.
 * Ids rather than names, read into words for whoever opens the job
 * (`jobActivity.list`), so a renamed person or a site's corrected address
 * reads as it is now — and a price only for those who may see one.
 */
export const jobChange = v.union(
  // A status as a string, not `jobStatus`: a status retired later (as
  // `inProgress` was) must not make a schema deploy refuse old history.
  v.object({
    field: v.literal('status'),
    from: v.string(),
    to: v.string(),
  }),
  v.object({
    field: v.literal('scheduledAt'),
    from: v.number(),
    to: v.number(),
  }),
  v.object({
    field: v.literal('durationMinutes'),
    from: v.number(),
    to: v.number(),
  }),
  v.object({
    field: v.literal('lead'),
    from: v.id('memberships'),
    to: v.id('memberships'),
  }),
  v.object({
    field: v.literal('alsoGoing'),
    added: v.array(v.id('memberships')),
    removed: v.array(v.id('memberships')),
  }),
  v.object({
    field: v.literal('propertyId'),
    from: v.id('properties'),
    to: v.id('properties'),
  }),
  v.object({
    field: v.literal('jobType'),
    from: v.string(),
    to: v.string(),
  }),
  v.object({
    field: v.literal('price'),
    from: v.number(),
    to: v.number(),
  }),
  v.object({
    field: v.literal('workOrder'),
    from: v.optional(v.string()),
    to: v.optional(v.string()),
  }),
)

export const clientKind = v.union(v.literal('person'), v.literal('business'))

/** Whose Xero a connection is: the business's own (connected by the owner)
 * or a contractor's or subcontractor's own (convex/xero.ts). */
export const xeroConnectionKind = v.union(
  v.literal('business'),
  v.literal('member'),
)

/** Where a connection's match run stands (convex/xeroMatch.ts). */
export const xeroMatchState = v.union(
  v.literal('reading'),
  v.literal('ready'),
  v.literal('failed'),
)

/**
 * What a client is in one Xero organisation (convex/xeroMatch.ts,
 * convex/xeroSync.ts):
 * - `linked`: this client IS that Xero contact;
 * - `needs_review`: a candidate the holder must confirm (Same / Different);
 * - `separate`: the holder said no, so Release 3 creates a contact for it;
 * - `new`: nothing in Xero matched, so Release 3 creates it.
 *
 * Release 3 adds the three it learns from sending. Each stops the client
 * being sent to that organisation until something changes:
 * - `archived_in_xero`: someone archived its contact in Xero. PestM8 never
 *   writes into a contact the business put away, nor makes a second one.
 * - `gdpr`: Xero is erasing the contact at the person's request. Never sent
 *   again and never recreated — that would undo the erasure.
 * - `failed`: Xero refused to create it (`problem` says why). Tried again
 *   when the client next changes, or is booked.
 *
 * And one the holder chooses (2026-10-16, "same customer"):
 * - `shared`: the same customer as another client here, which holds the
 *   Xero contact (`sharedWithClientId`); this one is shown as that contact
 *   (`xeroContactId`) and is never sent — the holder's changes are. Holds
 *   nothing itself. When the holder stops holding it, this goes back To
 *   check (`was_shared`, lib/xeroHooks.ts `releaseSharesOf`).
 */
export const xeroLinkState = v.union(
  v.literal('linked'),
  v.literal('needs_review'),
  v.literal('separate'),
  v.literal('new'),
  v.literal('archived_in_xero'),
  v.literal('gdpr'),
  v.literal('failed'),
  v.literal('shared'),
)

/** Why a candidate needs the holder's word rather than being linked
 * (lib/xeroMatch.ts has the rules). `name_shared`: the name, which more than
 * one Xero contact has. `unlinked`: the contact the holder unlinked the
 * client from (`xeroMatch.unlink`), put back to them by Match again.
 * `name_clash` (Release 3): adding the client was refused because a contact
 * nobody here is linked to already has its name — Same links it, Different
 * adds the client with its suburb after the name. `was_shared`: the client
 * used another client's contact (`shared`), which that client no longer has
 * — unlinked, given away, binned, archived, merged or wiped. */
export const xeroCandidateReason = v.union(
  v.literal('account_number_only'),
  v.literal('email_only'),
  v.literal('name_only'),
  v.literal('name_shared'),
  v.literal('contested'),
  v.literal('unlinked'),
  v.literal('name_clash'),
  v.literal('was_shared'),
)

/** How a link came about: `matched` by a run on strong evidence, `chosen` by
 * the holder (Same client), `created` by PestM8 adding the contact (Release
 * 3), or `relinked` to the contact Xero merged its old one into — or taken
 * over from a client merged into this one in PestM8 (clientMerge.ts). */
export const xeroLinkHow = v.union(
  v.literal('matched'),
  v.literal('chosen'),
  v.literal('created'),
  v.literal('relinked'),
)

/** Field hashes of one Xero contact, by `FieldKey` (lib/xeroContact.ts):
 * what compare-before-set compares, never the values themselves. */
export const xeroFieldHashes = v.record(v.string(), v.string())

/** Why sending to an organisation is held off for a while: its minute or
 * day allowance at Xero, or Xero itself down for a stated time. */
export const xeroPauseReason = v.union(
  v.literal('minute'),
  v.literal('day'),
  v.literal('server'),
)

/**
 * One organisation's sync tallies (convex/xeroSync.ts), kept as links move so
 * Settings reads them without a scan; `xeroSync.recount` puts them right.
 * Clients in the Recycle bin or archived are in none of them.
 */
export const xeroSyncCounts = v.object({
  /** Clients that are a Xero contact (matched, chosen, created). */
  inXero: v.number(),
  /** Waiting on Same or Different. */
  review: v.number(),
  /** In Xero, with a change PestM8 left alone because Xero holds something
   * else (`different`). */
  different: v.number(),
  /** Not added (`failed`), or in Xero with their last change refused. */
  failed: v.number(),
  /** Archived in Xero, or removed there for privacy: no longer sent. */
  stopped: v.number(),
  /** Changes queued (`xeroOutbox`) when last counted; the page reads the
   * live number. */
  waiting: v.number(),
})

/** A Xero contact a client might be, as the match run read it. */
export const xeroCandidate = v.object({
  contactId: v.string(),
  name: v.string(),
  email: v.optional(v.string()),
  phone: v.optional(v.string()),
  /** Suburb or city of its first address that has one. */
  place: v.optional(v.string()),
  accountNumber: v.optional(v.string()),
  reason: xeroCandidateReason,
})

/** Where a client stands (convex/lib/clientRecord.ts). Absent is active. */
export { clientStatus }

/**
 * How a property's address was last entered: 'picked' from the address
 * suggestions and unchanged when saved, or 'typed' (by hand, or a suggestion
 * changed afterwards — autofill rewrites a suburb or postcode after the pick).
 * Only a record of how the form saw it; nothing is refused on it.
 */
export const addressCheck = v.union(v.literal('picked'), v.literal('typed'))

/**
 * What ties a new client, as typed, to one already in the book, in the
 * words of the server's check when a booking saves (convex/lib/findSame.ts):
 * the evidence of lib/clientMatch.ts that says who someone is or where, and
 * none of the suggestions (a street in another suburb, an address only like
 * one of theirs, a site contact, a shared number). Sent back by a phone that
 * moved a booking onto a client (`matchCheck.applied`), and kept on a
 * possible duplicate (`clientMatchHints`).
 */
export const matchEvidence = v.union(
  v.literal('name'),
  v.literal('nameNear'),
  v.literal('site'),
  v.literal('mobile'),
  v.literal('email'),
  v.literal('landline'),
)

/**
 * A logo's copy for email (convex/lib/businessLogo.ts): the file, and the
 * size the email gives it, in CSS pixels. The file is drawn at three times
 * that, so it is sharp on a phone.
 */
export const logoEmailImage = v.object({
  storageId: v.id('_storage'),
  width: v.number(),
  height: v.number(),
})

/**
 * Phases 1–2 (ARCHITECTURE.md §6.1–6.2): tenancy plus the core scheduling
 * loop. Reports, invoices, notes and tasks land in Phase 3.
 */
export default defineSchema({
  businesses: defineTable({
    name: v.string(),
    slug: v.string(),
    state: v.string(),
    abn: v.optional(v.string()),
    timezone: v.string(),
    stripeCustomerId: v.optional(v.string()),
    subscriptionStatus: v.optional(v.string()),
    plan: v.optional(v.string()),
    createdAt: v.number(),
    // Printed on the report PDF header/cover — distinct from a member's own
    // `memberships.licenceNumber`, which is the technician's personal licence.
    logoStorageId: v.optional(v.id('_storage')),
    /**
     * That logo on a white card, as a report email carries it — see
     * lib/businessLogo.ts for why a card. Set and cleared with
     * `logoStorageId`; a logo stored before cards existed (Sept 2026) has
     * none, and its email shows the logo itself.
     */
    logoEmail: v.optional(logoEmailImage),
    /**
     * Optional: the logo with light lettering, for the mail apps that follow
     * an email's own dark styling. `storageId` is it as uploaded (trimmed),
     * for Settings; `email` its copy on the card's geometry, transparent.
     */
    logoOnDark: v.optional(
      v.object({ storageId: v.id('_storage'), email: logoEmailImage }),
    ),
    addressLine: v.optional(v.string()),
    suburb: v.optional(v.string()),
    postcode: v.optional(v.string()),
    phone: v.optional(v.string()),
    email: v.optional(v.string()),
    licenceNumber: v.optional(v.string()),
    /**
     * The three names one business prints under, which are not the same name.
     *
     * `name` is the entity. `tradingName` is what the document's header says
     * issued it ("Pest M8 South"), and `reportBrandName` is what its title
     * band calls the product ("Pest M8 Service Report for 2026"). The source
     * documents carry all three, and each falls back to the one above it, so
     * a business that never sets them still prints a coherent page.
     */
    tradingName: v.optional(v.string()),
    reportBrandName: v.optional(v.string()),
    website: v.optional(v.string()),
    /**
     * Where the business keeps its own copy of every report it emails, sent
     * blind (bcc) on each one. Falls back to `email`; a business that wants no
     * copy sets neither.
     */
    reportCopyEmail: v.optional(v.string()),
    /**
     * Refuse to mark a job complete until its report is finalised.
     *
     * Off by default, because it is a policy and not a fact: plenty of jobs
     * genuinely issue no report. A business that does issue one every time
     * turns it on, and the WA requirement to make the record within two
     * business days stops depending on somebody remembering.
     *
     * Applied only to jobs whose TYPE has a form — `suggestTemplate` decides,
     * the same function that offers one at the start. A quote visit or a
     * callback is not what this exists for, and blocking it would teach the
     * business to turn the policy off.
     */
    requireReportToComplete: v.optional(v.boolean()),
    // The next value `jobs.create` will hand out as that job's `jobNumber`.
    // Lives here rather than a separate counters table since there is
    // exactly one counter today; read-then-patch inside `jobs.create`'s own
    // mutation is race-safe under Convex's transactional guarantees.
    nextJobNumber: v.optional(v.number()),
    /**
     * The next client number `assignClientNumber` hands out
     * (convex/lib/clientRecord.ts). A running count, so a number is never
     * given out twice: counting from the highest number in use gave a client
     * wiped from the Recycle bin's number to the next new client. Absent on a
     * business that has not numbered a client since it arrived; it then
     * starts one past the highest number in use.
     */
    nextClientNumber: v.optional(v.number()),
    /**
     * The next value `reports.finalise` will stamp as a report's
     * `reportNumber` — the number the finished document prints beside
     * "Submission ID:", and the one a client quotes on the phone.
     *
     * Allocated at finalise rather than at create, because a draft that is
     * never finished should not consume a number from a sequence a client may
     * later ask about.
     */
    nextReportNumber: v.optional(v.number()),
    /**
     * The first instant of the day the Payments page counts from, in the
     * business's zone. Work booked for that day or later is To bill or Owing
     * until it is paid. Earlier work keeps its status and is left out:
     * nobody could record a payment before payments existed, so every job
     * done since the business began would otherwise read as unpaid.
     *
     * Set to the day payments shipped (migrations/paymentsFromV1.ts) and
     * moved by the owner, either way (`payments.setCountsFrom`). 0 is the
     * owner's "count every job". Absent counts everything too, which is
     * right for a business made since: it has nothing older. The two are
     * kept apart so the migration never takes back the owner's choice.
     */
    paymentsFrom: v.optional(v.number()),
    /**
     * The ways of being paid the job sheet no longer offers (Settings →
     * Payments). Absent offers every one, as before there was a choice. A way
     * turned off is only not offered any more: payments already taken that way
     * keep it, and turning it back on brings it back as it was. Invoice and No
     * charge are not here: they record how a job is settled, not money taken.
     */
    paymentMethodsOff: v.optional(v.array(offerablePaymentMethod)),
    /** What its EFTPOS machine is called ("Square"), shown under Card. */
    cardMachine: v.optional(v.string()),
    /**
     * Settings → Reviews (convex/reviews.ts): the link a client follows to
     * leave the business a Google review, from its Business Profile's "Ask
     * for reviews". Absent: the job sheet offers no review text.
     */
    reviewLink: v.optional(v.string()),
    /** The review text's words, with its fill-ins ({first name}, {link}…;
     * lib/reviews.ts). Absent: the standard message. */
    reviewMessage: v.optional(v.string()),
    /** How long after an ask the job sheet warns the client was already
     * asked. Absent: six months. */
    reviewWarnWithin: v.optional(reviewWarnWithin),
    /** The page the short link opens (lib/reviewPage.ts). Absent: the
     * standard page, asking how we went first. */
    reviewPage: v.optional(reviewPage),
    /**
     * How far the owner has got through set-up (src/routes/onboarding.tsx),
     * so a home-screen app that reloads half-way — iOS does, after a trip to
     * Photos for the logo — opens at the step it left rather than on an empty
     * schedule. Only a business made through that flow has one: absent means
     * set-up is nothing to resume, which is every business from before it.
     *
     * `step` is the next one to show; `finishedAt` ends it for good, whether
     * the owner got to the end or chose to finish later.
     */
    setup: v.optional(
      v.object({
        step: v.union(
          v.literal('brand'),
          v.literal('licence'),
          v.literal('team'),
        ),
        /** Their answer to "Who works with you?", for what comes after. */
        team: v.optional(v.union(v.literal('solo'), v.literal('team'))),
        finishedAt: v.optional(v.number()),
        /** The owner put the set-up guide away (convex/setupGuide.ts).
         * Settings brings it back. */
        guideHiddenAt: v.optional(v.number()),
      }),
    ),
  }).index('by_slug', ['slug']),

  memberships: defineTable({
    userId: v.string(),
    businessId: v.id('businesses'),
    role,
    /**
     * The contractor this subcontractor works under — the only representation
     * of "a contractor has a team". Null/absent for the owner, for
     * contractors, and for subcontractors nobody has placed yet (who see only
     * their own work, which is the safe default).
     *
     * Self-reference into this same table, so an id is enough; there is no
     * separate teams table to drift out of step with the memberships.
     */
    parentMembershipId: v.optional(v.id('memberships')),
    /** What this person may do beyond their own work; see `grants` above and
     * `recomputeGrants` in lib/capabilities.ts. Required since November
     * 2026: the old "Can view all jobs" column (`canViewAllJobs`) it replaced
     * is gone, with the read-only "view as" (`canViewOtherAccounts`,
     * `viewingAsMembershipId`), and every row has had its own since
     * migrations/viewSettingsV1 (#184; docs/deploy-access-v3.md). */
    grants,
    /**
     * The name attribution prints, frozen on the membership rather than read
     * live from the Better Auth user.
     *
     * Read live, someone who leaves and renames their account would rewrite
     * their own name wherever attribution shows one. Absent means "no snapshot
     * yet, read the user", which is still today's behaviour: no reader has
     * been moved onto this column yet. It is captured now because a name can
     * only be frozen while it is still true — the per-person activity view is
     * what will read it. A signed report is already safe by a different route,
     * freezing the technician into `reports.contextSnapshot` at finalise.
     */
    displayName: v.optional(v.string()),
    /**
     * When the owner put away the "{name} joined your team" notice for this
     * person (convex/teamJoins.ts). Kept on the row, not on a phone, so it
     * is gone from every device the owner uses, and never flickers in on one
     * that has not heard.
     */
    joinSeenAt: v.optional(v.number()),
    licenceNumber: v.optional(v.string()),
    /**
     * When `licenceNumber` stops being valid. Absent means unknown, and
     * `licenceStatus` in lib/capabilities.ts reads unknown as valid rather
     * than expired — nobody is locked out of finalising by a field that has
     * never been filled in.
     */
    licenceExpiresOn: v.optional(v.number()),
    phone: v.optional(v.string()),
    /**
     * This member's own signature, saved once and reused on their own reports.
     *
     * Only ever applied by its owner: `reports.attachSignature` checks that the
     * caller is the membership this belongs to. A saved signature applied by
     * anyone else is forgery with extra steps, however convenient.
     */
    savedSignatureStorageId: v.optional(v.id('_storage')),
    /**
     * What this member last reached for in each option library, most recent
     * first — the other half of a picker's "Usually" group, alongside the
     * business's own `usual` flags.
     *
     * Per member and not per business, because the list a rodent technician
     * uses every day is not the one the termite crew uses, and neither of them
     * should have to say so in Settings. Bounded hard: at most five values per
     * key over the nineteen keys, written only when a picker closes on a
     * changed answer, so it never grows and rarely churns.
     */
    reportPrefs: v.optional(
      v.object({ recent: v.record(v.string(), v.array(v.string())) }),
    ),
    colour: v.string(),
    status: membershipStatus,
    createdAt: v.number(),
    // Offboarding. `status: 'removed'` existed from the start but nothing ever
    // wrote it — there was no way to remove anyone — so these record who cut
    // access off and when, which is the part a compliance dispute asks about.
    removedAt: v.optional(v.number()),
    removedByMembershipId: v.optional(v.id('memberships')),
  })
    .index('by_user', ['userId'])
    .index('by_business', ['businessId'])
    .index('by_user_business', ['userId', 'businessId'])
    // "Who is on my team" on every dispatch, roster and switch-target read.
    // Without it that answer is a full scan of the business filtered in
    // memory, which is also how an owner-row leak gets written by accident.
    .index('by_business_parent', ['businessId', 'parentMembershipId']),

  /**
   * My licences: every licence a person holds — pest management, fumigation,
   * a white card, a driver's licence — each named by them, with an optional
   * number and expiry, and up to six files (`memberLicenceFiles`). See
   * `convex/memberLicences.ts` for who may do what: the holder writes, the
   * owner reads, nobody else sees them.
   *
   * SEPARATE from `memberships.licenceNumber`, which prints on reports and
   * decides whether one may be finalised. Nothing here feeds that.
   *
   * Per membership, like the rest of a person's standing in a business: the
   * same person in two businesses keeps two wallets. It replaced the single
   * Phase 8.1 document on the membership, which `migrations/licenceWalletV1`
   * copied in (2026-09-26) before that field was dropped.
   */
  memberLicences: defineTable({
    businessId: v.id('businesses'),
    /** The holder — who may change it, and the only one. */
    membershipId: v.id('memberships'),
    /** As the holder calls it, tidied (`cleanLicenceName`): 1–80 characters. */
    name: v.string(),
    /** Up to 60 characters; absent when there is none. */
    number: v.optional(v.string()),
    /**
     * The last day it is good for, as a calendar date `YYYY-MM-DD`
     * (`checkExpiresOn`) — never a timestamp, so it is the same day wherever
     * it is read. Absent when unknown or it does not expire.
     */
    expiresOn: v.optional(v.string()),
    createdAt: v.number(),
    /** Any change to it, its files included. */
    updatedAt: v.number(),
  })
    // A person's wallet — capped at MAX_LICENCES, so always a short read.
    .index('by_membership', ['membershipId'])
    .index('by_business', ['businessId']),

  /**
   * A licence's files: the card photographed front and back, the regulator's
   * PDF. One row per file, not an array on the licence, so adding one never
   * rewrites the others. Capped at MAX_LICENCE_FILES per licence.
   *
   * Claimed by `claimLicenceFile` (lib/licenceClaims.ts), and never deleted
   * with its row — no `ctx.storage.delete` for a licence, ever
   * (`memberLicences.ts`).
   */
  memberLicenceFiles: defineTable({
    /** Copied from the licence, so a row answers who may read it by itself. */
    businessId: v.id('businesses'),
    membershipId: v.id('memberships'),
    licenceId: v.id('memberLicences'),
    storageId: v.id('_storage'),
    /** Which viewer opens it: the PDF viewer or the image viewer. */
    kind: v.union(v.literal('pdf'), v.literal('image')),
    /** As claimed: application/pdf, image/png or image/jpeg. */
    contentType: v.string(),
    /** Tidied, ending in the extension of what it is. */
    fileName: v.string(),
    /** Bytes, from storage — never from the client. */
    size: v.number(),
    /** Also the identity of this version of the file, for a copy kept on the
     * holder's phone. */
    uploadedAt: v.number(),
  })
    // A licence's files, in the order they were added.
    .index('by_licence', ['licenceId', 'uploadedAt'])
    // "Is this upload already someone's licence?" (`heldAsLicence`) — asked
    // before any feature claims a file and before anything deletes one.
    .index('by_storage', ['storageId']),

  // First-class, deliberately NOT derived from job history: reports must stay
  // findable by address years later, whether or not the original job survives.
  /**
   * An invitation is a single-use capability, not a name on a list.
   *
   * It used to be claimed by matching the signed-in user's email address,
   * automatically, on every visit to "/". Since email verification is off and
   * sign-up was open, whoever registered an invited address first joined the
   * business — so an invitation was really an offer to the whole internet.
   *
   * Now the link itself is the credential: 32 random bytes generated in an
   * action, of which only the SHA-256 hash is stored, so a database read
   * cannot mint a working link. The email is kept as a binding (the invitee
   * must sign up with that address) and as the thing the owner recognises.
   */
  invitations: defineTable({
    businessId: v.id('businesses'),
    email: v.string(),
    role,
    invitedByMembershipId: v.id('memberships'),
    claimedAt: v.optional(v.number()),
    createdAt: v.number(),
    // Optional through EXPAND: rows written before token invites have none,
    // and `inviteState` treats a row with no hash as legacy/unusable rather
    // than as a valid open invitation.
    tokenHash: v.optional(v.string()),
    expiresAt: v.optional(v.number()),
    // Soft revoke. A hard delete left no record of how someone joined, or of
    // an invite an owner deliberately withdrew.
    revokedAt: v.optional(v.number()),
    // Who actually redeemed it, and what membership that produced — so the
    // team roster can answer "how did this person get in?" years later.
    claimedByUserId: v.optional(v.string()),
    claimedMembershipId: v.optional(v.id('memberships')),
  })
    .index('by_email', ['email'])
    .index('by_business', ['businessId'])
    .index('by_token_hash', ['tokenHash']),

  /**
   * A link to START a business, as `invitations` is a link to join one
   * (convex/businessInvites.ts). Issued from the CLI to one email address;
   * with `AUTH_INVITE_ONLY=on` it is the only way an account comes to own a
   * new business.
   *
   * Two steps, because signing up and creating the business are two requests
   * with a two-step set-up possibly between them: opening the link signed in
   * CLAIMS it for that account (`claimedByUserId`), and `businesses.create`
   * later USES the claim (`businessId`). The plain token never has to be
   * carried from one to the other, or kept anywhere a reload could lose it.
   */
  businessInvites: defineTable({
    /** Lower-cased. The only address that may claim it. */
    email: v.string(),
    tokenHash: v.string(),
    createdAt: v.number(),
    expiresAt: v.number(),
    /** Who it is for, as the issuer wrote it — shown in their own list. */
    note: v.optional(v.string()),
    revokedAt: v.optional(v.number()),
    claimedAt: v.optional(v.number()),
    claimedByUserId: v.optional(v.string()),
    /** The business made with it. Set once; the claim is spent. */
    businessId: v.optional(v.id('businesses')),
    usedAt: v.optional(v.number()),
  })
    .index('by_token_hash', ['tokenHash'])
    .index('by_email', ['email'])
    .index('by_claimed_by_user_id', ['claimedByUserId']),

  properties: defineTable({
    businessId: v.id('businesses'),
    clientId: v.id('clients'),
    addressLine: v.string(),
    suburb: v.string(),
    state: v.string(),
    postcode: v.string(),
    lat: v.optional(v.number()),
    lng: v.optional(v.number()),
    // The person on site at a business client's property (Prompt 6.3): the
    // store manager, the caretaker, the tenant who lets the technician in.
    // Their number is what the job card's Call dials for a visit here, over
    // the client's main line — see convex/lib/siteContact.ts. Absent when
    // blank; a person client's are kept but not shown or dialled.
    siteContactName: v.optional(v.string()),
    siteContactPhone: v.optional(v.string()),
    // Written only when a form says how the address was entered (see
    // `addressCheck` above), with when. Absent on every property saved
    // before field verification, and on any saved by an older screen.
    addressCheck: v.optional(addressCheck),
    addressCheckedAt: v.optional(v.number()),
    createdAt: v.number(),
    /** Brought in by a client import (convex/clientImports.ts) — what its
     * Undo may take back, and nothing else. */
    importId: v.optional(v.id('clientImports')),
    /** The import it came from, kept for good: Undo clears `importId` on
     * what it keeps, but a site brought in by a list is still not one
     * "added recently" by hand (src/lib/propertyOptions.ts). */
    importedFrom: v.optional(v.id('clientImports')),
    /** The id the phone gave the save that made this site
     * (convex/lib/clientRequest.ts), so a save sent again finds it instead
     * of making a second: `properties.create`'s or `createForClient`'s, or,
     * for a site made while booking, the job's or series' own (the same id
     * names both, each in its own table), so a booking kept on the phone
     * behind that one finds the site it made (`clientRequests.find`, kind
     * 'site'). Sites made before 18 Nov 2026 while booking have none. */
    clientRequestId: v.optional(v.string()),
    ...binFields,
  })
    .index('by_business', ['businessId'])
    .index('by_client', ['clientId'])
    .index('by_businessId_and_clientRequestId', [
      'businessId',
      'clientRequestId',
    ])
    // Restore and wipe find a Recycle bin group by its entry (convex/bin.ts).
    .index('by_binEntryId', ['binEntryId'])
    // An import asks "is this site already here?" by postcode, then compares
    // the street — exact, and bounded to one postcode's worth of sites.
    .index('by_business_and_postcode', ['businessId', 'postcode'])
    .index('by_import', ['importId'])
    .searchIndex('search', {
      searchField: 'addressLine',
      filterFields: ['businessId', 'suburb'],
    }),

  clients: defineTable({
    businessId: v.id('businesses'),
    kind: clientKind,
    name: v.string(),
    phone: v.optional(v.string()),
    email: v.optional(v.string()),
    // Free-text notes used to live here; they are notes in the library now
    // (kind "client"), migrated by convex/migrations/notesV2.ts.
    // A business-kind client's own head-office/mailing address — independent
    // of any `properties` (service-site) address. Optional and edit-later
    // only: never asked for at client-creation time, since the creation flow
    // already collects one address (the service property's).
    addressLine: v.optional(v.string()),
    suburb: v.optional(v.string()),
    state: v.optional(v.string()),
    postcode: v.optional(v.string()),
    // The CUSTOMER's ABN, a business-kind client's (Prompt 6.1): eleven
    // digits, checksum-valid (convex/lib/abn.ts). Not `businesses.abn`, which
    // is the pest business's own. Kept, not shown, if the client is switched
    // to a person. Its contact person is its primary `clientContacts` row.
    abn: v.optional(v.string()),
    // Soft-delete, mirroring `customReportTemplates.archivedAt`: removes a
    // client from "new job"/"new property" pickers only, with zero effect on
    // any property/job/report that already references it.
    archivedAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
    /** Brought in by a client import — see `properties.importId`. */
    importId: v.optional(v.id('clientImports')),
    /** As `properties.importedFrom`: never cleared. */
    importedFrom: v.optional(v.id('clientImports')),
    /**
     * The business's own number for the client ("#1916"), unique within the
     * business: kept from the old system on import, otherwise the next one
     * from `businesses.nextClientNumber` (convex/lib/clientRecord.ts
     * `assignClientNumber`). Only the owner changes one by hand. Optional:
     * clients made before numbering have none until
     * `migrations/clientNumbersV1`.
     */
    clientNumber: v.optional(v.number()),
    /** Active, a lead not yet booked, or no longer serviced. Absent is
     * active. Not archiving: an inactive client is still in the pickers. */
    status: v.optional(clientStatus),
    /** The business's own labels ("Real estate", "Termite contract"), at
     * most `MAX_TAGS`, each unique whatever its capitals. */
    tags: v.optional(v.array(v.string())),
    /** Merged into that client (convex/clientMerge.ts): its sites, jobs,
     * notes and contact people went there, and this one went to the Recycle
     * bin — which says so, and won't restore it (its sites are elsewhere
     * now). Absent on every client never merged. */
    mergedIntoClientId: v.optional(v.id('clients')),
    /** When someone recorded that this client wants no review texts
     * (convex/reviews.ts `setReviewTexts`): the job sheet then offers none.
     * A reply of STOP is honoured here. */
    reviewTextsOffAt: v.optional(v.number()),
    /** When a review text to them was last opened from one of their jobs
     * (`reviews.recordAsk`), so the next technician sees they were asked. */
    reviewAskedAt: v.optional(v.number()),
    ...binFields,
  })
    .index('by_business', ['businessId'])
    .index('by_import', ['importId'])
    .index('by_business_and_clientNumber', ['businessId', 'clientNumber'])
    .index('by_binEntryId', ['binEntryId']),

  /**
   * A client list brought across from a spreadsheet or another app
   * (convex/clientImports.ts): who brought it, from what, what it made, and
   * whether it has been undone. Every client and site it creates carries its
   * id, which is what makes Undo exact — it takes back only what this import
   * made, and only what has not been worked on since.
   */
  clientImports: defineTable({
    businessId: v.id('businesses'),
    createdByMembershipId: v.id('memberships'),
    fileName: v.string(),
    /** The app the file looked like it came from ("Xero", "Jobber"…), when
     * its headers said so. */
    source: v.optional(v.string()),
    createdAt: v.number(),
    /** Running totals, added to by each batch. */
    clients: v.number(),
    sites: v.number(),
    notes: v.number(),
    skipped: v.number(),
    failed: v.number(),
    /** Undo: when it was asked for, and — once it has run — how many
     * clients and sites it took back and how many it kept because they had
     * been worked on. */
    undoneAt: v.optional(v.number()),
    undoneByMembershipId: v.optional(v.id('memberships')),
    undoState: v.optional(v.union(v.literal('running'), v.literal('done'))),
    /** When an undo last made progress (each step, and a carry-on, sets it):
     * one that hasn't for a while has stopped, and may be carried on. */
    undoStepAt: v.optional(v.number()),
    undoRemoved: v.optional(v.number()),
    undoKept: v.optional(v.number()),
  }).index('by_business', ['businessId']),

  // A business-kind client's named people (office manager, site contact,
  // accounts payable) — a person-kind client has no need for this table,
  // since their own `clients.phone`/`email` already is the one contact point.
  clientContacts: defineTable({
    businessId: v.id('businesses'),
    clientId: v.id('clients'),
    name: v.string(),
    role: v.optional(v.string()),
    phone: v.optional(v.string()),
    email: v.optional(v.string()),
    // Exclusive per clientId, mirroring `reportPhotos.isCover` — cleared on
    // every other contact for the same client whenever one is set primary
    // via `clientContacts.setPrimary`. Undefined/false for every other row.
    isPrimary: v.optional(v.boolean()),
    createdAt: v.number(),
    ...binFields,
  })
    .index('by_client', ['clientId'])
    // Every contact person of the business in one range, for the directory
    // phones match callers against (clients.directory): one read, never one
    // per client.
    .index('by_business', ['businessId'])
    .index('by_binEntryId', ['binEntryId']),

  /**
   * "May be the same customer": a client a booking made although the
   * server's check found someone already in the book who may be them
   * (convex/lib/findSame.ts). Written in the transaction that made the
   * client, one row per such client (at most three), only when the evidence
   * says who someone is (`hintsOf`), whatever the match's tier and whether
   * or not anything was refused: that client's own mobile, email or
   * landline, under their name or another; or their name, exact or similar,
   * with their address, so a book the check can't see whole (past 8,000
   * clients, or narrowed), where that is only Likely, is noted too. Never
   * for an address under another name (a sold house, an agency's site), a
   * number others share, or a name alone.
   *
   * For the office to merge or set aside (convex/clientMatchHints.ts), so a
   * duplicate a technician couldn't stop, or couldn't merge, isn't seen only
   * by them. Ids and evidence only, never a number, email or address; read
   * on the live client sheet by the owner and contractors, scope-filtered,
   * and never sent to phones.
   * Deleted with either client when it is wiped from the Recycle bin or
   * taken back by an import's Undo; a merge answers the pair's row and
   * hands the merged-away client's others to the client it was merged into.
   * New table, so nothing to migrate.
   */
  clientMatchHints: defineTable({
    businessId: v.id('businesses'),
    /** The client the booking made (or, once merged, the one it was
     * merged into). */
    clientId: v.id('clients'),
    /** The client already in the book it may be. */
    otherClientId: v.id('clients'),
    evidence: v.array(matchEvidence),
    madeAt: v.number(),
    /** Who booked it, as themselves. */
    madeBy: v.id('memberships'),
    /** Absent while nobody has answered: Not the same, or merged. */
    answer: v.optional(v.union(v.literal('different'), v.literal('merged'))),
    answeredAt: v.optional(v.number()),
    answeredBy: v.optional(v.id('memberships')),
  })
    .index('by_clientId', ['clientId'])
    .index('by_otherClientId', ['otherClientId'])
    // The open ones of a business (`answer` absent): the possible-duplicate
    // list the owner's C9 may want.
    .index('by_businessId_and_answer', ['businessId', 'answer']),

  jobs: defineTable({
    businessId: v.id('businesses'),
    propertyId: v.id('properties'),
    assignedMembershipId: v.id('memberships'),
    // One service or several, joined: "General Pest Control, Rodents"
    // (lib/jobTypes.ts says why it is one string).
    jobType: v.string(),
    price: v.number(), // cents
    scheduledAt: v.number(),
    durationMinutes: v.number(),
    status: jobStatus,
    recurrenceId: v.optional(v.id('recurrences')),
    /**
     * For a visit of a Recurring Job: the instant the engine PROJECTED it
     * onto, which stops being `scheduledAt` the moment anybody moves it.
     *
     * The engine has to answer "does this occurrence already exist?" on every
     * cron run, and it used to ask by matching `scheduledAt` exactly. Move a
     * projected visit two hours later — an ordinary edit, and the job detail
     * sheet offers it — and the original instant is free again, so the next
     * run books a second visit there. The property is double-booked and the
     * series grows a phantom visit per reschedule. Matching on this instead
     * means a moved visit still occupies its occurrence.
     *
     * Optional: visits projected before this field existed have none, and
     * `?? scheduledAt` reads them exactly as the old code did.
     */
    occurrenceAt: v.optional(v.number()),
    /**
     * When work actually began, stamped the moment a job moved to the retired
     * `inProgress` status. A report started from the job seeds its "Start
     * Time:" from this as a fact; without it the report offers `scheduledAt`
     * as a suggestion to confirm. Nothing writes it since `inProgress` was
     * retired (2026-09-22) — the jobs that reached it keep theirs.
     */
    startedAt: v.optional(v.number()),
    completedAt: v.optional(v.number()),
    /**
     * When somebody billed this job. Kept while it is Paid, so that removing
     * the payment takes it back to Invoiced and not to To bill; cleared when
     * it is moved out of Invoiced by hand. A job invoiced before this field
     * existed has none until a payment is recorded against it. A part payment
     * alone makes a job Invoiced without setting this: nobody billed it, so
     * removing that payment puts it back (`statusFromMoney`).
     */
    invoicedAt: v.optional(v.number()),
    createdAt: v.number(),
    // A short, human-sayable number ("Job #142") — the Convex `_id` is
    // opaque and useless over the phone or on a paper docket. Assigned once
    // at creation from `businesses.nextJobNumber`; optional because jobs
    // created before this field existed have none, and backfilling history
    // with fabricated numbers would misrepresent when a job was actually
    // booked relative to others.
    jobNumber: v.optional(v.number()),
    /**
     * The client's own reference for this visit — a facilities company's work
     * order or PO number — which their accounts team needs on the invoice
     * before they will pay it. Free text, trimmed, absent when there is none
     * (`lib/workOrder.ts`). Locked with the other details once a job is
     * invoiced, since the invoice already carries it.
     */
    workOrder: v.optional(v.string()),
    /** The id the phone gave the booking (convex/lib/clientRequest.ts): a
     * booking sent again because its answer was lost finds this job by it
     * instead of making a second. Never on a projected visit. */
    clientRequestId: v.optional(v.string()),
    ...binFields,
  })
    .index('by_business_date', ['businessId', 'scheduledAt'])
    .index('by_businessId_and_clientRequestId', [
      'businessId',
      'clientRequestId',
    ])
    .index('by_assignee_date', ['assignedMembershipId', 'scheduledAt'])
    .index('by_property', ['propertyId'])
    .index('by_business_status', ['businessId', 'status'])
    // The Job tab lists jobs newest-BOOKED first, which neither date index can
    // answer: both order by `scheduledAt`. Convex appends `_creationTime` to
    // every index, so a businessId/assignee-only index read descending is
    // exactly "most recently created first". One per scope, because a
    // subcontractor's list is read the same way as the owner's.
    .index('by_business', ['businessId'])
    .index('by_assignee', ['assignedMembershipId'])
    // The Job tab's list by status, per assignee — the counterpart of
    // `by_business_status` for a subcontractor or a team. Newest-created first
    // within a status, like every index here (`_creationTime` is appended),
    // so the Job tab can ask for booked work without reading the projections
    // (`jobsNewestFirst` in lib/jobScope.ts).
    .index('by_assignee_status', ['assignedMembershipId', 'status'])
    // Projected visits in a date range, and nothing else: the overdue badge
    // on every page, today's carry-forward and the Recurring Job view ask
    // for `recurring` jobs between two dates. The date indexes above would
    // read every booked job in that range too, only to drop it; the status
    // indexes order by creation, not by date (lib/jobScope.ts
    // `projectionsInScope`).
    .index('by_businessId_and_status_and_scheduledAt', [
      'businessId',
      'status',
      'scheduledAt',
    ])
    .index('by_assignedMembershipId_and_status_and_scheduledAt', [
      'assignedMembershipId',
      'status',
      'scheduledAt',
    ])
    // Materialising recurrences must be idempotent, which means asking "does
    // this occurrence already exist" on every cron run.
    .index('by_recurrence', ['recurrenceId'])
    .index('by_binEntryId', ['binEntryId']),

  /**
   * Money taken for a job, one row a payment: what a job's Paid status and
   * every money figure are worked out from (lib/jobStatus.ts `moneyOf`), so
   * part payments, deposits and taking one back all come from the same rows.
   *
   * The client is reached through the job, not copied here, so a merged
   * client or a job corrected to another property has nothing to go stale.
   * Taking a payment back keeps the row (`removedAt`): the job's history says
   * it was taken, and who took it back.
   */
  payments: defineTable({
    businessId: v.id('businesses'),
    jobId: v.id('jobs'),
    method: paymentMethod,
    amount: v.number(), // cents; 0 for `noCharge`
    receivedAt: v.number(),
    // The account it was recorded in: whose cash it is, when it is cash.
    recordedBy: v.id('memberships'),
    recordedAt: v.number(),
    reference: v.optional(v.string()),
    // Taken before the work was done, so it does not make the job Invoiced.
    deposit: v.optional(v.boolean()),
    // Put on a day rather than at a moment ("Paid on"), for money that came
    // in apart from the visit: its time is the middle of that day and means
    // nothing, so nothing shows it.
    dayOnly: v.optional(v.boolean()),
    /**
     * Money someone is holding for someone else, marked by whoever knows.
     *
     * Absent is the usual case. A subcontractor is self-employed: they find
     * most of their own work, keep what it earns, and settle their commission
     * with the business however they like. It matters when a job crosses over,
     * the owner's work given to a subcontractor or the other way round, and
     * nothing records who found a job, so the app cannot tell. Someone marks
     * it instead, in either direction, with a note for whatever they agreed.
     */
    handOver: v.optional(
      v.object({
        from: v.id('memberships'),
        to: v.id('memberships'),
        note: v.optional(v.string()),
        markedBy: v.id('memberships'),
        markedAt: v.number(),
        doneAt: v.optional(v.number()),
        doneBy: v.optional(v.id('memberships')),
      }),
    ),
    removedAt: v.optional(v.number()),
    removedBy: v.optional(v.id('memberships')),
    // So a save the phone sends twice is one payment (lib/clientRequest.ts).
    clientRequestId: v.optional(v.string()),
  })
    .index('by_jobId', ['jobId'])
    .index('by_businessId_and_receivedAt', ['businessId', 'receivedAt'])
    // The jobs given away, which nothing else can find without reading them all.
    .index('by_businessId_and_method', ['businessId', 'method']),

  /**
   * The people "also going" on a job, beside its lead (`jobs.assignedMembershipId`):
   * a job two people work together — the owner and a subcontractor at a school.
   * One row per extra person (lib/jobPeople.ts).
   *
   * A row rather than a list on the job, because a list cannot be indexed: a
   * subcontractor's schedule is read by an index on who the work is for, and a
   * person held only in a list on the job would never find it. `scheduledAt`
   * is the job's, copied, so their schedule reads a day or a month of these the
   * way it reads their own jobs; `syncAlsoGoingDate` keeps it in step.
   */
  jobPeople: defineTable({
    businessId: v.id('businesses'),
    jobId: v.id('jobs'),
    membershipId: v.id('memberships'),
    scheduledAt: v.number(),
    addedBy: v.id('memberships'),
    addedAt: v.number(),
  })
    .index('by_job', ['jobId'])
    // Newest added first, for the Job tab, which lists newest booked first.
    .index('by_member', ['membershipId'])
    .index('by_member_date', ['membershipId', 'scheduledAt'])
    .index('by_business_date', ['businessId', 'scheduledAt']),

  /**
   * Someone away (six changes plan, R6): whole days, first to last, as the
   * business's own calendar has them (`YYYY-MM-DD` in its timezone, never
   * UTC). Set by the person themselves, or by the owner for them (D8), with
   * no approval. Ending early moves `lastDay`; cancelling keeps the row,
   * marked, so who set what stays on record. Jobs never move on their own.
   */
  leave: defineTable({
    businessId: v.id('businesses'),
    membershipId: v.id('memberships'),
    firstDay: v.string(),
    lastDay: v.string(),
    /** Seen by the person and the owner only (D11): sick leave is health
     * information. Everyone else reads "On leave". */
    kind: v.union(v.literal('holiday'), v.literal('sick'), v.literal('other')),
    note: v.optional(v.string()),
    setByMembershipId: v.id('memberships'),
    createdAt: v.number(),
    cancelledAt: v.optional(v.number()),
  })
    .index('by_business_lastDay', ['businessId', 'lastDay'])
    .index('by_member_lastDay', ['membershipId', 'lastDay']),

  /**
   * Who has put away the "Kevin will be on leave" notice for a leave, so it
   * is gone from every device they use (as `memberships.joinSeenAt` is for
   * a join). Whoever sets a leave has seen it.
   */
  leaveSeen: defineTable({
    leaveId: v.id('leave'),
    membershipId: v.id('memberships'),
    seenAt: v.number(),
  }).index('by_member_leave', ['membershipId', 'leaveId']),

  /**
   * Everyone a report names as having done the work, other than its author:
   * the technician its form names, and the people beside them
   * (`<key>__also`, src/lib/reportTemplates/technicians.ts). One row per
   * person, kept in step with the answers on every write that changes them
   * (lib/reportPeople.ts), so a person's Reports list and what they may open
   * find a report that names them by an index on them — a list in the
   * answers cannot be indexed. The author's own index already lists theirs.
   */
  reportPeople: defineTable({
    businessId: v.id('businesses'),
    reportId: v.id('reports'),
    membershipId: v.id('memberships'),
  })
    .index('by_report', ['reportId'])
    .index('by_report_member', ['reportId', 'membershipId'])
    .index('by_business_member', ['businessId', 'membershipId']),

  /**
   * A job's history: every change made to it, by whom, from what to what —
   * the Activity at the foot of its sheet (`jobActivity.list`).
   *
   * Written for everyone, unlike `auditLog`'s job rows, which are written
   * only when someone works in another person's account
   * (`recordOnBehalf`). With more than one person able to change a job,
   * "who moved this, and from when" is a question for every job, not only
   * for a switch.
   *
   * Its own table rather than more `auditLog` rows, because it holds what
   * the audit log must not: the values. The audit log outlives a wipe and so
   * carries ids and numbers only (bin.ts); a job's history holds its old
   * work order and the services it was for, so it goes with the job when
   * the job is wiped from the Recycle bin, as its photos and payments do.
   *
   * Begun in November 2026 with nothing copied into it: a job booked earlier
   * starts with whatever was done to it since, and its sheet says when the
   * business's history begins (`recordedSince`).
   */
  jobActivity: defineTable({
    businessId: v.id('businesses'),
    jobId: v.id('jobs'),
    action: jobActivityAction,
    /** The person who did it — the real one, never the account they were
     * working in (`writeAttribution`, as `auditLog`). */
    actorMembershipId: v.id('memberships'),
    /** The account it was done in, when that was someone else's. */
    onBehalfOfMembershipId: v.optional(v.id('memberships')),
    /** What the write changed, in the order the sheet says it. */
    changes: v.array(jobChange),
    /** payment.*: which payment. Read for its amount and method, which the
     * row keeps after a payment is taken back. */
    paymentId: v.optional(v.id('payments')),
    /** recurrence.convert: how often it was set to repeat. */
    interval: v.optional(v.object({ count: v.number(), unit: intervalUnit })),
    /** bin.delete: what it went in with — itself, or its Recurring Job,
     * site or client. */
    binRoot: v.optional(
      v.union(
        v.literal('job'),
        v.literal('recurrence'),
        v.literal('property'),
        v.literal('client'),
        v.literal('contact'),
      ),
    ),
    /** job.unmatch: the client the outbox's move had put it on, and the
     * client made for it. Ids only, read into names as they are now
     * (`jobActivity.list`). Not the audit row's `clientId`/`newClientId`,
     * so the two records are never read for each other. */
    unmatched: v.optional(
      v.object({
        fromClientId: v.id('clients'),
        toClientId: v.id('clients'),
      }),
    ),
    /** review.ask: who the text was to, as the sheet named them then ("Jan
     * Morris"): a site's contact has no record of their own to read. */
    reviewTo: v.optional(v.string()),
    at: v.number(),
  })
    // A job's history, newest first.
    .index('by_jobId_and_at', ['jobId', 'at'])
    // When the business's history begins, and its owner's Settings → Activity
    // (`jobActivity.feed`), newest first.
    .index('by_businessId_and_at', ['businessId', 'at'])
    // Settings → Activity narrowed to one person: what they changed, newest
    // first, read a whole page at a time rather than stepped through.
    .index('by_businessId_and_actorMembershipId_and_at', [
      'businessId',
      'actorMembershipId',
      'at',
    ]),

  /**
   * What each line of a job's Activity is about: a row for each of its
   * topics (`jobActivityTopic`), so Settings → Activity's "What changed"
   * reads one topic's lines from an index rather than reading every line
   * and dropping the rest. A line that moved a job and changed its price is
   * a row under each. Written with the line (lib/jobActivity.ts
   * `recordJobActivity`), wiped with it (`dropJobActivity`), and copied from
   * the line's own `at` and `actorMembershipId`, which never change.
   */
  jobActivityTopics: defineTable({
    businessId: v.id('businesses'),
    activityId: v.id('jobActivity'),
    topic: jobActivityTopic,
    actorMembershipId: v.id('memberships'),
    at: v.number(),
  })
    // A line's own rows: to wipe them with it, and for the backfill
    // (migrations/activityTopicsV1.ts) to see a line already done.
    .index('by_activityId', ['activityId'])
    // Settings → Activity narrowed to one topic, newest or oldest first.
    .index('by_businessId_and_topic_and_at', ['businessId', 'topic', 'at'])
    // The same, narrowed to one person's changes too.
    .index('by_businessId_and_actorMembershipId_and_topic_and_at', [
      'businessId',
      'actorMembershipId',
      'topic',
      'at',
    ]),

  // A Recurring Job: the standing arrangement, of which each `jobs` row
  // carrying this row's id is one visit.
  recurrences: defineTable({
    businessId: v.id('businesses'),
    propertyId: v.id('properties'),
    assignedMembershipId: v.id('memberships'),
    /**
     * How often it repeats, as a whole number of `intervalUnit`s — "every 2
     * weeks", "every 15 years". Optional only for the expand phase of
     * convex/migrations/recurringIntervalV1.ts; every row written since
     * carries both, and `intervalOf` (convex/lib/recurrence.ts) is what reads
     * them so no caller has to know about the gap.
     */
    intervalCount: v.optional(v.number()),
    intervalUnit: v.optional(intervalUnit),
    /** Retired. See `frequency` above and the migration's header. */
    frequency: v.optional(frequency),
    jobType: v.string(),
    price: v.number(),
    anchorDate: v.number(),
    active: v.boolean(),
    /**
     * The work order every visit of the series is booked under — commercial
     * contracts are mostly a quarterly or monthly service against one standing
     * PO. Copied onto each visit as it is projected, like `jobType` and
     * `price`; a visit's own copy is then edited on its own.
     */
    workOrder: v.optional(v.string()),
    /**
     * A note typed when the series was booked, waiting for its first visit
     * because none could be booked with it: a series that starts in the past
     * and whose next date is beyond the horizon (a yearly inspection entered
     * after the last one). `materialiseOne` puts it on the first visit it
     * books and clears it. Otherwise a booking's note goes straight onto the
     * first visit, and a series holds none (`recurrences.create`).
     */
    firstVisitNotes: v.optional(v.string()),
    /** Who typed `firstVisitNotes`: the note it becomes is theirs. */
    firstVisitNotesBy: v.optional(v.id('memberships')),
    /** As `jobs.clientRequestId`, for a series booked from the phone. Its
     * visits never carry it. */
    clientRequestId: v.optional(v.string()),
    ...binFields,
  })
    .index('by_business', ['businessId'])
    .index('by_businessId_and_clientRequestId', [
      'businessId',
      'clientRequestId',
    ])
    // The Recurring Job view counts active series, not projected visits, so
    // it asks this question on every load for every business.
    .index('by_business_active', ['businessId', 'active'])
    // Undoing a client import asks, of each site it brought in, whether a
    // series is booked there (convex/clientImports.ts).
    .index('by_property', ['propertyId'])
    .index('by_binEntryId', ['binEntryId']),

  /**
   * A business's own list of job types — the services New Job offers
   * (Settings → Job types). One row per service. A business with no rows is
   * offered the built-in nine (`DEFAULT_JOB_TYPES` in lib/jobTypes.ts); the
   * first change it makes writes those nine here, so its list is then wholly
   * its own.
   *
   * A job still stores its services as one label (`jobs.jobType`); this is
   * what the label is read against: the spelling that is the business's own,
   * which form a service produces, and what a renamed one used to be called.
   */
  jobTypes: defineTable({
    businessId: v.id('businesses'),
    name: v.string(),
    /** `jobTypeKey(name)`: how two names are found to be the same service. */
    key: v.string(),
    /**
     * The form a job of this type suggests, and the report policy asks for:
     * a standard form, one of the business's own templates ('custom', with
     * `customTemplateId`), or none.
     */
    report: v.union(
      v.literal('serviceReport'),
      v.literal('timberPestInspection'),
      v.literal('termiteManagementCert'),
      v.literal('custom'),
      v.literal('none'),
    ),
    /**
     * The business's own template, when `report` is 'custom'; never set
     * otherwise. Archived, it suggests nothing until it is back; deleted
     * (`customTemplates.remove`), the service goes back to `formToRestore`.
     */
    customTemplateId: v.optional(v.id('customReportTemplates')),
    /**
     * The standard form (or No report) this service made before one of the
     * business's own templates was made its default from Templates
     * (`setTemplateServices`). Taking that default away, or deleting the
     * template, puts this back. Cleared whenever the form is set by hand.
     */
    replacedForm: v.optional(
      v.union(
        v.literal('serviceReport'),
        v.literal('timberPestInspection'),
        v.literal('termiteManagementCert'),
        v.literal('none'),
      ),
    ),
    /**
     * Names it had before a rename or a merge, newest last, at most
     * MAX_FORMER_NAMES. A label still carrying one — a phone on last week's
     * build, a job the rename has not reached yet — is read, and saved, as
     * this one.
     */
    formerNames: v.array(v.string()),
    /**
     * The rows a new report for it starts with in its treatment table, as a
     * suggestion (`lib/usualTreatment.ts`). By the lists the columns choose
     * from, not by form, so a republished form keeps it.
     */
    usualTreatment: v.optional(
      v.object({
        rows: v.array(usualTreatmentRow),
        updatedAt: v.number(),
        updatedByMembershipId: v.id('memberships'),
      }),
    ),
    /** Deleted: no longer offered, and back with "Offer again". */
    archivedAt: v.optional(v.number()),
    createdAt: v.number(),
  }).index('by_business_key', ['businessId', 'key']),

  /**
   * A rewrite of job labels still under way (`jobTypes.rewriteLabels`): one
   * row per rename, merge or swap, deleted when its last batch lands. While
   * one is, a service's old name cannot be handed to another service — the
   * jobs not yet reached still carry it, and would go to the wrong one.
   */
  jobTypeRewrites: defineTable({
    businessId: v.id('businesses'),
    startedAt: v.number(),
  }).index('by_business', ['businessId']),

  reports: defineTable({
    businessId: v.id('businesses'),
    jobId: v.optional(v.id('jobs')),
    propertyId: v.id('properties'),
    authorMembershipId: v.id('memberships'),
    template: reportTemplate,
    legalBasis: v.string(),
    status: reportStatus,
    // Template-shaped; validated by Zod at the edge before it reaches here.
    // The client owns this and replaces it wholesale on every save, so nothing
    // server-managed may live inside it.
    data: v.any(),
    photoIds: v.array(v.id('_storage')),
    /**
     * A short, human-sayable number for the finished document, allocated from
     * the business's own sequence when it is locked. Optional because a draft
     * has none, and because reports finalised before this existed were never
     * given one — a fabricated number would misrepresent the order documents
     * were actually issued in.
     */
    reportNumber: v.optional(v.number()),
    /**
     * Which issue of this report number this document is.
     *
     * A finalised report is never edited — that is the whole point of
     * finalising — so a correction is a NEW report that supersedes the old
     * one and carries the same `reportNumber` at a higher version. The client
     * keeps whatever they were sent; the footer says which issue it is, and
     * the superseded document says on its face that it was replaced.
     *
     * Absent means 1, which is what every report issued before amendments
     * existed was.
     */
    version: v.optional(v.number()),
    /** The report this one corrects. Set on the amendment. */
    supersedesReportId: v.optional(v.id('reports')),
    /** The amendment that replaced this one. Set on the original. */
    supersededByReportId: v.optional(v.id('reports')),
    /**
     * Why it was reissued, in the owner's words. Printed on the amendment,
     * because a client holding two documents with the same number is owed an
     * explanation of the difference.
     */
    amendmentReason: v.optional(v.string()),
    /**
     * Which answers the app worked out rather than read off a record — the
     * forecast, the booked start time — and when the technician confirmed
     * each. Its own column, never inside `data`: the client replaces that
     * blob wholesale every couple of seconds, so provenance stored there
     * would be destroyed by the next keystroke.
     *
     * An answer listed here and not yet confirmed blocks finalise. That is
     * the whole point: a guess must never print under a signature unseen.
     */
    prefill: v.optional(
      v.record(
        v.string(),
        v.object({
          source: v.union(
            v.literal('forecast'),
            v.literal('scheduled'),
            v.literal('lastVisit'),
            v.literal('history'),
            v.literal('usual'),
          ),
          confirmedAt: v.optional(v.number()),
        }),
      ),
    ),
    // Kept out of `data` deliberately: it lived there once and every finalise
    // silently discarded the photos by overwriting the blob.
    photoSlots: v.optional(v.record(v.string(), v.id('_storage'))),
    // Out of `data` for exactly the reason above, and more urgently: autosave
    // rewrites that blob every couple of seconds, so a signature stored inside
    // it would be destroyed by the next keystroke elsewhere on the form.
    /**
     * What was signed, by whom, and against which words.
     *
     * A signature is evidence, so it carries its own provenance: the image in
     * storage, when it was drawn, the statement printed above it and the
     * revision of the form that statement belongs to. Under the Electronic
     * Transactions Act what makes a signature stand up is the link between the
     * person, the act and the document — a bare storage id records none of it.
     *
     * Rows written before this held a plain storage id. They were converted
     * by `migrations/signatureRecords` (prod and dev both reported zero bare
     * ids), and the bare-id arm of this validator was then dropped — the
     * contract step of that migration.
     */
    signatureSlots: v.optional(
      v.record(
        v.string(),
        v.object({
          storageId: v.id('_storage'),
          signedAt: v.number(),
          /** Drawn here, or the technician's own saved signature reused. */
          method: v.union(v.literal('drawn'), v.literal('saved')),
          /** The name typed by whoever signed, where the form asks for one. */
          signedBy: v.optional(v.string()),
          /** The words agreed to, frozen: terms can be edited afterwards. */
          statement: v.optional(v.string()),
          templateVersion: v.optional(v.number()),
          /** Whose device captured it — not necessarily who signed. */
          capturedByMembershipId: v.optional(v.id('memberships')),
          /**
           * The strokes it was drawn from, as a small JSON file: where the
           * pen went and when. Evidence of how it was made, kept out of
           * everything that reads a report (`withoutImages`). Only on a
           * drawing made since they were kept, never on a saved signature.
           */
          strokesStorageId: v.optional(v.id('_storage')),
          /**
           * When the server had it, where that was after `signedAt`: drawn
           * with no signal and kept on the phone until there was some
           * (`lib/signatures.ts`, `signedAtOf`).
           */
          receivedAt: v.optional(v.number()),
        }),
      ),
    ),
    finalisedAt: v.optional(v.number()),
    /**
     * Who pressed Finalise, which is not always whose report it is.
     *
     * `authorMembershipId` and `contextSnapshot.technician` are the account
     * the report belongs to — the licensed name the certificate prints. This
     * records the human. On an unswitched finalise they are the same person
     * and this is still written, so "absent" means only "finalised before
     * this field existed", never "nobody knows".
     *
     * Regulated templates additionally refuse to finalise while switched at
     * all (`canFinaliseReport`), so on those this equals the holder by
     * construction — the field is what lets that be audited rather than
     * assumed.
     */
    finalisedByMembershipId: v.optional(v.id('memberships')),
    /**
     * The current rendered file, denormalised from the newest of this
     * report's own `reportPdfs` rows — never an email's lighter copy — so a
     * download is one read. The rows are the record; this is the pointer.
     */
    pdfStorageId: v.optional(v.id('_storage')),
    /**
     * Where a render is up to. `generating` is a claim, taken before the work
     * starts, so two tabs opening the PDF tab at once do not both render and
     * leave one blob orphaned in storage forever.
     */
    pdfStatus: v.optional(
      v.union(
        v.literal('pending'),
        v.literal('generating'),
        v.literal('ready'),
        v.literal('failed'),
      ),
    ),
    /** Which renderer drew the current file — see `RENDER_VERSION`. */
    pdfRenderVersion: v.optional(v.number()),
    pdfGeneratedAt: v.optional(v.number()),
    /**
     * A watermarked render of this draft, for looking at before locking.
     *
     * At most one per report: each preview deletes the last one, and finalise
     * deletes it altogether. A preview is a throwaway of a document that does
     * not exist yet, and keeping every one a technician asked for would fill
     * storage with files nobody can tell apart.
     */
    previewStorageId: v.optional(v.id('_storage')),
    // Set the moment an email actually sends (convex/email.ts). Independent
    // of `status` — a finalised report can be emailed zero, one, or many
    // times, so "sent" is its own axis, not a third status value.
    emailedAt: v.optional(v.number()),
    createdAt: v.number(),
    // Only set when `template === 'custom'`.
    customTemplateId: v.optional(v.id('customReportTemplates')),
    /**
     * SUPERSEDED by `templateSnapshotId`: nothing writes or reads it, and
     * `migrations/reportsContract:clearCustomSnapshots` empties it. Still
     * declared on purpose. Dropping the line would refuse the push to any
     * deployment still holding an old row — the shared e2e deployment among
     * them — and the migration that empties them would have to go with it,
     * all to delete one optional field that is always absent.
     */
    customTemplateSnapshot: v.optional(v.any()),
    /**
     * The frozen template a finalised report renders from — every kind, not
     * just custom. Built-ins were exempt while the 4 `.ts` files never
     * changed; the verbatim rewrite ends that, so a signed document has to
     * carry its own wording or it silently re-reads the new one.
     *
     * By reference, not inline, and NOT because of the 1 MB document limit —
     * the worst snapshot is ~12 KB. Inlining a ~10 KB service report onto
     * each of its finalised rows would grow this table roughly fivefold and
     * make every later patch rewrite the whole snapshot. Deduplicated by
     * content hash, hundreds of reports share a handful of rows.
     *
     * Optional forever: Convex cannot say "required only when finalised"
     * without splitting this table into a status-discriminated union.
     */
    templateSnapshotId: v.optional(v.id('reportTemplateSnapshots')),
    /**
     * Which revision of the template this report was created against.
     * Backfilled to 1 on every row that predated it, then made required once
     * prod and dev both reported none missing, so "was this written before or
     * after the rewrite?" is answerable without guessing from dates.
     */
    templateVersion: v.number(),
    /**
     * The client, site, business and technician facts this report printed,
     * frozen at finalise.
     *
     * A verbatim template prints the client's name, the site address and the
     * inspector's licence straight from the records rather than from typed
     * answers. Read live, renaming a client next year would rewrite the name on
     * a certificate signed this year — the same retroactive edit the template
     * snapshot exists to prevent, arriving by a different door. Absent on
     * reports finalised before this existed; those keep reading live, which is
     * what they have always done.
     */
    contextSnapshot: v.optional(reportContextSnapshot),
    /**
     * Soft-deleted: hidden from every list and unopenable, in Recently
     * Deleted until it is restored or the nightly purge takes it. Brought
     * forward from the planned Recently Deleted feature so "start again" on a
     * superseded draft can retire the old one without deleting the evidence
     * photos attached to it. A finalised report can be here too, put there by
     * the owner (`reports.softDelete`, since 30 Sept 2026).
     */
    deletedAt: v.optional(v.number()),
    /** The Recycle bin delete that took this draft with it — a client,
     * property or job it belongs to (`binFields`). Absent when it was
     * deleted on its own, so restoring that client leaves it where it is. */
    binEntryId: v.optional(v.id('binEntries')),
    /**
     * The finalised report whose delete took this one with it: the other
     * versions of its number, and a correction of it still being drafted
     * (`reports.softDelete`). One report number is one document to the client
     * who holds it, so its versions go into Recently Deleted together, come
     * back together and are deleted for good together. Absent on the report
     * that was deleted, and on everything deleted on its own.
     */
    deletedWith: v.optional(v.id('reports')),
    /**
     * Last touched — an answer typed, a photo added, a lock closed.
     *
     * The library orders by this, because a technician looking for "the one I
     * was filling in" means the one they last touched, not the one they
     * started first. Optional only because rows written before it exist;
     * `migrations/reportsLibrary.ts` backfills them to `finalisedAt ??
     * createdAt` so nothing sorts below everything forever.
     */
    updatedAt: v.optional(v.number()),
    /**
     * What the search box matches: the client, the suburb, the form's name and
     * the report number, in one string.
     *
     * Denormalised because none of those live on this row — they are resolved
     * at read time from the property, the client and the template — and a
     * search index can only see fields it holds. Written at create, refreshed
     * whenever the report is attached to a job or locked. A client renamed
     * mid-draft therefore stays findable under the name it had until the
     * report is finalised, which is the trade for not rewriting every draft
     * of a client whenever their name changes.
     */
    searchText: v.optional(v.string()),
  })
    .index('by_business', ['businessId'])
    // "find the 2024 report for this address" — the reason properties are a
    // table rather than something derived from jobs.
    .index('by_property', ['propertyId'])
    .index('by_job', ['jobId'])
    // "can this custom template be hard-deleted?" — see customTemplates.remove.
    .index('by_custom_template', ['customTemplateId'])
    // "which of this business's drafts might hold an answer being renamed?" —
    // the option-library rename walks only these, never a finalised report.
    .index('by_business_status_template', ['businessId', 'status', 'template'])
    // The library's own order, paginated.
    .index('by_business_updated', ['businessId', 'updatedAt'])
    // The library sorted by when each was started (Newest, Oldest), and
    // the "Started" filter's range.
    .index('by_businessId_and_createdAt', ['businessId', 'createdAt'])
    // One person's reports, read straight off the index rather than paged
    // out of everyone's: My jobs, a subcontractor, the Technician filter, and
    // the counts over the title, which were the newest 200 of the business
    // with everyone else's dropped.
    .index('by_businessId_and_authorMembershipId_and_updatedAt', [
      'businessId',
      'authorMembershipId',
      'updatedAt',
    ])
    .index('by_businessId_and_authorMembershipId_and_createdAt', [
      'businessId',
      'authorMembershipId',
      'createdAt',
    ])
    // The nightly purge's range scan; undefined sorts below every number.
    .index('by_deletedAt', ['deletedAt'])
    .index('by_binEntryId', ['binEntryId'])
    .index('by_deletedWith', ['deletedWith'])
    // "is a correction of this one under way?" — asked of every finalised
    // row a list draws, and by a delete that takes the correction with it.
    .index('by_supersedesReportId', ['supersedesReportId'])
    .searchIndex('search', {
      searchField: 'searchText',
      // The author too: a search in My jobs looks among the person's own,
      // so everyone else's matches can't crowd theirs out of the forty.
      filterFields: ['businessId', 'authorMembershipId'],
    }),

  /**
   * The team's shared field knowledge. The note BODY lives in the
   * prosemirror-sync component keyed by this row's `_id` (collaborative,
   * step-merged — never a blob replaced wholesale, which `reports.data`'s
   * history shows this codebase losing data to twice). This row holds what a
   * note is about and the metadata the list/search need, derived from the
   * body on every snapshot.
   *
   * What a note is "about" is read from its links, never a stored kind:
   * a `jobId` makes it a visit note (and carries the job's property + client
   * so a client's sheet finds every note about them in one index); a
   * `propertyId` alone is standing site knowledge (gate code, dog, key);
   * `clientId` alone is about the client; none is a team memo.
   *
   * `visibility` is separate from what a note is about. Absent, a note is
   * shared as above — every note written before it existed. `'private'` is a
   * personal note (Phase 5.3, the owner's amendment to knowledge-first): read
   * and written by its author, read — never written — by the business owner,
   * and by nobody else, whatever their job scope or @mentions. A personal note
   * is never linked to a job, site or client; it is shared first.
   */
  notes: defineTable({
    businessId: v.id('businesses'),
    authorMembershipId: v.id('memberships'),
    lastEditedByMembershipId: v.id('memberships'),
    jobId: v.optional(v.id('jobs')),
    propertyId: v.optional(v.id('properties')),
    clientId: v.optional(v.id('clients')),
    // Derived from the body in notesSync.onSnapshot — never client-written.
    title: v.string(),
    preview: v.string(),
    plainText: v.string(),
    checklistTotal: v.optional(v.number()),
    checklistDone: v.optional(v.number()),
    pinnedAt: v.optional(v.number()),
    // Soft delete → "Recently Deleted", purged by cron after 30 days.
    deletedAt: v.optional(v.number()),
    /** As `reports.binEntryId`: set when the note went into the Recycle bin
     * with the client, property or job it is about. */
    binEntryId: v.optional(v.id('binEntries')),
    createdAt: v.number(),
    updatedAt: v.number(),
    visibility: v.optional(v.literal('private')),
  })
    .index('by_business_updated', ['businessId', 'updatedAt'])
    // "My notes": one person's personal notes, newest edited first.
    .index('by_authorMembershipId_and_visibility_and_updatedAt', [
      'authorMembershipId',
      'visibility',
      'updatedAt',
    ])
    // The owner's "Everyone's notes": every personal note in the business.
    .index('by_businessId_and_visibility_and_updatedAt', [
      'businessId',
      'visibility',
      'updatedAt',
    ])
    .index('by_job', ['jobId'])
    .index('by_property', ['propertyId'])
    .index('by_client', ['clientId'])
    // The nightly purge's range scan; undefined sorts below every number.
    .index('by_deletedAt', ['deletedAt'])
    .index('by_binEntryId', ['binEntryId'])
    .searchIndex('search', {
      searchField: 'plainText',
      filterFields: ['businessId'],
    }),

  /**
   * One row per (note, @mentioned member). A join table rather than an array
   * on the note so "notes mentioning me" is an indexed query and unread
   * state is per person. Rows are diffed against the body on every snapshot;
   * a surviving mention keeps its `readAt`.
   */
  noteMentions: defineTable({
    businessId: v.id('businesses'),
    noteId: v.id('notes'),
    membershipId: v.id('memberships'),
    mentionedByMembershipId: v.id('memberships'),
    createdAt: v.number(),
    readAt: v.optional(v.number()),
  })
    .index('by_note', ['noteId'])
    .index('by_membership_read', ['membershipId', 'readAt']),

  /** Images referenced from a note body, so a purge can delete the files. */
  noteAttachments: defineTable({
    noteId: v.id('notes'),
    storageId: v.id('_storage'),
    createdAt: v.number(),
  })
    .index('by_note', ['noteId'])
    // One file belongs to one note: the purge must never delete a file
    // something else still references.
    .index('by_storage', ['storageId']),

  /**
   * Cached per suburb and day (§4.3). A five-person business opening the app
   * all morning should not hit the forecast API once per person per refresh.
   */
  weatherCache: defineTable({
    suburbKey: v.string(), // "bayswater-6053"
    dayKey: v.string(),
    maxTempC: v.optional(v.number()),
    minTempC: v.optional(v.number()),
    rainMm: v.optional(v.number()),
    windKmh: v.optional(v.number()),
    code: v.optional(v.number()),
    // Only the rest of that day: MET Norway, standing in for Open-Meteo,
    // forecasts from the current hour. Shown on the card as such, refetched
    // sooner, and never used as a report's weather (reports.cachedForecast).
    partial: v.optional(v.boolean()),
    fetchedAt: v.number(),
  }).index('by_suburb_day', ['suburbKey', 'dayKey']),

  /**
   * Suburb centroids resolved once from the geocoding API, keyed exactly like
   * `weatherCache.suburbKey`. Two callers need them and neither should pay for
   * a lookup twice: the forecast fetch (which previously re-geocoded every
   * time its 3-hour forecast cache expired) and the schedule's travel hints.
   *
   * Deliberately NOT written onto `properties.lat`/`lng`: the geocoder
   * resolves a whole suburb, so storing its centroid against a street address
   * would claim a precision the number does not have. Kept at the granularity
   * it is actually accurate to.
   */
  suburbGeocache: defineTable({
    suburbKey: v.string(), // "bayswater-6053"
    state: v.string(),
    lat: v.number(),
    lng: v.number(),
    fetchedAt: v.number(),
  }).index('by_suburb_key', ['suburbKey']),

  /**
   * A suburb the geocoder has no populated place for, in that state — a typo
   * ("Fannybay"), a test entry, or a name it does not know. Remembered for a
   * day so every view of a job there does not ask again. Only a genuine "no
   * such place" is written: a refused or failed request is not an answer.
   */
  geocodeMisses: defineTable({
    suburbKey: v.string(),
    state: v.string(),
    missedAt: v.number(),
  }).index('by_suburb_state', ['suburbKey', 'state']),

  /**
   * The `gallery` field kind's photos — as many per field as the technician
   * takes, unlike the fixed-slot `photos` kind's one-per-named-slot. A row per
   * table rather than an array on `reports`, per the guideline against
   * unbounded arrays inside a document: `reports.photoIds` is already one, and
   * a phone taking a dozen inspection photos would make this one worse.
   */
  reportPhotos: defineTable({
    reportId: v.id('reports'),
    // A report can have more than one `gallery` field (a cover photo and a
    // general photo set, say), so rows are scoped to their field, not just
    // their report.
    fieldKey: v.string(),
    storageId: v.id('_storage'),
    caption: v.optional(v.string()),
    order: v.number(),
    isCover: v.boolean(),
    /**
     * The shape of the image, as uploaded.
     *
     * Recorded so a document can print a photo at its own aspect instead of
     * centre-cropping it into a fixed box — on evidence, a crop can remove the
     * very thing the photo was taken to show. Optional: rows written before
     * this, and images this browser could not decode, have no dimensions, and
     * a reader that cannot tell falls back to the fixed box rather than
     * guessing a shape.
     */
    width: v.optional(v.number()),
    height: v.optional(v.number()),
    bytes: v.optional(v.number()),
    createdAt: v.number(),
  })
    .index('by_report_field', ['reportId', 'fieldKey'])
    // "which report owns this file?" — the same question `noteAttachments`
    // asks, for the same reason: nothing may delete a stored image that a
    // finalised document still prints.
    .index('by_storage', ['storageId']),

  /**
   * Quick site photos attached directly to a job — "before/after" or
   * "found this on site" reference shots, not evidence for a compliance
   * document. Deliberately simpler than `reportPhotos`: no cover flag, no
   * annotation, no field grouping — a job has one photo strip, not several
   * named slots. A separate table rather than a field on `jobs` for the
   * same reason `reportPhotos` isn't an array on `reports`: unbounded,
   * grows over the job's life.
   */
  jobPhotos: defineTable({
    jobId: v.id('jobs'),
    storageId: v.id('_storage'),
    caption: v.optional(v.string()),
    order: v.number(),
    createdAt: v.number(),
    /**
     * The file was claimed for this job alone when it was added: uploaded
     * minutes before, and held by nothing else (jobs.addPhoto). Only then may
     * wiping the job delete the file too (convex/bin.ts) — a photo added
     * before claims existed may share its file with something a wipe must
     * not reach, such as a signed report. Absent on those.
     */
    claimed: v.optional(v.boolean()),
  })
    .index('by_job', ['jobId'])
    // "Does anything else hold this file?", asked before it is claimed and
    // before it is deleted.
    .index('by_storageId', ['storageId']),

  /**
   * The short link a job's review text carries, `<app>/r/<code>`
   * (lib/reviews.ts): one per job, made as its Google review section opens
   * (reviews.ts `prepareLink`), so the code is known before the text is
   * written. A tap goes straight on to the business's Google link as it is
   * then, and is counted here. Which client left a review is never guessed:
   * the counts are for the business to read beside its Google reviews.
   * Wiped with its job.
   */
  reviewLinks: defineTable({
    businessId: v.id('businesses'),
    jobId: v.id('jobs'),
    code: v.string(),
    /** The last time a text carrying it was opened on a phone
     * (`recordAsk`). Absent: made, never texted. */
    askedAt: v.optional(v.number()),
    /** Who that text was addressed to, as `review.ask`'s History line has
     * it, for Settings → Reviews' list. */
    askedTo: v.optional(v.string()),
    /** Taps by a person: not a link preview, someone signed in to PestM8,
     * or a second tap within a minute (`openLink`). */
    opens: v.number(),
    firstOpenedAt: v.optional(v.number()),
    lastOpenedAt: v.optional(v.number()),
    /**
     * What the client said on the "How did we go?" page (`rate`): their
     * stars, last changed at `ratedAt`, and their own words, which are
     * theirs to change until they finish (`finishedAt`).
     */
    rating: v.optional(v.number()),
    ratedAt: v.optional(v.number()),
    words: v.optional(v.string()),
    wantsCall: v.optional(v.boolean()),
    wantsVisit: v.optional(v.boolean()),
    finishedAt: v.optional(v.number()),
    /** Their first tap on Review us on Google. Whether they left one,
     * Google doesn't say. */
    googleAt: v.optional(v.number()),
    /** Emails to the business about this rating (`sendAlert`): one
     * waiting to go, what the last one said (`alertKey`, so an update goes
     * only when something is new), when, how many, and the last failure. */
    alertQueuedAt: v.optional(v.number()),
    alertedKey: v.optional(v.string()),
    alertSentAt: v.optional(v.number()),
    alertCount: v.optional(v.number()),
    alertError: v.optional(v.string()),
    /** Marked sorted from the job sheet, and by whom. */
    sortedAt: v.optional(v.number()),
    sortedBy: v.optional(v.id('memberships')),
  })
    .index('by_code', ['code'])
    .index('by_jobId', ['jobId'])
    // Settings → Reviews: the business's recent asks, newest first.
    .index('by_businessId_and_askedAt', ['businessId', 'askedAt']),

  /**
   * An open "acting in someone else's account" session.
   *
   * Keyed by the Better Auth SESSION id, not the user or the membership, and
   * that is the whole design:
   *
   *  - Signing out ends it. There is no switch state that outlives the
   *    credential it was started with.
   *  - Each device is independent. A contractor working in a sub's account on
   *    the office iPad does not silently redirect what they tap on their own
   *    phone — which, with writes attributed to the account, is how the wrong
   *    person's name ends up on a report.
   *
   * A row is permission to *attempt*, never permission itself: every read and
   * every write re-evaluates `canSwitchInto` against the live memberships, so
   * revoking a toggle or moving a team takes effect on the next request
   * whether or not anything deletes this row. Deletion is hygiene, not
   * security. `expiresAt` is the same kind of belt-and-braces (12 hours) —
   * it only stops a forgotten switch living overnight on a shared phone.
   */
  accountSwitches: defineTable({
    sessionId: v.string(),
    businessId: v.id('businesses'),
    realMembershipId: v.id('memberships'),
    targetMembershipId: v.id('memberships'),
    startedAt: v.number(),
    expiresAt: v.number(),
  })
    // The hot path: resolved once per request, before anything else runs.
    .index('by_session', ['sessionId'])
    // Both directions of cleanup — removing a member, or revoking the grant
    // that let someone into their account.
    .index('by_real', ['realMembershipId'])
    .index('by_target', ['targetMembershipId']),

  /**
   * The view chosen on one device: Overview ('everyone') or My jobs ('mine').
   * No row is My jobs, where everyone starts (`findView` in lib/actor.ts).
   *
   * 'everyone' rows were added with Overview for the whole team (Nov 2026);
   * before then no row was the default Overview and only 'mine' was stored.
   * An older backend's schema refuses an 'everyone' row, so rolling the
   * backend back past this needs `views:clearAll` first
   * (docs/deploy-owner-views.md).
   *
   * Keyed by the Better Auth SESSION, like `accountSwitches`, and for the same
   * reason: the phone in a roof void and the desktop in the office are
   * different places to be looking from. His phone can sit on his own jobs all
   * day while the office machine keeps showing everyone's.
   *
   * It narrows what a LIST shows, never what anyone may do — see `listScope`
   * in lib/actor.ts — so a stale or orphaned row can cost nothing but a
   * narrower schedule, and deleting one is hygiene. Rows die with their
   * session (`views.sweepEnded`) or their membership (`team.offboard`).
   */
  sessionViews: defineTable({
    sessionId: v.string(),
    businessId: v.id('businesses'),
    realMembershipId: v.id('memberships'),
    mode: v.union(v.literal('mine'), v.literal('everyone')),
    updatedAt: v.number(),
  })
    .index('by_session', ['sessionId'])
    .index('by_real', ['realMembershipId']),

  auditLog: defineTable({
    businessId: v.id('businesses'),
    /** The human who actually did it — always the real person, never the
     * account they were working in. */
    actorMembershipId: v.id('memberships'),
    /**
     * Set only when the two differ: the account the change was made in.
     * Present means "actor on behalf of this member"; absent means they were
     * working as themselves, which is every row written before switching
     * existed.
     *
     * This is the field that makes the account holder's own history
     * answerable — "what was changed in my account, by whom" — which is the
     * thing that makes handing someone access to your account reasonable at
     * all.
     */
    onBehalfOfMembershipId: v.optional(v.id('memberships')),
    action: v.string(),
    entityType: v.string(),
    entityId: v.string(),
    meta: v.optional(v.any()),
    at: v.number(),
  })
    .index('by_business', ['businessId'])
    .index('by_entity', ['entityType', 'entityId'])
    // "Everything done in this account, newest first" — the holder-facing
    // view, and the owner's per-member activity view, are the same query.
    .index('by_account', ['onBehalfOfMembershipId', 'at']),

  /**
   * A non-destructive markup layer over the generated report PDF — a
   * technician circling something for a colleague to see, not a change to
   * the document itself. One row per stroke, not one document per page
   * holding a strokes array: this codebase has already been burned twice by
   * wholesale-replace semantics on a blob field (`reports.data` losing
   * photos once, this same file's own history), and a single per-page
   * document replaced on every save would reintroduce exactly that failure
   * the moment two people annotate the same page. Inserts are additive and
   * can't clobber a concurrent writer.
   */
  reportPdfAnnotations: defineTable({
    reportId: v.id('reports'),
    page: v.number(),
    authorMembershipId: v.id('memberships'),
    // Normalized 0–1 against the rendered page's width/height, not raw
    // pixels — a zoom change is then a pure redraw-at-new-scale, and a
    // stroke reads the same on whoever's screen views it later.
    points: v.array(v.object({ x: v.number(), y: v.number() })),
    createdAt: v.number(),
  }).index('by_report_page', ['reportId', 'page']),

  /**
   * A business-authored report template — the runtime, per-tenant sibling
   * of the 4 hardcoded templates in `src/lib/reportTemplates`. Never edited
   * in place from a built-in; "editing" one clones its current shape into a
   * new row here first, so the 4 `.ts` files (and any report already
   * finalised against them) never change.
   *
   * `sections` is `FieldDef[]`/`SectionDef[]`-shaped but stored as `v.any()`
   * and validated at the edge by a Zod schema
   * (`src/lib/reportTemplates/customTemplateSchema.ts`) — the same contract
   * `reports.data` already uses, per that field's own comment. A full Convex
   * validator mirroring the 15-way `FieldDef` union would duplicate the type
   * system for no runtime benefit.
   */
  customReportTemplates: defineTable({
    businessId: v.id('businesses'),
    name: v.string(),
    shortName: v.string(),
    legalBasis: v.string(),
    blurb: v.string(),
    sections: v.any(),
    boilerplate: v.string(),
    // A verbatim built-in's warranty or terms pages and its printed framing.
    // Copied by `cloneBuiltin`: without them a clone of the Service Report
    // would silently drop its warranty pages, because its `boilerplate` is
    // empty by design.
    terms: v.optional(v.any()),
    print: v.optional(printSpec),
    /**
     * The built-in this was made from (`cloneBuiltin`, kept by `duplicate`):
     * how Templates says "Replaced by …" on that built-in and puts it back.
     * Absent on a template made before 11 Dec 2026, or from scratch.
     */
    clonedFrom: v.optional(
      v.union(
        v.literal('treatmentRecord'),
        v.literal('timberPestInspection'),
        v.literal('termiteManagementCert'),
        v.literal('serviceReport'),
      ),
    ),
    // Removes it from the "start a new report" picker only — has zero
    // effect on any report already referencing it. Mirrors how
    // `memberships.status` never hard-deletes ('removed' instead) and
    // `recurrences.active` stops future work without erasing history.
    archivedAt: v.optional(v.number()),
    /**
     * Work in progress, not yet issued to anybody.
     *
     * The columns above are the PUBLISHED form — what `reports.create` starts
     * a report against and what the builder fills in. This is the owner's
     * uncommitted edit of them, and the split exists for two reasons.
     *
     * One: a form being edited is half-built by definition, and a half-built
     * form must not become the one a technician opens in a driveway. Two:
     * `sections` is validated on write, so autosaving an edit through it
     * refused every keystroke that left the draft momentarily invalid — a
     * dragged field, a half-typed condition — and the refusal surfaced as
     * "check your connection", about a connection that was fine.
     *
     * So this is stored UNVALIDATED (`sections` is `v.any()` here and means
     * it), and `publish` is where the shape is checked and the issues are
     * named. Absent means there is nothing unpublished.
     */
    draft: v.optional(
      v.object({
        name: v.string(),
        shortName: v.string(),
        legalBasis: v.string(),
        blurb: v.string(),
        sections: v.any(),
        boilerplate: v.string(),
        savedAt: v.number(),
        savedByMembershipId: v.id('memberships'),
      }),
    ),
    /**
     * Which issue of this form the published columns are. Absent means 1:
     * every row that existed before publishing was a separate act from saving
     * had been issued exactly once.
     */
    publishedVersion: v.optional(v.number()),
    publishedAt: v.optional(v.number()),
    updatedByMembershipId: v.optional(v.id('memberships')),
    createdByMembershipId: v.id('memberships'),
    createdAt: v.number(),
    updatedAt: v.number(),
  }).index('by_business', ['businessId']),

  /**
   * Every issue of a business-authored form, appended at publish.
   *
   * Distinct from `reportTemplateSnapshots`, which is content-addressed and
   * keyed to what a FINALISED REPORT was signed against. This is the form's
   * own history: what the business was issuing between one publish and the
   * next, who published it, and what it said — so "what did this form look
   * like in March?" is answerable even for a version no report was ever
   * finalised against.
   */
  customReportTemplateVersions: defineTable({
    businessId: v.id('businesses'),
    templateId: v.id('customReportTemplates'),
    version: v.number(),
    name: v.string(),
    shortName: v.string(),
    legalBasis: v.string(),
    blurb: v.string(),
    sections: v.any(),
    boilerplate: v.string(),
    terms: v.optional(v.any()),
    print: v.optional(printSpec),
    publishedByMembershipId: v.id('memberships'),
    publishedAt: v.number(),
  }).index('by_template', ['templateId', 'version']),

  /**
   * The exact template a finalised report was signed against, stored once per
   * distinct content and shared by every report that used it.
   *
   * Append-only and never deleted: a finalised report dereferences its row
   * forever, so a purge here would blank out a signed document. Rows are not
   * scoped to a business: a built-in that no business has customised is
   * byte-identical across tenants, so a global content hash keeps one row per
   * revision instead of one per tenant. A business that edits one of its option
   * lists (its product list, say) mints its own row on its next finalise, and
   * shares it with nobody unless their content is identical to the byte. Rows
   * are only ever read through a report's `templateSnapshotId`, after the
   * report's own access check — there is no lookup by hash from outside.
   *
   * `hash` is a canonical hash of the printed fields below (see
   * `convex/lib/templateSnapshot.ts`). A collision is harmless by
   * construction: the writer compares the canonical string on a hash hit and
   * inserts a fresh row when they differ.
   */
  reportTemplateSnapshots: defineTable({
    hash: v.string(),
    // Which built-in this froze, or 'custom'. Kept so a snapshot can be read
    // without also loading the report that points at it.
    template: reportTemplate,
    name: v.string(),
    shortName: v.string(),
    legalBasis: v.string(),
    blurb: v.string(),
    // `SectionDef[]`, always normalised through `sectionsOf()` so a flat
    // `fields` built-in and a sectioned one freeze the same shape — including
    // the synthetic `implicit: true` wrapper, which both painters print.
    sections: v.any(),
    boilerplate: v.string(),
    // A RichDoc, validated where it is authored (`richDocSchema`); `v.any()`
    // rather than a second copy of that recursive validator.
    terms: v.optional(v.any()),
    print: v.optional(printSpec),
    features: v.optional(v.array(v.literal('durableNotice'))),
    // The template revision this content came from, mirroring
    // `reports.templateVersion`.
    version: v.number(),
    createdAt: v.number(),
  }).index('by_hash', ['hash']),

  /**
   * A business's own settings for a form it did not write.
   *
   * The three Pest M8 forms are reproduced word for word and stay that way —
   * their wording is the contract. But a few things on the page belong to the
   * business rather than the form: what its cover says, what its footer calls
   * it, and who has to sign before it can be locked. Changing those used to
   * mean cloning the whole template into a custom one, which forks the wording
   * too and loses every later correction to it.
   *
   * Structural changes still go through `cloneBuiltin`. This is only for the
   * parts a business owns.
   */
  templateSettings: defineTable({
    businessId: v.id('businesses'),
    /** A built-in's id today; a custom template's id when those want settings. */
    templateRef: v.string(),
    /**
     * Overrides merged over the form's own `PrintSpec`. Only the keys a
     * business owns — nothing here can change a printed question or answer.
     */
    print: v.optional(
      v.object({
        cover: v.optional(
          v.object({
            title: v.optional(v.string()),
            subtitle: v.optional(v.string()),
          }),
        ),
        /** What the running footer and the title band call this form. */
        formName: v.optional(v.string()),
      }),
    ),
    /**
     * Which signature slots must hold an image before a report can lock.
     *
     * The forms barely validate; the app added "the technician must sign",
     * which is right for most businesses and wrong for the ones where the
     * office locks reports the next morning. An empty array means the form's
     * own `required` flags stand.
     */
    requiredSigners: v.optional(v.array(v.string())),
    /**
     * Left out of the "start a report" picker's Standard forms: a business
     * that made its own version of a built-in. A service still producing it
     * still suggests it, so a visit is never left without its form.
     */
    hidden: v.optional(v.boolean()),
    updatedByMembershipId: v.id('memberships'),
    updatedAt: v.number(),
  }).index('by_business_template', ['businessId', 'templateRef']),

  /**
   * Every attempt to send a report to somebody, and what was attached.
   *
   * A row is written BEFORE the provider is called, so a send that dies
   * mid-flight leaves a record rather than nothing. It names the
   * `reportPdfs` row it attached, which is what makes "which file did the
   * client receive on 28 August?" a question with an answer once the
   * renderer has moved on.
   *
   * Anyone who may send a report may send it to any address that can receive
   * email; since 29 Sept 2026 nothing waits for an owner's approval. What
   * keeps that honest is this record: who asked, from whose account, and
   * which addresses were not on the client's record (`newAddresses`).
   */
  reportDeliveries: defineTable({
    businessId: v.id('businesses'),
    reportId: v.id('reports'),
    /** Absent only if the render failed before anything could be attached. */
    pdfId: v.optional(v.id('reportPdfs')),
    to: v.array(v.string()),
    cc: v.array(v.string()),
    /**
     * The business's own copy (`lib/recipients.businessCopyAddress`), sent
     * blind so the client never sees it and a Reply All never includes it.
     * Absent on rows written before 29 Sept 2026, which carried that copy in
     * `cc` instead, and only on the sends a form asked for at finalise.
     */
    bcc: v.optional(v.array(v.string())),
    subject: v.string(),
    /** The form's own send-copy toggle, or someone pressing Send. */
    trigger: v.union(v.literal('finalise'), v.literal('manual')),
    // `pendingApproval` — a send waiting for an owner's approval — went with
    // approval itself (29 Sept 2026): every one still held was marked as not
    // sent, and nothing writes it now. See docs/reports/migrations.md.
    status: v.union(
      v.literal('queued'),
      v.literal('sent'),
      v.literal('failed'),
      v.literal('bounced'),
    ),
    /** Resend's id, for matching a webhook back to this row. */
    providerMessageId: v.optional(v.string()),
    error: v.optional(v.string()),
    /**
     * Who asked for it: whoever pressed Send, or — when the form asked, at
     * finalise — whoever finalised it with "Send copy…" ticked, which was
     * their instruction. It counts toward that person's send limit either way.
     */
    sentByMembershipId: v.optional(v.id('memberships')),
    /**
     * The account it was sent from, when that was not the sender's own:
     * someone working inside another member's account. Absent means they
     * were working as themselves, and on every row written before this
     * change shipped (29 Sept 2026).
     */
    onBehalfOfMembershipId: v.optional(v.id('memberships')),
    /**
     * Which of `to` and `cc` were not on the client's record when it was
     * asked for (`lib/recipients.knownRecipients`). Recorded rather than
     * held: an owner reading the history can see a report went somewhere
     * new, and a typo is easier to notice. Absent on rows written before
     * this change shipped (29 Sept 2026).
     */
    newAddresses: v.optional(v.array(v.string())),
    /**
     * Who let a held send go, or refused it, on the few rows from before
     * approval was retired (29 Sept 2026). Nothing writes it now.
     */
    approvedByMembershipId: v.optional(v.id('memberships')),
    createdAt: v.number(),
    /** Set when the provider accepted it, which is what "Sent" means here. */
    sentAt: v.optional(v.number()),
  })
    .index('by_report', ['reportId'])
    // Every delivery of one business, by its `businessId` prefix alone: the
    // demo's clean-up sweeps with it. It was the owner's approval queue too,
    // until approval was retired (29 Sept 2026).
    .index('by_business_status', ['businessId', 'status'])
    // "how many has this person sent in the last hour" — the send limit.
    .index('by_sender', ['sentByMembershipId', 'createdAt'])
    // A provider webhook arrives knowing only its own message id.
    .index('by_provider_message', ['providerMessageId']),

  /**
   * Every PDF this report has ever been rendered as, newest last.
   *
   * Append-only, and superseded files are kept rather than deleted. A client
   * who was emailed a report in August must still be able to be shown the file
   * they were actually sent, whatever the renderer does afterwards — and once
   * deliveries record which row they attached (Phase 5), "which file did they
   * receive?" has an answer instead of an assumption. The rows and their
   * files go only when the report itself is deleted for good
   * (`reports.purgeReport`).
   *
   * Two kinds of row. The report's own PDF, which `reports.pdfStorageId`
   * points at (the newest of them). And, since 30 Sept 2026, the lighter copy
   * of one that was too big to email (`variant: 'email'`, convex/emailCopy.ts):
   * the same document with smaller photos, made for the email alone. Nothing
   * points at a copy but the deliveries that attached it, so "the newest row"
   * is no longer "the report's PDF" — read the pointer for that.
   */
  reportPdfs: defineTable({
    businessId: v.id('businesses'),
    reportId: v.id('reports'),
    storageId: v.id('_storage'),
    /** The painter that drew it. A bump re-renders on next open. */
    rendererVersion: v.number(),
    /** The wording it was drawn from, mirroring `reports.templateVersion`. */
    templateVersion: v.optional(v.number()),
    /** The report's own amendment version — 1 until amendments exist. */
    version: v.number(),
    bytes: v.number(),
    createdAt: v.number(),
    /**
     * Set on the lighter copy made for an email, and only there: absent is
     * the report's own PDF, as every row written before 30 Sept 2026 is.
     */
    variant: v.optional(v.literal('email')),
    /**
     * The report's own PDF this copy was made from. A copy is only ever
     * reused for that exact file: a re-render (a new painter version) makes
     * a new original, and a copy of the old one would not match it.
     */
    sourceStorageId: v.optional(v.id('_storage')),
    /** The longest side its photos were made to, in pixels. */
    photoEdge: v.optional(v.number()),
  }).index('by_report', ['reportId']),

  /**
   * A business's own version of a vocabulary its reports print — its product
   * list, the treatments it offers. No row means the verbatim defaults from
   * the built-in templates, which is where every business starts; a row is
   * seeded lazily by the first owner edit.
   *
   * One document per list rather than a row per option: a list is bounded
   * (`MAX_LIVE_OPTIONS`), always read and written whole, and changes rarely.
   */
  optionSets: defineTable({
    businessId: v.id('businesses'),
    key: optionSetKey,
    // `value === label`, enforced by every writer: an answer stores the words
    // it prints, so a report never needs this row to be read.
    options: v.array(
      v.object({
        value: v.string(),
        label: v.string(),
        /**
         * The handful this business reaches for. A picker puts them first,
         * which is the difference between scrolling thirteen products and
         * tapping the one used on nine jobs out of ten.
         *
         * Never reaches the template: `loadOverrides` maps to `{value,label}`
         * explicitly, because an extra field would mint a new snapshot row at
         * finalise for a change that prints nothing.
         */
        usual: v.optional(v.boolean()),
      }),
    ),
    /**
     * Options this business has stopped offering.
     *
     * Kept rather than deleted: reports that already chose one still print it
     * (an answer stores its own words), and a product coming back off the
     * shelf is common enough that retyping it exactly — including the active
     * constituent in brackets — is a needless chance to get it wrong.
     */
    archived: v.optional(
      v.array(v.object({ value: v.string(), label: v.string() })),
    ),
    /**
     * Recent renames, newest last and bounded. The draft rewrites a rename
     * schedules run in no guaranteed order; resolving through this log lets
     * A->B and B->C converge on C whichever job runs first.
     */
    renames: v.array(
      v.object({ from: v.string(), to: v.string(), at: v.number() }),
    ),
    // The built-in revision whose defaults seeded this row.
    seedVersion: v.number(),
    updatedAt: v.number(),
    updatedByMembershipId: v.id('memberships'),
  }).index('by_business_key', ['businessId', 'key']),

  /**
   * Wording a business reuses in the long-answer boxes.
   *
   * The three forms have twenty-eight of them between them — twenty-three on
   * the Timber report alone, one per conducive condition — and the sentences that
   * go in are the same sentences, visit after visit, typed with one thumb in
   * somebody's back garden. A phrase is offered, never applied: it goes in
   * when it is tapped and can be edited afterwards like anything typed.
   *
   * Shared across the business rather than kept per member, so an owner can
   * write the wording they want issued once and everyone has it. Any member
   * may add one — this is text a technician could type anyway, so saving it
   * grants no authority the form did not already give them. Unlike an option
   * library, which IS the answer, a phrase is only a head start on one.
   */
  reportSnippets: defineTable({
    businessId: v.id('businesses'),
    /** The field it was written for — wording belongs to the question. */
    fieldKey: v.string(),
    text: v.string(),
    createdByMembershipId: v.id('memberships'),
    /** The order they are offered in: what gets used rises. */
    usedCount: v.number(),
    lastUsedAt: v.optional(v.number()),
    createdAt: v.number(),
  }).index('by_business_field', ['businessId', 'fieldKey']),

  /**
   * The Products page (Phase 7.1): the tins, drums and baits a business
   * keeps, each with the things a technician reaches for on site — a photo of
   * the label, the maker's page, and one PDF (the safety data sheet, usually)
   * to open, save or send to a client who asks what went in their roof.
   *
   * Reference material and nothing more. A product links to no job, report or
   * stock level, and is NOT the `products` option set (`optionSets`, key
   * 'products'): that one is a vocabulary a report prints as an answer, owned
   * by the owner and frozen into signed documents. Renaming or deleting a row
   * here changes no report, and nothing a report says depends on this table.
   *
   * One list for the whole business. Any active member may add to it — a
   * product is something a technician has in the van, and the person who
   * found the new SDS is the one who should save it. Changing or removing one
   * is its creator's, or the owner's (`templates.manage`, as for a phrase in
   * `reportSnippets`): someone else's product is someone else's work.
   *
   * Files are never deleted with a row, or when replaced; see the note at the
   * top of `convex/products.ts` for why that cannot be done safely here.
   */
  products: defineTable({
    businessId: v.id('businesses'),
    /** As typed, trimmed. Shown as the product's title. */
    name: v.string(),
    /**
     * `name` folded (`nameKeyOf` in lib/products.ts): the list's order, and
     * the duplicate check — "Termidor" and "termidor " are one product.
     */
    nameKey: v.string(),
    description: v.optional(v.string()),
    /** Always http(s), canonical (`normaliseProductUrl`). */
    url: v.optional(v.string()),
    photoStorageId: v.optional(v.id('_storage')),
    pdfStorageId: v.optional(v.id('_storage')),
    /** The PDF's name as offered when it is saved or shared; always ends in
     * `.pdf`. Present exactly when `pdfStorageId` is. */
    pdfFileName: v.optional(v.string()),
    /** Bytes, from the stored file — so the page can say "2.4 MB" before
     * anyone commits a phone's data to opening it. */
    pdfSize: v.optional(v.number()),
    /** The REAL person who added it — never an account they were switched
     * into — which is also who may change it. */
    createdByMembershipId: v.id('memberships'),
    updatedByMembershipId: v.id('memberships'),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index('by_businessId_and_nameKey', ['businessId', 'nameKey'])
    // "Does any product already hold this file?" — asked before a product
    // claims one, so one upload can never end up on two products.
    .index('by_pdfStorageId', ['pdfStorageId'])
    .index('by_photoStorageId', ['photoStorageId']),

  /**
   * Wrong two-step codes per ACCOUNT, across every sign-in — the cap Better
   * Auth's own lockout would keep, if it could run here (see `twoStep()` in
   * convex/auth.ts: its two columns are not in the auth component's schema).
   *
   * Without it the only limit is five codes per password sign-in, and a new
   * sign-in costs one request to someone holding the password: about 67,000
   * sign-ins find a code by chance, which is an hour's scripting. With it, ten
   * codes in a row that are not right lock the account's code check for 15
   * minutes, however many sign-ins and IP addresses they are spread over.
   *
   * One row per account that has got a code wrong since its last right one;
   * a right code deletes it. `userId` is the Better Auth user's id, a string
   * (that table lives in the component). New table, so nothing to migrate.
   */
  twoStepAttempts: defineTable({
    userId: v.string(),
    /** Codes tried since the last right one — counted as each check starts,
     * so parallel guesses cannot all slip in under the limit. */
    attempts: v.number(),
    /** Set once `attempts` reaches the limit; ms since epoch. */
    lockedUntil: v.optional(v.number()),
  }).index('by_userId', ['userId']),

  /**
   * Which session made each account's current two-step key — the claim that
   * lets the set-up screen carry on with a key it already showed, and only
   * the screen that showed it (convex/lib/twoFactorSetup.ts has the why: a
   * key nobody has proven yet can be made by anyone holding the password).
   *
   * Written by the auth after-hook once `/two-factor/enable` has made its
   * key, and only if the row it finds is the one that request made
   * (convex/twoStepSetups.ts). One row per account, replaced by the next
   * enable; a claim whose `twoFactorId` no longer names the account's row
   * counts for nothing, so a reset or a turn-off needs no clean-up here.
   * `userId`, `sessionId` and `twoFactorId` are Better Auth ids, strings
   * (those tables live in the component). New table, so nothing to migrate —
   * a key made before this existed has no claim and reads as `elsewhere`,
   * which starts again with a new key and a warning.
   */
  twoStepSetups: defineTable({
    userId: v.string(),
    sessionId: v.string(),
    twoFactorId: v.string(),
  }).index('by_userId', ['userId']),

  /**
   * Emails about a person's own account — a password-reset link, "your
   * password was changed", a Xero organisation connected — sent from
   * `RESEND_ACCOUNT_FROM_EMAIL` (convex/accountEmails.ts). One row per email
   * asked for: what the send limits count, and what the provider said. Never
   * the link or its token.
   */
  accountEmails: defineTable({
    kind: v.union(
      v.literal('passwordReset'),
      v.literal('passwordChanged'),
      /** To whoever's account connected a Xero organisation (1 Nov 2026). */
      v.literal('xeroConnected'),
      /** To the owner, when a member connects their own Xero. */
      v.literal('memberXeroConnected'),
      /** To whoever's account added a phone to phone contacts (Dec 2026). */
      v.literal('phoneContactsAdded'),
      /** To everyone else in the business, when someone's leave is set
       * (convex/leave.ts `add`, Dec 2026). */
      v.literal('leaveSet'),
    ),
    /** The Better Auth user it is sent to. */
    userId: v.string(),
    /** Lower-cased: the limits count by address. */
    email: v.string(),
    // Only emails actually handed to the sender get a row: a request past
    // the limit writes nothing, so someone filling in the form over and over
    // cannot keep the real person's next link from going.
    status: v.union(
      v.literal('queued'),
      v.literal('sent'),
      v.literal('failed'),
    ),
    providerMessageId: v.optional(v.string()),
    error: v.optional(v.string()),
    createdAt: v.number(),
    sentAt: v.optional(v.number()),
  }).index('by_email_and_createdAt', ['email', 'createdAt']),

  /**
   * The Recycle bin: one row per thing someone deleted — a client, a
   * property, a job or a Recurring Job — standing for it and everything that
   * went with it (convex/lib/bin.ts, `binFields`).
   *
   * What the bin page lists, what Restore undoes (every row carrying this
   * id, and only those), and what Delete forever and the 30-day purge work
   * through. Deleted when the group is restored or wiped, so a row here is
   * always something in the bin now.
   *
   * Holds ids and times only. The name the bin shows is read from the
   * binned record itself, so wiping the record leaves nothing of it behind
   * here.
   */
  binEntries: defineTable({
    businessId: v.id('businesses'),
    root: v.union(
      v.object({ kind: v.literal('client'), id: v.id('clients') }),
      v.object({ kind: v.literal('property'), id: v.id('properties') }),
      v.object({ kind: v.literal('job'), id: v.id('jobs') }),
      v.object({ kind: v.literal('recurrence'), id: v.id('recurrences') }),
      v.object({ kind: v.literal('contact'), id: v.id('clientContacts') }),
    ),
    deletedAt: v.number(),
    /** Who deleted it. Absent only for a client archived before the bin
     * existed and moved here by migrations/archivedClientsToBinV1, where
     * nothing recorded who archived it. */
    deletedByMembershipId: v.optional(v.id('memberships')),
    /** That client's `archivedAt`: when it was hidden, which the bin page
     * shows instead of a delete nobody made. */
    archivedAt: v.optional(v.number()),
    /** What went with the record, counted when it was deleted — the bin
     * page's "with 2 properties and 14 jobs". Numbers only. */
    counts: v.object({
      properties: v.number(),
      jobs: v.number(),
      recurrences: v.number(),
      notes: v.number(),
      drafts: v.number(),
    }),
    /** Delete forever has begun (by hand, Empty bin, or 30 days on): the
     * group is being wiped in batches, and can no longer be restored. The
     * entry goes when the last of it does. */
    wipeStartedAt: v.optional(v.number()),
  })
    // The bin page, newest first.
    .index('by_businessId_and_deletedAt', ['businessId', 'deletedAt'])
    // The nightly purge: everything binned before the cut-off.
    .index('by_deletedAt', ['deletedAt']),

  /**
   * What a phone's request id made, once a wipe took it (Delete now, Empty
   * bin, or 30 days on; convex/lib/clientRequest.ts). The record took its
   * `clientRequestId` with it, so without this row a phone sending that save
   * again would make it again, and `clientRequests.find` would answer that
   * it was never made: a member's phone could undo the owner's delete for
   * good, and book a new client into Xero twice.
   *
   * Written by `bin.wipeStep` in the transaction that deletes the record,
   * only for one that carries an id. Holds a random id and the gone record's
   * id, nothing of the client, so it is kept.
   */
  wipedClientRequests: defineTable(
    v.union(
      v.object({
        ...wipedRequestFields,
        kind: v.literal('job'),
        id: v.id('jobs'),
      }),
      v.object({
        ...wipedRequestFields,
        kind: v.literal('series'),
        id: v.id('recurrences'),
      }),
      v.object({
        ...wipedRequestFields,
        kind: v.literal('site'),
        id: v.id('properties'),
      }),
    ),
  ).index('by_businessId_and_kind_and_clientRequestId', [
    'businessId',
    'kind',
    'clientRequestId',
  ]),

  /**
   * One Xero sign-in's tokens (convex/xeroTokens.ts). SERVER ONLY: no public
   * query returns a field of it, and its ciphertexts never go in a scheduler
   * argument or a log line.
   *
   * Keyed by the Xero user, not by a PestM8 membership or a Xero
   * organisation, because that is how Xero issues them: one token set per
   * (Xero user, app), reaching every organisation that user connected, and a
   * new consent supersedes the last. Two rows holding copies of one rotating
   * refresh token would strand each other within half an hour. Every
   * `xeroConnections` row points here.
   *
   * Both tokens are AES-256-GCM ciphertexts (lib/xeroCrypto.ts), made and
   * opened in actions only. A row dies when no live connection uses it, and
   * its refresh token is revoked at Xero (convex/xero.ts `releaseAtXero`); one
   * a release left behind is retired by the nightly keep-alive instead of
   * being refreshed (convex/xeroTokens.ts `refreshGrant`). New table, so
   * nothing to migrate.
   */
  xeroGrants: defineTable({
    /** The access token's `xero_userid` claim. */
    xeroUserId: v.string(),
    accessCipher: v.string(),
    accessExpiresAt: v.number(),
    refreshCipher: v.string(),
    scopes: v.array(v.string()),
    /** When Xero last issued this set (consent or refresh). A refresh token
     * unused for 60 days dies; the nightly keep-alive reads this. */
    refreshedAt: v.number(),
    /** `dead`: Xero refused the refresh token (`invalid_grant`). Every
     * connection on it then needs reconnecting. */
    status: v.union(v.literal('active'), v.literal('dead')),
    deadAt: v.optional(v.number()),
    /** Who is refreshing right now. Refresh tokens rotate on every use, so
     * two refreshes at once would leave one of them holding a dead token. */
    refreshLease: v.optional(
      v.object({ holder: v.string(), until: v.number() }),
    ),
  })
    .index('by_xeroUserId', ['xeroUserId'])
    // The keep-alive: active grants not refreshed for a while.
    .index('by_status_and_refreshedAt', ['status', 'refreshedAt']),

  /**
   * A "Connect Xero" in flight (convex/xero.ts). SERVER ONLY.
   *
   * The OAuth `state` and the one-time finish token are stored only as
   * SHA-256 hashes, like invite tokens. A row is single-use (`usedAt` at the
   * callback, `finishedAt` at finish) and is swept an hour after it expires.
   * It is bound to the user AND membership that started it: only the
   * starter, signed in, can finish it, so a Xero sign-in link completed by
   * someone else leaves its finish token in their browser, useless to them.
   * Not bound to the browser: someone who completes it and then hands the
   * address they landed on back to the sender has given the sender their
   * organisation (convex/xero.ts has the trade-off).
   */
  xeroOAuthStates: defineTable({
    stateHash: v.string(),
    /** The Better Auth user who pressed Connect. */
    userId: v.string(),
    membershipId: v.id('memberships'),
    businessId: v.id('businesses'),
    kind: xeroConnectionKind,
    /** Set when this is a reconnect of an existing connection, whose
     * organisation must come back unchanged. */
    reconnectConnectionId: v.optional(v.id('xeroConnections')),
    /** The terms and privacy text they agreed to by connecting. */
    termsVersion: v.string(),
    createdAt: v.number(),
    expiresAt: v.number(),
    usedAt: v.optional(v.number()),
    finishHash: v.optional(v.string()),
    finishExpiresAt: v.optional(v.number()),
    connectionId: v.optional(v.id('xeroConnections')),
    finishedAt: v.optional(v.number()),
  })
    .index('by_stateHash', ['stateHash'])
    .index('by_finishHash', ['finishHash'])
    // The sweep: states past their expiry.
    .index('by_expiresAt', ['expiresAt']),

  /**
   * One Xero organisation connected to one business by one person
   * (convex/xero.ts). What Settings reads, so it holds nothing secret and
   * nothing that churns: tokens live on `xeroGrants`, sync progress on
   * `xeroSyncState`.
   *
   * `kind: 'business'` is the business's own Xero, connected by the owner;
   * `'member'` is a contractor's or subcontractor's own. Every connected
   * organisation receives the whole client book (decision of 2026-10-06).
   * At most one live connection per organisation within a business.
   *
   * Never deleted: a disconnected row keeps the record of who connected what
   * and when. New table, so nothing to migrate.
   */
  xeroConnections: defineTable({
    businessId: v.id('businesses'),
    /** Whose it is: the owner's for the business kind, the member's own. */
    membershipId: v.id('memberships'),
    kind: xeroConnectionKind,
    grantId: v.id('xeroGrants'),
    /** Xero's organisation id (the `xero-tenant-id` header). Never changes:
     * reconnecting to a different organisation is a new connection. */
    tenantId: v.string(),
    tenantName: v.string(),
    /** Xero's id for this (Xero user, organisation) connection, which is
     * what `DELETE /connections/{id}` takes. */
    xeroConnectionId: v.string(),
    /** For "Open in Xero" links (GET /Organisation). */
    shortCode: v.optional(v.string()),
    status: v.union(
      v.literal('pending'),
      v.literal('connected'),
      v.literal('needs_reconnect'),
      v.literal('disconnected'),
    ),
    createdAt: v.number(),
    connectedAt: v.optional(v.number()),
    termsVersion: v.optional(v.string()),
    /** Why it needs attention, as a code the screen words (xeroCopy.ts). */
    problem: v.optional(v.object({ code: v.string(), at: v.number() })),
    disconnectedAt: v.optional(v.number()),
    disconnectedByMembershipId: v.optional(v.id('memberships')),
    disconnectReason: v.optional(
      v.union(
        v.literal('by_hand'),
        v.literal('offboarded'),
        v.literal('unfinished'),
        v.literal('refused'),
        v.literal('xero_side'),
      ),
    ),
    /** "Start syncing" was pressed (Release 3). Nothing is sent before it. */
    syncStartedAt: v.optional(v.number()),
    syncStartedByMembershipId: v.optional(v.id('memberships')),
  })
    .index('by_business_and_status', ['businessId', 'status'])
    .index('by_membership', ['membershipId'])
    .index('by_tenant', ['tenantId'])
    .index('by_grant', ['grantId'])
    // Releasing at Xero: is anyone else, in any business, on this connection?
    .index('by_xeroConnectionId', ['xeroConnectionId'])
    // The sweep: pending connections nobody finished.
    .index('by_status_and_createdAt', ['status', 'createdAt']),

  /**
   * The churning half of one connection (convex/xeroMatch.ts): how its match
   * run stands (Release 2) and, from Release 3, its send bookkeeping. One row
   * per connection, made when the first run claims it.
   *
   * Kept off `xeroConnections` so a run's writes — a lease renewed every
   * batch, counts moving with every Same or Different — never conflict with
   * the connect, finish and disconnect writes Settings makes there, nor make
   * every reader of that row run again.
   *
   * New table, so nothing to migrate.
   */
  xeroSyncState: defineTable({
    connectionId: v.id('xeroConnections'),
    businessId: v.id('businesses'),
    /** The connection's organisation, copied so the lease can be found by
     * organisation (`by_tenant`) across every business. */
    tenantId: v.string(),
    /** The latest match run: reading, done, or stopped with a code the page
     * words (xeroCopy.ts). Absent until a run is first asked for. */
    match: v.optional(
      v.object({
        state: xeroMatchState,
        /** When this state was entered. */
        at: v.number(),
        /** The run that wrote it (its lease holder). Only that run may
         * finish or fail it, so a run that was overtaken can't overwrite the
         * one that overtook it. */
        runId: v.string(),
        /** Xero contacts read that could be matched (ACTIVE only). */
        contacts: v.number(),
        /** Clients that are a Xero contact (matched or chosen). */
        linked: v.number(),
        /** Clients with a candidate waiting on Same or Different. */
        review: v.number(),
        /** Clients Xero will get as new contacts: nothing matched, or the
         * holder said Different. */
        fresh: v.number(),
        /** Of `fresh`, the ones the holder said Different (or unlinked): the
         * match page's Different list. */
        different: v.number(),
        /** Leads, which wait until their first job is booked. */
        leads: v.number(),
        /** Clients using another client's contact (`shared`): the match
         * page's Shared contact list. Absent on a match finished before
         * sharing existed, which had none. */
        shared: v.optional(v.number()),
        /** Why it failed: `classify`'s verdict or the run's own, as a code. */
        problem: v.optional(v.string()),
      }),
    ),
    /** The tenant lease: one match run (R2) or drain (R3) per Xero organisation
     * at a time, across every business — Xero's limits are per organisation. */
    lease: v.optional(v.object({ holder: v.string(), until: v.number() })),

    // ── Release 3: sending (convex/xeroSync.ts) ──────────────────────────
    /** Xero said to stop until then (a 429 with Retry-After, or a stated
     * outage). Nothing is sent before it; the outbox waits. */
    pausedUntil: v.optional(v.number()),
    pauseReason: v.optional(xeroPauseReason),
    /** `X-DayLimit-Remaining` from the last answer, and when it came: the
     * organisation's calls left today, across every app's use of it. */
    dayRemaining: v.optional(v.number()),
    dayRemainingAt: v.optional(v.number()),
    /** The day's allowance is nearly spent: the whole-book walk waits until
     * then, so the calls left go to live edits. */
    backfillHeldUntil: v.optional(v.number()),
    /** Where the whole-book walk after Start syncing has got to: a page
     * cursor over the business's clients. Null to start from the top. */
    backfillCursor: v.optional(v.union(v.string(), v.null())),
    /** The walk reached the end of the book. Cleared by `resyncAll`. */
    backfillDoneAt: v.optional(v.number()),
    counts: v.optional(xeroSyncCounts),
    /** When PestM8 last wrote to this organisation. */
    lastSentAt: v.optional(v.number()),
    /** The latest problems sending, newest first, at most 20 — what
     * Settings lists under "Recent problems". Codes the page words. */
    recent: v.optional(
      v.array(
        v.object({
          clientId: v.id('clients'),
          code: v.string(),
          at: v.number(),
        }),
      ),
    ),
  })
    .index('by_connection', ['connectionId'])
    // The lease: is anyone, in any business, working on this organisation?
    .index('by_tenant', ['tenantId']),

  /**
   * Which Xero contact a client is in one organisation, or why it has none
   * yet (convex/xeroMatch.ts). One per (business, organisation, client).
   *
   * Keyed by organisation, not connection, so a reconnect — or a new
   * connection to the same organisation after a disconnect, whoever makes
   * it — finds the links already made and never creates a contact twice.
   * The answers are about the organisation's contacts, not the person who
   * gave them, so they pass to whoever holds it next in this business.
   * Survives disconnect for the same reason. Goes when its client is wiped
   * for good (bin.ts `wipeStep`, clientImports.ts `undoStep`); the contact
   * stays in Xero.
   *
   * A decision (`decidedAt`: Same, Different, Unlink, and the same
   * customer's Keep both and Give) is the holder's word and no later match
   * overrides it — until Match again (`xeroMatch.reopen`) puts it back to
   * them; everything else is the latest run's proposal and is replaced by
   * the next. New table, so nothing to migrate.
   */
  xeroContactLinks: defineTable({
    businessId: v.id('businesses'),
    tenantId: v.string(),
    clientId: v.id('clients'),
    state: xeroLinkState,
    /** The Xero contact this client is (`linked`, and kept on
     * `archived_in_xero` and `gdpr` to say which contact stopped) — or, on
     * `shared`, the one it uses: its holder's. */
    xeroContactId: v.optional(v.string()),
    /** `matched` by the run on strong evidence, `chosen` by the holder (Same
     * client), `created` by PestM8 (Release 3), or `relinked` to the contact
     * Xero merged its old one into, or taken over from a client merged into
     * this one (lib/xeroHooks.ts `handOverContacts`). */
    how: v.optional(xeroLinkHow),
    /** The contact the holder is asked about (`needs_review`), kept after
     * Different — and, after Unlink, the contact it was unlinked from — for
     * reference and for Match again. A copy of Xero's fields as the run read
     * them, so the page needs no call to Xero. */
    candidate: v.optional(xeroCandidate),
    /** The linked (or shared) contact's Name in Xero. */
    xeroName: v.optional(v.string()),
    /** The match run that proposed it (undecided rows only): a finished run
     * deletes the undecided rows an earlier run left for clients it no
     * longer proposes (binned, archived, turned into leads). */
    runId: v.optional(v.string()),
    /** Set by Same, Different and Unlink: a later match never overrides.
     * Cleared by Match again. */
    decidedAt: v.optional(v.number()),
    decidedByMembershipId: v.optional(v.id('memberships')),
    /** `shared`: the client that holds the contact this one uses. Kept
     * when that client lets go of it and this one goes back To check
     * (`was_shared`), so the card can say whose contact it was; cleared by
     * the holder's next answer (Different keeps it, with the candidate) or
     * a run's next proposal. Only a `shared` row is released by it. */
    sharedWithClientId: v.optional(v.id('clients')),

    // ── Release 3: compare-before-set (convex/xeroSync.ts) ───────────────
    /** By field, the hash of PestM8's value as last sent. A field whose
     * value no longer hashes to it is one PestM8 changed. */
    sent: v.optional(xeroFieldHashes),
    /** By field, the hash of Xero's value right after PestM8 last wrote it
     * (Xero's own spelling of it), or when the link was first sent. A field
     * Xero no longer holds that for is one someone changed in Xero — and
     * PestM8 leaves it alone. */
    seen: v.optional(xeroFieldHashes),
    /** Fields PestM8 changed while Xero holds something else, so left alone
     * ("Different in Xero"); "Send PestM8's details" (`xeroSync.overwrite`)
     * sends them anyway. */
    different: v.optional(v.array(v.string())),
    /** Why the last send of this client failed, as a code the page words. */
    problem: v.optional(v.object({ code: v.string(), at: v.number() })),
    /** When PestM8 last wrote this contact. */
    lastSentAt: v.optional(v.number()),
  })
    .index('by_business_and_tenant_and_client', [
      'businessId',
      'tenantId',
      'clientId',
    ])
    // One Xero contact is one client per organisation: who already has it?
    .index('by_business_and_tenant_and_contact', [
      'businessId',
      'tenantId',
      'xeroContactId',
    ])
    // The match page's filters.
    .index('by_business_and_tenant_and_state', [
      'businessId',
      'tenantId',
      'state',
    ])
    // A client wiped for good takes its links with it, in every organisation.
    .index('by_client', ['clientId'])
    // A client that stops holding its contact: who was sharing it?
    // (lib/xeroHooks.ts `releaseSharesOf`). A few hundred rows on prod, so
    // not staged.
    .index('by_sharedWithClientId', ['sharedWithClientId']),

  /**
   * A client waiting to be sent to one connected organisation (Release 3,
   * convex/xeroSync.ts): one row per (connection, client), made by the hooks
   * every client, contact and site write calls (lib/xeroHooks.ts
   * `markClientForXero`), and deleted by the drain once it has sent that
   * very version — `rev` goes up with every change, so an edit made while a
   * send was in flight is never mistaken for the one sent.
   *
   * Live edits only: the walk of the whole book after Start syncing goes by
   * a cursor on `xeroSyncState`, not through here. Rows wait, untouched,
   * while the kill switch is on or the connection needs reconnecting; a
   * disconnect deletes its connection's. Nothing here but ids and timing —
   * what is sent is read from the client when it is sent. New table, so
   * nothing to migrate.
   */
  xeroOutbox: defineTable({
    businessId: v.id('businesses'),
    connectionId: v.id('xeroConnections'),
    clientId: v.id('clients'),
    /** Bumped by every change; the drain clears the row only if it is still
     * the rev it sent. */
    rev: v.number(),
    /** Not sent before then: a few seconds after the last change, so a burst
     * of edits is one send — but never pushed back once the row is a minute
     * old, so steady editing cannot starve it. Later after failures. */
    dueAt: v.number(),
    firstQueuedAt: v.number(),
    /** Sends that failed for a reason worth trying again (Xero down, busy). */
    attempts: v.number(),
    lastError: v.optional(v.object({ code: v.string(), at: v.number() })),
  })
    // The drain: this connection's rows that are due, oldest first.
    .index('by_connection_and_dueAt', ['connectionId', 'dueAt'])
    // The hooks: is this client already waiting for this connection?
    .index('by_connection_and_client', ['connectionId', 'clientId'])
    // A client wiped for good takes its rows with it.
    .index('by_client', ['clientId'])
    // The reconciler: rows overdue anywhere, whose drain must have died.
    .index('by_dueAt', ['dueAt']),

  /**
   * What a phone's connection to PestM8 was doing, as the phone noted it
   * (src/lib/connectionLog.ts) and sent over HTTP (convex/diagnostics.ts).
   * On 25 Oct 2026 the server could say only that it had answered everything
   * quickly; why a phone had hung, only the phone knew. One row per report,
   * up to 100 notes each: times and states, never anything anyone typed.
   * `userId` is the Better Auth user's id, a string (that table lives in the
   * component). Kept 30 days (`diagnostics.prune`). New table, so nothing to
   * migrate.
   */
  clientDiagnostics: defineTable({
    userId: v.string(),
    /** A random name the browser keeps for itself, to tell one phone's
     * notes from the same person's laptop. */
    device: v.string(),
    /** The build that made the notes (src/lib/appVersion.ts). */
    app: v.string(),
    /** The Home Screen app, rather than a browser tab. */
    standalone: v.boolean(),
    /** The browser's own description of itself. */
    agent: v.string(),
    entries: v.array(connectionEntry),
  })
    // A person's reports, newest first; and the throttle.
    .index('by_userId', ['userId']),

  /**
   * Each business's time zone (convex/zoneWeeks.ts), kept off the business's
   * row, which every booking, visit and numbered report patches, for
   * `jobs.openWork`, which answers for the business's week alone. One row a
   * business, written when it is made or its zone changes, by the calendar's
   * own name for the zone ("Australia/Perth", however it was typed). A zone
   * the calendar doesn't know is kept as typed, with no week: find the
   * zone's week before reading this as a time zone.
   */
  businessZones: defineTable({
    businessId: v.id('businesses'),
    timezone: v.string(),
  })
    .index('by_business', ['businessId'])
    .index('by_timezone', ['timezone']),

  /**
   * The Monday of the week each time zone in use is in now, "YYYY-MM-DD"
   * (convex/zoneWeeks.ts), since a query never reads the clock. One row a
   * zone a business is in, moved on by a cron every fifteen minutes when its
   * Monday changes, and dropped when its last business leaves it.
   */
  zoneWeeks: defineTable({
    timezone: v.string(),
    monday: v.string(),
  }).index('by_timezone', ['timezone']),

  /**
   * A phone (iPhone, iPad or Mac) given the business's clients as a contacts
   * account of its own (convex/phoneContacts.ts, docs/phone-contacts.md). One
   * row a device, made by its set-up link. Deleted when the owner removes it
   * or resets their password, which signs the device out at its next check,
   * or a day after the link was made if no device ever installed from it.
   *
   * Only hashes are kept. The set-up link's token is hashed here while the
   * link is open. Every profile a download of it hands out has its own
   * password, and each password's hash waits in `setupSecretHashes` until the
   * device first signs in with one, which becomes `secretHash` for good. A
   * second tap on the link (Safari downloads it again) still works, and
   * nothing that reads this row can sign in as the device.
   *
   * New table, so nothing to migrate.
   */
  phoneContactDevices: defineTable({
    businessId: v.id('businesses'),
    /** Whose phone it is; the feed answers only while they own the business. */
    membershipId: v.id('memberships'),
    /** Random and URL-safe: the device's user name and its paths' segment.
     * Not a secret. */
    handle: v.string(),
    /** SHA-256 (hex) of the installed profile's password. */
    secretHash: v.optional(v.string()),
    /** While the set-up link may still be downloaded. */
    setupTokenHash: v.optional(v.string()),
    setupExpiresAt: v.optional(v.number()),
    /** Each password a download of the link handed out, until one signs in. */
    setupSecretHashes: v.optional(v.array(v.string())),
    createdAt: v.number(),
    /** Its first sign-in. */
    installedAt: v.optional(v.number()),
    /** Its latest check, to the nearest ten minutes. */
    lastSeenAt: v.optional(v.number()),
    /** What the device calls itself ("iOS/27.2 (24B115) dataaccessd/1.0"). */
    userAgent: v.optional(v.string()),
  })
    .index('by_handle', ['handle'])
    .index('by_setupTokenHash', ['setupTokenHash'])
    .index('by_business_and_membership', ['businessId', 'membershipId']),
})
