// @vitest-environment node
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { expect, test } from 'vitest'

/**
 * "Book as a new client instead" (2c-J J4) as the job's sheet wires it: the
 * hook's tests hand it a call of their own (useOutbox.hooks.test.ts), and
 * the e2e that sends the real one runs only on a build with keeping on, so
 * nothing else reads what the sheet itself sends. There is no DOM renderer
 * here for the sheet, so this pins its text, as outboxDayWiring.test.ts
 * does the sheet's hand-over.
 *
 * `jobs.update` with anything beside `newClient` is NOT_ALLOWED (convex/
 * jobs.ts, rule 2), which the panel reads as the server knowing no move on
 * the job: its flag would go for good, and the move never be put back. So
 * the call is `newClient` alone, for the job the sheet shows, failing fast
 * with no signal as the app's other online-only calls do; and the copy kept
 * on the phone, which has no line and doesn't know who may edit, gets no
 * call at all.
 */
const SHEET = readFileSync(
  resolve(import.meta.dirname, 'JobDetailSheet.tsx'),
  'utf8',
)

test('the sheet’s own call: jobs.update with newClient alone, for the job it shows, failing fast with no signal', () => {
  expect(SHEET).toMatch(
    /const convexBookAsNew = useConvexMutation\(api\.jobs\.update\)\n {2}const bookAsNew = useMutation\(\{\n {4}mutationFn: async \(newClient: NewClientArgs\) => \{\n {6}if \(isOffline\(\)\) throw new Error\('offline'\)\n {6}await convexBookAsNew\(\{ businessId, jobId, newClient \}\)\n {4}\},\n {2}\}\)/,
  )
  // Sent nowhere else.
  expect(SHEET.match(/convexBookAsNew\(/g)).toHaveLength(1)
})

test('handed to the panel by the live sheet alone, with who may edit and why the server would refuse it as the sheet shows the job (`liveLockOf`, its reports included), the site’s reports (one on another job booked with it there, `liveLockFor`), greyed while those are still asked for; the kept copy gets none', () => {
  expect(SHEET).toMatch(
    /useBookedOnSheet\([\s\S]*?\n {4}job\n {6}\? \{\n {10}canEdit: job\.canEdit,\n {10}locked: liveLockOf\(job, reportsHere\.data\),\n {10}reports: reportsHere\.data,\n {10}asking: reportsHere\.data === undefined && !reportsHere\.isError,\n {10}send: bookAsNew\.mutateAsync,\n {8}\}\n {6}: null,\n {2}\)/,
  )
  expect(SHEET).toMatch(/bookAsNew=\{bookedOn\.bookAsNew\}/)
})

test('a report on the job, read as its Report & photos card reads the site’s (the same query, so one subscription), and only with keeping on: skipped otherwise, never `enabled: false`', () => {
  expect(SHEET).toMatch(
    /const reportsHere = useQuery\(\n {4}convexQuery\(\n {6}api\.reports\.listByProperty,\n {6}OUTBOX_ENABLED && job\n {8}\? \{ businessId, propertyId: job\.propertyId \}\n {8}: 'skip',\n {4}\),\n {2}\)/,
  )
  // The card's own: the same function and arguments, the job's site.
  expect(SHEET).toMatch(
    /convexQuery\(api\.reports\.listByProperty, \{ businessId, propertyId \}\)/,
  )
  // Inside the Visit tab's panel, so indented as deep as that is.
  expect(SHEET).toMatch(/propertyId: job\.propertyId,\n +jobId: job\._id,/)
})

test('the live sheet names the job’s client as well as its id, and its site, by id and address, so a job on a client other than the one moved onto is told apart: the client a lost tap made (the name typed, at the address typed: `onClientTyped`), or the office’s (`movedOffFlags`, `liveLockFor`); and one at another of the client’s sites than it was booked at (`JOB_MOVED_SITE`)', () => {
  expect(SHEET).toMatch(
    /\.\.\.\(job\.property\?\.client && \{\n {12}clientId: job\.property\.client\._id,\n {12}clientName: job\.property\.client\.name,\n {10}\}\),\n(?: {10}\/\/.*\n)* {10}propertyId: job\.propertyId,\n {10}\.\.\.\(job\.property && \{\n {12}site: \{\n {14}addressLine: job\.property\.addressLine,\n {14}suburb: job\.property\.suburb,\n {14}postcode: job\.property\.postcode,\n {12}\},\n {10}\}\),\n {8}\}\n {6}: kept\.state === 'kept'/,
  )
})
