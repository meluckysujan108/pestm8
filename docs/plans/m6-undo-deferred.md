# "Book as a new client instead": the server's undo of an automatic move (2c-J's J1)

Deferred from M6 on 27 Oct 2026 (the orchestrator's decision), after it was built and reviewed three times during M6, and kept as a patch until 2c-J: on branch `claude/m6-undo-deferred` (`043f42f`, written against main of 1 Nov). **Ported onto 2c-I in J1**, on branch `claude/outbox-matching-undo`: `11277a8` is the patch applied as it was onto `90a2e4c` (main `97778a0` plus 2c-I), and J1 then adapted it to what main gained since 1 Nov, View and edit (#182), Paid (#166), a job's Activity (#181) and 2c-I's site stamp, and fixed U1. This is J1's design record. The backend deploys first: `jobs.update` gains only an optional `newClient`, and the schema only an optional field and a new literal. The phone's button is J4's.

| File | What it adds |
|---|---|
| `convex/jobs.ts` | `jobs.update`'s `newClient` argument, sent alone (`NOT_ALLOWED` with any other field); `bookAsNewClient`; `siteToHandOver`; `followUpsAt`; `restoreLead`; `putBackFrom`; `SITE_JOBS_MAX` (20), `SITE_NOTES_MAX` (50), `CLIENT_SITES_MAX` (100), `SITE_MATES_MAX` (100), `PUT_BACK_FROM_SITE` (`'property.unmatch'`); the `job.unmatch` and `property.unmatch` audit rows, and a `job.unmatch` Activity line on each job moved; the refusals `NOT_ALLOWED`, `JOB_MOVED`, `JOB_IN_SERIES`, `JOB_INVOICED`, `JOB_PAID`, `JOB_HAS_REPORT`, `JOB_HAS_FOLLOW_UPS` for it; imports (`moveSiteToNewClient`, `mayEditThisJob`, `automaticMoveOf`, `automaticSeriesMoveOf`, `AutomaticMove`, `siteKey`, `markClientForXero`, `Infer`); two comments in `jobs.create` worded back to point at `update` |
| `convex/properties.ts` | `insertClient` split out of `insertClientAndProperty` (only the undo needs it), with its two `xero: exempt` lines; `moveSiteToNewClient` |
| `convex/lib/findSame.ts` | `AutomaticMove` (`undoneTo`, `undoneToClient`) and `automaticMoveOf` reading the `job.unmatch` row; `kind` on `MatchedCandidate`, for J3's rewrite onto a business; three comments worded back to the undo's |
| `convex/schema.ts` | `'job.unmatch'` in `jobActivityAction`; `jobActivity.unmatched: { fromClientId, toClientId }`, optional |
| `convex/lib/jobActivity.ts`, `convex/jobActivity.ts` | `unmatched` written with the line, and read into both clients' names as they are now (`ActivityClient`, null for one gone, binned or outside the reader's book), for a job's Activity and Settings → Activity alike |
| `src/lib/jobActivity.ts` | the line's words: "Booked it on {new client}, a new client, instead of {client}", each with its number where the two are called the same; the address change not said again where it reads the same both ways |
| Tests | `convex/findSame.test.ts` (the section "Book as a new client": helpers `sitesOf`, `clientOfSite`, `siteNote`, `insertReport`, and from J1 `activityOfJob`, `pay`, `othersJobs`, `lockJob`; the tests listed at the end), `convex/jobActivity.test.ts`, `src/lib/jobActivity.test.ts` |

## Decided in J1

- **D1, who may undo.** Whoever may edit the job: `jobs.update` asks `requireEditableJob` before it dispatches to `bookAsNewClient`, so the owner, the job's own people (lead, also going, a contractor's team), and anyone with View and edit for other people's jobs (`caps['jobs.editOthers']`, #182). Anyone else gets `NO_ACCESS`, moved or not, before anything else is said. Each job carried with the site is asked the same (`mayEditThisJob(ctx, env, job)`); one the person may not edit keeps the site with the client.
- **D2, billed or paid work.** An invoiced or paid job is refused, `JOB_INVOICED` or `JOB_PAID` (`detailsLocked`, `detailsLockedError`), whether tapped or carried: tapped, with its own code; carried, the hand-over is off, so the job tapped is refused `JOB_HAS_FOLLOW_UPS` (the locked one is a move onto the same client there), never told it is paid when it isn't. A deposit on a job not done yet is no lock, and goes with the job: a payment holds its job's id only, and every reader reaches the client through the job.
- **D3, Activity.** Each job moved gets one `job.unmatch` line in its Activity (`recordJobActivity`, written for everyone, as #181 asks of every job write), naming the client it was on and the one made for it, by whoever tapped, with "in Kevin's account" when switched. Not through `recordJobWrite`: its `recordOnBehalf` would add a second `job.unmatch` audit row beside the one `automaticMoveOf` reads with `.first()`. A tap answered as done writes none. Test 43 holds both: switched, one `job.unmatch` row and one Activity line, each saying whose account it was.
- **D6, the shape.** `newClient` stays an optional argument of `jobs.update`, sent alone: the shape the three reviews saw.
- **The new site carries no request id.** The site made for the new client is the undo's, not a booking's, and nothing on the phone waits for it (rule 11). A site handed over keeps the id its booking stamped on it, which is what sends a later dependant to the new client (rule 10).

## What the core keeps for it (in M6)

- **The record of a move.** `jobs.create` and `recurrences.create` write their `job.create` / `recurrence.create` audit row with `meta.matched: { clientId, evidence, propertyId, madeSite?, madeWith? (with `madeSite`, since J1), wasLead? }` **whoever sent it** (`recordAudit`, not `recordOnBehalf`, so a member working as themselves is recorded too), and only when the booking was sent `matchCheck: { by: 'outbox', applied }`, landed on a site of the `applied` client, and `applied.evidence` holds `name` (`matchedOn`): every new client the automatic rule moves has it, and New site for {client} sent on to the client's own site (`['site']`) is no move. The evidence is recorded once each, in `matchEvidence`'s order. A `'sheet'` booking's `applied` is ignored: never recorded, never spares a refusal.
- **`matchedOn` before `activateLeadAt`**, in both creates, so `wasLead` says that this booking made the lead active. `madeSite` is whether the booking made the site (`newProperty`, or a series parent's `newProperty`).
- **The readers:** `automaticMoveOf(ctx, jobId)` and `automaticSeriesMoveOf(ctx, recurrenceId)` in `convex/lib/findSame.ts` read the record back (`describe('the record of a move (`meta.matched`), for 2c-J')`, which also pins the `matchedOn`/`activateLeadAt` order in both creates, that New site for {client}'s own site is no move, that the evidence is recorded once each, and that a dependant of a parent moved onto one of her own sites is a move there too and made no site); the undo adds `undoneTo` / `undoneToClient` to the first.

## What it does

"Book as a new client instead" puts back the outbox's automatic move of one booking, in one transaction. A client is made from what the phone typed (`newClient`, the create's validator), refused as `create` refuses one (`INVALID_EMAIL` and the rest) before anything is written, and the job goes to it:

- **with its site** (`moveSiteToNewClient`: the site's `clientId` changes, its site contact becomes the typed one for a business and none for a person, and both clients are queued for Xero) when the outbox's moves made the site and nothing else is there (`siteToHandOver`);
- **otherwise to a new site of the new client's** (`resolvePropertyId` with `newClient`, and no request id), the old site staying with the client, but only when that can't split the caller (`followUpsAt`), else `JOB_HAS_FOLLOW_UPS` and nothing written.

The job's notes are relinked to the new site and client (`relinkJobNotes`), for every job that goes; its payments need nothing, being the job's. A lead the move made active (`wasLead`, on this move or one carried with it) is a lead again (`restoreLead`) when it is still active and none of their sites has another unbinned job or an unbinned active Recurring Job; a lead not yet sent to Xero is held back again, one already sent stays there (PestM8 never deletes there).

## The rules, as settled across the three review rounds

1. **Only a move, only the outbox's.** Only a job whose `job.create` row carries `meta.matched` (`automaticMoveOf`); any other job is `NOT_ALLOWED`. A `'sheet'` booking is never one, nor New site for {client} sent on to the client's own site.
2. **Sent alone.** `newClient` with any other field of `update` (`propertyId`, `status`, `alsoGoing`, anything) is `NOT_ALLOWED`: one place for the job to go and no change riding with it, so a resend can be answered as done.
3. **Only where the booking landed.** The job must still be at `matched.propertyId` and that site still the `matched.clientId`'s; moved since (even by the office to another of that client's sites) or the client merged into another since, `JOB_MOVED`.
4. **Refused for:** a Recurring Job's visit, a one-off converted to one since included, even when that series was stopped from it after (`inASeries`: `stopFromJob` clears `recurrenceId` but keeps `occurrenceAt`, and the stopped series stays at the site; U8) (`JOB_IN_SERIES`: J4 offers "Open the Recurring Job"); an invoiced or paid job (`JOB_INVOICED`, `JOB_PAID`: `detailsLocked`, D2); a job with any report (`JOB_HAS_REPORT`: written, maybe sent, to that client). In that order, after `JOB_MOVED`. Before all of them, whoever may not edit the job is refused `NO_ACCESS` (D1).
5. **Done once, always on the record.** A `job.unmatch` row (`recordAudit`, whoever does it, switched or not) with `meta.unmatched: { clientId, newClientId, propertyId, siteMoved, leadRestored, carried? }` on the tapped job, and `{ …, with: tappedJobId }` on each job carried with it. When the site stays with the client, the site's own record gets a `property.unmatch` row (`entityType: 'properties'`, the same `unmatched` plus `jobId`). Each job that goes has a `job.unmatch` line in its Activity too, `unmatched: { fromClientId, toClientId }` (D3).
6. **Idempotent.** Sent again while the job is where the undo left it **and that site is still the client the undo made** (a double tap, a lost answer), it succeeds and writes nothing, no Activity line included. Moved since, or the made client merged back into the old one, `JOB_MOVED`, and no second client.
7. **The hand-over** (`siteToHandOver`) happens only when all of these hold: the site isn't in the Recycle bin, is the moved-onto client's, and is the typed address (`siteKey`); there is no Recurring Job there at all (moved or the office's, binned or not) and no report; at most 20 jobs and 50 notes are there; no `property.unmatch` row is on the site; every other job there is a one-off moved onto that client at this site (`automaticMoveOf`, not yet undone), not invoiced or paid, with no report of its own wherever it was written (`reports.by_job`, U1), no Recurring Job's visit nor one made one and stopped since (`inASeries`, U8), and one the person may edit (`mayEditThisJob`: theirs, or View and edit, D1); one of the moves there made the site (`madeSite`), and the site contact is still the one that booking left there (`madeWith`, recorded with the move; one the office has set since is its work there, as a note is, U9); and every note there is one of those jobs' own. The other jobs then go with it, each recorded (rule 5), and their own taps answer as done (rule 6).
8. **Never two clients for one caller** (`followUpsAt`, when there is no hand-over): `JOB_HAS_FOLLOW_UPS`, nothing written, if any other job at the site carries a move onto the same client (undone or not, wherever its move landed), or any Recurring Job there does (`automaticSeriesMoveOf`: a series is never put back, and its visits carry no move of their own), or the site has a `property.unmatch` row, or it has more than 100 jobs or 100 Recurring Jobs (`SITE_MATES_MAX`: it can't tell, so it refuses). The server can't tell whose booking is whose, so a second phone's booking of the same caller counts as a follow-up too. The jobs are then sorted from the client's sheet (move them, or merge).
9. **An office Recurring Job at the site is no move:** a one-off moved there is still put back (alone, to a new site of the new client's).
10. **A dependant sent after its parent's hand-over** books on the new client (the site is theirs now, and keeps its booking's stamp), carries no move (`matchedOn` records one only when the site is the `applied` client's), and its own tap is `NOT_ALLOWED` with nothing written; J4 drops its flag instead.
11. **Only what has been sent counts.** A dependant still on the phone (queued, sending, Needs a look) isn't there to count, so a parent tapped then goes as if it had none. The dependant, sent after, goes where 2c-I sends it: to the site its parent made (that site's stamp, `clientRequests.find` kind `'site'`), else to where the parent's job is when its site is first asked for. So:
    - a site the parent made that stayed the client's (its hand-over refused for something that is no follow-up, an office note there, say) gets the dependant as a move onto the client, and its own tap is refused (`property.unmatch`): never a second new client, but the caller is on two clients until the office sorts it (test 19);
    - after a hand-over, the stamped site is the new client's, and the dependant books there with no move (rule 10, test 20);
    - a parent rewritten onto one of the client's own sites made no site and left no stamp, so the dependant follows the parent's job to the new client's new site, with no move (`NOT_ALLOWED` on its tap, test 42), unless its site was found before the tap and kept for the page load (test 18).

    **So the phone (J4) offers the button only once no item of its chain is still on the phone.**

### What the phone must do with it (J2–J4)

- Send a rewritten parent's `matchCheck: { by: 'outbox', applied }` on each of its dependants (their `{ local }` resolves to its stamped site, else where the parent's job is, 2c-I); a dependant sent without `applied` is other work, and splits the caller. Any dependant sent with `siteCheck` must also hold its parent's own slot in `seen`. (These are core behaviour already, in M6.)
- Offer the button only when the server would allow it, as far as the phone can tell from its own items: only on a one-off; only once the whole chain is sent; on a rewritten one-off with no dependant; on a one-off rewrite that made a site (`newProperty`) and on each of its one-off dependants; never in a chain with a Recurring Job, never on a Recurring Job ("Open the Recurring Job"), never on a rewrite onto the client's own site that has a dependant, nor on a dependant whose parent was put back alone. Once a tap on any item of a chain succeeds (or answers as done), drop the "Booked on" flag and the button from every item of it.
- Copy for `NOT_ALLOWED`, `JOB_MOVED`, `JOB_IN_SERIES`, `JOB_HAS_REPORT`, `JOB_INVOICED`, `JOB_PAID`, `NO_ACCESS` and `JOB_HAS_FOLLOW_UPS` (for the last: "Other jobs at {site} were booked on {client} the same way, so this one can’t move on its own. Sort them out from {client}’s sheet."). `describeError.ts` has `JOB_INVOICED`, `JOB_PAID` and `NO_ACCESS`, with the generic edit's words ("…invoiced, so it can no longer be changed. Book a new job for any further work."); J4 gives the undo its own words for them in the panel, as for the rest. A lead already pushed to Xero stays there.
- Deploy: `jobs.update` only gains an optional argument, and the schema an optional field and a literal, so the backend can go first; the frontend that sends `newClient` must not ship before it (CLAUDE.md: ship together when signatures change).

## Review findings

| # | Severity | Status | Problem |
|---|---|---|---|
| U1 | minor | **Fixed in J1.** `siteToHandOver` reads each carried job's own reports (`by_job`), and a test moves the follow-up away, starts its report there and brings it back. | `siteToHandOver` checks the made site for reports with `reports.by_property` only, never a carried job's own report (`reports.by_job`): a follow-up with a report is handed over with the site, though tapped alone it is refused `JOB_HAS_REPORT`. |
| U2 | minor | **Accepted.** It needs the office to merge the moved-onto client between two moves of one caller, and the later one put back alone is still on a client of its own, sortable from the sheet. | `followUpsAt` counts another move only when its `clientId` equals the tapped move's; after the office merges the moved-onto client into another, two moves of one caller at one site carry different client ids and a later one can be put back alone. |
| U3 | minor | **Accepted.** A lead put back is only a status, and booking or restoring work for her makes her active again, as it would any lead. | `restoreLead` ignores binned jobs and binned/paused Recurring Jobs, so a lead can be restored while work for her sits in the bin; restoring it never makes her active again. |
| U4 | minor | **Open, a follow-up after J4.** Capability is not the reason: writing a hint needs none. The fix needs the match run for the typed client with the moved-onto client left out, which none of the three reviews saw. | `bookAsNewClient` makes its client from the typed details without the server's match check or a `clientMatchHints` note, so two bookings of one caller moved onto Jane at two addresses each make a new client and nothing tells the office. |
| U5 | minor | **Accepted.** It is what the tap says: they are not the same customer. Two clients called the same are told apart by their numbers, in the Activity line too. | Undoing a move always makes a namesake of the moved-onto client, so the automatic rule never fires for either afterwards; a second phone's booking of the same caller is booked as typed. |
| U6 | minor | **Fixed** (in the patch, checked 27 Oct, late): `siteToHandOver` reads `putBackFrom` and hands nothing over when the site has a `property.unmatch` row, and test 28 covers it. Don't fix it a second time. | The site's put-back record was read only in `followUpsAt`, never in the hand-over path, so a site a booking was already put back from alone could later be handed over onto a second new client. |
| U7 | major | **Handled by 2c-J's button rule** (rule 11; J4 holds the button while any item of the chain is unsent). | The server cannot see a dependant the phone has not sent yet, so a one-off that made a site, tapped while a dependant is still waiting on the phone, is handed over alone and the dependant later lands on the old client. |
| U8 | minor | **Fixed in J1.** `inASeries` (a `recurrenceId` or an `occurrenceAt`) on the tapped job and on each carried one; tested. | A one-off made a Recurring Job and then stopped from that job (`stopFromJob`) has no `recurrenceId`, so it was put back alone, and its stopped series and visits stayed at the site on the client it was moved onto. |
| U9 | minor | **Fixed in J1** for the site contact: the move records the made site's contact (`meta.matched.madeWith`), and a site whose contact differs is not handed over; tested. **Accepted** for the address: a site whose address the office corrected no longer matches the typed one (`siteKey`), so it isn't handed over and the job goes to a new site at the address the phone typed; the job's Activity line shows the address change, and the corrected site stays with the client it was moved onto. | A hand-over replaced the made site's contact with the typed one, so a contact the office set there after the move was erased. |

## The tests

In `describe('jobs.update with newClient: Book as a new client instead')`, the patch's 32:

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
19. only what is sent counts: a parent put back while its follow-up is still on the phone goes alone from a site the move made that stays hers (an office note there), and the follow-up sent after is hers for good, never a second new client (JOB_HAS_FOLLOW_UPS), which is why the button waits for the whole chain (J4)
20. a follow-up sent after its parent’s hand-over books on the new client, who has the site now, carries no move, and its own tap is NOT_ALLOWED with nothing written (J4 drops its flag instead)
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

Their `everything` snapshot holds each job's Activity and payments too, so every "writes nothing" also says no Activity line and no payment changed. Added in J1, in the same describe:

33. on the job’s own Activity too: a line naming the client it was on and the one made for it, by whoever tapped; none for a tap answered as done
34. and on each job that went with the site, which changed neither’s address
35. not for a job billed or paid since: what its invoice or receipt says is hers (JOB_INVOICED, JOB_PAID), said before its report
36. a job billed or paid since at the site the move made is not carried off her with it: neither goes alone (JOB_HAS_FOLLOW_UPS), and the locked one is refused for itself
37. a deposit taken before the work goes with the job, to a new site or with the site: a payment is the job’s, wherever the job goes
38. View and edit for other people’s jobs is enough to put back someone else’s moved booking, on the record and in its Activity as whoever tapped
39. with View and edit, someone else’s moved booking at the site the move made goes with it, carried for them; with View only it keeps the site hers (JOB_HAS_FOLLOW_UPS)
40. someone who may not change another’s job can’t put it back (NO_ACCESS), moved or not, so the answer never says which; View only is not enough
41. a follow-up with a report of its own keeps the site hers, wherever the report was written: neither goes alone (JOB_HAS_FOLLOW_UPS), and the follow-up is refused for itself (JOB_HAS_REPORT) (U1's test)
42. a parent moved onto one of her own sites and put back: no site carries its request id, and asked for, it is at the new client’s new site, where a follow-up booked after carries no move and its own tap is NOT_ALLOWED
43. working in someone else’s account: on the record once, by whoever tapped and in whose account, on the job and on the site that stayed hers; its Activity says so to the account holder; tapped again, done
44. nor once that Recurring Job is stopped from the job: the stopped series and its visits stay at the site, on her (JOB_IN_SERIES) (U8's test)
45. a site contact the office set since on the site the move made is its work there: the site stays hers with it, and the new client gets its own (U9's test)

Test 42 is the server's half of rule 11's third case: what `clientRequests.find` answers for the parent (no site under its id, the parent at the new client's new site), and what a follow-up booked there is. Which of those answers a dependant goes by, the stamped site else the parent's job, is 2c-I's sender's (`src/lib/outbox/sender.ts` `siteOf`), tested in `sender.test.ts` ("no site under its id …: where the first booking is now"); J2 keeps it so.

Elsewhere in J1:

- `findSame.test.ts`, `describe('the record of a move (`meta.matched`), for 2c-J')`: a dependant of a parent moved onto one of her own sites is a move there too, and made no site; held for the parent’s job (SITE_BOOKED) unless sent with its slot as seen.
- `findSame.test.ts`, sent later by the outbox: says whether each client is a person or a business, as stored, not as typed (for J3’s rewrite onto a business; the site contact that rewrite keeps is J3's to test); every exact pin of a `MATCHED_CLIENT` candidate now names `kind: 'person'`, and `everything` holds `jobActivity` and `payments`.
- `convex/jobActivity.test.ts`, put back from the client the outbox moved it onto: Book as a new client instead is one line, by whoever tapped, naming both clients as they are now, in Settings → Activity too (a client in the Recycle bin isn't named, and nobody the job is hidden from reads it).
- `src/lib/jobActivity.test.ts`: booked on a new client instead: both clients named, told apart by their numbers when called the same, and an address that reads the same not said again (plainly, where either can't be named).

The core parts of 8, 10, 19 and 32 (the `wasLead`, `madeSite` and `propertyId` of the record, a dependant's record at its parent's site, and the sheet's `applied` never recorded) stay in M6 in `describe('the record of a move (`meta.matched`), for 2c-J')`, with the Recurring Job's record (its `wasLead` too), the readers, New site for {client}'s own site as no move, and the evidence recorded once each.
