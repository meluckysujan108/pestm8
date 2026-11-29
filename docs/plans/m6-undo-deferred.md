# "Book as a new client instead": the server's undo, deferred from M6 to 2c-J

27 Oct 2026. The orchestrator's decision: the undo of an outbox automatic move (`jobs.update` with `newClient`) is **not in M6**. 2c-J builds it, together with its screen (the "Booked on" flag sheet) and the outbox's chains (2c-I). It was built and reviewed three times during M6 and is kept, working, as a patch:

**`/private/tmp/claude-501/-Users-sujanneupane-pestm8--claude-worktrees-serene-chandrasekhar-3e3ddd/3756a625-c214-4081-bddc-12ecf08097c0/scratchpad/m6-undo-deferred.patch`**

**Kept outside `/private/tmp` too** (since 1 Nov, after the patch above was lost from it): `/Users/sujanneupane/.claude/projects/-Users-sujanneupane-pestm8--claude-worktrees-serene-chandrasekhar-3e3ddd/3756a625-c214-4081-bddc-12ecf08097c0/m6-keep/m6-undo-deferred.patch`, with this write-up and the plan beside it (`m6-undo-deferred.md`, `part2-matching-plan.md`). macOS clears files in `/private/tmp` that nobody has touched for three days, so the copies there are not safe to rely on; commit the patch on a branch of its own as soon as committing is allowed.

It is a git diff against the M6 core as it was left in `/Users/sujanneupane/pestm8/.claude/worktrees/openwork` (branch `claude/match-backstop`, uncommitted, on `main` `ceb8452`). It touches four files and adds nothing else:

| File | What the patch adds back |
|---|---|
| `convex/jobs.ts` | `jobs.update`'s `newClient` argument, sent alone (`NOT_ALLOWED` with any other field); `bookAsNewClient`; `siteToHandOver`; `followUpsAt`; `restoreLead`; `putBackFrom`; `SITE_JOBS_MAX` (20), `SITE_NOTES_MAX` (50), `CLIENT_SITES_MAX` (100), `SITE_MATES_MAX` (100), `PUT_BACK_FROM_SITE` (`'property.unmatch'`); the `job.unmatch` and `property.unmatch` audit rows; the refusals `NOT_ALLOWED`, `JOB_MOVED`, `JOB_IN_SERIES`, `JOB_INVOICED`, `JOB_HAS_REPORT`, `JOB_HAS_FOLLOW_UPS` for it; imports (`moveSiteToNewClient`, `mayEditThisJob`, `automaticMoveOf`, `automaticSeriesMoveOf`, `AutomaticMove`, `siteKey`, `markClientForXero`, `Infer`); two comments in `jobs.create` worded back to point at `update` |
| `convex/properties.ts` | `insertClient` split out of `insertClientAndProperty` (only the undo needs it), with its two `xero: exempt` lines; `moveSiteToNewClient` |
| `convex/lib/findSame.ts` | `AutomaticMove` (`undoneTo`, `undoneToClient`) and `automaticMoveOf` reading the `job.unmatch` row; three comments worded back to the undo's |
| `convex/findSame.test.ts` | the section "Book as a new client": helpers `sitesOf`, `clientOfSite`, `siteNote`, `insertReport`, and the 32 tests of `describe('jobs.update with newClient: Book as a new client instead')` (listed at the end) |

**Checked on 27 Oct:** `git apply --check` passes on the core tree; applied, the three code files come back byte for byte to the version the three reviews saw, `npx vitest run convex/findSame.test.ts` passes 86 (the core's 54 and the undo's 32), and `pnpm typecheck`, `npx eslint --max-warnings 0` and `prettier --check` are clean on all four files; `git apply -R` returns the core exactly. **Re-checked after M6's last fix round (27 Oct, late)**, whose changes to the core are listed in the plan's "Found while building M6": `git apply --check` still passes (offsets only, no hunk changed), and applied on a copy `npx vitest run convex/findSame.test.ts` passes 92 (the core's 60 and the undo's 32), with `tsc -p convex`, `npx eslint --max-warnings 0` and `prettier --check` clean on the four files. **Re-checked 31 Oct, after the next review round** (`more` gives in-scope jobs by id, the hint rule read from evidence and its roster read, the business row read only where needed, `firstVisitAt` moved to `convex/lib/recurrence.ts`; the core now has 71 tests): `git apply --check` passes (offsets only, no hunk changed), and applied on a copy `npx vitest run convex/findSame.test.ts` passes 103 (the core's 71 and the undo's 32), with `tsc -p convex`, `npx eslint --max-warnings 0` and `prettier --check` clean on the four files; `git apply -R` returns the core exactly. If M6 changes before it merges (a review fix in `jobs.create`, `findSame.ts` or the test file), re-check with `git apply --check` and rebase the patch by hand where a hunk no longer fits; `git apply --3way` won't help, since the index lines name blobs that were never committed.

**Rebuilt 1 Nov.** The patch file was gone from the scratchpad (and no copy of it was anywhere in `/private/tmp/claude-501`), most likely cleared by macOS with other files untouched for three days. It was rebuilt from the newest surviving tree with the undo applied, `/private/tmp/claude-501/m6fix/undo` (31 Oct, 21:17, identical in the four files to `scratchpad/m6review/undo`), over its own base `/private/tmp/claude-501/m6fix/copy` (the core it was applied to, identical to `m6review/undo`'s `.orig` files): a three-way merge of each file (`git merge-file`) onto the core as it stood on 1 Nov had no conflict, and the diff came out the same size as before (1,569 lines added, 27 taken out: `jobs.ts` 382, `properties.ts` 57, `lib/findSame.ts` 66, `findSame.test.ts` 1,091). It was then rebased onto that day's core fixes (the target's own refusals before the check, `checkPropertyTarget`; every site at a crowded address checked) with one conflict, in `jobs.ts`'s import from `./properties`, where both add a name after `activateLeadAt`: resolved as both, in order (`checkPropertyTarget`, `moveSiteToNewClient`). **Checked 1 Nov:** `git apply --check` passes on the core tree; applied on a copy, `npx vitest run convex/findSame.test.ts` passes 106 (the core's 74 and the undo's 32), and `tsc -p convex`, `npx eslint --max-warnings 0` and `prettier --check` are clean on the four files; `git apply -R` returns the core exactly. `bookAsNewClient` validates the typed client itself before writing and calls no backstop, so the core's new ordering doesn't touch it.

## What the core keeps for it (in M6)

- **The record of a move.** `jobs.create` and `recurrences.create` write their `job.create` / `recurrence.create` audit row with `meta.matched: { clientId, evidence, propertyId, madeSite?, wasLead? }` **whoever sent it** (`recordAudit`, not `recordOnBehalf`, so a member working as themselves is recorded too), and only when the booking was sent `matchCheck: { by: 'outbox', applied }`, landed on a site of the `applied` client, and `applied.evidence` holds `name` (`matchedOn`): every new client the automatic rule moves has it, and New site for {client} sent on to the client's own site (`['site']`) is no move. The evidence is recorded once each, in `matchEvidence`'s order. A `'sheet'` booking's `applied` is ignored: never recorded, never spares a refusal.
- **`matchedOn` before `activateLeadAt`**, in both creates, so `wasLead` says that this booking made the lead active. `madeSite` is whether the booking made the site (`newProperty`, or a series parent's `newProperty`).
- **The readers:** `automaticMoveOf(ctx, jobId)` and `automaticSeriesMoveOf(ctx, recurrenceId)` in `convex/lib/findSame.ts` read the record back. Without the undo they have no caller but the core tests (`describe('the record of a move (`meta.matched`), for 2c-J')`, 6 tests, which also pin the `matchedOn`/`activateLeadAt` order in both creates, that New site for {client}'s own site is no move, and that the evidence is recorded once each); the patch adds `undoneTo` / `undoneToClient` to the first.

## What it does

"Book as a new client instead" puts back the outbox's automatic move of one booking, in one transaction. A client is made from what the phone typed (`newClient`, the create's validator), refused as `create` refuses one (`INVALID_EMAIL` and the rest) before anything is written, and the job goes to it:

- **with its site** (`moveSiteToNewClient`: the site's `clientId` changes, its site contact becomes the typed one for a business and none for a person, and both clients are queued for Xero) when the outbox's moves made the site and nothing else is there (`siteToHandOver`);
- **otherwise to a new site of the new client's** (`resolvePropertyId` with `newClient`), the old site staying with the client, but only when that can't split the caller (`followUpsAt`), else `JOB_HAS_FOLLOW_UPS` and nothing written.

The job's notes are relinked to the new site and client (`relinkJobNotes`), for every job that goes. A lead the move made active (`wasLead`, on this move or one carried with it) is a lead again (`restoreLead`) when it is still active and none of their sites has another unbinned job or an unbinned active Recurring Job; a lead not yet sent to Xero is held back again, one already sent stays there (PestM8 never deletes there).

## The rules, as settled across the three review rounds

1. **Only a move, only the outbox's.** Only a job whose `job.create` row carries `meta.matched` (`automaticMoveOf`); any other job is `NOT_ALLOWED`. A `'sheet'` booking is never one, nor New site for {client} sent on to the client's own site.
2. **Sent alone.** `newClient` with any other field of `update` (`propertyId`, `status`, `alsoGoing`, anything) is `NOT_ALLOWED`: one place for the job to go and no change riding with it, so a resend can be answered as done.
3. **Only where the booking landed.** The job must still be at `matched.propertyId` and that site still the `matched.clientId`'s; moved since (even by the office to another of that client's sites) or the client merged into another since, `JOB_MOVED`.
4. **Refused for:** a Recurring Job's visit, a one-off converted to one since included (`JOB_IN_SERIES`: 2c-J offers "Open the Recurring Job"); an invoiced job (`JOB_INVOICED`); a job with any report (`JOB_HAS_REPORT`: written, maybe sent, to that client). In that order, after `JOB_MOVED`.
5. **Done once, always on the record.** A `job.unmatch` row (`recordAudit`, whoever does it, switched or not) with `meta.unmatched: { clientId, newClientId, propertyId, siteMoved, leadRestored, carried? }` on the tapped job, and `{ …, with: tappedJobId }` on each job carried with it. When the site stays with the client, the site's own record gets a `property.unmatch` row (`entityType: 'properties'`, the same `unmatched` plus `jobId`).
6. **Idempotent.** Sent again while the job is where the undo left it **and that site is still the client the undo made** (a double tap, a lost answer), it succeeds and writes nothing. Moved since, or the made client merged back into the old one, `JOB_MOVED`, and no second client.
7. **The hand-over** (`siteToHandOver`) happens only when all of these hold: the site isn't in the Recycle bin, is the moved-onto client's, and is the typed address (`siteKey`); there is no Recurring Job there at all (moved or the office's, binned or not) and no report; at most 20 jobs and 50 notes are there; no `property.unmatch` row is on the site; every other job there is a one-off moved onto that client at this site (`automaticMoveOf`, not yet undone), not invoiced, no Recurring Job's visit, and one the person may edit (`mayEditThisJob`); one of the moves there made the site (`madeSite`); and every note there is one of those jobs' own. The other jobs then go with it, each recorded (rule 5), and their own taps answer as done (rule 6).
8. **Never two clients for one caller** (`followUpsAt`, when there is no hand-over): `JOB_HAS_FOLLOW_UPS`, nothing written, if any other job at the site carries a move onto the same client (undone or not, wherever its move landed), or any Recurring Job there does (`automaticSeriesMoveOf`: a series is never put back, and its visits carry no move of their own), or the site has a `property.unmatch` row, or it has more than 100 jobs or 100 Recurring Jobs (`SITE_MATES_MAX`: it can't tell, so it refuses). The server can't tell whose booking is whose, so a second phone's booking of the same caller counts as a follow-up too. The jobs are then sorted from the client's sheet (move them, or merge).
9. **An office Recurring Job at the site is no move:** a one-off moved there is still put back (alone, to a new site of the new client's).
10. **A dependant sent after its parent's hand-over** books on the new client (the site is theirs now), carries no move (`matchedOn` records one only when the site is the `applied` client's), and its own tap is `NOT_ALLOWED` with nothing written; 2c-J drops its flag instead.
11. **Only what has been sent counts.** A dependant still on the phone (queued, sending, Needs a look) isn't there to count. A parent tapped then goes as if it had none: with its hand-over refused for something that is no follow-up (an office note at the site, say), or as a rewrite onto one of the client's own sites, it goes alone and the site stays the client's. The dependant, sent after with the parent's `applied`, books there as a move onto the client, and its own tap is refused (`property.unmatch`): never a second new client, but the caller is on two clients until the office sorts it. **So 2c-J offers the button only once no item of its chain is still on the phone.**

### What 2c-J must do with it (unchanged from the plan's notes)

- Send a rewritten parent's `matchCheck: { by: 'outbox', applied }` on each of its dependants (their `{ local }` resolves to the parent's site); a dependant sent without `applied` is other work, and splits the caller. Any dependant sent with `siteCheck` must also hold its parent's own slot in `seen`. (These are core behaviour already, in M6.)
- Offer the button only when the server would allow it, as far as the phone can tell from its own items: only on a one-off; only once the whole chain is sent; on a rewritten one-off with no dependant; on a one-off rewrite that made a site (`newProperty`) and on each of its one-off dependants; never in a chain with a Recurring Job, never on a Recurring Job ("Open the Recurring Job"), never on a rewrite onto the client's own site that has a dependant, nor on a dependant whose parent was put back alone. Once a tap on any item of a chain succeeds (or answers as done), drop the "Booked on" flag and the button from every item of it.
- Copy for `NOT_ALLOWED`, `JOB_MOVED`, `JOB_IN_SERIES`, `JOB_HAS_REPORT`, `JOB_INVOICED` and `JOB_HAS_FOLLOW_UPS` (for the last: "Other jobs at {site} were booked on {client} the same way, so this one can’t move on its own. Sort them out from {client}’s sheet."). `describeError.ts` has none of them yet but `JOB_INVOICED`, whose copy there is the generic edit's ("…invoiced, so it can no longer be changed. Book a new job for any further work."); 2c-J gives the undo its own words for it, as for the rest. A lead already pushed to Xero stays there.
- Deploy: `jobs.update` only gains an optional argument, so the backend can go first; the frontend that sends `newClient` must not ship before it (CLAUDE.md: ship together when signatures change).

## Review findings, for 2c-J (recorded; all open but U6)

| # | Severity | Problem |
|---|---|---|
| U1 | minor | `siteToHandOver` checks the made site for reports with `reports.by_property` only, never a carried job's own report (`reports.by_job`): a follow-up with a report is handed over with the site, though tapped alone it is refused `JOB_HAS_REPORT`. |
| U2 | minor | `followUpsAt` counts another move only when its `clientId` equals the tapped move's; after the office merges the moved-onto client into another, two moves of one caller at one site carry different client ids and a later one can be put back alone. |
| U3 | minor | `restoreLead` ignores binned jobs and binned/paused Recurring Jobs, so a lead can be restored while work for her sits in the bin; restoring it never makes her active again. |
| U4 | minor | `bookAsNewClient` makes its client from the typed details without the server's match check or a `clientMatchHints` note, so two bookings of one caller moved onto Jane at two addresses each make a new client and nothing tells the office. |
| U5 | minor | Undoing a move always makes a namesake of the moved-onto client, so the automatic rule never fires for either afterwards; a second phone's booking of the same caller is booked as typed. |
| U6 | minor | **Fixed in the patch already** (checked 27 Oct, late): `siteToHandOver` reads `putBackFrom` and hands nothing over when the site has a `property.unmatch` row (patch lines 106-128), and test 28 covers it. As the review gave it: the site's put-back record was read only in `followUpsAt`, never in the hand-over path, so a site a booking was already put back from alone could later be handed over onto a second new client. Nothing to do. |
| U7 | major | The server cannot see a dependant the phone has not sent yet, so a one-off that made a site, tapped while a dependant is still waiting on the phone, is handed over alone and the dependant later lands on the old client; 2c-J must hold the button back while any dependant is unsent (written into the plan). |

Note on U6: confirmed against the patch; don't fix it a second time.

## The 32 tests in the patch

In `describe('jobs.update with newClient: Book as a new client instead')`:

1. moves the job onto a client made from what was typed, in one transaction
2. done once: sent again while the job is where it left it (a double tap, a lost answer) it is answered as done and writes nothing; moved back since, JOB_MOVED and no second client
3. only while the job is where the booking put it: the office moving it to another of her sites decided it is hers (JOB_MOVED)
4. only for a booking the automatic rule moved: refused for any other, before anything is changed
5. refused like a new client, before anything is changed; never with a site as well
6. a site the move made on her goes to the new client with the job, so she keeps no address that was never hers
7. a site the move made that has other work since stays hers, and the new client gets its own
8. a lead the move made active is a lead again when that booking was all her work
9. a lead the move made active stays active once other work is booked for her
10. on the record whoever puts it back, working as themselves too: from whom, to whom, where, and what went with it
11. not for a job made a Recurring Job since: its series would stay on her (JOB_IN_SERIES, open the Recurring Job)
12. not for a job with a report: written, maybe sent, to her (JOB_HAS_REPORT)
13. a report written at the site the move made, with no job, keeps the site hers, and the new client gets its own
14. a follow-up the phone booked at the site the move made, sent as moved too, goes with it to the new client, whichever is put back
15. another person’s moved booking there that this person may not edit keeps the site hers, and neither is put back alone (JOB_HAS_FOLLOW_UPS)
16. at one of her own sites, a follow-up sent as moved too: neither is put back alone, from either, so the caller is never on two clients (JOB_HAS_FOLLOW_UPS)
17. at a site the move made that is not handed over (a note of the office’s there), a follow-up sent as moved too: neither is put back alone (JOB_HAS_FOLLOW_UPS)
18. a follow-up sent as moved after its parent was put back alone, from a site that stayed hers, is not given a second new client (JOB_HAS_FOLLOW_UPS)
19. only what is sent counts: a parent put back while its follow-up is still on the phone goes alone from a site the move made that stays hers (an office note there), and the follow-up sent after is hers for good, never a second new client (JOB_HAS_FOLLOW_UPS), which is why 2c-J waits for the whole chain
20. a follow-up sent after its parent’s hand-over books on the new client, who has the site now, carries no move, and its own tap is NOT_ALLOWED with nothing written (2c-J drops its flag instead)
21. another job there whose move was put back already, and which the office brought back, is not carried off her again (JOB_HAS_FOLLOW_UPS)
22. a site handed over and merged back into her since: a booking moved there later is not put back onto a second new client (JOB_HAS_FOLLOW_UPS)
23. a job the outbox moved onto her at another of her sites, brought here by the office, keeps this site hers (JOB_HAS_FOLLOW_UPS)
24. a Recurring Job that made a site on her, with a one-off follow-up sent as moved: the follow-up is not put back alone, so the series is not left on her (JOB_HAS_FOLLOW_UPS)
25. a one-off that made a site on her, with a Recurring Job follow-up sent as moved: the one-off is not put back alone, so the series is not left at an address that was never hers (JOB_HAS_FOLLOW_UPS)
26. at one of her own sites, a Recurring Job moved onto her too (a second phone’s): the one-off is not put back alone (JOB_HAS_FOLLOW_UPS)
27. an office Recurring Job at her site is no move: a one-off moved onto her there is still put back
28. a site a booking was put back alone from is never handed over after: the one that made it, brought back by the office, makes no second new client (JOB_HAS_FOLLOW_UPS)
29. a site with more jobs than are read is refused, untold (JOB_HAS_FOLLOW_UPS)
30. answered as done only while the client it made still holds the site: merged into her since, JOB_MOVED
31. only while the site is still that client’s: her site merged into another client since, JOB_MOVED
32. a person’s own choice with the sheet open is no move: never recorded as one, never put back

The core parts of 8, 10, 19 and 32 (the `wasLead`, `madeSite` and `propertyId` of the record, a dependant's record at its parent's site, and the sheet's `applied` never recorded) stay in M6 in the six tests of `describe('the record of a move (`meta.matched`), for 2c-J')`, with the Recurring Job's record (its `wasLead` too), the readers, New site for {client}'s own site as no move, and the evidence recorded once each.
