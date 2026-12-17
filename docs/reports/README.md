# Reports

The compliance layer. A report is a form the business is legally required to
issue, filled in on a phone in someone's back garden and delivered as a
document a client keeps for years. Three things follow from that and explain
most of the design: the wording is not ours to change, the finished document is
immutable, and the technician's attention is the scarcest thing in the system.

Four companion pages:

|                 |                                                                            |
| --------------- | -------------------------------------------------------------------------- |
| `fidelity.md`   | what the three Pest M8 forms say, and why, clause by clause                |
| `templates.md`  | authoring a template: the kinds, the contract, publishing                  |
| `compliance.md` | what the law and the standards require, and what is deliberately not built |
| `migrations.md` | one page per migration, in the order they must run                         |

This file is how the machinery works.

## The shape of it

```
templates (data)  →  builder (fill)  →  finalise (freeze)  →  document (paint)
src/lib/            src/components/     convex/reports.ts     buildReportModel
reportTemplates/    reports/                                  ↓           ↓
                                                        ReportDocument  ReportPdf
```

A template is **data**, not code: `sections → fields`, each field a kind the
builder knows how to render and `present()` knows how to read back. Adding a
state-specific variant or a fourth document type is a new definition file, never
a change to the builder (ARCHITECTURE §5.3).

Four modules carry the rules, and everything else paints:

| Module             | Owns                                                                                        |
| ------------------ | ------------------------------------------------------------------------------------------- |
| `visibility.ts`    | which questions are being asked right now (`visibleWhen`)                                   |
| `present.ts`       | what one stored ANSWER reads as — codes to labels, dates to prose, a signature to its image |
| `documentModel.ts` | what the DOCUMENT is made of — sections, headings, blocks, cover, footer                    |
| `validate.ts`      | whether it can be locked, in the same code the server runs                                  |

`buildReportModel()` is pure and holds no React, so the Convex Node action, the
browser and a vitest all build the identical model. Both painters — the DOM one
in `ReportDocument.tsx` and the react-pdf one in `pdf/ReportPdf.tsx` — do
nothing but draw it. They used to decide these things separately, and two
painters agreeing by hand is how a PDF comes to disagree with the screen it was
approved on.

## Where answers come from

Never re-ask what the system knows — but always print it. Three classes, and
the difference matters on a document someone signs:

- **Bound** — printed from a record, never stored in `data`. The client's name
  and phone, the site address, the business block. A `derived` field. Live while
  it is a draft, frozen into `contextSnapshot` at finalise, so renaming a client
  next year does not rewrite a report issued this year.
- **Fact** — read off a record into `data` at create, then editable and printed
  as-is: the job's date, `jobs.startedAt` (only on jobs that reached the
  retired In Progress status), the assigned technician, the first
  treatment row from the job type. Not marked, because asking a technician to
  confirm what their own client record says is a tax on being helpful.
- **Suggestion** — something the app worked out: the forecast weather, a booked
  start time, answers copied from the last visit, a service's usual treatment.
  Carries
  `reports.prefill[key]`, renders as a dashed "Suggested" chip, blocks finalise
  until confirmed — and pressing `Next` on its section is the confirmation. A
  guess never prints under a signature.

`seedFromContext()` decides all of it, on the server, at create. The GPS field
is the one client-side exception: `auto` takes a reading when the question is
first shown, but only where the browser already holds a granted permission.

Suggestions are only seeded for a caller that says it can show them
(`reports.create({ suggestions: true })`, and the same on `restartDraft`). An
installed app still running an older build does not know what a suggestion is,
so it could never confirm one, and finalise would refuse every report it started
from a job. It gets the facts and none of the guesses instead.

## What the business owns

The forms are reproduced word for word, which means their wording is not the
business's to change. Three things are — and each one is the difference
between a form that fits this business and one it works around.

**Option libraries** (`convex/optionSets.ts`, Settings › Reports). The
nineteen vocabularies the forms draw on: products, treatments, application
methods, what a next visit interval may say, how a building is described. An
owner adds, renames, reorders, stars the usual few, stops offering one, or
resets to the form's own list. Owner only: a vocabulary prints on every
technician's signed documents.

- **Renaming rewrites open drafts** in the same transaction, including inside
  repeater cells (`rewriteDraftsForRename`). Inline rather than scheduled,
  because renames chain — A→B then C→A — and jobs running out of order cannot
  tell an original A from a C renamed a moment ago.
- It is **best-effort against a technician editing that draft right now**;
  their next save carries the old word back. Said out loud in the settings
  copy rather than solved with a locking scheme a one-technician draft does
  not need.
- **Pinned values cannot be renamed.** A template that matches an option by
  value — a locked item, an exclusive one, an answer a `visibleWhen` tests —
  would have its behaviour changed, not its wording. `pinnedValues()` collects
  them from the built-ins _and_ the business's own templates; the editor greys
  them rather than letting the mutation refuse afterwards. None of the three
  Pest M8 forms pins anything today: they print these lists and nothing more.
- Finalised reports are never touched. They carry their own frozen copy of
  every list inside `templateSnapshotId`.

**One policy** (`businesses.requireReportToComplete`, Settings › Reports) — a
job whose type has a form cannot be marked complete until its report is
_finalised_. Off by default, because it is a policy and not a fact: plenty of
jobs issue no report. A draft does not satisfy it — "there is a half-filled
draft somewhere" is the state it exists to catch — and a job type
`suggestTemplate` has no form for is never held up, because a quote visit
blocked at Complete is how a business learns to switch a policy off.

**Template settings** (`convex/templateSettings.ts`) — cover title and
subtitle, the footer's form name, and which of the technician's signatures a
report needs before it can lock. **A client's signature is never required** —
not by a form, a clone or these settings (`withOptionalClientSignatures`,
applied where a draft's template is resolved, so the builder and `finalise`
agree). That is the whole writable surface; email is not part of it. A
delivery's subject is computed per report (`deliveries.subjectFor`) and its
recipients come from the form's own semantics, with the business's blind copy
from `businesses.reportCopyEmail` — a business column, not a template one.
Anything that would change a question or an answer is on the other side of the
line: a clone.

**Since 1 Oct 2026 the client is not asked to sign at all**, while
`CLIENT_SIGNATURES_SHOWN` (`src/lib/reportTemplates/settings.ts`) is `false` —
the app's switch, not a business's setting. A report not yet locked leaves out
every pad the client signs, and a section holding nothing but the client's
sign-off — Termite §8, Timber Pest §9, or a clone's copy of either — so the
Termite certificate's terms print as §8; a business's own section loses only
the pad, unless the pad is all it holds (`withoutClientSigning`). A pad the
draft already holds a signature in stays. `finalise` freezes the form as the
draft showed it (`freezeTemplate` with `atLock`); a report already locked keeps
whatever it was locked with, and the snapshot backfills freeze the whole form.
Nothing stored is deleted, so setting the switch back to `true` brings the
client's part back on every draft. Ship the backend first when switching it
off, and the app first when switching it back on: the side that shows the
client less goes first, so a draft is never locked with a client's section
nobody was shown.

**Phrases** (`convex/snippets.ts`) — saved wording for the long-answer boxes,
of which the three forms have twenty-eight, twenty-three of them on the Timber
report alone. Any member may add one, which is the difference from an option library:
a library IS the answer, a controlled vocabulary printed as a chosen value, so
only an owner changes it; a phrase is a head start on an answer the technician
could type anyway. Tapping one **adds** it to what is written rather than
replacing it — the standard wording and the one thing that was different about
today are both wanted.

## Fewer taps the second time

Two mechanisms, both of which cost nothing to set up.

**What a picker offers first.** `optionSets.usual` unions the business's own
`usual` flags with `memberships.reportPrefs.recent[key]` — five deep, per
member, learned when a picker closes rather than on every tap — and the sheet
puts them under "Usually" above the rest of the list. Per member because the
list a rodent technician reaches for is not the termite crew's, and neither
should have to say so in Settings.

**Copy from last visit.** `reports.lastAtProperty` reads the 40 newest reports
at the address, keeps the ones `canCarryFrom` allows — finalised, not deleted,
the same form AND the same revision of it — and ranks those by when they were
_signed_ rather than started. The overview then offers what is still worth
taking, by name.

The bound is applied before the filter, so at a site with weekly service
reports an annual inspection can fall outside the window and simply not be
offered. Narrowing it wants a `by_property_template` index, which is a staged
index on a populated table and therefore a deploy of its own.

The revision check is the one that matters for correctness: a report signed
before the verbatim rewrite holds v1's strings, and carrying those into a v2
draft would put answers in no list the form offers onto a document somebody
signs. The
form decides what may be carried: a field says `carryOver` when its answer is
about the PLACE — what gets treated, what was found, how the house is built —
and stays silent when it is about the DAY. Dates, times, weather, GPS,
comments, photos and signatures are never carried, because a stale one under a
signature is worse than a blank: a blank reads as unanswered, "Sunny, 9:15 am"
reads as observed.

**Several technicians** (six changes plan R5, 17 Dec 2026;
`src/lib/reportTemplates/technicians.ts`, `convex/lib/reportPeople.ts`). A
form's first `member` field names the technician, who signs, alone, as before
(D3); the people who worked beside them are kept in the answers under
`<key>__also`, a list of membership ids, so autosave, merging, the kept copy
and amending carry them like any answer, and a phone on an older build leaves
the list alone. A new report on a job starts with everyone on it (D2): the
technician as before, everyone else beside them. A Service Report prints each
with their licence under "Technician's Name"; a certificate or an inspection,
legally its one licensed person's, prints them as "Assisted by" (D4,
`assistsOnly`). Only the named technician is checked as a regulated
document's holder. A writer may add anyone on the report's job or anyone they
could book (`canDispatchTo`, the rule for "Also going"); anyone else is left
off on save (`tidyAlso`), and the picker never offers them. Everyone a report
names other than its author has a `reportPeople` row, kept in step on create,
save, finalise, amend and form upgrade: they may open it, and their Reports
list (or the owner's Technician filter for them) adds it, from
`reports.listNamed`, merged into the pages in order (`src/lib/mergeNamed.ts`).
Not yet: the list's counts and its search still count the author's reports
only.

**A service's usual treatment** (Settings → Job types → a service, or a
finished report's "⋯ → Make this the usual for …"; `jobTypes.usualTreatment`,
`lib/usualTreatment.ts`). Rows of the four lists a treatment table's columns
choose from (`optionsFrom`: treatments, products, quantities, methods) — kept by
list rather than by form or revision, so the Service Report and a business's
own form with the same columns share one, and a republished form keeps it. At
create, a job's services' usual rows (in the order the label lists them, shared
rows once) fill the table as a `usual` suggestion, keeping only answers the form
offers now; a treatment the job ticks that no usual row has gets its own row,
blank beside it, as before. With no usual set, the table starts as it always
did. Copying from the last visit _replaces_ an unconfirmed usual table rather
than filling around it (`carryOverFrom`'s `replaceable`): the same house's
treatment is the better guess than the job type's. Once confirmed it is the
technician's, and the copy leaves it alone. Decided 17 Dec 2026 (the six
changes plan, D5/D6): the usual fills every new report, last visit wins when
asked for, and passing the section confirms it, as every other suggestion.

Everything copied lands as a `lastVisit` suggestion, so it is still confirmed
before it prints, and nothing is copied over an answer already given. The
mutation hands the patch back as well as writing it — the builder holds the
answers in its own state and autosaves them wholesale, so a patch it does not
know about is one its next save erases — and the builder flushes immediately,
or the copy sits in the draft mirror and greets the technician with a restore
prompt.

## Finalising

`reports.finalise` is the only one-way door in the app.

1. Re-validates everything the browser validated, in the same `validateReport`,
   and refuses with `REPORT_INCOMPLETE` carrying the issue paths.
2. Freezes the wording: the resolved template is content-hashed into
   `reportTemplateSnapshots` and referenced by `templateSnapshotId`. Reports
   finalised against identical wording share one row.
3. Freezes the records into `contextSnapshot`, including the business's names
   and logo.
4. Allocates `reportNumber` from `businesses.nextReportNumber` — at finalise,
   not at create, so a draft abandoned in a van does not burn a number from a
   sequence a client may quote back.
5. Schedules `reportPipeline.afterFinalise`.

Afterwards the report renders **only** from its own snapshots. A finalised
report is never edited.

## Correcting one

`reports.amend` is how a mistake on a signed document gets fixed: it starts a
NEW report carrying the **same `reportNumber` at the next `version`**. The
original is marked `supersededByReportId` when that correction is
**finalised**, not when it is started — until then the original is still the
document the client holds, and a correction abandoned half-way must not leave
it saying it was replaced by a draft that no longer exists. Both ends say so on
screen — the replaced one so nobody works from it, the replacement so its
reason travels with it rather than sitting in an audit log nobody reads. The
footer's `Version:` line is what tells the two apart on paper.

Who may correct a document is not who may read it: the person who signed it,
or someone with `business.manage`. Being able to _see_ the team's certificates
is not permission to reissue one under your own name.

The answers come forward so the correction is the edit rather than the whole
form again. Three things deliberately do not:

- **The signature.** It was applied to a specific document, and moving it to a
  different one is forgery with extra steps. The amendment is signed again —
  which also means it cannot be locked until somebody does.
- **The lock.** An amendment starts as a draft and is finalised like anything
  else. Amending never unlocks the original.
- **The deliveries.** What the client was sent stays sent; re-sending is a
  decision about the new document.

Photographs _are_ carried: they are evidence of what was on site that day, and
the day has not changed. The rows are new and point at the same stored files,
which is one reason deleting a draft never deletes a stored file (see
[Deleting a report](migrations.md#deleting-a-report)).

A correction stays on the form revision its original was signed on, so a
correction of a report written on an older form is not offered "Switch to the
new form" or "Start again" — the second would issue it as an unrelated report
with a number of its own.

A report that has already been superseded cannot be amended again
(`ALREADY_SUPERSEDED`) — that would fork one number into two live documents.
Amend the current version instead. Nor can a second correction be started
while one is open (`AMENDMENT_IN_PROGRESS`); the page links to the open one
instead of offering the button. Finalising re-checks both, so two corrections
can never both supersede the same document.

## Deleting one

A correction keeps the record and fixes it; deleting throws the record away,
so it is the owner's call and nobody else's (`reports.softDelete`,
`business.manage`). It is for the report that should never have existed: a
test, a duplicate, one locked against the wrong client. The confirm points a
report that is only wrong at a correction instead.

- **One number, one document.** Deleting any version of a report deletes every
  version of its number, and a correction still being drafted. The others are
  marked `deletedWith` the one deleted, so Recently Deleted shows one row, and
  Restore or Delete now on it does all of them.
- **Thirty days in Recently Deleted,** then the nightly purge. Deleting for
  good takes the rows, the PDFs the server drew and the email history — never
  a photo's or signature's file, for the reason under
  [Deleting a report](migrations.md#deleting-a-report).
- **What was sent stays sent.** An email still queued is marked not sent
  instead of going to the client after the report has been deleted.
- **Written down** on every version — deleted, restored, Delete now — and
  those rows outlive the report. The nightly purge takes a finalised report
  only when the last word on its history is that delete.
- **Every open correction goes too,** of any version: one left behind would
  outlive the document it corrects. For the same reason a correction restored
  from the Recycle bin after its report was deleted goes to that report in
  Recently Deleted, and one whose report has since been replaced or deleted
  cannot be restored on its own.

Draft deletion is unchanged: whoever may edit a draft may delete it.

## Drawing the PDF

`reportPipeline.renderIfNeeded()` is the single path, and every caller goes
through it: the pipeline scheduled at finalise, the finished report's page
as it opens, the viewer, a download, an email send.

- `internal.reports.claimPdf` takes the job, or reports that the file is
  already current, or that someone else holds it. A caller who arrives while a
  render runs waits for it — tapping Download a second after Finalise is the
  normal case. A claim that never settles goes stale after five minutes.
- Every rendered file becomes a `reportPdfs` row with the renderer and template
  version that drew it. Superseded files are kept: a client emailed a report in
  August must still be shown the file they were actually sent.
- The drawing itself is `lib/drawReportPdf.tsx`, shared with the lighter copy
  a report too big to email is sent as (see "Sending it"). That copy is a
  `reportPdfs` row too, `variant: 'email'`, which the report's pointer never
  moves to — so the newest row is not necessarily the report's PDF.
- `RENDER_VERSION` in `convex/reports.ts` is the painter's version. Bumping it
  re-renders every report on its next open, which is how a fix to the document
  reaches files already drawn.
- A scheduled action runs with **no identity**, so it reads through
  `internal.reports.getForRender` and `photosForRender` rather than the public
  queries, which would refuse it.
- A draft can be rendered too, through `reportPdf.preview`: the same document
  stamped `DRAFT` on every page, one per report, deleted the moment the real
  one exists.

## The page

The anatomy `fidelity.md` refers to, matching the document the client already
receives. Layout differences from the vendor's output are logged in that file's
**Layout decisions** table.

**Cover** (`pdf/CoverPage.tsx`) — a portrait page, the landscape front-page
photo banded across the top ~46%, a white wave cut through it with a grey
trailing curve, the logo, then a red rule, the form's title at 38pt, a second
red rule, the subtitle, the full site address and the date the form records. No
photo: the band is a red gradient rather than half a page of white.
`objectFit: cover` here and only here — this is a designed band, not evidence.

**Every body page** (`pdf/layout.tsx`) — the logo left and the business block
right, both `fixed`; at the foot, the form name and `Page N of M` over a 1.5pt
red rule, then `Submitted by: … @ 11:35:53 28 Aug 2026`, `Version:` and
`Submission ID:`. Those three labels are the source form's, over PestM8's own
values.

**The logo** is drawn `contain` in a box: 240 × 63pt on the cover, 160 × 42pt at
the top of every page — as tall as the business block beside it. A wide lockup
fills the width and a square mark the height. Until Sept 2026 the boxes were
132 × 34 and 76 × 30, which left Pest M8's lockup about 3mm tall and its tagline
a smudge. The painter draws only PNG and JPEG: a GIF or a WebP is skipped
without a word, which is how reports locked with Pest M8's old GIF logo printed
none. Settings now only ever stores PNG or JPEG (`src/lib/images/prepareLogo.ts`,
`convex/lib/businessLogo.ts`): a PNG whenever the logo has any transparency, since
a JPEG turns clear pixels black, and trimmed to its artwork so it fills its box.
A report prints the logo it was locked with, for good. `RENDER_VERSION` was not
bumped for the bigger boxes, so a file already drawn keeps its layout: a redraw
would move each page's content under the markup drawn on it, and redraw a report
finalised before `contextSnapshot` existed with the business as it is now.

**First body page** — a solid red title band, `{brand} {form name} for {year}`
with the document's date fenced off at its right end. The AS forms print their
own header lines and standards reference instead; a band above them would say
the same thing twice.

**Sections** — red 15pt headings in the form's own case, red bold sub-headings
for a `heading` block, notes in a hairline-left inset (`important` gets a red
rule and a bold `IMPORTANT:`; `statement` is set in Helvetica-Oblique). Nothing
forces a page break except the terms: the vendor's per-section breaks left pages
two-thirds blank.

**Answers** (`pdf/tables.tsx`) — a 38/62 split, the label column tinted
`#FFF2F2`, dotted separators, each row `wrap={false}` so a label is never
orphaned from its answer. A toggle or choice whose template declares a flagged
answer gets a 5pt bar: green when it is not the flagged one, amber when it is,
red for `semantic: 'safetyGate'`. A Yes/No (`toggle`) goes further: its answer
itself is bold green (`greenInk`, 5.1:1) or red after a drawn ✓ or ✕
(`answerVerdict`, by meaning, never by the word), and its flagged bar is red
to match. The marks are `Svg` paths, as Helvetica's WinAnsi has no ✓ or ✕.
Since 17 Dec 2026; `RENDER_VERSION` was not bumped, so files already drawn
(and sent) keep the old look. A repeater is lifted out of the row flow into
its own table with a red header row that repeats across a page break.

**Evidence** — photos at their own aspect inside a 240pt height cap, three to a
row for portrait sets and two for landscape, chunked in JS so a twelve-photo
set cannot be clipped off the page. Signatures print the drawn image with the
signer named beneath.

The plan had those column counts the other way round; the arithmetic decides
it. A 4:3 portrait at 3-up is 163.76 x 218.35pt and fits under the cap; at
2-up it would want 250 x 333, hit the 240 cap, and letterbox inside a box
taller than the picture.

**"Uncropped" is asserted, not assumed.** A centre-crop removes the very thing
a photo was taken to show, and it does it silently — nothing in the text layer
or the image count would notice. `ReportPdf.test.tsx` reads each drawn image's
CTM back out of the rendered PDF: a square source in a 163.76 x 218.35pt tile
is drawn at 163.76 under `objectFit: 'contain'` and at 218.35 under `'cover'`,
so the drawn width alone separates them. Flipping the property fails the test
at exactly that number.

**Rule 8** — a signed document omits what was never answered, and now also the
sub-heading left standing over nothing and the section left with nothing at
all. A draft still shows the em dash, because the technician needs to see what
is open.

### Two things react-pdf will catch you with

- `lineHeight` resolves against the font size **on its own style object**, and
  the default is 18pt. `{ lineHeight: 1.4 }` on a wrapper with no `fontSize`
  double-spaces every wrapped paragraph in the document. Always state them
  together.
- A `lineHeight` on `Page` itself breaks `fixed` + `position: absolute`, and the
  footer silently renders nothing. It lives on a body wrapper instead.

## Sending it

A send is a `reportDeliveries` row, written before the provider is called and
naming the `reportPdfs` row it attached. That is what makes "which file did the
client receive on 28 August?" answerable once the renderer has moved on.

- **Who it goes to** comes from the form, through the semantics rather than the
  labels: `sendCopyToClient` means the client's address, `emailTo` means
  whatever was typed into the form's own "Email Report To". `finalise` opens
  those deliveries in the same transaction that locks the report, and the
  render pipeline sends them once there is a file to attach — within seconds,
  so **locking is what emails it**. The form's own question says as much
  ("…when you submit this form?").
- **Said before and after.** The sheet that locks a report says who it is
  about to be emailed to and where the business's copy goes, worked out by
  the same rule `finalise` applies (`src/components/reports/lockEmail.ts`),
  and the client's copy can be switched off there. The finished report's page
  then lists each send under Email (`ReportEmails`): "Sending…", then who it
  went to — or why it did not, including a row still queued minutes later,
  which is not on its way — with Send again on one that did not go.
- **The business keeps a copy of every one.** Its Business copy address
  (`reportCopyEmail`, Settings → Reports), else its business email, rides on
  every report email as a **bcc** (`lib/recipients.businessCopyAddress`,
  `blindCopy`): the one a form asks for at finalise and the one from the Send
  button alike. Blind, so the client sees only who it is for and a Reply All
  never reaches it; not added when that address is itself a recipient; and
  not swapped for the business email when a Business copy address can never
  be delivered to. Recorded on the row as `bcc`. Rows from before 29 Sept 2026
  carried the copy as a visible `cc`, and only on sends at finalise.
- **Only a finished report.** `deliveries.request` refuses a draft
  (`REPORT_NOT_FINALISED`), `finalise` opens its deliveries in the locking
  transaction, and the sender (`email.deliver`) checks again, so no path
  added later can email a draft by forgetting to ask.
- **Who may send where.** Anyone who may send a report may send it to any
  address that can receive email; nothing waits for an owner's approval.
  Until 29 Sept 2026 a technician's email to an address that was not on the
  client record waited as `pendingApproval` for an owner — and no screen ever
  called `deliveries.approve`, so it waited forever while the Send sheet said
  it would go. Now such an address goes with the rest (at finalise, in the
  same email as the client's copy), and the row records it in
  `newAddresses`. The Send sheet says "Not on the client’s record" under it
  before Send, and the lock sheet asks for a second look ("…isn’t on the
  client’s record — check it’s right"), because a compliance document
  emailed to a typo is simply gone. The client's _contacts_ count as on file only for someone who may see
  that client — the report's author, anyone with `clients.directory`, or
  anyone with a job there. Reading a report is not the client-directory gate,
  so for anyone else a contact's address is simply new, and
  `deliveries.known` does not read it out. The sends still held on 29 Sept
  2026 were marked as not sent by a one-off migration rather than emailed
  days late (`migrations.md`).
- **Who asked, and where it is written down.** Every delivery names the
  person who asked for it: whoever pressed Send, or, for the copy the form
  asked for, whoever finalised it with the box ticked — and the account they
  were working in, when it was not their own (`onBehalfOfMembershipId`). Both
  count toward that person's limit. Every outcome is a line in the report's
  Logs too — `report.email.sent`, `.failed` and `.bounced` — carrying who it
  went to, the business's copy and any new address. A failure is written in
  words with what to do next, whether Resend refused it or the PDF could not
  be drawn or attached; Resend's own reply goes to the deployment's logs and
  rides on the Logs line, out of sight. Once Resend has taken an email,
  nothing afterwards marks it failed: that would have someone send the client
  a second copy. So an owner sees each send three ways: the finished report's
  Email list, its Activity, and the blind copy in the business's own inbox.
  (Until 30 Sept 2026 these were the report's Email and Logs tabs; failure
  words stored then still say "the PDF tab" or "the Email tab", and the page
  rewords them as it shows them, `reports/deliveryWords.ts`.)
- **How many.** Twenty emails and fifty addresses per member per hour
  (`lib/sendLimit.ts`), counted from the delivery rows themselves — they are
  already the exact record of every send, so a separate token bucket would be
  a second, less accurate account of the same events. It holds on both paths.
  The Send button is refused (`SEND_RATE_LIMITED`). A lock over the limit
  still locks, and its email is written down as not sent, and why, instead
  of queued: with no approval step, a loop of locks would otherwise mail
  whoever it liked from the sending domain every business shares.
- **What it looks like** (`lib/reportEmail.ts`, `lib/emailTheme.ts`). The
  business's letterhead — its logo, or its name — then what is attached, for
  where, and the facts the lock sheet reads back, with a plain-text copy beside
  the HTML. The logo is the business's **as it is now**, like the from-name;
  the attached PDF keeps the one its report was locked with. It travels on its
  own white card (`logoEmail`): the Gmail app and Outlook for Windows darken an
  email by inverting its colours and never its images, so a transparent logo
  with dark lettering would vanish there. Mail apps that follow the email's
  own dark styling (Apple Mail, Outlook for Mac and phones, Outlook.com via
  `[data-ogsb]`) get a dark card instead, and the business's light-lettered
  logo when it has one (`logoOnDark`). Width and height are attributes as well
  as styles, since Outlook for Windows reads only those; a logo stored before
  cards existed is sized from its file's header (`lib/imageSize.ts`). A logo
  that cannot be found or sized never stops an email: the name heads it.
- **What "Sent" means.** That Resend accepted it. The webhook at
  `POST /resend/webhook` moves a row to `bounced` when it did not land, and
  clears the report's `emailedAt` if no other delivery of it survived — a
  report the client never received is not a sent one.
- **A report too big to email goes as a lighter copy** (since 30 Sept 2026).
  A report's PDF is its photos — react-pdf copies each JPEG in unchanged —
  and a 53-photo job came to 33.7 MiB, which no email carries (Resend stops
  at 40 MB after base64; many mail servers at about 10 MB). So when a
  report's own PDF is over `EMAIL_BUDGET_BYTES` (6 MiB, about 8.6 MB on the
  wire), the email attaches a copy of it instead: the same pages, drawn by
  the same `lib/drawReportPdf.tsx` from the same record, with every photo but
  the cover re-encoded smaller.
  - **How small** (`lib/emailFit.ts`). The lightest touch that fits: from
    every pixel at quality 85 down to 600 px on the long edge (about 200 dpi
    as printed), chosen from a sample of eight photos encoded once at a
    reference size — at a fixed quality a JPEG's size follows its pixel
    count — then one pass over them all. The 30 Sept report goes at 1000 px,
    330 dpi, 5.7 MiB. A report that does not fit even at the floor (about
    150 photos) fails as before, "too large to email, even with its photos
    made smaller".
  - **How** (`lib/emailCopyBuild.ts`, `lib/imageCodecs/`). mozjpeg and a
    Lanczos resampler in WebAssembly, embedded in the bundle
    (`scripts/embed-image-codecs.mjs`) — not sharp, a native binary reported
    to fail to load on Convex's runtime. A photo is turned upright by its EXIF
    first (react-pdf honours that flag), never enlarged, and sent as it came
    if it cannot be read or would not shrink by a tenth. The copy's layout is
    the original's, from the recorded photo sizes.
  - **Checked before it goes.** react-pdf skips an image it cannot read
    without a word, so the copy must hold as many images as the original
    (`/Subtype /Image` counted in both, less photos that came out
    identical), or it is not used. A copy that takes longer than about four
    minutes is abandoned the same way.
  - **Made once, kept** (`convex/emailCopy.ts`, `convex/emailCopies.ts`). A
    `reportPdfs` row with `variant: 'email'`, its `sourceStorageId` (the
    original it was made from) and `photoEdge`. `reports.pdfStorageId` never
    moves to it: the report's own PDF, in the app, shows every pixel. Made at lock for every
    report over budget, so a later Send is instant; otherwise by the first
    send. Always attached from storage, never drawn for a send, so a retried
    send is the same payload under its idempotency key. A re-render (a new
    painter version) makes a new original, and the next send a new copy.
  - **Said before and after.** The lock sheet and the Send sheet say the
    email carries smaller photos (`deliveries.known.largeForEmail`); the
    report's Email list, in each email's sheet ("Photos made smaller to fit
    an email"), and its
    Activity line (`lighterCopy`, `photoEdge`) say so after. The email itself does not: a
    line inviting "can I have the full size?" is work for the business.
  - **Checking a deployment.** Two internal actions, both read-only.
    `emailCopy:engineCheck` runs the codecs on a picture made on the spot.
    `emailCopy:dryRun`, given a `reportId`, reports what that report's copy
    would be — tier, size, timings, images — and stores nothing.

### Configuring it

Prod (`rare-retriever-156`) sends from the verified domain `pestm8.com.au`;
dev and e2e have no key, so sending there fails with `EMAIL_NOT_CONFIGURED` by
design. A copy the form asked for at finalise is still recorded as a queued
delivery on an unconfigured deployment. Nothing is
scheduled to send it (that could only throw), and the report's history says it
is waiting for email to be set up rather than letting "Queued" read as a
promise. Those rows are not sent retroactively once email is set up; the report
is sent again from its send sheet. `lib/emailConfig` is the one definition of
"configured" that the sender, the pipeline and that history all read:

| Variable                    | What it is                                                                                                                                                                                                    |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `RESEND_API_KEY`            | The business's own Resend key                                                                                                                                                                                 |
| `RESEND_FROM_EMAIL`         | Where reports come from (`info@pestm8.com.au` on prod). A bare address on a verified domain. Required: Resend rejects a `from` that is a bare display name, and the business's own address goes in `reply-to` |
| `RESEND_ACCOUNT_FROM_EMAIL` | Where account email comes from (`noreply@pestm8.com.au` on prod): password-reset links, "your password was changed" and "Xero is connected" (`convex/accountEmails.ts`). Not needed for reports               |
| `RESEND_WEBHOOK_SECRET`     | The `whsec_…` for the endpoint, registered in Resend against this deployment's `.site` origin                                                                                                                 |

Set them with `npx convex env set`, and confirm the deployment first —
`.env.local` points at dev.

The webhook signature is verified by hand (`convex/lib/svix.ts`) rather than
with the `svix` package: this runs in Convex's default runtime, where Web
Crypto is already there. The parts that are easy to get wrong — the timestamp
window in both directions, checking every offered signature rather than the
first so a secret rotation does not drop half the messages, a constant-time
compare — are the parts `svix.test.ts` exercises. That is the deal one makes by
not taking the library.

## Testing it

- `src/components/reports/pdf/ReportPdf.test.tsx` renders the real component
  through the real renderer under Node and reads the text layer back.
  `PDF_OUT=<dir> pnpm vitest run ReportPdf` writes the files out to look at.
- `src/lib/reportTemplates/fidelity.test.ts` compares every template string
  against the machine-extracted source corpus, both ways: nothing omitted,
  nothing invented.
- `seam.test.ts` pins the v1 snapshot hashes that finalised reports dereference.
- `e2e/pdf.spec.ts`, `reportPdf.spec.ts` and `reportSnapshot.spec.ts` assert the
  delivered file: its text, its cover, its images and its frozen wording.
- `e2e/optionSets.spec.ts` and `e2e/snippets.spec.ts` cover what the business
  owns, and `e2e/reportFill.spec.ts`'s "second visit" tests cover the return
  visit end to end. The access rules live in e2e rather than convex-test,
  which has no Better Auth component and so cannot answer "who is asking".
