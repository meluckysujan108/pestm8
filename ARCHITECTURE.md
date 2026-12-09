# PestM8 — Architecture & Product Requirements
**Version:** 2.0 (supersedes Draft v1)
**Owner:** Sujan
**Date:** August 2026
**Design source of truth:** `PestM8_dc.html` (design-partner-validated screen inventory)

---

# Part 1 — Product Foundation

## 1.1 Problem
Small Australian pest control operators (2–15 people, mixing employees and independent subcontractors) choose between generic field-service tools that aren't pest-specific (ServiceM8, Jobber), pest-specific tools priced for larger operators (PestPac, Nexus, Formitize), or nothing at all — wall calendar, paper chemical logs, manual Xero entry. The design-partner owner's exact words: nothing is both genuinely niche to pest control *and* affordable for a small operator.

## 1.2 Product definition
A calendar-first job scheduling and compliance-reporting tool for small Australian pest control businesses. Visually modeled on iOS Calendar for zero learning curve. Two structural decisions distinguish it from every competitor:

1. **Per-subcontractor Xero routing** — each subcontractor invoices the client through their *own* Xero organisation, not a shared business ledger.
2. **Australian-standard report generation** — AS 4349.3, AS 3660.2, and APVMA record-keeping built as first-class document templates, not a generic form builder.

*Amended (2026-10-06):* the first decision now splits contacts from invoices. **Contacts:** every Xero organisation connected in a business — the business's own, which the owner connects, and each contractor's or subcontractor's own — receives the whole client book and every change after that, so whoever does the work can invoice any client from their own books. Leads wait until their first job is booked, and nothing in the Recycle bin is sent. It is one-way, PestM8 → Xero, and PestM8 never deletes or archives anything in Xero. **Invoices**, a later phase, still go to the job lead's own organisation, as this decision always said. The product owner chose the whole book on this date, over the draft's narrower rule of sending a member only the clients of jobs they lead (`docs/xero-contacts-plan.md`). How it is built is §4.5; how it is run is `docs/xero.md`.

## 1.3 Roles
| Role | Scope |
|---|---|
| **Owner** | All jobs, all calendars, team management, tenant settings. Terence in the design-partner tenant. |
| **Subcontractor** | Own jobs only by default. Can be granted "can view all jobs" per-person by the Owner — grants read visibility of property history, never edit rights on another person's booking. Kevin in the design-partner tenant. |
| **Office/Admin** | Deferred to v1.1 pending owner input (see §7 open questions). |

## 1.4 Compliance boundaries (these are product decisions, not footnotes)
- **No contractor hours, timesheets, or rostering — ever.** Australian sham-contracting law penalises arrangements where an independent contractor is treated like a rostered employee (penalties reaching ~$93,900 per breach, plus back-paid super and personal director liability). These features are deliberately absent. Surface this in the UI and marketing as a designed property.
- **Per-subcontractor Xero** is the positive expression of the same principle: independent invoicing under their own ABN is evidence of genuine contracting.
  *Amended (2026-10-06):* it still is. A member's Xero is theirs: only they connect or disconnect it, the owner sees which organisation it is (Team → the member, read-only) and cannot disconnect it, and invoices (later) go to the lead's own organisation. Removing a member disconnects it, so the book stops reaching the Xero of someone who has left. What changed is contacts (§1.2): the whole client book is copied into a member's organisation too, including clients they never serviced, and it stays there after they leave — PestM8 cannot remove anything from someone else's books. That is a disclosure of the business's clients to another business (APP 6), so it is said before Xero's sign-in on the connect page, recorded in the audit log with the wording's version (`disclosure: 'whole_book_v1'`, `termsVersion`), said again when the owner removes a member who has one, and stated publicly on `/terms` and `/privacy`. Those two pages are drafts for the owner to approve, with advice; a contractor agreement should say what happens to the copies when they leave.
- **The durable notice cannot be fully automated.** AS 3660.2 / NCC require a physical notice fixed to the building. The app generates the label text; fixing it is a human step, tracked as an explicit manual follow-up task.

---

# Part 2 — Design System (extracted from `PestM8_dc.html`)

> *Amended (2026-09-26):* how to build with this system — which component,
> which token, every screen state, the copy rules — is now
> [`docs/design-system.md`](docs/design-system.md), which is checked against
> the code. This Part stays as the record of why the tokens and screens are
> what they are; where the two differ on how to build something, the guide wins.

## 2.1 Tokens
```
Colour — light / dark. Both themes ship; the app follows the OS unless the
person picks one in Settings → Appearance (§2.2). Only these raw tokens are
re-declared per theme, so nothing else in the system is themed twice.

                 light                  dark
  --ink          #1C1C1E                #FFFFFF    primary text
  --ink-2        #3A3A3C                #E5E5EA    body text
  --muted        #8E8E93                #98989F    secondary text
  --muted-2      #9B9BA1                #8E8E93    section labels
  --hairline     rgba(60,60,67,.10)     rgba(235,235,245,.14)
  --hairline-2   rgba(60,60,67,.07)     rgba(235,235,245,.08)
  --surface      #FFFFFF                #1C1C1E    cards
  --surface-2    #F2F2F7                #2C2C2E    inset cards
  --surface-3    #F4F4F8                #2A2A2C    input fill
  --canvas       #EDEDF1                #000000    app background
  --fill-track   rgba(118,118,128,.08)  rgba(120,120,128,.28)  segmented track
  --chrome       rgba(255,255,255,.92)  rgba(28,28,30,.82)     sticky bars
  --scrim        rgba(0,0,0,.30)        rgba(0,0,0,.60)        sheet backdrop
  --red          #FF3B30                #FF453A    primary action, brand
  --red-fill     #DC2A1F                #DC2A1F    red behind white text (buttons, selected day): 4.8:1
  --blue         #0A84FF                #0A84FF    links, contact actions
  --green        #34C759                #30D158    success
  --amber        #FF9F0A                #FF9F0A    warning accent
  --amber-ink    #985B00                #FFB340    warning text (was #B26B00: 3.98:1)
  --amber-bg     #FFF8EC                #2A1E0A    warning surface
  --amber-line   #FFE2B8                #4D3712    warning border

  Job status ramps (Phase 4.3), one per hue, each a -bg / -line / -ink triple:
  --orange-*  Recurring   --red-*   Pending    --yellow-*  Booked
  --green-*   Completed   --blue-*  Invoiced   --purple-*  Paid
  --grey-*    Cancelled
  Every -ink clears 7:1 on its -bg (grey 6.3:1) and every -line 3:1 on the
  card, in both themes — checked against this file by statusColours.test.ts.
  Which status takes which hue is decided once, in src/lib/statusColours.ts.
  --overdue / --overdue-ink = --ink / --surface: overdue carries no hue.

  Three signals share a job card, so each keeps its own form: a solid mark
  with no text is a PERSON (the technician colour, convex/lib/colours.ts —
  the owner sets it in Settings → Team); a bordered tinted pill with a word is
  a STATUS; ink with no hue is OVERDUE; and amber with a pale border stays a
  WARNING. Completed is green since 4.3 — the "raise the invoice" prompt
  lives on Payments' To bill list (More → Payments), which Analytics' To
  bill figure links to. Amended 11 Nov 2026: it was Analytics' Awaiting
  invoice figure, linking to the Jobs list.

  Dark inverts the elevation model: --canvas is black and cards sit *above* it,
  where light has white cards on a grey canvas. --blue and --amber do not move
  because the light palette already uses iOS's *dark* systemBlue/systemOrange.
  Printed surfaces do not follow the theme — the report preview pins itself
  light so it goes on matching the PDF (ReportDocument.tsx).

Typography — -apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Segoe UI', system-ui
  H1 page title      28px / 700 / -.024em
  Sheet title        21–22px / 700 / -.024em
  Metric (large)     36px / 700 / -.032em
  Metric (medium)    32px / 700 / -.032em
  Metric (small)     26px / 700 / -.024em
  Row title          16–17px / 600 / -.015em
  Body               15px / 400
  Secondary          13–14px / 400
  Section label      11px / 700 / .07em / uppercase
  Tab label          10px / 600
  Mono (notice/PDF)  ui-monospace, SFMono-Regular, Menlo

Radius     card 18–22px · input 12px · segmented 8–9px · pill 100px · sheet 22px top
Elevation  0 1px 2px rgba(16,17,26,.04), 0 10px 24px -16px rgba(16,17,26,.26)
Red button 0 1px 2px rgba(255,59,48,.22), 0 8px 18px -10px rgba(255,59,48,.55)
Motion     sheetUp .26s cubic-bezier(.32,.72,0,1) · fadeIn .2s · button active scale(.975)
Chrome     sticky header + tab bar, var(--chrome) over var(--chrome-filter): blur(40px), light saturate(130%) brightness(1.04), dark saturate(120%) brightness(.7)
Numerals   font-variant-numeric: tabular-nums globally
Shell      max-width 460px centred on canvas
```

## 2.2 Screen inventory
**Tabs (6):** Dashboard · Schedule · Clients · Invoices · Reports · Notes

**Settings:** reached via avatar in header (not a tab), 3 segments — Profile / Team / Preferences

*Amended (reports Phase 6):* a fourth segment, **Reports**, owner-only. It holds the business's option libraries — the nineteen vocabularies the forms draw on — one card per list opening a sheet that adds, renames, reorders, stars the usual few, archives and restores. The forms' wording is reproduced verbatim and is not the business's to change; the lists of answers ARE, and until this existed changing one needed a developer.

*Amended (Settings redesign):* the segments are gone. Settings is now a hub — a grouped list, iOS-style — whose rows each open their own page: **You** (My details, Licence, Two-step sign-in), **Business** (Business details, Team → one page per member, Reports → Answer lists; each row shown only to whoever holds the capability its page needs), About, and Sign out. Old `?seg=` links redirect to the page that replaced the tab. The building blocks (groups with headings outside the card, field rows, the Save bar that shows only while there is something to save, the red last group) are `src/components/settings/ui.tsx`.

*Amended (Appearance moves to Settings):* the header's account button is gone. Its Appearance picker (Light / Dark / System) is now the hub's **Appearance** page, beside About — saved per device, as before. Its "Work in another account" list is now a group near the top of the hub, for contractors and granted subcontractors only; the owner keeps the view menu beside the +. Its Notifications entry was a placeholder with nothing behind it, and was removed with it; a bell comes back in the header when notifications are built.

*Amended (2026-09-29):* the You group's licence row is now **Licences & insurance**. It is one list, with free-text names and no licence/insurance type: "Public liability" sits beside "Pest management", its number is the policy number, and its expiry is the renewal date. Adding one is a single page, **Add new**. It takes the name (a plain field; the name suggestions are gone), the number, the expiry and the photos or PDFs together. Pressing Add uploads the files first, so a failed upload leaves nothing half-made. It then creates the item, attaches the files and returns to the list. Only when a file isn't confirmed in time does it open the item's own page instead. That page says how many files haven't arrived until they do, and what to do if they don't. Leaving Add new part-way makes nothing new and never pulls you back. On an existing item's page, files are still saved the moment they are picked. The report licence number ("On your reports") is unchanged and is still a licence. The route (`/settings/licence`) and the `memberLicences` tables keep their names.

*Amended (2026-10-06):* **Xero.** The Business group gains **Xero**, for the owner: the business's own organisation, showing its name or "Not connected", with an amber "Reconnect" when Xero has stopped accepting the sign-in. The You group gains **My Xero**, for everyone else: their own organisation. The owner has none, because the owner's organisation is the business's. Neither row exists on a deployment with no Xero app (e2e, and wherever the `XERO_*` variables aren't set). Team → a member shows the owner that member's Xero, read-only. Connect Xero goes to Xero's sign-in in the same window, and Xero sends the browser back to the same page, which finishes the connect. Two public pages, `/terms` and `/privacy`, are new: Xero's developer terms require an app to have both, and the connect page links them.

**Modal sheets (5):**
1. Month picker — bottom sheet, month grid, job-count dots, "Today"
2. Job detail — bottom sheet, 92vh max, property/assignment/recurrence/actions
3. Client detail — bottom sheet, contact + job history
4. Template picker — bottom sheet, 3 report templates + job attachment
5. Report builder — full-screen, dynamic field renderer, Save draft / Finalise & lock
6. Report document — full-screen, rendered document preview + PDF export

*Amended (reports Phase 3):* the builder is no longer one scroll. A report opens
on an **overview** of its sections and is filled **one section at a time**, with
the open section in the URL (`?s=<section id>`) so the phone's back gesture
leaves a section rather than the report. On `lg` a standing section rail sits
beside a 720px content column — the page had been stretching every field across
the whole 1280px shell. A seventh sheet joined the list: the **answer picker**,
which a list of more than twelve options opens instead of stacking rows, and
which every cell of a repeating row uses whatever its length.

*Amended (reports Phases 4–5):* three more sheets, all from
`primitives/Sheet.tsx`: the **finalise sheet**, which reads a report back
before it locks; the **send sheet**, which offers the recipients the form
itself asked for; and the **template settings sheet**, where an owner changes
the parts of a built-in form that are theirs. The reports list became a
library — server-paginated, server-searched (client, street, form name or
report number), with a Recently Deleted segment for drafts. The report page's
Email tab is now the send sheet plus a delivery history, and its Logs tab an
activity timeline with actor names.

*Amended (30 Sept 2026):* **a finalised report is one page, not four tabs.**
The owner found the finished report "outdated or weird", not part of the app,
and it was: no header, a segmented control over Form, PDF, Email and Logs (a
document, a card with one button, an action and a record), the Email and Logs
tabs listing the same sends twice, and Issue a correction and Delete under the
whole document on the Form tab. It is now built like a job's sheet
(`src/components/reports/FinishedReport.tsx`): a `PageHeader` with "‹ Reports"
and a "⋯" for the rare acts; the number, address, status pill, client and
day; a drawn likeness of the PDF that opens the viewer, with Send this report
and Share beside it; Answers, the recorded form, a tap away and in the app's
theme; then Email (each send and how it went, with Send again), Details and
Activity (the report's own history; its emails are only under Email). The
header's title is the report's number, the one a client quotes. The viewer gained Send (it closes itself and
opens the sheet), a tappable "Replaced" badge and a direct Save in place of a
one-item menu. Stored failure words that pointed at the tabs ("Open the PDF
tab") are reworded where they are shown (`reports/deliveryWords.ts`), so old
rows read right without a backend change.

*Amended (1 Oct 2026):* **Send names who it is for.** The sheet offered the
client only when the form's "send a copy" was Yes, from the address the
document printed; a technician asked for the report at the door typed an
address the business already held. `deliveries.known` now also returns
`people` (the client from their record as it is now, then their contacts,
by name and role) and `client` (for "Save to the client's record"), both
additive. The client and the form's recipients are chosen unless this report
already reached them; contacts are a tap away. Nobody already reached (or being sent
to) is chosen again, and a form's explicit "no copy for the client" is kept.
The page offers "Send to Jane Nguyen" when nothing has gone, a send opens to
the whole email, and Answers has a "Jump to" select.

*Amended (30 Sept 2026):* **a finalised report can be deleted, by the owner
only.** Clients asked to remove test reports, duplicates and reports locked
against the wrong client, and the product owner agreed. It goes to Recently
Deleted for 30 days like a draft, with every version of its number and a
correction still being drafted (`reports.deletedWith`), and a report's own page
ends with "Delete report" for the owner. Technicians still cannot: keeping
records is the business's duty. `docs/reports/compliance.md` (Retention) has
the terms.

**Cross-cutting:** preview-as banner (sticky, dark, top), toast (bottom centre)

## 2.3 Interaction patterns worth naming
- **Hold-to-call / hold-to-email** — pointer-down starts a fill animation, pointer-up before completion cancels. Prevents pocket-dialling a client mid-job. Uses `onPointerDown/Up/Leave/Cancel`, `touch-action:none`, `user-select:none`. *Amended (Phase 4):* on a job card the same hold sits in a list the thumb scrolls, so there it uses `touch-action:pan-y` instead — the browser may take a vertical drag, and when it does it cancels the pointer, which cancels the hold. A scroll never dials; a still thumb still has to hold. The sheets keep `touch-action:none`.
- **Segmented controls** for all binary/ternary filters — never dropdowns.
- **Week strip with per-subcontractor dots** — colour-coded, so the Owner sees whose day is loaded at a glance.
- **Suburb on list rows, full address in detail/report** — deliberate: schedule scanning wants suburb, legal documents require full street address. The job card follows it too. *History:* a list/board split once had the board card print the full street address; the variants went in Phase 2, and in Phase 4 the card went back to the suburb alone, as the day table's row showed it (the table itself was retired later). Its Map button carries the street address to the maps app, so the address no longer has to be read off the card to be used. The job detail sheet and the report still print it in full.
- **Locked boilerplate blocks** — report disclaimers render in a grey inset card, visibly non-editable.
- **A delivery is a record, not an event** — every attempt to send a report is a `reportDeliveries` row, written before the provider is called and naming the `reportPdfs` row it attached, so "which file did the client receive?" has an answer after the renderer has moved on. `sent` means the provider accepted it; the Resend webhook moves a row to `bounced` later, and the report's Sent bucket with it.
- **A report too big to email goes as a lighter copy** *(30 Sept 2026)* — a report's PDF is its photos, and one of 53 came to 33.7 MiB, which no email carries. Over 6 MiB, the email attaches a copy of the same document with every photo but the cover re-encoded as little smaller as fits (`convex/emailCopy.ts`, `lib/emailFit.ts`), made in WebAssembly (mozjpeg) rather than with a native library, checked to hold every picture the original holds, kept as its own `reportPdfs` row (`variant: 'email'`) that the report's pointer never moves to, and named by the delivery that attached it. The report in the app keeps every pixel. The email does not mention it — a line inviting "can I have the full size?" is work for the business — but the Email tab and Logs do. And photos are saved lighter in the first place: `src/lib/images/jpegQuality.ts` finds the canvas setting for libjpeg's 85 on each device, where an iPhone had been saving at about 94.
- **Who a report may be sent to** — a technician may send to addresses already on the client record; anywhere else is `pendingApproval` until an owner says yes, unless the business turns the restriction off. The held row IS the request, so approving is a decision about something real. Twenty sends an hour per member, counted from the delivery rows rather than a separate token bucket. *Amended (29 Sept 2026):* there is no approval step. No screen ever called `deliveries.approve`, so a held send waited forever while the Send sheet promised it would go, and the product owner chose records over a gate: anyone who may send a report may send it to any address that can receive email. Each delivery records who asked, from whose account, and which of its addresses were not on the client record (`newAddresses`); the Send and lock sheets point a new address out before it goes; and the report's Email and Logs tabs, and the business's blind copy of every report email, are how an owner sees what went where. The Settings switch that skipped the approval is gone, and a one-off migration (`heldDeliveriesV1`, since deleted) marked what was still held as not sent. The hourly limit now holds on a lock's email as well as the Send button, and counts addresses as well as emails (twenty emails, fifty addresses): without approval, it is what stops a loop of locks mailing whoever it likes from the shared sending domain.
- **The letterhead's logo is a set of files, not one** *(29 Sept 2026)* — picking a logo in Settings stores the logo itself (a PNG whenever it has any transparency, trimmed to its artwork, up to 1600px) and its copy on a white card for email, drawn in the browser from the same pick (`src/lib/images/prepareLogo.ts`) and put on together by `businesses.setLogo`, which claims each file the way products claim theirs. An optional second pair is the logo with light lettering, which a report email swaps in for dark mode where the mail app allows it. Until then every logo was re-saved as a JPEG, which turned a transparent one into a black box, and printed in boxes that left a wide lockup about 3mm tall (`docs/reports/README.md`, "The logo").
- **Suggested answers** — an answer the app worked out (the forecast, the booked start time) is marked "Suggested" and blocks finalising until the technician confirms it, which pressing Next on that section does. Facts read off a record are never marked: a technician confirming what their own client record says is a tax on being helpful.
- **One tap for a clean group** — a section or heading may declare `quick`, offering a single explicit tap that answers a whole group with its "nothing found" values. Never a stored default, never over an existing answer, and never over the form's mandatory gate (`semantic: 'safetyGate'`).
- **The lock is two acts, not one** — `Finalise & lock` opens a sheet that reads the report back (what was applied, whether it was safe, who signed, how many photos, who the form says gets a copy) before anything is locked. Which answers are read back is the template's call, via `summary: true` on a field or a repeater column. Not a hold-to-confirm gesture: long presses misfire through gloves, and the guard a technician needs is knowing what is about to be locked, not being asked whether they are sure. The button is never greyed for an *incomplete* report — pressing it is how you find out what is missing — but it does wait for the report's evidence to load, because signatures and photos live outside `data` and a check run before they arrive reads "not loaded" as "not there".
- **Bottom sheets come from `primitives/Sheet.tsx`** — seven screens had each hand-rolled the same root/portal/overlay/content/handle/close block before the pickers needed an eighth.

## 2.4 Responsive strategy
The design file is a 460px mobile shell. Desktop is an adaptive re-layout of the same components, not a separate app:

| Element | Mobile (<768px) | Desktop (≥1024px) |
|---|---|---|
| Navigation | Fixed bottom tab bar | Left sidebar, 240px, labels always visible |
| Shell | 460px centred | Fluid, max 1280px, content column + detail pane |
| Job detail | Bottom sheet | Right-side drawer or split pane (no re-navigation) |
| Schedule | Week strip + day list | Full 7-column week grid with time gutter |
| Report builder | Full-screen takeover | Centred modal, 720px, two-column field groups |
| Dashboard | Single-column stack | 3-column metric grid |
| Hold-to-call | Hold gesture | Plain click (no accidental-dial risk with a mouse) |

Breakpoint policy: mobile-first Tailwind, `md:` for tablet re-flow, `lg:` for sidebar + split panes.

---

# Part 3 — Component Libraries

## 3.1 Chosen stack
| Concern | Library | Why this one |
|---|---|---|
| Framework | **TanStack Start** (React 19, Vite) | Explicit server boundaries and typed route loaders — materially easier for Claude Code to trace than implicit RSC boundaries. Convex sponsors and maintains first-party integration. |
| Backend/DB | **Convex** | Reactive queries, TypeScript-native functions, no ORM/migration layer. Live-updating schedule comes free. |
| Data bridge | **@convex-dev/react-query** + `@tanstack/react-query` + `@tanstack/react-router-ssr-query` | Official Convex↔TanStack integration; SSR on first paint, live updates after hydration. |
| Auth | **Better Auth** via `@convex-dev/better-auth` | Convex Auth is still beta; Better Auth has a mature organisations plugin and Convex publishes the component + a TanStack Start framework guide. Multi-business membership is exactly what its org model handles. |
| Styling | **Tailwind CSS v4** | Design tokens map cleanly to `@theme` CSS variables. |
| Component primitives | **shadcn/ui** (Radix under the hood) | Copy-in, not a dependency — you own and restyle the code. Critical here because the iOS aesthetic requires overriding defaults, and shadcn is the only major library where that isn't a fight. |
| Bottom sheets | **Vaul** | Purpose-built iOS-style drawer: drag handle, snap points, velocity dismissal, scroll-lock. Replicates the five sheets natively instead of hand-rolling `sheetUp`. shadcn ships a Vaul-based Drawer. |
| Icons | **Lucide React** | Matches the design file's 1.7 stroke-width outline geometry. |
| Dates | **date-fns** + **@internationalized/date** | date-fns for formatting/arithmetic; the latter for timezone-correct calendar math (Australia/Perth, no DST — but tenants in other states have DST, so don't hand-roll this). |
| Forms | **TanStack Form** + **Zod** | Report builder is a dynamic, template-driven schema — Zod defines each template's shape once and drives both validation and TypeScript types. Same-ecosystem as router/query. |
| Tables (desktop) | **TanStack Table** | Headless — desktop client/invoice lists without fighting a styled grid. |
| PDF generation | **@react-pdf/renderer** | Report templates as React components: same mental model as the UI, reviewable in-browser, deterministic output. Avoids a headless-Chrome dependency. |
| PWA service worker | **Serwist** (`@serwist/vite`) | `vite-plugin-pwa` currently fails to emit the service worker in TanStack Start production builds (Vite 6 environment API gap). Serwist is the fork that works. **Verify `sw.js` exists in build output before shipping.** |
| Animation | **Motion** (ex-Framer Motion) | Only where Vaul doesn't cover it: toast entry, fill animation on hold-to-call, tab transitions. |
| Photo handling | **Convex file storage** + `browser-image-compression` | Compress client-side before upload — field techs on mobile data uploading inspection photos. |
| Email | **Resend** + **React Email** | Report delivery to clients; React components again. |
| SMS | **Twilio** | Called from a Convex action. |
| Billing | **Stripe** (subscriptions) | Already in your stack. Not Connect — you aren't routing contractor money. |
| Xero | **xero-node** | OAuth2 per subcontractor, called from Convex actions. *Superseded: plain `fetch`, see the note below.* |
| Testing | **Vitest** + **Playwright** | Playwright specifically for the access-control matrix (see §6.4). |
| Errors | **Sentry** | |

*Amended (2026-10-06):* **Xero is plain `fetch`, not xero-node.** xero-node runs only in Node, so every action that called it would need `"use node"`, and it brings its own token-set handling where PestM8 keeps one token set per Xero user in the database, refreshed under a lease (§4.5). What PestM8 needs from Xero is a handful of JSON requests: the OAuth token endpoint, `/connections`, `/Organisation` and, from Release 3, `/Contacts`. `convex/lib/xeroHttp.ts` makes them in Convex's default runtime, every one with a 20-second timeout, and sorts every failure into one of a few outcomes in one place (`classify`: refresh, reconnect, pause, retry, stop). The tokens are encrypted with Web Crypto (AES-256-GCM, `convex/lib/xeroCrypto.ts`). No npm dependency and no Convex component was added: the refresh lease has the shape of `reports.claimPdf`, and Release 3's send queue will be a table of its own.

## 3.2 Explicitly rejected
- **MUI / Chakra / Mantine** — opinionated visual defaults you'd spend more time overriding than writing from scratch. The iOS look needs primitives, not a design language.
- **FullCalendar / react-big-calendar** — heavy, desktop-first, and their visual model fights the week-strip design. Build the week strip from a `date-fns` grid; it's ~150 lines.
- **Prisma / Drizzle + Postgres** — duplicates what Convex provides.
- **Clerk** — a paid dependency for something Better Auth + Convex covers.
- **Puppeteer for PDF** — a headless Chrome binary in your deployment for something react-pdf does natively.
- **`vite-plugin-pwa`** — known broken with TanStack Start production builds today.

---

# Part 4 — Backend Architecture (Convex)

## 4.1 Multi-tenancy model
Every business is a tenant. A user can belong to **multiple** businesses with a different role in each — Terence is Owner of his own business and could be a Subcontractor in someone else's. This is the `memberships` table, not a field on `users`.

**Isolation rule (non-negotiable):** every query and mutation resolves the caller's active membership first and filters by `businessId`. No exceptions, no "convenience" queries that skip it. Enforced by a shared `requireMembership()` helper that every function calls as its first statement — never by remembering to add a filter.

## 4.2 Schema
```ts
// convex/schema.ts

businesses: {
  name, slug, state,                    // state drives licence-field labelling
  abn?, timezone,                       // e.g. "Australia/Perth"
  stripeCustomerId?, subscriptionStatus, plan,
  paymentsFrom?,                        // Payments counts Owing and To bill from
                                        // this day; older jobs keep their status
                                        // (convex/payments.ts setCountsFrom)
  createdAt
}
.index("by_slug", ["slug"])

memberships: {
  userId, businessId,
  role: "owner" | "subcontractor",
  grants,                               // owner-granted toggles, incl. otherSchedules
                                        // and editOthers ("Other people's jobs");
                                        // replaced canViewAllJobs (dropped Nov 2026)
  licenceNumber?,                       // free text — state-based, per business
  colour,                               // calendar layer colour
  status: "active" | "invited" | "removed",
  createdAt
}
.index("by_user", ["userId"])
.index("by_business", ["businessId"])
.index("by_user_business", ["userId", "businessId"])

properties: {                            // first-class, NOT derived from jobs
  businessId,
  clientName, phone?, email?,
  addressLine, suburb, state, postcode,
  lat?, lng?,
  notes?, createdAt
}
.index("by_business", ["businessId"])
.searchIndex("search", { searchField: "addressLine",
                         filterFields: ["businessId", "suburb", "clientName"] })

jobs: {
  businessId, propertyId,
  assignedMembershipId,
  jobType,                              // "General Pest Control" | "Rodents" | "Termite Inspection" | ...
  price,                                // cents
  scheduledAt, durationMinutes,
  status: "recurring" | "pending" | "booked"
        | "completed" | "invoiced" | "paid" | "cancelled",
                                        // new by hand = pending; "recurring" only
                                        // from the recurrence engine, one-way out;
                                        // "paid" only from recording money
                                        // (convex/lib/jobStatus.ts)
  recurrenceId?,                        // null = one-off
  completedAt?, createdAt
}
// *Amended (29 Sept 2026):* a job can be for several services. `jobType`
// stays one string and names them all, joined by ", " ("General Pest
// Control, Termite Inspection, Rodents"); convex/lib/jobTypes.ts splits and
// joins it, and says why a second field was not added. What needs the
// services one by one splits it: the reports a job suggests (one per form),
// the treatments a service report starts on, the report-before-complete
// policy (any service with a form), and analytics (a job counts under each).
// Amended 30 Sept 2026: a job's notes are Notes-library notes linked to the
// job (`notes.insertJobNote`), shown with the site's in one card on the job.
// A note typed in New Job (≤1000 characters, lib/jobNotes.ts) becomes one; a
// series puts it on its first visit only — holding it as
// `recurrences.firstVisitNotes` (+ `firstVisitNotesBy`) until one is booked,
// when the series starts in the past with no visit inside the horizon.
// For a day (29 Sept) a job carried a plain-text `notes` of its own;
// `migrations/jobNotesToNotesV1` moved each into Notes, and the field and
// the migration were dropped on 30 Sept once prod, dev and e2e all counted
// none. `jobs.update` keeps its `notes` argument for older apps and keeps
// what they send as a note in Notes (`notes.insertJobNoteOnce`).
.index("by_business_date", ["businessId", "scheduledAt"])
.index("by_assignee_date", ["assignedMembershipId", "scheduledAt"])
.index("by_property", ["propertyId"])
.index("by_business_status", ["businessId", "status"])

recurrences: {
  businessId, propertyId, assignedMembershipId,
  frequency: "monthly" | "quarterly" | "sixMonthly" | "yearly",
  jobType, price, anchorDate, active
}
.index("by_business", ["businessId"])

jobPeople: {                            // "Also going" beside a job's lead (lib/jobPeople.ts)
  businessId, jobId, membershipId,
  scheduledAt,                          // the job's, copied: indexed by person and date
  addedBy, addedAt
}
.index("by_job", ["jobId"])
.index("by_member_date", ["membershipId", "scheduledAt"])
.index("by_business_date", ["businessId", "scheduledAt"])
// *Amended (30 Sept 2026):* a job can be for more than one person.
// `jobs.assignedMembershipId` stays the lead ("Assigned to") — colour, a
// report's first technician, who inherits it when someone leaves — and each
// other person is a `jobPeople` row, because a list on the job could not be
// indexed and a subcontractor's schedule is read by an index on who the work
// is for. Every scope check on a job counts them (`jobInScope`, `inScope` with
// `sharedJobIds`, `jobsInScope` reading their rows by date), everyone on a job
// may edit it (`canEditJob`), everyone on it reads its reports, and a shared
// job counts once per person in per-person numbers and once in totals.
// Removing someone takes them off jobs ahead they were only also going on.
// Repeating services still have one person each; their visits take people one
// at a time until the series step.

jobTypes: {                             // Settings → Job types (convex/jobTypes.ts)
  businessId, name, key,                // key = lower-cased name, unique per business
  report: "serviceReport" | "timberPestInspection" | "termiteManagementCert" | "none",
  formerNames,                          // names before a rename or merge (≤ 10)
  archivedAt?,                          // deleted: not offered, "Offer again" restores
  createdAt
}
.index("by_business_key", ["businessId", "key"])
// *Amended (30 Sept 2026):* the services New Job offers are the business's
// own list, not a constant in the app. A business with no rows is offered
// the built-in nine (DEFAULT_JOB_TYPES); its first change writes them. Only
// the owner changes it (business.manage). A job's `jobType` label is unchanged
// in shape: it is read against the list — the list's spelling, a renamed
// service's new name (`formerNames`), and each service's report, which the
// report suggestions and the report-before-complete policy now take from the
// list (falling back to the old table for a service the list does not have).
// Deleting stops a service being offered and rewrites nothing. A rename, a
// merge (a rename onto a name the list has) and a swap of a typed-in service
// rewrite the label on every job and series, finished ones included, in
// scheduled batches (`jobTypes.rewriteLabels`) that read the live list, so a
// second rename mid-way still ends on the newest name. Finalised reports keep
// their own words. A service typed into New Job is still allowed, for that
// job only; the owner sees it under "Typed into jobs" to swap or add.

// *Amended (reports Phases 1-6).* The row below is the v1 design; the live
// shape is convex/schema.ts. What was added, and why, in one line each:
//   templateSnapshotId, templateVersion  what this report was SIGNED against
//   contextSnapshot                      the client/site/business facts, frozen
//   prefill                              which answers the app guessed
//   signatureSlots                       the drawn images, outside `data`
//   reportNumber, version                the "Submission ID:" the client quotes
//   pdfStatus/StorageId/RenderVersion    the render claim and its current file
//   deletedAt, updatedAt, searchText     Recently Deleted, ordering, search
//   + by_business_updated, by_deletedAt, by_business_status_template, search
// `photoIds` survives as a write-only array nothing reads (see migrations.md).
reports: {
  businessId, jobId, propertyId, authorMembershipId,
  template: "serviceReport" | "timberPestInspection" | "termiteManagementCert"
          | "treatmentRecord" | "custom",
  legalBasis,                           // "APVMA" | "AS 4349.3-2010" | "AS 3660.2-2017"
  status: "draft" | "finalised",
  data: v.any(),                        // template-shaped, validated by Zod at the edge
  photoIds: v.array(v.id("_storage")),
  finalisedAt?, pdfStorageId?,
  createdAt
}
.index("by_business", ["businessId"])
.index("by_property", ["propertyId"])       // "find the 2024 report for this address"
.index("by_job", ["jobId"])

// Superseded by the Field Notes rebuild; the live shape is convex/schema.ts.
// The body lives in the prosemirror-sync component; the row holds links
// (job / property / client — what the note is about) and derived metadata.
// `visibility: 'private'` (Phase 5.3, 2026-09-24) makes a PERSONAL note:
// read and written by its author, read only by the business owner, by
// nobody else whatever their job scope, lens or @mentions; never linked,
// never tagging. Absent = shared (knowledge-first), as every older note is.
notes: {
  businessId, authorMembershipId,
  jobId?, propertyId?, clientId?,
  visibility?,
  text, createdAt
}
.index("by_business", ["businessId"])
.index("by_job", ["jobId"])

// NOT BUILT (reports Phase 7 note). No `tasks` table exists in
// convex/schema.ts and no convex/tasks.ts exists. The durable-notice
// follow-up it was designed for became `features: ['durableNotice']`, an
// optional printed extra; the SGAR 35-day evaluation became an offer on the
// finished report (`sgarFollowUp`) rather than a queued task. Kept here
// because a follow-up table is still the right home if one is ever wanted.
tasks: {                                 // manual follow-ups (durable notice etc.)
  businessId, jobId?, reportId?,
  kind: "durableNotice" | "other",
  label, detail?,
  done: boolean, doneAt?,
  assignedMembershipId?, createdAt
}
.index("by_business_done", ["businessId", "done"])

xeroConnections: {                       // per-user, per-tenant — never shared
  membershipId, businessId,
  xeroTenantId, tenantNameCache,
  accessToken, refreshToken, expiresAt,   // encrypted at rest
  status: "connected" | "expired" | "revoked",
  connectedAt
}
.index("by_membership", ["membershipId"])
// *Amended (2026-10-06):* the row above is the v1 design, never built, and
// its tokens are in the wrong place. Xero issues one token set per (Xero
// user, app), reaching every organisation that user connected, and a new
// consent supersedes the last; a refresh token rotates on every use. Two
// rows holding copies of one token set strand each other within half an
// hour. The live shape (convex/schema.ts) is three tables:
//   xeroGrants       one per Xero user: both tokens as AES-256-GCM
//                    ciphertexts (lib/xeroCrypto.ts, key XERO_TOKEN_KEYS),
//                    scopes, refreshedAt, active | dead, and a refresh lease.
//                    SERVER ONLY: never in a query result, a scheduler
//                    argument or a log line.
//   xeroOAuthStates  a Connect in flight: the OAuth state and the one-time
//                    finish token, as SHA-256 hashes only, bound to the user
//                    AND membership that started it. Single use; swept an
//                    hour after it expires.
//   xeroConnections  one organisation connected to one business by one
//                    person: kind business (the owner's) | member (their
//                    own), grantId, tenantId (never changes: another
//                    organisation is another connection), tenantName,
//                    xeroConnectionId, pending | connected |
//                    needs_reconnect | disconnected, a problem code, who
//                    disconnected it and why. No secrets, because Settings
//                    reads it. Never deleted. At most one live row per
//                    organisation within a business.
// "expired" became needs_reconnect and "revoked" disconnected. Release 2
// adds xeroSyncState (a connection's match progress, lease, pause and
// counts) and xeroContactLinks (one per business, organisation and client,
// kept through a disconnect so a reconnect never duplicates a contact);
// Release 3 adds xeroOutbox.

invoices: {
  businessId, jobId, membershipId,
  xeroInvoiceId?, xeroStatus?,
  amount, sentAt?, lastSyncAt?,
  error?
}
.index("by_job", ["jobId"])
.index("by_business", ["businessId"])

payments: {                              // how a job was paid (convex/payments.ts)
  businessId, jobId,
  method: "cash" | "card" | "bankTransfer" | "cheque" | "other" | "noCharge",
  amount, receivedAt,                   // cents (0 for noCharge); the day it came in
  recordedBy, recordedAt,
  reference?, deposit?,                 // deposit: taken before the work was done
  handOver?: { from, to, note?, markedBy, markedAt, doneAt?, doneBy? },
                                        // a mark, never a rule: moves no money
  removedAt?, removedBy?,               // kept, never deleted
  clientRequestId?
}
.index("by_jobId", ["jobId"])
.index("by_businessId_and_receivedAt", ["businessId", "receivedAt"])
// A job's status follows its money: "paid" is set only here, and taking a
// payment back puts back the status it moved (convex/lib/payments.ts).

smsLog: { businessId, jobId, phone, kind: "reminder" | "receipt",
          providerSid?, status, sentAt }
.index("by_job", ["jobId"])

auditLog: {                              // finalised reports + access changes
  businessId, actorMembershipId, action, entityType, entityId,
  meta?, at
}
.index("by_business", ["businessId"])
```

**Note on `properties`:** the earlier prototype derived clients from job history. That breaks the legal requirement that reports be findable by address years later, independent of whether the original job record still exists. Properties are their own table.

## 4.3 Function layer
```
convex/
  schema.ts
  auth.ts                    Better Auth wiring
  http.ts                    auth routes, Xero OAuth callback, Stripe webhook
  lib/
    access.ts                requireMembership, requireOwner, canEditJob, visibleJobFilter
    money.ts                 cents-only arithmetic
    dates.ts                 tenant-timezone helpers
  businesses.ts              create, update, listForUser (business switcher)
  memberships.ts             invite, setRole, setGrants, setLicence
  properties.ts              search, upsert, get, jobHistory
  jobs.ts                    listWeek, listDay, get, create, update, complete, cancel
  recurrences.ts             create, materialise, skipOccurrence, reschedule
  reports.ts                 create, saveDraft, finalise, get, listByProperty, search
  reportPdf.ts               [action] render via react-pdf, store, return storageId
  *Amended (reports Phases 4–5):* `reports.ts` also owns the paginated
  `list`/`search`/`counts` the library reads, the soft-delete trio
  (`softDelete`/`restore`/`remove`) and its nightly `purgeExpired`, the
  render claim (`claimPdf`/`setPdf`/`failPdf`) and the caller-less projections
  scheduled work reads (`getForRender`, `photosForRender`). `reportPdf.ts` is
  now a thin wrapper over `reportPipeline.tsx`, which owns the single render
  path. `deliveries.ts` and `templateSettings.ts` are new; `http.ts` gained
  its first hand-written route, the Resend webhook.
  *Amended (reports Phase 6):* `optionSets.ts` gained the owner mutations the
  settings screen needs and two queries a technician's builder reads —
  `editable` for the editor, `usual` for what a picker offers first (the
  business's starred options unioned with this member's own recents, kept in
  `memberships.reportPrefs`). `snippets.ts` is new: saved wording for the
  long-answer boxes, writable by any member. `reports.ts` gained
  `lastAtProperty`/`copyFromLastVisit`, which fill a return visit in from the
  last report at the same address.
  notes.ts                   list (folders incl. mine / everyone), search, create,
                             setVisibility, listForProperty, listForJob (legacy)
  tasks.ts                   NOT BUILT — see the `tasks` table note in §4.2
  xero.ts                    [action] beginOAuth, completeOAuth, refresh, pushInvoice
  invoices.ts                createFromJob, syncStatus
  sms.ts                     [action] sendReminder, sendReceipt
  weather.ts                 [action] fetch + cache per suburb/day
  stripe.ts                  [action] checkout, portal; webhook handler
  crons.ts                   materialise recurrences, SMS reminders, Xero token refresh,
                             invoice status sync
  *Amended (2026-10-06):* Xero (Release 1, connect only) is three modules.
  `xero.ts` holds what Settings calls — `status`, `memberStatus`, the
  `startConnect` and `finishConnect` actions, `disconnect` — and the
  internal steps behind them: `beginConnect`, `takeState`, `storeCallback`,
  `finish`, `releaseAtXero`, `fetchOrganisation`, `sweep` and `inspect`.
  `xeroCallback.ts` is the httpAction behind `GET /xero/callback` (routed in
  `http.ts`). `xeroTokens.ts` holds the refresh lease, the keep-alive and
  `accessTokenFor(ctx, grantId)`, which every other Xero action uses for a
  token. Under them: `lib/xeroConfig.ts` (env, scopes, endpoints),
  `lib/xeroCrypto.ts` (actions only), `lib/xeroHttp.ts`, `lib/base64.ts`
  and `lib/xeroHooks.ts` (`requireConnectionHolder`, `disconnectXeroFor`;
  the client-write hooks join it in Release 3). There is no `pushInvoice`
  yet. `crons.ts` gained "refresh idle Xero sign-ins" (daily, 20:00 UTC)
  and "sweep Xero sign-ins left half-way" (hourly).
```

**Queries vs actions:** anything touching an external API (Xero, Twilio, weather, Stripe, PDF render) is an **action**, never a query or mutation — Convex queries must stay deterministic. Actions write results back through mutations.

## 4.4 Access-control helper (the load-bearing piece)
```ts
// convex/lib/access.ts

export async function requireMembership(ctx, businessId) {
  const user = await getAuthUser(ctx);
  if (!user) throw new ConvexError("UNAUTHENTICATED");
  const m = await ctx.db.query("memberships")
    .withIndex("by_user_business", q =>
      q.eq("userId", user._id).eq("businessId", businessId))
    .unique();
  if (!m || m.status !== "active") throw new ConvexError("NO_ACCESS");
  return m;
}

// Read visibility: own jobs, or all if owner / granted
export function jobVisibility(m) {
  return (m.role === "owner" || m.grants.otherSchedules)
    ? { scope: "business" as const, businessId: m.businessId }
    : { scope: "assignee" as const, membershipId: m._id };
}

// Write is stricter than read — granted view never implies edit
export function canEditJob(m, job) {
  return m.role === "owner" || job.assignedMembershipId === m._id;
}
```

Every function's first line is `const m = await requireMembership(ctx, args.businessId)`. Code review rule: a function body that touches `ctx.db` without a preceding `requireMembership` is a bug, regardless of whether it currently leaks.

## 4.5 Xero integration flow
1. Subcontractor taps "Connect Xero" → Convex action returns Xero OAuth2 authorise URL with `state` bound to `membershipId`.
2. Xero redirects to a Convex HTTP endpoint → exchange code for tokens → store in `xeroConnections` keyed to that membership, encrypted.
3. Invoice send: resolve job → assigned membership → *that membership's* connection → upsert client as a Xero contact → create invoice in **their** organisation → store `xeroInvoiceId` → set job `status: "invoiced"`.
4. Cron refreshes tokens before expiry; on refresh failure set `status: "expired"` and surface the amber "Xero not connected" state the design file already specifies.
5. **Guardrail:** the Xero module exposes no function that writes to a business-level or shared Xero organisation. There is no such code path to accidentally call.

*Amended (2026-10-06):* rebuilt for **contacts first**, in releases: Release 1 connects (no contact data goes to Xero; its only calls are the token endpoint, `/connections` and `GET /Organisation`), Release 2 matches the clients Xero already has (reads only), and Release 3 sends. Steps 3 and 5 above are superseded: the owner connects the business's own organisation too, and every organisation connected in a business receives the whole client book's contacts (§1.2). Invoices are a later phase and will go to the job lead's own organisation, as step 3 says. As built:

1. **Who connects what.** The owner connects the business's organisation (Settings → Xero; `business.manage`). A contractor or subcontractor may connect their own (Settings → My Xero; `kind: 'member'`, never the owner). Neither while switched into another account (`SWITCHED`). The owner sees a member's Xero read-only and cannot disconnect it. Removing a member disconnects theirs in the same step (`team.offboard` → `disconnectXeroFor`), and what was already copied stays in their Xero.
2. **Connect.** `xero.startConnect` mints a random `state`, stores only its hash, bound to the user, membership and kind for 10 minutes, and returns Xero's sign-in URL, which the page opens in the same window. Xero sends the browser to `GET /xero/callback` on the deployment's `.convex.site` (`convex/xeroCallback.ts`). The callback takes the state once, exchanges the code, reads the Xero user from the access token and the organisation from `GET /connections?authEventId=` (organisations only, never a practice), encrypts both tokens, stores the connection as `pending`, and 302s back to the page with a one-time finish token. The page calls `xero.finishConnect`, which succeeds only for the same signed-in user and membership that started: a finish link that reaches anyone else is useless to them. That binds a connect to the person, not to the browser — someone who completes another person's Xero sign-in link and then hands back the address they land on has given them their organisation (binding the state to the browser with a cookie set on the way to Xero is the fix, if that ever matters more). A connect nobody finished is released after 15 minutes (`xero.sweep`). A signed-out finish page goes through `/login?next=` and comes back.
3. **Refused at the callback,** each with its own words on the page (`?xero=<code>`): the demo business (`demo`); a reconnect that came back with a different organisation (`different_org`); a member choosing the business's organisation (`business_org`); the owner choosing one a member holds (`member_org`); one already connected in this business (`taken`); and an organisation new to this deployment once `XERO_MAX_ORGS` distinct organisations are held across every business (`org_cap`; Xero's own tier cap, 5 on Starter). A refusal deletes the Xero connection the sign-in made, unless another live row in any business holds it.
4. **Tokens** live once per Xero user (`xeroGrants`), because that is how Xero issues them. Refresh tokens rotate on every use, so one refresh runs at a time, under a 60-second lease, and a daily cron refreshes any token set idle for 30 days (an unused refresh token dies at 60). Xero refusing a refresh (`invalid_grant`) marks the grant dead and every connection on it `needs_reconnect`, which Settings shows as "Reconnect".
5. **Disconnect** (by hand, by offboarding, or an unfinished connect) deletes the Xero connection only when no other live row in any business holds it, and revokes the refresh token only when no live row uses the grant. A dead grant can do neither, so the page tells the person to remove PestM8 in Xero → Settings → Connected apps.
6. **Guardrail:** contacts only, only to organisations connected in this business, and every Xero call names its tenant from that business's own connection row. Nothing is sent to any organisation until its holder presses Start syncing (Release 3).

Unconfigured deployments (e2e, unit tests, a local backend without the `XERO_*` variables) refuse Connect (`XERO_NOT_CONFIGURED`), answer the callback with 404 and show no Xero rows. The runbook, env and costs are `docs/xero.md`.

*Amended (2026-10-15):* **contacts now sync (Release 3).** Once an organisation's holder presses Start syncing, the whole client book goes to it, and every change after that: to every organisation connected in the business, the business's own and each member's own (§1.2), each on its own. It is one way, PestM8 → Xero. Nothing Xero holds is copied back into PestM8; a contact is read only to see what it holds before it is changed. As built:

1. **Every client write queues the client, in the same transaction.** Every write to `clients`, `clientContacts` or `properties` names its table and calls a hook in `lib/xeroHooks.ts`, which adds or bumps one `xeroOutbox` row per started organisation and client. A source test (`convex/xeroHooks.test.ts`) fails any write that doesn't, unless a comment above it says why. The recurrence engine never queues anyone: nobody booked the visits it projects.
2. **Whether a client goes is decided when it is sent,** from the client as it is then: not a lead before its first booking, not a client in the Recycle bin, not one archived the old way (`archivedAt`), and not one whose contact Xero has archived or holds for a privacy request. An inactive client goes.
3. **One drain per organisation at a time, across every business** (`xeroSync.drain`, under the tenant lease Release 2's match takes): 50 contacts a call, live edits before the first sync's walk of the book, inside Xero's per-organisation limits, with a reconciler cron for anything a lost schedule leaves. Adds are `PUT`, updates are `POST` with the `ContactID` on every element, and never an upsert by name.
4. **What is sent:** the client's name (made unique with the oldest site's suburb, then the client number, when Xero already has it), first and last name (a business's from its contact person), email, phone, address (a business's company address only, never one of its sites; a person's oldest site), a business's ABN as `TaxNumber`, the client number as `AccountNumber` (only on an add, or into a blank, and never one another contact holds), and a business's other contacts' names and emails as contact persons (only on contacts PestM8 added).
5. **What is never sent:** jobs, prices, notes, reports, photos, tags and a client's status; site contacts, and a contact's phone or role; `ContactNumber`, bank details, `IsCustomer`, contact groups and `ContactStatus`. PestM8 never deletes, archives or un-archives a Xero contact, whatever happens to the client: binned, wiped, or taken back by an import's undo, it is left in Xero, and the copies stay after a disconnect. It never sends part of a phone, address or contact-person list, never sends `""` to clear a field, and never overwrites a value someone changed in Xero: it compares first, leaves Xero alone and shows the client as "Different in Xero" until the holder chooses Send PestM8’s details.
6. **Guardrail, amended:** contacts only; only to organisations connected in this business whose holder has pressed Start syncing; every call names its tenant from that business's own connection row; and `XERO_SYNC_PAUSED=on` stops every write at once while changes keep queueing. Invoices are still a later phase, to the job lead's own organisation.

---

# Part 5 — Frontend Architecture

## 5.1 Route tree
```
src/routes/
  __root.tsx                      Convex + Query providers, theme, toaster
  index.tsx                       → redirect to /$businessSlug/dashboard
  login.tsx                       ?next= (back to where a signed-out visit began)
  onboarding.tsx                  create first business
  terms.tsx  privacy.tsx          public and static (Xero's developer terms require both)
  api/auth/$.ts                   Better Auth handler proxy

  $businessSlug/
    route.tsx                     tenant guard + membership context + shell
    dashboard.tsx
    schedule.tsx                  ?date= &filter= &layers=
    clients/
      index.tsx                   ?q=
      $propertyId.tsx
    invoices.tsx                  ?seg=
    reports/
      index.tsx                   ?q= &seg=  (all|draft|finalised|sent|trash)
      new.tsx                     template picker
      $reportId.tsx               builder (draft) or document (finalised); ?s= section
      templates/                  owner-only: built-in settings, custom templates
    notes.tsx                     ?filter=
    settings/
      index.tsx                   the hub; ?seg= (old tabs) redirects
      details.tsx  licence.tsx  sign-in.tsx  business.tsx  about.tsx
      team/index.tsx  team/$memberId.tsx
      reports/index.tsx  reports/answers.tsx
      xero/index.tsx  my-xero/index.tsx
                                  ?finish= &xero= (Xero sending the browser back)
```

Filter/date state lives in **validated search params**, not `useState` — the schedule day a tech is looking at survives refresh and is shareable.

## 5.2 Component tree
```
src/components/
  shell/
    AppShell.tsx                  bottom tabs (mobile) ⇄ sidebar (desktop)
    PageHeader.tsx                kicker + title + action + view menu
    BusinessSwitcher.tsx          multi-tenant picker
    PreviewBanner.tsx             "Previewing as … / Exit"
  primitives/                     shadcn, restyled to tokens
    Segmented.tsx  Toggle.tsx  Sheet.tsx (Vaul)  Card.tsx
    StatusPill.tsx  Avatar.tsx  Toast.tsx  EmptyState.tsx
    HoldButton.tsx                pointer-driven fill; click-through on desktop
  schedule/
    WeekStrip.tsx  DayDots.tsx  MonthPickerSheet.tsx
    JobCard.tsx                   one card, four surfaces; Map top right, Call/Text/Email below, all holds (§2.3)
    WeekView.tsx                  the Week View's own job blocks, not JobCard — check card rules here too
    WeatherStrip.tsx              per-card forecast: values, never advice
    JobDetailSheet.tsx  LayersPanel.tsx  WeatherBanner.tsx
    PropertyHistory.tsx           a job's History: past visits, each with its report
    VisitRow.tsx                  a visit in a list, with its report chips
    RecurringServices.tsx         the Recurring Job page by service (recurrences.services)
    WeekGrid.tsx                  desktop-only
  dashboard/
    RevenueCard.tsx  MetricCard.tsx  PipelineCard.tsx  FollowUpTasks.tsx
  clients/
    ClientRow.tsx  ClientSheet.tsx  PropertyHistory.tsx
    ClientJobsTab.tsx             a client's Jobs tab and the at-a-glance strip (clients.summary)
    MergeIntoSheet.tsx            Merge into… and the possible-duplicate line
                                  (clientMerge, clientMatchHints; words in lib/clientMergeCopy.ts)
  invoicing/
    InvoiceCard.tsx  XeroRouteRow.tsx  ScopeNotice.tsx
  reports/
    ReportBuilder.tsx             renders from template definition
    ReportOverview.tsx            the hub: sections, progress, last-visit offer
    fields/                       registry + one control per kind, PickerSheet,
                                  RowSheet, ReportSigning, PhrasesSheet, RepeaterGrid
    FinaliseSheet.tsx  SendSheet.tsx  InlineReports.tsx  ReportsLibrary.tsx
    ReportRows.tsx                a report as a row, or a chip under its visit
    BoilerplateBlock.tsx          locked disclaimer
    DurableNoticePreview.tsx      an optional extra behind `features`
    ReportDocument.tsx            on-screen rendered document
    pdf/                          ONE painter (ReportPdf) + CoverPage, layout,
                                  tables, theme, RichTextPdf (server-side only)
    FinishedReport.tsx            a finalised report's page: ReportCover (the
                                  PDF and Answers), ReportEmails, ReportActivity
    ReportPdfViewer.tsx  DraftPreviewViewer.tsx
                                  a report (with the team's marks) or a
                                  draft's preview in the in-app viewer
                                  (components/pdf, via pdf/host)
  notes/
    NotesLibrary.tsx  NotesRail.tsx  NoteList.tsx  NoteEditor.tsx
    NoteEditorHeader.tsx  JobNotesSection.tsx (a job's one Notes card)
  signature/
    SigningScreen.tsx  SignaturePad.tsx
                                  signing on a screen of its own; ink kept as
                                  the pen's strokes (lib/signature/ink.ts)
  settings/
    ui.tsx                        SettingsGroup, rows, FieldRow, SaveBar, DangerGroup
    MyDetails.tsx  MyLicence.tsx  LicenceDocument.tsx  ShowMyLicence.tsx
    TwoStepSection.tsx  BusinessSection.tsx  ReportSettingsForm.tsx
    TeamSection.tsx  MemberAccessRow.tsx (MemberSettings)  OptionLibrariesSection.tsx

src/lib/
  reportTemplates/                THE compliance layer — see §5.3
    serviceReport.ts  timberPestInspection.ts  termiteManagementCert.ts
    treatmentRecord.ts            retired from the picker; kept so old reports render
    legacy/                       v1 modules a pre-rewrite report resolves to
    documentModel.ts  present.ts  visibility.ts  validate.ts  progress.ts
    seed.ts  optionSets.ts  lastVisit.ts  snippets.ts  settings.ts  resolve.ts
    index.ts                      registry + shared Zod fragments
  access.ts                       client-side mirror of server rules (UI only)
  format.ts  useMediaQuery.ts  toast.ts
```

## 5.3 Report templates as data (the most important frontend decision)
Each template is a declarative definition — sections of typed fields, with the
printed framing beside them. The builder UI is a generic renderer over it.
Adding a state-specific variant or a fourth document type becomes a new file,
not a UI rewrite.

*Rewritten (reports Phase 7).* The shape below had drifted so far from the code
that it described a different system: a `pdf` component per template, an
`onFinalise` hook returning `tasks` rows, three template ids, and six field
kinds. None of those exist. The authoring guide is
`docs/reports/templates.md`; this is the contract.

```ts
export type ReportTemplate = {
  id: TemplateId | 'custom'        // 4 built-ins + business-authored
  version: number                  // bump on ANY wording change
  name, shortName, legalBasis, blurb: string
  sections: SectionDef[]           // not a flat field list
  terms?: RichDoc                  // the printed terms pages
  print?: PrintSpec                // cover, headings, footer name, numbering
  features?: Array<'durableNotice'>
  corrections?: Correction[]       // every deliberate departure from the source
  validationNotes?: string[]
}
```

Four things about it are load-bearing, and each replaces something the old
shape got wrong:

**There is no `pdf` component.** One pure `buildReportModel()` holds no React,
so the Convex Node action, the browser and a vitest build the identical model;
`ReportDocument.tsx` and `pdf/ReportPdf.tsx` do nothing but draw it. Two
painters deciding layout separately is how a PDF comes to disagree with the
screen it was approved on.

**There is no `schema` property and no `onFinalise` hook.** Validation is
derived from the fields (`deriveSchema`), and the Certificate's durable notice
is a `features` flag no template currently sets rather than a callback that
writes a `tasks` row — there is no `tasks` table.

**22 field kinds, in three classes.** Answered-and-stored-in-`data`; answered
but stored in `reportPhotos` / `signatureSlots` (`photos`, `gallery`, `cover`,
`signature`); and not questions at all (`note`, `heading`, `derived`).
`isDataField()` is the one guard every data-handling walk runs — `pruneHidden`,
`deriveSchema`, `sectionProgress`, `seedData`, `present`. Miss it and a printed
paragraph is treated as an unanswered question, and the report becomes
permanently unfinalisable with an error pointing at nothing.

**A finalised report never resolves the live template.** It dereferences
`reportTemplateSnapshots` through `templateSnapshotId`, which is why correcting
`Chemical Aplication Method` to `Application` does not alter a document signed
last year. `resolveReportTemplate` merges, in order: the built-in module →
the business's option libraries → its template settings — or a frozen snapshot,
which wins and ignores both overlays.

*Amended (1 Oct 2026):* **while client signatures are off, a report being
filled in has no client's part.** The switch is `CLIENT_SIGNATURES_SHOWN` in
`src/lib/reportTemplates/settings.ts`, `false` since this date at the product
owner's request: the client is usually not there to sign, and a pad nobody
signs is a blank on every document. `withoutClientSigning` removes every pad
the client signs, and any section holding nothing else but the client's
sign-off — Termite §8 and Timber Pest §9, and a clone's copy of either, matched
by field key; the Termite certificate's terms are then numbered 8, not 9. A
section a business wrote itself loses only the pad. It applies in two places:
`resolveReportTemplate` with `status: 'draft'` (the builder and its progress,
`finalise`'s completeness check, seeding, carry-over, the forecast), and
`freezeTemplate` with `atLock`, which only `finalise` passes, so what is locked
is what was filled in. It never applies to a locked report, to a caller that
passes no status (a built-in locked without a snapshot reads its whole form),
or to the snapshot backfills (`reportSnapshotsV1`, `reportsContract`), which
freeze documents already sent with the whole form. A pad the report already
holds a signature in is kept, and its section with it: a signature somebody
gave is never left off the document. Nothing stored is deleted. The fields are
removed from the form rather than hidden, so `pruneHidden` keeps their
answers, and `data` and `signatureSlots` are never touched; setting the switch
back to `true` brings the client's part back on every draft. Switching it off
ships the backend first, switching it back on the frontend first: the side
that shows the client less goes first, so no draft is locked with a client's
section nobody was shown. While it is off, a lock of a form with a client part
freezes different content from a backfill of the same form, so it gets its own
deduplicated snapshot row.

Business-authored templates additionally split **saving from issuing**:
`saveDraft` keeps unvalidated work in progress, `publish` validates it and
bumps `publishedVersion`, and `reports.create` reads only what is published.

The per-template content that used to sit here was a research note from before
the forms were transcribed, and it described fields the real documents do not
have. What the three Pest M8 forms actually say, clause by clause, is
`docs/reports/fidelity.md`; what the standards require of them is
`docs/reports/compliance.md`.

## 5.4 Data-fetching pattern
- Route loaders `ensureQueryData` for anything needed to render (schedule day, report being opened) — no loading spinner on first paint.
- `useSuspenseQuery` inside components for co-located live data.
- Convex subscriptions keep the schedule live: a job the Owner reschedules appears on the subcontractor's device without a refresh. This is a genuine differentiator over the competitors' polling apps — don't undercut it with manual refetch logic.
- Mutations are optimistic for local-feeling actions (toggling access, marking a task done) and pessimistic for anything with an external side effect (Xero send, SMS).

## 5.5 PWA & offline
- **Serwist** service worker: precache the app shell, `NetworkFirst` for navigation, `StaleWhileRevalidate` for static assets.
- Convex caches last-known query results client-side, so **today's schedule renders offline** — the realistic field case (someone's backyard, no signal).
- **Mutations require connectivity.** There is no offline mutation queue in v1. A tech can read the schedule offline and submit the report when back in range. Do not market this as fully offline-capable.
- *Amended (reports Phase 4):* **a report draft's answers also live on the device that typed them.** `src/lib/draftMirror.ts` keeps one IndexedDB record per report, written as soon as an answer differs from the server's copy and deleted the moment the server acknowledges it — so what is left behind is exactly the work a tab killed mid-save would otherwise lose. On the next open the builder offers it back; it is never applied on its own, because another device may have saved since. This is still not an offline queue: nothing retries, photos are not queued, and a second device editing the same draft is last-writer-wins by design. Every call is best-effort, since IndexedDB is unavailable in a private window and can refuse a write on quota, and none of that should cost a technician the network path that works.
- *Amended (2026-10-03):* **a drawn signature also lives on the device that drew it until the server has it.** `src/lib/signature/kept.ts` keeps one IndexedDB record per person and report slot, in its own database, committed before Done uploads anything and deleted once `reports.attachSignature` has that drawing. What is left behind is a signature the server never confirmed: the report shows it, to the person who drew it alone, as "Not saved yet", and saves it or discards it only when they tap. It is forgotten without a tap only when it can no longer be wanted: the report holds a signature at least as new, or has been finalised. It is stamped with when Done was first tapped on it (`drawnAt`), which the server takes where it could be true and keeps the arrival beside as `receivedAt` (`convex/lib/signatures.ts`); a report since switched to a new version of its form refuses it (`TEMPLATE_VERSION_MISMATCH`). Like `draftMirror.ts`, it is not a queue: nothing retries on its own.
- *Amended (2026-09-29):* **a save runs the moment it is tapped, signal or not** (`defaultOptions.mutations.networkMode = 'always'` in `src/integrations/tanstack-query/root-provider.tsx`). React Query's default had been a hidden queue: it held back any mutation started after the browser went offline, so a save's own `isOffline()` check never ran, the button said "Saving…" until the signal came back, and then the save went through by itself. A save that must not land later checks `isOffline()` first and says so, as the licence pages do. One that doesn't still waits in the Convex client, which holds a mutation or action asked for on a dropped socket, in memory, until the socket is back.
- *Amended (2026-09-29):* **a save that reaches someone else, or can't be undone, never waits for signal.** Sending a report (the Send sheet), Finalise & lock (which emails it), making or renewing an invitation link (Settings → Team, and onboarding's Team step) and deleting for good (Recycle bin → Delete now and Empty bin, Reports → Deleted → Delete now) check `isOffline()` before anything is sent, and fail at once with their copy map's `offline` words. Held, each would land whenever the signal came back, after the person had given up on it: an email to a client, a report locked and emailed with its answers as they were at the tap, a link that kills the one already texted (a new invite for an address cancels the one it has), an empty bin that also wipes whatever was deleted since. Finalise & lock no longer waits on the draft's own save when offline, which had left the tap doing nothing: the read-back sheet opens, and locking from it says so. What only keeps the person's own work, or can come back, still waits: autosaves, onboarding's progress (`reach`), restores, moving a draft to Deleted, and cancelling an invitation (late, it still does what was asked). `isOffline()` knows only a phone with no network at all: one bar in a roof void reads as online, and there the Convex client still holds the save, and an email sent over a socket that then drops is reported as failed though it may have gone.
- *Amended (2026-12-05):* **Stop repeating, on a visit's sheet, never waits for signal either.** Held, it would cancel the visits still to come, whoever goes on them, after the person had given up on it. Its dialog stays open on a refusal and says why (offline, or not theirs to stop), where it had closed and said nothing.
- *Amended (2026-10-25):* **a dead line is noticed in seconds, and New Job opens on what the phone already has.** A Home Screen app's socket often dies while the app is in the background — on a phone call — without either end hearing, and the Convex client gives a silent socket a minute before it reconnects, with no check of its own for a page coming back on screen; Try again only hurried a socket that already knew it was down. So booking the caller was the first thing to hang. `src/lib/socketWatch.ts` now wraps the browser's WebSocket (through Convex's own `webSocketConstructor` option, no patch), and `HandoverConvexClient` gives up a socket that has been silent 20 s just after the app comes back, has not answered something for 20 s on screen (the server pings every 15 s), or is still opening after 10 s — never while the socket is paused for a sign-in, since a new socket starts unpaused and would ask as nobody (the "Not found" of PR #47), and never of its own accord while an action is in flight, which the Convex client fails on reconnecting (a report email would read as not sent though it went). Try again opens a new line too, unless a report is being sent on a line that is still talking. A token about to run out is fetched as the app comes back, and a run-out token — the one in a page the service worker kept — is never offered, so the socket is not turned down and reopened. New Job's data (the client directory, the team, the job types) is warmed by the business layout on every page load, however the page came, and kept for as long as the app is open. Each step goes into the phone's connection notes (`src/lib/connectionLog.ts`, the last 300, times and states only), which reach the server over HTTP rather than the socket (`convex/diagnostics.ts`, kept thirty days; read them with `npx convex run diagnostics:recent '{"hours": 6}'`). Still not an offline queue: a save waits in the Convex client, on a line that now comes back in seconds.
- *Amended (2026-10-25):* **what the phone will keep of the schedule is cleared before anything is kept.** A copy of this week and next, the client directory, the team and the job types is to be kept on the phone so the schedule and New Job open with no signal. Everything that clears it ships first, so a build that keeps a copy can be rolled back to one that still clears it. Its store is `src/lib/offline/keptStore.ts`: an IndexedDB database of its own, `pestm8-offline`, with an owner row (whose copy it is: the person, the business, their view) checked inside every transaction that writes. **Nothing writes to it yet**, and setting `KEPT_ENABLED` to false (`src/lib/offline/keptSet.ts`) wipes it at the next page load. It is cleared: at the start of every sign-out, before the request goes, on all six ways out (`beginSignOut`); at every sign-in's full load, the same person's too, with the `pages` cache and kept licences (`forgetCachedPages`), waiting at most 2 s on IndexedDB; on a page load, or a sign-in on the join page, for anyone but its owner, or for nobody (`checkKeptOwner`); when the session ends elsewhere (SessionWatch, which now drops the `pages` cache too: an offboarding has no sign-out to drop it, and `/` would still open the person's schedule with no signal); when the two-step screen signs the last person out (`SecondStepForm`); and when the person is removed from the business, but only when the server itself said so: over HTTP (`businessOverHttp`'s `asked`), or in the server's own render of the page, whose not-found carries the slug for the root's "Not found" to wipe (`notAMemberOf`, `wipeKeptForBusiness`, which reads only the owner row) — never on a lookup that couldn't be asked, since a phone with no signal is not someone removed. Settings → Sign out with no signal says "Signing out needs signal." and clears nothing; one that fails, or hasn't answered in 10 s, says "Could not sign out. Check your signal and try again.", above the button, by which time the copy has gone. The page then gets around on the cached sign-in again (`signOutFailed`) though nothing more is kept on the phone for that page load, and a request that lands after all still finishes the sign-out (`src/lib/signOutWithin.ts`). The service worker (`src/sw.ts`) matches kept pages ignoring `Vary`; a page with neither network nor a copy is sent to the start page the page side kept (`/__pestm8/home`, `src/lib/offline/keptPages.ts`), if that is kept as a page rather than a redirect (`opensAsPage`), so the two can't send each other round; and while a new build installs, the scripts and styles of the one it replaces are copied into `assets` and kept 14 days (at most 400), so a page kept before several deploys still boots. When a new worker takes over, the page fetches its kept pages again (`refreshKeptPages`), opening the cache before each fetch so that a sign-out landing in between leaves the put in a cache nobody can open; until something keeps a start page, that is `/` alone. Loaders in the browser wait at most 8 s for their queries, and not at all when the phone says it has no network (`settleInBrowser`, `loaderWaitMs` in `src/lib/routeQueries.ts`: Schedule, Clients and Job); the server still waits to the end. The Schedule's today comes from its loader and moves to the phone's after hydration (`src/lib/useToday.ts`), so a page the worker kept from yesterday hydrates as it was rendered. The five functions to be kept are asked even when the phone says it has no network (`networkMode: 'offlineFirst'`), so their answers can one day come from the phone. New Job, New client and Add property still never fail fast, since Convex holds the save: while the line is down (`src/lib/offline/useLineDown.ts`: no network, or the socket down 8 s on screen) a caption above the button says it goes when there is signal and to keep PestM8 open until then. With the line down, the business switcher goes only to a business whose `getBySlug`, `access:me` and `listForUser` are already in memory, and otherwise says "Switching business needs signal." Settings → Sign out and the switcher ask `confirmLeave` first (`src/lib/offline/leaveGuard.ts`), which has nothing registered yet; the other five ways to sign out don't ask. Still not an offline queue.
- *Amended (2026-10-25):* **the schedule and New Job open with no signal, from a copy kept on the phone.** The bullet above shipped the clearing first; this is what now writes to that store. **What is kept** is the answers of six queries and nothing else (`KEPT_FNS`, `src/lib/offline/keptShape.ts`): `jobs.listDay` for each day of this week and next (Monday to Sunday, in the business's time zone), `jobs.listWeek` for both weeks, `clients.directory`, `memberships.listForBusiness` and `jobTypes.list`, which is what the Schedule and New Job are drawn from, and `jobs.openWork`, what is booked at each site, for New Job's check that an address isn't already booked within a week. `KEPT_FNS` has named that sixth since 2026-10-27, but nothing asked for it, pinned it or warmed it until the check was built (the matching plan's M5), so until then a phone kept the five. With M5 it is asked for, pinned and warmed with the rest (`keptQueries`), with this week's Monday only, the one the server answers for, and pinned with the kill switch off too, as New Job's check reads it from memory as well. Last week's stays on the phone (`inWindow`, `lastWeekStart`) and in memory until this week's has an answer, so a Monday opened with no signal is still checked from it (it covers this week). It is dated by its own write (`rowAsOf`), never confirmed by `owner.liveAt`, and the stamp doesn't wait on it: refused for the minutes a week takes to turn on the server (`INVALID_WEEK`, noted as `open-work-refused` as it is refused, and again only when its code changes, or once that week's answer has come live or been unpinned (another business entered), as a refusal then is news, and after a reload), it holds back no other "Updated". It is never retried in a loop (`retry: false`): it is asked for again when the server pushes it (`askAfterRefusal`), when New Job's check mounts or the page regains focus or signal while New Job is open (react-query asks again for an entry with no answer on each), or by the keeper's minute-by-minute rewarm once it has gone from memory altogether (`forgetRefusedQueries` dropping it, say), and never on a timer of its own. Never anything `keptOutOfHtml` names, nor `getBySlug`, `access:me` or `listForUser`, which are in every page's HTML, nor a job's or a client's own sheet. **Whose it is:** the rows are written under the owner row, which names the person, the business and whose view of it they are (`lensOf`, `src/lib/offline/keptSet.ts`: the membership, for an owner which of his views, and what the membership may see: its role, whether its lists show the whole business, and its granted capabilities; since 2026-10-27, so narrowing a member makes what their phone kept under the wider view another view's, never served again and written over at the next claim with signal), and that is claimed only once `access:me` has come live over the socket, and only while the socket's token is the page's own person's (someone else signing in in another tab hands this tab their token at its next refresh). While someone works in another member's account, or looks at the business as them, nothing is written and nothing is served, and what is kept stays as it was: a phone never holds another member's clients. Only a live answer is written, one the server has pushed on the socket now open, never one that came from the phone, the HTML or an upgrade, nor one the Convex client answered a fetch with from what it still held of the last connection; it goes a moment after it changes (1.5 s, 5 s for the directory), in a transaction that reads the owner row first (`src/lib/offline/keeper.ts`). What is kept is also pinned in memory for as long as the app is open, and asked for again whenever it has gone, except last week's `jobs.openWork`: unpinned as the week turns, it is held in memory only until this week's has an answer. **Reading it:** the query function races the server against the copy (`keeper.wrap`). With the line down the copy answers at once; on a working line the server gets 600 ms first; either way the server's push is what makes an answer live. A kept answer is used only for the same person, business and view, in this fortnight (and last week's `jobs.openWork`, until this week's has been written), under three weeks old, and in this build's shape (`KEPT_SHAPE`). `convex/keptShape.test.ts` holds every query `KEPT_FNS` names, `jobs.openWork` too, to the shape that number stands for, and each of them says above it that a renamed or removed field means bumping it. A day the phone doesn't keep is decided when the page draws, not by a fetch that fails, and the page says "Not on this phone" in its place. **The upgrade rule:** once a page has hydrated, what its HTML drew gives way to the copy only within 500 ms of the page's first effect, only where the two differ, and only where the copy is newer (`keptIsNewer`). Each row says when the server drew the page whose page load wrote it (`renderedAt`, left on `window` by the head script), and every row is written from answers pushed after that, so a row written under this page, or under one drawn since, is newer however soon after: a caller booked a minute after the app opened, the phone locked, the app reopened with no signal on the page the service worker kept from that opening. Both times are the server's, so no clock is compared with another. A row that doesn't say falls back to being confirmed more than 2 min after the HTML's own answer (`max(row.savedAt, owner.liveAt)` against its `dataUpdatedAt`; the 2 min is for the phone's clock against the server's). Where the copy is newer and the same, nothing moves, but the answer takes the copy's time, so the "Updated" note doesn't hold back at the HTML's. Any later than 500 ms and cards would move under a thumb already reaching for one. **When it is cleared:** everything in the bullet above, and also a claim for another business (the rows, and that business's kept answers still in memory; its pages in the worker's cache go as the page load first claims for this business, before IndexedDB answers, with this business's start page kept and `/__pestm8/home` naming it), a change of view (the rows, written again at once from the answers on screen: the server sends every answer the view changes in the one transition with `access:me`, so nothing is taken off live, and the start page is drawn again under the new view), and `NO_ACCESS` pushed on `access:me` for the business that is kept. Nothing is wiped on a lookup that couldn't be asked, and a switch of business made with no signal clears nothing until a claim is made live, under the person's own view. **What the person sees:** a page the service worker served from its own copy, or one reached with the line down, says so from its first paint (`KeptCopyNote`: "No signal — showing the copy kept on this phone." over "Updated 9:42am"), decided once, never put in later and never changing height, since a line that drops during a visit is `ConnectionNotice`'s to say; an answer from the copy counts in `ConnectionNotice` as waiting until the server confirms it, so a socket that looks open but never answers is noticed too, and the notice says when what's on screen was last updated. Each claim, write that fails, upgrade, note shown and day not kept goes into the phone's connection notes (`kept-claim`, `kept-write-failed`, `kept-upgrade`, `kept-note`, `kept-not-here`, `open-work-refused`, with `kept-peek` and `kept-wipe` from the store). Setting `KEPT_ENABLED` to false still wipes it all at the next page load. Still not an offline queue: nothing typed with no signal is kept, and a save still waits in the Convex client, as before.
  - *Extended (2026-10-26):* **the Clients page, a job and a client open with no signal too, from the same copy.** Nothing more is kept: still the five functions, and still neither sheet's own query. The Clients page, with the line down (`keptClientsMode`), reads every client from the kept `clients.directory`, as it does for a search, and counts and filters what that holds; neither `clients.page` nor `clients.overview` is kept, so neither is asked for then, and with no copy either the list says it could not load at once. That is decided as the page first draws, or later while its list is still on its placeholder (the line going down, or the newest clients 3 s late from the tap that opened the page on a line that looks up with every client in memory; with every client on the phone the loader holds that tap no longer than those 3 s, and not at all on a line PestM8 hasn't spoken on lately), and never once the newest clients are on screen: a page the service worker kept keeps the list its HTML drew, and a guess made while the phone's copy is still being read never takes it off. Its "Updated" note sits under the search box; with the line down the newest clients ask for no more pages, and Show more says more show with signal. A job whose `jobs.get` has not answered, with the line down, or after 3 s while the day that lists it isn't live, shows read-only from that day (`KeptJobView`, from `jobs.listDay`'s row, a day in memory first, then the phone's copy as it would answer for this person, business and view, never a kept day memory has a newer answer for, and only this business's). A client whose `clients.get` has not answered, by the same rule with the client list in the day's place, shows read-only from their row in that list (`KeptClientView`): name, type and status, number, Call and Text (and Email, from a day's row for a visit of theirs, where the phone holds one), each site with Map and its site contact, with "Opens when you have signal." for their contacts, jobs and notes, and for Xero where memory shows the live sheet would have a row for it, and no Add a site yet. Each says "Editing needs signal." with how old the copy is, under the client's Call and Text or the job's property, stays until its query answers, and then gives way to the live sheet, laid out as it is down to there and drawn in the sheet's own body, which the live sheet lands in at the same scroll and is held at the same height (`useHandOverBody`), so a Call under a thumb doesn't move; one the phone holds nothing of says it isn't on this phone and opens when there is signal (`kept-not-here`, with `what`).
  - *Amended (2026-10-27):* **the can't-reach notice gives way to a kept line that already says so.** On a kept page with no signal the note said "No signal — showing the copy kept on this phone." and, once the line had been down a while, `ConnectionNotice`'s band said "No signal" again just over it; a kept job or client said it in its own line and again at the top of its sheet. The product owner chose one: the line about the copy. `src/lib/offline/keptOnScreen.ts` keeps where such a line shows, the page or one sheet (SheetShell gives each its own place through a context, `KeptPlace`): `KeptCopyNote` says so while its words are "No signal — …" or "Could not reach PestM8 — …" (`noteSaysKept`; not "Showing the copy kept on this phone." on its own, which says nothing of the line and is all a socket that looks open and never answers gets, nor "Up to date."), and for up to 12 s of the "Showing the copy kept on this phone." that follows them (`nextNoteHold`, `KEPT_AFTER_DOWN_MS` = `QUERY_WAIT_MS`): the socket is open again before PestM8 has answered on it, the first answer carries every query on screen and can take a while on one bar, and ConnectionNotice, which has counted the kept answers as waiting since the page drew, would otherwise put the band up for the first time just as the signal came back. The note counts only while half of it or more is on screen below where the band shows (`useOnScreen`, an IntersectionObserver, taken as yes until it says): it scrolls away with the page and the band is fixed, so with the note out of sight the band is back to say the line is down. `KeptJobView` and `KeptClientView` count for as long as they show, wherever they are in the sheet (the sheet's notice is in its flow, so one following the scroll would move what is under a thumb), and on a line that looks up too, where their own line says "Could not reach PestM8 — …"; Try again is then on the page's banner behind the sheet. The page's banner (`PageReachNotice`) and a sheet's own notice read their own place and are left out, the live region's words with them, while it counts (`noticeOverKept`, `src/lib/reach.ts`), except while a change is waiting to save (`waitingToSave`, a mutation in flight): only the notice says that, and that a reload loses it. A note on the page behind a sheet leaves the sheet's notice up. A place counts for 1.5 s after its last line goes (`KEPT_GONE_MS`), longer than ConnectionNotice's one-second sample, so a notice the line coming back has just made stale never stands over "Up to date." or a live sheet that has just taken a kept view's place; after that the notice is back by the usual rules. Lines say they show in a layout effect and notices read in one, so a sheet whose kept view and notice draw in the same commit never paints the notice; nothing counts on the server or in the hydration render. What ConnectionNotice publishes is unchanged (the new-version banner still waits on it, and `ConnectionDiagnostics` still sends the notes once it goes), and the page's banner being held back or let through while it is up goes into the phone's connection notes (`notice-held`, with `held`), so a notice there that nobody saw is not read as one that showed. Try again and Reload are not on screen while it is held back; the Convex client goes on reconnecting by itself. The 30 s before Reload is offered runs only while the notice is drawn somewhere, the page's banner or a sheet's line (`useDrawsNotice`, `reloadClockSince`), so a notice that shows after a hold, a sheet with no kept view or a save starting, offers Try again first, as any notice does when it first shows.
  - *Amended (2026-11-01):* **a copy kept after the worker's page was drawn again in the background shows.** The upgrade rule above assumed the page the worker serves is the last page load's own, but a page load also keeps pages without opening them: the start page at its first claim when `/__pestm8/home` isn't there yet (a phone's first sign-in, a switch of business, a change of view), and every kept page after a deploy (`refreshKeptPages`). That page is drawn after the one on screen, so every row the page on screen wrote for the rest of the visit said an earlier time than the page a cold open then showed, counted as older, and never replaced it: the phone held the change and showed the page from before it, under an "Updated" time that was right for that page. Found as `e2e/keptCopy.spec.ts`'s upgrade case failing whenever its last reload kept the start page again. Each page put in 'pages' now tells the keeper when the server drew it (`onPageKept`, read from the head script's time in its HTML), and once the server has spoken on the socket after the put, what the keeper writes says that page's time and every live answer is written again (`notePageKept`, `src/lib/offline/keeper.ts`). Not before: a socket that stopped answering before the page was kept never passes what it held off as newer than a page fetched fresh. Still no clock is compared with another, but the time is now the server's word that the socket had caught up with the page, not that it was opened after it: a socket running further behind the server than the page's fetch took could mark an older answer as newer, until its next push writes it again.
  - *Amended (2026-12-09):* **a change of view draws every kept page again, a late claim still counts, and a view chosen with no signal says so.** Found in a subcontractor's phone notes (28 Nov to 7 Dec): 173 claims of a new view, and twelve `kept-write-failed claim-late`. *Pages:* a change of view drew only the start page again; every other page the worker kept was still the old view's, and opened with no signal it took whose view it was, and what its lists held, from its own HTML (a page left from Overview listed everyone's jobs in My jobs, one left from someone else's account theirs). Now a claim that finds the copy another view's, business's or person's, or lands after the view changed on screen, draws this business's pages again under the view now kept (`redrawKeptPages`, `src/lib/offline/keptPages.ts`): the start page and `/__pestm8/home` first, then up to eleven more, newest first, one at a time; a page that can't be drawn again goes, as do the rest after a fetch fails and every page past those twelve, so opened with no signal it goes to the start page (`homeWhenNoCopy`, `src/sw.ts`). Never the start page itself. Changes of view while it runs draw them all once more after it, once. *Late claims:* every one came as the app came back, after it was put away a second or two after reconnecting: the claim's ten seconds for IndexedDB ran out while the page was frozen, before the IndexedDB frozen with it could answer, and the claim was dropped: nothing written until the next connection, and when IndexedDB had in fact taken a change of view, the next claim found nothing changed and the pages were never drawn again. Now a wait that ends more than `GAP_MS` after it was due slept through a freeze and is given its time again (`inTime`, `src/lib/offline/keeper.ts`); an answer that does come late still claims, unless another claim, a wipe or a sign-out came first (`landed`); and a change of view seen on screen leaves the pages owed until a claim lands (`pagesOwed`). *No signal:* a view chosen with the line down (no signal, or PestM8 not answering, as the business switcher decides it) was held by Convex until the socket came back, with nothing on screen but a greyed-out menu, and the view then changed whenever signal came. Now it is refused before anything is asked (`NeedsSignal`, `src/lib/useSetView.ts`), and the view menu and both Switch to Overview links say "Switching view needs signal." while the line stays down. A choice made with the line up that is then held as it drops still waits, as before.
- *Amended (2026-11-04):* **the edit forms say when their save is waiting for signal too.** A job's (`JobEditForm`), a client's (`ClientEditForm`, on the Clients page and from a job) and a property's still wait, as before, and now show the same caption above Save as New Job and Add property while the line is down (`src/lib/editSaveWaits.ts`). While the save is on its way, ✕, Escape and Back close the sheet without "Discard your changes?", which would be false: the save lands anyway. A refusal that arrives after the sheet has closed is not seen; the form's own checks run before it goes, so that is rare.
- _Amended (2026-11-05):_ **a save from an open sheet carries what its check showed, and the server's refusal comes back as rows of the panel** (the matching plan's M7, `src/lib/sheetChecks.ts`). The checks at Book and Save read the phone's copy, which can be a moment behind the server's book. So New Job sends `siteCheck` (the jobs, visits and Recurring Jobs its rows showed and fixes booked past) in every client mode, and with a new client or site `matchCheck` with `by: 'sheet'` (every client the phone's matcher returned), the site rows it cut past two counted in an "And N more" row and sent with the rest; Clients → New client (`properties.create`) and Add property (`properties.createForClient`) send `matchCheck` alone, each what the press's own checks found as they answered (`createPressReads`), never the form read again as the save goes, so a client or job the phone took in while a slower check was still looking is the server's to name. The work a match row names at its site goes as seen only while the phone's own row is on the panel, and in New site for and Add property the client chosen is dismissed only where the phone said the address is exactly theirs, so the server's exact check stays on for one only like it. The server (`convex/lib/findSame.ts`, M6) refuses only what the phone never showed: `MATCHED_CLIENT`, `SITE_BOOKED`, `SITE_REPEATS`, read by `convexCode` alone (a message that only names a code never counts). The sheet waits up to 3 s for its live client list to hold what a fix books at, then puts the refusal's rows on its save-warnings panel (`SaveWarningsController.inject`) with the phone's own words and "PestM8 found this when saving."; FormAlert stays quiet for that refusal. It waits only for rows it will show that the panel will take (`SaveWarningsController.mayInject`): never for a refusal sent again by itself, which shows nothing, nor for a check edited or the form reset since the press; and only while the panel would take them: an edit while it waits ends the wait, and FormAlert says it then. Someone else's work stays a date alone (C5), its `more` entries counted by the day of their slot (all `more` sends of them, so a visit the office moved can make the count one off). Rows read before New Job's client list (Add property's sites) held what their fixes need are read again in place once it does (`SaveWarningsController.refresh`), however late, and a fix that comes in is held as any new fix is. Book anyway sends back everything it named, `more` too, under the same `clientRequestId` (a refused save wrote nothing), and books once; a refusal of the site's work naming only rows already shown and booked past, in the same words, is sent again at once, once, straight to the server (`BookingSession.book`'s `again`, which sends nothing once the sheet is discarded or gone; since 2c-J one refused as a booking kept is kept afresh instead), so the week turning never loops, and a `MATCHED_CLIENT` never is (it names only clients not dismissed, so a row of the same id in other words, an exact site where the phone saw one only like it, is news); what a refusal sent again by itself named goes back with a later press only with rows of its own check (a client found on the send again keeps none of the site's work, which a change of the day would leave sent as seen at a date it was never shown for). An "And N more" is no news where every row it counts (`counts`) was listed by the same check, as a row of its own or in a count (the same work told again by its other slot after the week turned, sent again by itself); one counting anything more is new, and never shown alone: with nothing else new, the rows it is the rest of are said again with it. A form edited or reset while the save was out shows no rows, and FormAlert's copy says to press again. Every straight call from the sheet carries them, including the fallbacks when a keep takes too long or `OUTBOX_PAUSED`; since 2c-J the booking a phone keeps (the outbox) carries them too (below). No backend change: the arguments are optional and were live from M6.
- _Amended (2026-11-11):_ **every way to sign out asks first, and so does a switch of business, about the bookings kept on the phone and not sent yet** (the outbox, `src/lib/outbox/`, part 2c's 2c-F; behind `VITE_PESTM8_OUTBOX=on`). The bullet above had `confirmLeave` with nothing registered, and only Settings asking it. All six ways out now go through one hook, `useSignOut` (`src/lib/useSignOut.ts`): Settings, the no-business screen, set-up's "Signed in as …", the two-step screen and the join and start pages, each with a `FormAlert` just above its button. With no signal it says "Signing out needs signal." and clears nothing, on all six (before, only Settings refused; the other five cleared the phone, then sent a request that could not land); otherwise it asks `confirmLeave` (the button saying "Signing out…" from the tap, `aria-disabled` while it asks), asks about the signal again, counts what it is about to discard, and `beginSignOut`, then the request, given 10 s, and a full load of the sign-in page in place of the page left (`location.replace`, so Back doesn't return to it: Settings' used to push it, `location.href`) or of the same link again; one that fails says so and, where its confirm discarded bookings, that they stay discarded ("The 2 jobs not sent yet were discarded.", or "Any jobs not sent yet on this phone were discarded." after the generic question), and never of one being sent as it went, whose call is still out from a page still signed in ("1 being sent may still be booked — check the schedule before booking it again."). The guard registered is `OutboxLeaveGuard`, mounted once at the root with the outbox, sender and keeper (`src/components/shell/OutboxLeaveGuard.tsx`; what it asks is `leaveQuestion`, `src/lib/outbox/leaveAsk.ts`): the person's bookings not sent yet, in every business for a sign-out and in the business left for a switch, none a sign-out already discarded (`stillKept`). A sign-out holds every send from the phone, in every tab, while it counts (`holdSends`, `src/lib/outbox/switchGate.ts`, as a switch of account starting does), giving a send already out up to 4 s (`ANSWER_WAIT_MS`) and still asking for the send lock past that, so no other tab starts one; counts from a fresh read of the phone, given up to 3 s (`PEEK_TIMEOUT_MS`), after which it asks the generic question rather than go; holds only this tab's sends while the question is up (`holdSendsHere`), as it is up for as long as the person leaves it and no tab may hold every other's that long (D6, S12); and, answered yes, holds every tab's again until it has discarded them, counts again from a fresh read, and asks again if anything changed under the question. A switch waits for nothing: what it leaves is kept whatever it is. With no IndexedDB or Web Locks nothing was kept and nothing is asked. With keeping off, a phone that never kept a booking (`keptBefore`, a note in localStorage that a wipe leaves) is asked nothing it wasn't, so a build with the flag off asks nothing new until a phone has kept; one that has, with keeping on before, is asked as with it on, since what it holds is still shown and sent (D14). The sign-outs' refusal with no signal and their 10 s limit ship whatever the flag, as the kept copy needs them, and so do the `FormAlert` that says either and Settings' full load replacing the page left rather than pushing it (Back after signing out goes to whatever came before Settings, which sends a signed-out person to the sign-in page as Settings did). `ConfirmDialog`'s `labelInset`, which holds each button's words to the two lines its 44px fits (`line-clamp-2`, ending in "…") and 12px clear of its rounded corners, is the leave guard's alone, so every other dialog's words are drawn as they were, flag off or on ("Keep them running" stays on one line at 375px, and a long job type's "Keep {name}" is left as it was). The bookings are said where the person looks, never counted into the server's numbers: the Week View draws each day's, last in its section; `ConnectionNotice` has a line for the business on screen's, needing a look included (one still waiting that has waited too long to go by itself among them, `goesOnlyAfterALook`, as the sender won't send it once there's signal), whatever their day; `SwitchBanner` says the person's own are held while switched; the business switcher names another business's; and `/login`, join and start say whose are on the phone, from the phone's read, which needs no sign-in (`OutboxOnPhoneLine`), under the title, over the line under it, so the smallest phone shows it. No backend change.
- _Amended (2026-11-13):_ **the bookings not sent yet show in the lists of every day too: the Job tab's and a client's** (part 2c's 2c-H, plan §9.8; `useOutboxList`, `src/lib/outbox/outboxList.ts`). The Job tab has a "Not sent yet" group above its list (`OutboxGroup` with no day, headed in an `h2` as a section of the page), under "All statuses" only, and for a person chosen or "Just my jobs", those they lead or are also going on (`jobTabShows`); its list reveals from what is left once the slots have taken their jobs out, so a job that comes in at the top as its booking is sent takes no card of the revealed. A client's Jobs tab has theirs at the end of "Coming up", in "Nothing booked."'s place where there is nothing else (`OutboxVisits`), and so does the sheet kept on the phone, under its Jobs row's "Opens when you have signal.": each on a site of theirs, or a new site for them under every site. Each keeps its slot as a day's does (`latchSlots` with `dayShown` null), drawing its job once the list has it and keeping that row out of the list until the next redraw (a filter, the view, the site, the account, the tab, or the sheet closed: `useOutboxList` adds `lensOf` to every list's key, so a slot never outlives a switch into someone else's account), so a sent one changes in place and nothing under it moves; a Recurring Job is drawn as the visit booked (its `firstJobId`, else its series' visit at the time booked, else the first after it), never one the series projects ahead, which a client's list, latest first, has above it. A booking whose job arrives before this tab hears it went (sent from another tab, say) is drawn once, as its job, wherever the job carries its request id: a day's list and the Job tab (`...redactJob`), and a client's jobs, whose visits and services `clients.summary` now gives it (`clientRequestId`), a Recurring Job's visits there taking their service's (`seriesRequestId`), so a booked service is kept out of "Recurring services" and its visit drawn in the slot before the answer, as once it is heard (plan §9.4, "Always dedupe"). A Recurring Job's visits in a day's list or the Job tab carry nothing of the booking, so there one whose visit comes first is drawn beside it until this tab hears the answer (its series and first visit, `firstJobId`) or the phone's storage has it sent: a moment for one sent from another tab, up to the half minute before a "Sending…" left by a page since closed is settled, and, for one New Job sent straight and couldn't take off the phone, until it is sent again or discarded; left, as listing the series' request id on every visit would widen `jobs.listPage` and `listDay` (a kept query). Since what is under the group moves when one comes, one comes only as the list first draws, at a redraw, or booked in this tab since, by when this tab booked it, never the booking's own time, which the sender changes too (`listAddRule`, `OutboxModel.keptHere`); the Job tab's first drawing offers them only where reached in the app, decided on its first render and kept (`useFirstDrawOffer`, the install card's rule with `cameByHistory`): never on a full page load, whose HTML drew the list without them, nor with Back or Forward, whose scroll the router puts back. The client's Jobs tab waits for the phone's read with the summary (`useOutboxSettled`), so its group is there as the tab first draws; that read, and `useOutboxItems`, tell a hydrating render from a later mount by the store's server snapshot, never the per-mount `useHydrated`, so a tab mounted once the phone was read draws from its first render, with no frame of "Loading their jobs". With the outbox off (D14) they show as before, but only those already on the phone; and "Book a job for this client" on the kept sheet, which opens New Job on their site and lands on Jobs once booked, is behind the flag: with it off, a booking made with the line down is held only while the page stays open. With it on, New Job begun there stays open when PestM8 answers that it can't load the client, or that they're gone. A booking that will go only after a look no longer says it goes when PestM8 is open with signal (`outboxInset`, `needsALookWords`): it says why, and what to do: its first visit went by before it was sent ("Edit it to change the start date."), or it was saved before a sign-in since, or it has waited more than three days ("Send it when you have signal, or edit it."), Send then waiting on whatever holds it now, which it names ("Send it once two-step sign-in is set up, or edit it."), never on signal it has. One backend change, deployed before the frontend: `clients.summary` adds `clientRequestId` to each visit and each service. It is additive, `clients.summary` has no returns validator and is not a kept query (not in `KEPT_FNS`, so `KEPT_SHAPE` stays), and the frontend reads the field as optional, so against a backend without it a client's Jobs tab only draws a booking whose job or service comes first beside it until the answer is heard.
- _Amended (2026-11-18):_ **a booking can be made on a client or site that is itself a booking on the phone not sent yet** (part 2c's 2c-I, plan §7; behind `VITE_PESTM8_OUTBOX=on`). New Job's Property picker lists the person's bookings for the business, not sent yet, that make a client or a site, at the top of "Added recently" with "Not sent yet" under each, a line read in sun (`text-ink-2`, the Combobox option's `status`), "Sending…" while it is being sent (`unsentSites`, `withUnsentSites`); one level only, which the store's transaction holds too: a Book or Edit that would make one deeper, on itself, or put one others are made on onto another, is refused (`keepsToOneLevel` for a Book, which also refuses one on a booking gone from the phone or someone else's; `nestsDeeper` for an Edit), as two tabs could otherwise; New Job says so in `UNSENT_NOT_KEPT`'s words. "New site for an existing client" isn't drawn while the client list has none, as a client not sent yet is never offered in "New site for": decided as New Job opens, and never put in while Existing client is on screen (`offersNewSite`), so a business's first client sent while the form is open brings it in at the next change of mode, never above the fields under a thumb. New Job counts them wherever it asks whether there is anything to pick, so a business with no clients yet and one booked on the phone opens on the picker. A booking made on one is kept as `{ local }` with `dependsOn`, and never sent straight: its keep is waited on for `STORE_OP_MS` rather than `KEEP_WAIT_MS`, as there is nothing to fall back on; where the phone can't keep it, Book is refused (`UNSENT_NOT_KEPT`) and the draft takes new ids (`renew`), so Book again keeps it afresh, never under the key given up on, and the kill switch leaves it held, not sent without its site. The sender holds it behind the one it was made on (G8 `behind`) while that one waits or is being sent, and held (`parent`) while that one needs a look, counted then with those needing a look. Its sheet says "Not sent yet — it goes after the first booking for Jane Nguyen." unless what holds that one holds the phone as a whole (signal, two-step, a sign-in check, another account), which it names: `heldReason` follows `dependsOn` once, never on. It says so too while that one was sent and never answered (its own sheet saying it may already be booked), which may take a while to settle; only while that one's call is out, here or in another tab, does it go "in a moment". Once that one is sent, the dependant's own step asks `clientRequests.find` kind `site` under that one's request id, on the live line, on every run until it is answered, so one whose answer came with the line down, or in another tab, is followed later and never needs a look for that; it goes to that site, kept in memory for the page load and written on that one as its `result.propertyId`, which a client's sheet, the kept one with no signal included, lists the ones made on it by. An ask refused is noted in the phone's log once per code (`outbox-site`, `refused`), a two-step refusal flagged as any is; one not had leaves the others made on that one for the next run, so they go oldest first. A site wiped since, or the one it was made on gone from the phone, needs a look (`NOT_FOUND`). The backend stamps a site `jobs.create` or `recurrences.create` makes for a new client or site with the booking's own `clientRequestId` (`resolvePropertyId`'s `requestId`; never one booked at, nor when a site already carries the id), so `find` kind `site` names the site the first booking made wherever the office has moved that booking since, and a wipe keeps the booking and its site each under its own kind. The same id so names two records: a booking's key sent with a site save (`properties.create`, `createForClient`) is answered with the site that booking made and makes nothing, as any repeat is (`convex/lib/clientRequest.ts`). Every member can read a booking's key off the site it made, as any record's (`properties.search`, `list`, `get` and `listByClient` return the whole row): it gives the ids of a job they may not open and the site it is at, and opens nothing. Against a booking from before the stamp, `find` kind `site` answers null and the phone goes where that booking is now (`find` of its own kind): a booking the office moves between the first send and the second takes the second with it (plan §15). The page load's sweep and the sender's forget of one sent ten minutes ago keep a sent booking while any made on it is unsent (`waitedOn`, `sentAndDone`), each decided in its own transaction (`forgetSentChange` reads every item, as `ItemChange`s do), and while an open New Job in any tab offers it (`useHoldOffered`'s shared `offerLock`, `offeredNow`; the sender looks again each tick while one is so kept), for the sender alone: no screen draws one sent before the page loaded (`sentBeforeThisLoad`, from the page load's first read). An Edit of the first rewrites the whose and where of those made on it in the same transaction (`updateDecision`'s `also`); its Discard takes them in one transaction, and says so ("Discard this job and the 1 booked after it for Jane Nguyen?" / "Neither has been sent, so they’re only on this phone. This can’t be undone." / Discard both / Keep jobs). Nor does New Job take one off by itself while one made on it waits: a first booking refused, or held by `OUTBOX_PAUSED`, inside the wait of the New Job still open on it (one made on it picked meanwhile in another tab, where it says "Sending…") stays as the answer left it, needing a look or held, and that sheet closes with it kept (`leftDropChange`, an `ItemChange`), so the one made on it says it goes after it, never that its client or site was deleted. An Edit of one made on it opens New Job on that one's picker entry, whatever has become of that one, sent before this page load included (`useOutboxItems`' `keep`): "Sent just now", or "Sent" where it went before New Job opened; unless it needs a look because the site that one made has been deleted (`NOT_FOUND`), when it opens on no site, to choose another (`formFromBooking`'s `siteGone`). One sent while New Job is open stays in the picker where it was, chosen or not, "Sent just now", so no row under it moves (`unsentSites`' `openedAt`), and on the phone while the form offers it, so a choice of it is never cleared nor a booking made on it left without its site; the site it made comes into "Added recently" under it, as any site added meanwhile does. One New Job sent straight and couldn't take off the phone (`LEFT_ON_PHONE`) is never offered, as it may already be booked; chosen already, it says "Needs a look". A client's sheet lists one made on another as it does that one: while that one isn't sent, by that one's booking; once it is, by that one's `result.propertyId` as the sender wrote it, else where their jobs show that one is now (`bookedForClient`'s `parentOf`, and `madeAt` from `clients.summary`'s `clientRequestId`): until the sender has asked, one the office has moved is listed where it went (plan §15). One that may already be booked asks "This may already be booked. Discard it and the 1 booked after it from this phone?", with the cascade's Discard both / Keep jobs. **Offboarded:** `businesses.listForUser` names whose list it is on every row (`userId`; additive, no returns validator, not a kept query, so `KEPT_SHAPE` stays), and `forgetNotListed` forgets a business's bookings on a list every row of which names the person, though it lists none of the memberships their bookings were saved under: a booking for a business they were taken off goes once the list of the business they joined next is live, not at their first booking there. A list naming anyone else, or naming nobody on some rows, forgets nothing, nor does a list of no business (a hand-over can show the last person's on the socket carrying the next one's token); one naming nobody at all (a backend from before) only as before. Backend first. With the flag off nothing is made on a booking not sent yet, and on a phone with none on it (every prod phone: the flag has never been on there) nothing on screen changes. What ships whatever the flag: the backend's stamp and `userId`; the sender's forget on a list naming the person; the ten-minute forget and the sweep passing over a booking an open New Job offers (with the flag off only an Edit's own first booking, which waits on it anyway) and the forget decided in its transaction; "Needs a look" for a first booking left on the phone, in such an Edit; and, for bookings already on a phone (D14), what sends, keeps, shows and clears one made on another: the sender's site ask and `NOT_FOUND`, the sweep and the ten-minute forget keeping a sent first booking (`waitedOn`, `sentAndDone`), the store's one-level rule, its sheet's held words, its Edit (New Job offering that one alone, `offersUnsent`) and the cascade Discard.
- _Amended (2026-12-03):_ **a booking kept on the phone carries New Job's checks, and the outbox answers their refusals itself** (part 2c's 2c-J, J2; behind `VITE_PESTM8_OUTBOX=on`, so with the flag off, as on Vercel, nothing is kept and nothing a person sees or sends changes; no backend change: `matchCheck` and `siteCheck` are optional and live since M6). A kept booking stores what its press's checks found (`ItemChecks` on the item: `dismissed`, `seen`, `seenSeries`, absent with none; `OUTBOX_V` stays 1 while the flag is off on Vercel). The sender sends `siteCheck` whenever checks are stored, and `matchCheck` only with a new client or site, `by: 'sheet'` only while New Job's sheet is waiting for this booking's answer (`sendHeld`'s listener, up to 4 s), else `by: 'outbox'` (`checksToSend`; its keys are tested against the live validators with `exportArgs`). A refusal the sheet waits for is the sheet's, rows of its panel, as a straight call's is; any other (`MATCHED_CLIENT` → MATCH, `SITE_BOOKED` and `SITE_REPEATS` → DOUBLE_BOOKED, `outboxRules.ts`) needs a look, with the refusal kept as the server sent it (`problem.refusal`) for the booking's sheet to word (`checkRefusalWords`) and fix: **Send** sends everything named as seen (and marks `sentPast`, for "More at …"); **Book on {client}** books at the site of theirs the server found, else a new site of theirs at the address typed, with who rang in Notes (`callerLine`) or as a business's site contact (`bookOn.ts`, loaded at the tap), and dismisses nothing, as the server checks no match at a site chosen nor for another client's at a new site; **Book as a new client** dismisses every client found. Each fix is one transaction for the refusal the sheet showed (`stillRefused`), back to waiting under the same request id with no failure counted, so two taps or two tabs send once. An Edit's Book keeps the new press's checks, every dismissed client, and what was seen only while the site and the day are the same (`checksAfterEdit`). A booking made on one not sent yet is checked at Book at the address that one typed, for its client, on its own date (`unsentSiteAt`), sends no `matchCheck` and no `{ local }` id, and goes with what that one and those made on it already sent made, and were sent past, as seen (`seenBeside`, as the transaction marking it as going reads them, never a tab's memory, a moment old), waiting while one made beside it has gone with no answer settled yet (`siblingGoing`, its sheet saying it goes once PestM8 knows whether that one was booked while no call for it is out, held reason `sibling`; one at a time across tabs and beside New Job's own send too, as each is marked as going, `beginSendChange`, New Job then told it is kept; one itself left "Sending…" is settled without waiting, as settling makes no call): a sent one stays on the phone, through the ten-minute forget and a reload's sweep, while another made beside it waits (`keptForOthers`). A refusal the sheet waits for that names only what the press booked past is sent again as the send refused went: straight after a straight call, kept afresh after the booking kept (`BookingSession.book`'s `again`). A refusal of its checks that comes in while the booking's sheet is open holds its fixes for `FIX_ARM_MS` (Send for `SUBMIT_ARM_MS`), and Book on is made of the booking as the phone holds it at the change (`bookOnChange`), its caller's line told, for a client the phone's list doesn't hold, by the evidence the server found them by (`bookOn.ts` `vouchedBy`). New Job's server check of a date past the weeks held (`serverChecks`) now holds whether the booking goes straight or is kept.
- _Amended (2026-12-05):_ **a booking kept on the phone that the server finds is a client the business already has is moved onto them, once, and flagged "Booked on {client}"** (part 2c's 2c-J, J3; behind `VITE_PESTM8_OUTBOX=on`: the sender moves nothing in a build with it off, and no screen draws a flag, so on Vercel nothing a person sees or sends changes; no backend change: `matchCheck.applied` is optional and live since J1). On a `MATCHED_CLIENT` answering a `by: 'outbox'` call, for an item never moved (no `applied`), with exactly one `auto` candidate (the server's `autoRule`: the exact address, or a mobile or email that client alone holds, with the exact two-word name no one else has), nothing in `more` and the candidate not dismissed, the sender rewrites the booking in one transaction (`rewriteChange`, sender.ts `rewrite`): typed as a new client, it goes at the candidate's site at the address typed (`{ propertyId }`), else a new site of theirs there with the typed address, who rang put first in the notes only where it fits under `MAX_JOB_NOTES_LENGTH` or as a business's site contact (`bookOnBooking`, shared with the sheet's Book on, with the client list the query cache holds, else the client as the server named them, keeping a person's mobile and email as typed where the server found them by those; its module loaded within `FIND_WAIT_MS`, else the booking needs a look); it stores `typed` (`{ property, notes, line? }`, `line` only where one went in) and `applied` (`{ clientId, evidence }`), its card becomes the candidate's, and those made on it follow (`updateDecision`'s `also`); back to waiting under the same request id, no failure counted, sent again at once, logged once as `outbox-rewrite` (counts and kinds only). Typed as a new site for a client chosen, a candidate that is that client's own site is booked at (`{ propertyId }`) with no `applied`, `typed`, caller line or flag; any other needs a look. An item changed since it was marked as going (`updatedAt`, or anything in it: an Edit landing, `markSessionEnded`, a stale `endEdit`) needs a look instead, the refusal kept. An item holding `applied` sends `matchCheck { by: 'outbox', dismissed, applied }` whatever it goes to, so the server records the move; one made on it (2c-I) inherits the move only at send, never stored (`inheritedApplied`), as `{ by: 'outbox', dismissed: [], applied }`, and the moved booking's caller line first in its own notes where it fits, while the line is still first in that booking's notes (`notesToSend`, `callerLineOf`). Once moved: another `MATCHED_CLIENT` needs a look (never a second move: `applied` is the loop guard); Book on the client it was moved onto keeps `applied` and `typed` and adds no second caller line; Book on anyone else drops both (the line stays); Book as a new client puts back `typed.property`, the card as typed, and the notes without the line while it is still their first line as put, drops both, and dismisses every client found, `more`, and the client it was moved onto; Send keeps both; an Edit keeping the site keeps both and one moving it drops both. `SITE_BOOKED` and `SITE_REPEATS` still need a look. Once sent, the booking and every one made on it are flagged for seven days from `sentAt` (`FLAG_KEEP_MS`, `flagOf`), or until Got it (`gotIt` on each of the chain that is sent, `markGotIt`, one transaction through `updateWhere`, which now hands every change the whole outbox; one not sent yet is left as it is, its `updatedAt` too, and is never flagged once sent, as Got it on the booking it was made on answers for it; Got it not kept within `STORE_OP_MS` gives its button back and says so under it, `GOT_IT_UNSURE`), and the chain stays on the phone that long through the sender's tidy, `forgetSentChange` and the page load's sweep (`sentAndDone`), each asking `keptForOthers`; the screens, which leave out one sent before the page loaded (`sentBeforeThisLoad`), read it for its flag alone (`useOutboxItems`' `sentBefore`); a sign-out, a business left or someone else signing in still takes them. The flag is drawn from the item and the job (`bookedOnCards`, `bookedOnSheetOf`, one rule for both, `isFlaggedJob`: by `result.id`, a Recurring Job's by `firstJobId`, else its visit at the time booked, never a later visit, the sender asking a flagged one's first visit once a page load where it was never named, so one begun in the past is found (`askFirstVisits`); and only while the job is still on the client it was moved onto, by id on the sheet and by name on a card, so one the office has since moved shows none), "It’s in the job’s notes." only while the line is still first in the notes it went with: a line on `JobCard` and the Week View's block, and a panel on `JobDetailSheet` and `KeptJobView` (design-system.md, What only the device knows). New Job's picker stops offering a sent booking that was moved, unless chosen or offered already by the form open: a row the open picker has offered stays where it was whatever the rule makes of it meanwhile (`unsentSites`' `offered`). The panel's Open the Recurring Job opens the Recurring Job view on that one, its card first and opened (`/job/recurring?series=`), and says it opens with signal in the copy kept on the phone. The item's new fields are optional and absent when unset, so `OUTBOX_V` stays 1 while the flag is off on Vercel (outboxShape.test.ts).
- _Amended (2026-12-05):_ **a moved booking's job sheet offers "Book as a new client instead", which puts the move back through the job sheet's own call, never the outbox** (part 2c's 2c-J, J4; behind `VITE_PESTM8_OUTBOX=on`: with it off no panel is drawn, so no row, and nothing a person sees or sends changes; no backend change: `jobs.update`'s `newClient` and `bookAsNewClient` are J1's, live since then). Whether the panel's row is there is decided with the panel (`ROW_GATES`), then what it holds asked again on every change to the phone's bookings and to the line (`bookAsNewOf`, lib/outbox/bookAsNew.ts, pure): offered where the panel's booking is flagged (`flagOf`) and a one-off, every booking of its chain (`chainOf`) is sent and none a Recurring Job (a newer build's bookings counted too, `foreign`, by what every build keeps of them, `state` and `kind`, and `dependsOn` as `keptForOthers` reads it; nothing of a new client is ever read from one), the booking the chain was made on holds `applied` and a `typed` new client, none of the person's other bookings of the same caller (`callerMatesOf`: booked on their own and moved onto the same client at the same address typed, by `siteKey`, or not moved yet and typed as a new client of the same name there, by `nameKey`) is still on the phone (they wait as the chain does), a Recurring Job, or put back alone already (the site's `PUT_BACK_FROM_SITE`), it isn't moved onto the client's own site (`{ propertyId }`) with others booked there with it, or with those others, none of which made the site (the server would answer `JOB_HAS_FOLLOW_UPS`; one that made it, `newProperty`, has the server hand the site over with them all), no refusal is kept on the chain, the job as the live sheet shows it (its client and its site, by id and address) isn't on another client than the one the panel names (`liveLockFor`, `JOB_MOVED`, as the server asks first: the kept copy drew the panel, or the office moved the job with it open; not where a tap whose answer was lost leaves it, which the server answers as done, `putBackWithChain`: on a client with the name typed at the address typed, `onClientTyped`, never by the name alone, and alone in its chain or still at the site the chain was booked at, which only a hand-over keeps; one of a chain on such a client at another site is the office's, `JOB_MOVED`), at another of that client's sites than the one it was booked at, where the phone knows it (`JOB_MOVED_SITE`, the server's `JOB_MOVED`: the first booking's `{ propertyId }`, or the site it made once one made on it asked for it, `result.propertyId`), a Recurring Job's visit, invoiced, paid, or with a report among those its Report & photos card lists (`liveLockOf`, reading that card's own `reports.listByProperty`, skipped with the flag off, the button greyed while it is out; a report binned or past the site's newest twenty is answered only after a tap), or with a report there on another job of its chain or of the same caller's moved there too (`BOOKED_WITH_REPORT`, the server's `JOB_HAS_FOLLOW_UPS`: no site handed over with a report on it, and never the caller on two clients) (each said in the button's place before any tap, `bookAsNewLocked`), the live sheet's `canEdit` is true and the line is up (`keeper.downReason`). One tap, after a `ConfirmDialog` that always says any others still at the site booked on the client the same way go with it (a second phone's may, which this one can't see), sends `jobs.update({ businessId, jobId, newClient })` alone, for the job the sheet shows, `newClient` exactly as typed with no field undefined (`typedClientOf`), through the sheet's own `useMutation`, failing fast on `isOffline()`; a second tap while it is out does nothing. Its answer is kept on the phone in one transaction through `updateWhere` (`markPutBack`, `putBackDecision`, on each of the chain that is sent, `updatedAt` always moved on so other tabs take it in): done, or answered as done, `putBack: true` on every booking of the chain, and on the person's other sent one-offs of the same caller the server's hand-over carried with it (`siteMatesOf`: moved onto the same client at the same address typed, by `siteKey`, and those made on them; `with`), and `flagOf` is null for one put back or made on one put back (sent later included), so the chain leaves the phone with the sender's first tidy `SENT_KEEP_MS` after the mark (`keptForOthers` keeps it that long from `updatedAt`, and the sender wakes for it), time for another tab with the sheet open to read the mark; `NOT_ALLOWED`, `noMove: true` on that booking alone, its flag gone; `JOB_HAS_FOLLOW_UPS`, `JOB_MOVED`, `JOB_IN_SERIES`, `JOB_HAS_REPORT`, `JOB_INVOICED`, `JOB_PAID` or `NO_ACCESS` (`PUT_BACK_REFUSALS`), `putBackRefused` on every booking of the chain, the button gone and the flag kept until Got it: the code on the booking tapped, and on every other `JOB_HAS_FOLLOW_UPS` (booked with one that stays), as a report, invoice, payment or Recurring Job is the tapped job's alone, or the phone's own `BOOKED_WITH_MOVED` where the tapped one was `JOB_MOVED` (gone from the site, so never that it is still there; `KeptRefusal`), but `NO_ACCESS` on each as it is (`refusalOf`), and `JOB_HAS_FOLLOW_UPS` on the person's other sent bookings of the same caller the hand-over would have carried (`siteMatesOf`, `with`), as PestM8 refuses them so while the one tapped stays (a refusal of their own kept; nothing for `JOB_MOVED`, which takes the one tapped from the site); anything else, nothing (the button stays, and the panel says why); the answer not kept on the phone within `STORE_OP_MS`, the panel says so (`BOOK_AS_NEW_UNSURE`). The confirm's way out closes it while the call is out, which Convex holds across reconnects with no time limit, and says "Close" meanwhile, the panel's button "Booking…"; the answer lands in the panel all the same, and closing it so holds every answer's room for the rest of the opening (`bookAsNewAnswers` unseen in the row, `BOOK_AS_NEW_ALERTS` under the panel's buttons), so an answer with no tap to follow moves nothing. An answer the phone never kept (the app closed with the call out, its storage not answering) is made good by the job's live sheet: opened afresh on a job a flagged one-off made that is on another client by now, it draws no panel and clears that booking's flag (`movedOffFlags`), so its card, which matches by name, loses the line too: where a lost tap leaves it with its chain (`putBackWithChain`: on a client with the name typed at the address typed, `onClientTyped`, by `nameKey`, and by `siteKey` of the site the live sheet names, where PestM8 leaves every job it puts back; and alone in its chain, a newer build's bookings counted as the gate counts them, or still at the site the chain was booked at, `bookedAt`, which a hand-over keeps as it takes the chain with it), its chain `putBack`; anywhere else (the office's move of that job alone, another client of the same name at another address included, and one of a chain on a client with the name typed at another site than the chain's, which no tap could have split from the rest), that booking alone `noMove`, the rest of its chain still flagged where the move put them. The answer is read by `convexCode` alone (`bookAsNewAnswer`; signed out by `isUnauthenticatedError`, as the server says it, `Unauthenticated`), logged as `outbox-book-as-new` (its kind, code, the chain's size and how many of the same caller went with it). A tap in one tab is seen in another through the phone's change. The three new item fields are optional and absent when unset, so `OUTBOX_V` stays 1 while the flag is off on Vercel (outboxShape.test.ts).
- Install prompt: `manifest.webmanifest`, `any` and `maskable` icons, `display: standalone`, `theme-color: #FF3B30`.
- *Amended (2026-09-29):* **the app icon is the logo — the green ant on black — and an iPhone opens the Home Screen app on that icon, not on black.** iOS takes no launch screen from the manifest: unless an `apple-touch-startup-image` names an image of exactly the screen's size, it shows black until the first paint. `src/lib/appIcons.ts` links one for each iPhone and iPad screen in `src/lib/launchScreens.json`, light and dark, each the icon on `--canvas`. Every icon and screen is drawn from `public/icon.svg` by `pnpm icons` (`scripts/build-icons.mjs`) and committed, and `appIcons.test.ts` fails when a screen, an image or the canvas colour drifts; a new iPhone size is a line in the JSON and a rerun. The screens are kept out of the precache (1.4 MB, of which a phone uses two). iOS keeps the icon and screen it was given when the app was added, so an installed app picks them up only once it is removed from the Home Screen and added again. Android draws its own launch screen from the manifest's `background_color` and icon; it has one colour for both themes, so it stays the light canvas.
- *Amended (2026-09-29):* **installing is offered wherever someone might look for it, on every device, not only at the end of set-up.** Someone who deleted the Home Screen app could not find the way back. Settings → Install app (every role) shows this device's steps; the sign-in screen has "Put PestM8 on your Home Screen" on a phone or tablet in its browser, because an iPhone's Home Screen app keeps its own sign-in apart from Safari's and deleting it signs that person out; and the schedule shows a card to a phone using PestM8 in its browser, put away for 30 days with ✕ (or by set-up, which has just shown the same steps). Which steps a device gets is `src/lib/installMethod.ts` (iPhone Safari, other iPhone browsers, an app's own browser that can't install, Android Chrome/Samsung/Firefox — an Android tablet asking for desktop sites included — a computer's Chrome or Edge, a Mac's Safari, or none); Chrome's prompt, where it has offered one, makes it one tap, and says "Installing…" until the app arrives. On Android the card stays away while Chrome knows the app is installed, and comes back once Chrome offers to install it again (the app was deleted). The card's memory is the browser's storage, which Safari clears after seven days of browsing without a visit, so for someone who mostly uses the Home Screen app its 30 days can end sooner. Nothing device-dependent is inserted during hydration: the link's row is always rendered, and the card is decided on its first render — never on a full page load, nor after Back or Forward, where the router restores the scroll.
- **Build gate:** `pnpm build` fails if `sw.js` is missing or empty (`scripts/build-sw.ts`), and then fails again unless the built server actually *serves* it (`scripts/check-sw.mjs` boots `.output/server` and requests `/sw.js`). Both halves are needed: a worker written after Nitro baked its static-asset manifest existed on disk while every local production run answered `/sw.js` with a redirect to /login, so nothing about the worker could be tested before it reached Vercel.

---

# Part 6 — Delivery Plan

## 6.1 Phase 1 — Foundation (weeks 1–2)
TanStack Start + Convex + Better Auth wired. `businesses` / `memberships` / users. Business switcher. `requireMembership` + the Playwright access-control suite (§6.4) written **before** the features it guards. Design tokens into Tailwind `@theme`. AppShell with responsive nav.

## 6.2 Phase 2 — Core loop (weeks 3–5)
Properties, jobs, recurrences. Week strip, month picker, day list, job cards, job detail sheet, layers panel, hold-to-call. Dashboard. Clients. This is the smallest thing the design partner can actually use — get it in his hands here, before reports or Xero.

## 6.3 Phase 3 — Money & compliance (weeks 6–9)
Xero OAuth per subcontractor + invoice push. Report templates ×3, builder, finalise-and-lock, PDF export, durable-notice task. Notes. SMS reminders. Weather.

## 6.4 Phase 4 — SaaS & hardening (weeks 10–12)
Stripe subscriptions, onboarding, tenant provisioning. PWA. Sentry. Desktop layouts. Audit log surfacing.

## 6.5 The access-control test matrix
Write these as Playwright specs early; they're the tests that matter most, because a leak here is a business-ending trust failure in a product whose selling point is that subcontractors are independent.

| Scenario | Expected |
|---|---|
| Sub, Other people's jobs Hidden, own job | full read + edit |
| Sub, Other people's jobs Hidden, other's job | not in list, direct URL → 404 |
| Sub, Other people's jobs View only, other's job | read-only, edit controls absent, mutation rejected server-side |
| Sub attempts invoice on other's job | rejected server-side, not just hidden in UI |
| Owner, any job in own tenant | full access |
| Any user, job in a tenant they aren't a member of | 404, no existence leak |
| Sub in two businesses | switching context changes visible data; no bleed |
| Xero contacts (Release 3), any client written in business X | sent to every organisation connected in X (the business's and each member's own); never to one connected only in another business |
| Member connects the business's organisation, or one already connected in the business | refused at the callback (`business_org`, `taken`); no connection is made |
| Owner disconnects a member's Xero; anyone connects or disconnects while switched | rejected server-side (`NO_ACCESS`, `SWITCHED`) |
| Someone finishes a connect another person started | rejected server-side (`NO_ACCESS`) |
| Xero invoice on a job led by A (later phase) | lands in A's own organisation only |

*Amended (2026-10-06):* the row "Xero push on job assigned to A → lands in A's Xero only; B's connection untouched" is replaced by the five above. Contacts are no longer routed by the job: every connected organisation receives every client (§1.2), so "B's untouched" no longer holds for contacts and still does for invoices. The Xero cases are convex-test cases against a fake Xero (`convex/xeroConnect.test.ts`), not Playwright: the e2e deployment has no Xero app, on purpose, and its spec (`e2e/xero.spec.ts`) checks only the screens of a deployment without one.

Every negative case must be verified at the **Convex function level**, not only by absence of a button.

---

# Part 7 — Open Questions

Blocking build:
1. **Office/Admin role** — needed in v1, or defer? Affects the role enum and every access check.
2. **Photos in inspection reports** — confirmed required? (Assumed yes; it's near-universal in termite work.) Affects storage and mobile upload UX.
3. **Which states** does the design partner operate in? Drives licence-field labelling and whether QLD's two-durable-notice rule matters in v1.

Blocking launch, not build:
4. **SMS cost model** — absorbed into subscription, or metered add-on?
5. **The "live calendar doc"** from the original wireframes — client-facing confirmation, or a share link for someone else? Currently unbuilt; if it's client-facing it becomes true B2B2C and needs a third identity class.
6. **Pricing** — per-user, per-tenant flat, or tiered by job volume?

## Success criteria (design-partner validation)
- Terence and Kevin replace their current calendar + manual Xero workflow entirely
- Job entry is faster than the paper/wall-calendar process it replaces
- Zero invoices routed to the wrong Xero organisation
- At least one AS 4349.3 report produced in the field and delivered to a client without falling back to their old template
