import { expect, test } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import { dayKeyOf } from '../convex/lib/dates'
import {
  FIXTURE_PASSWORD,
  api,
  chooseJobTypes,
  chooseProperty,
  clickUntil,
  signInViaUi,
  signUpActor,
  uniqueEmail,
} from './fixtures'

/**
 * A Recurring Job whose repeats are another service (Terence, Dec 2026): a
 * termite barrier is put in once, and what comes back every 12 months is its
 * warranty inspection, a job type the business made itself. Booked that way
 * from New Job, chosen on Make recurring (with the repeat already missed when
 * the barrier was done over a year ago), and changed later from a visit.
 */

// Each test signs up, signs in and works through two or three sheets: more
// than the default 60 s on a loaded machine (the booking itself had landed
// when one ran out).
test.describe.configure({ timeout: 180_000 })

const DAY = 24 * 60 * 60 * 1000
const ZONE = 'Australia/Perth'
const BARRIER = 'Termite Barrier'
const WARRANTY = 'Termite Barrier 12 Month Warranty Inspection'

/** A business with the two services Terence keeps, and one client. */
async function setup(label: string) {
  const email = uniqueEmail(label)
  const owner = await signUpActor(email, FIXTURE_PASSWORD, 'Terence')
  const { businessId, slug } = await owner.client.mutation(
    api.businesses.create,
    { name: `${label} ${Date.now()}`, state: 'WA', timezone: ZONE },
  )
  await owner.client.mutation(api.jobTypes.create, {
    businessId,
    name: BARRIER,
    report: 'termiteManagementCert',
  })
  await owner.client.mutation(api.jobTypes.create, {
    businessId,
    name: WARRANTY,
    report: 'timberPestInspection',
  })
  const propertyId = await owner.client.mutation(api.properties.create, {
    businessId,
    clientName: 'J. Nguyen',
    addressLine: '12 Wattle Street',
    suburb: 'Bayswater',
    state: 'WA',
    postcode: '6053',
  })
  const members = await owner.client.query(api.memberships.listForBusiness, {
    businessId,
  })
  return {
    owner,
    email,
    businessId,
    slug,
    propertyId,
    membershipId: members[0]._id,
  }
}

/** Ticks exactly `types` in a job type picker opened from the field named
 * `label` (the shared one is "Job type"; the repeats' are named for them). */
async function pickTypes(
  page: Page,
  sheet: Locator,
  label: string,
  types: Array<string>,
) {
  await sheet.getByRole('button', { name: label, exact: true }).click()
  const picker = page.getByRole('dialog', { name: label })
  await expect(picker).toBeVisible()
  const ticked = picker.getByRole('checkbox', { checked: true })
  while ((await ticked.count()) > 0) await ticked.first().click()
  for (const type of types) {
    const row = picker.getByRole('checkbox', { name: type, exact: true })
    await row.click()
    await expect(row).toBeChecked()
  }
  await picker.getByRole('button', { name: 'Done' }).click()
  await expect(picker).toBeHidden()
}

/** The job sheet's "Repeats" row, in its Details card. */
function repeatsRow(detail: Locator) {
  return detail.locator('dl > div').filter({
    has: detail
      .page()
      .getByRole('term')
      .filter({ hasText: /^Repeats$/ }),
  })
}

test('New Job: a termite barrier whose repeats are its free warranty inspection', async ({
  page,
}) => {
  const s = await setup('repeat-type-new')

  await signInViaUi(page, s.email)
  await page.goto(`/${s.slug}/schedule`)
  const newJob = page.getByRole('button', { name: 'New job' })
  await expect(newJob).toBeEnabled()
  await newJob.click()

  const sheet = page.getByRole('dialog')
  await chooseProperty(page, sheet, 'Nguyen', /J\. Nguyen/)
  await chooseJobTypes(page, sheet, [BARRIER])
  await sheet.getByRole('radio', { name: 'Recurring Job' }).click()
  await sheet.getByLabel('Repeat every').fill('12')
  await sheet.getByLabel('Repeat unit').selectOption('month')
  await sheet
    .getByRole('button', { name: 'Repeat visits are for another service' })
    .click()
  await pickTypes(page, sheet, 'Repeat visits are for', [WARRANTY])
  await expect(
    sheet.getByText('The first visit is the job type above.', {
      exact: false,
    }),
  ).toBeVisible()
  await sheet.getByLabel('Start').fill('09:00')
  await sheet.getByLabel('Price (AUD)').fill('2500')
  // The warranty inspection is free; blank would have charged the barrier's.
  await sheet.getByLabel('Each repeat visit (AUD)').fill('0')
  await sheet.getByRole('button', { name: 'Book job' }).click()

  // The visit booked is the barrier, at its price; the series books the
  // warranty inspection, free.
  await expect
    .poll(
      async () =>
        (
          await s.owner.client.query(api.recurrences.listForBusiness, {
            businessId: s.businessId,
          })
        ).map((r) => ({ jobType: r.jobType, price: r.price })),
      { timeout: 15_000 },
    )
    .toEqual([{ jobType: WARRANTY, price: 0 }])
  const visits = await s.owner.client.query(api.properties.jobHistory, {
    businessId: s.businessId,
    propertyId: s.propertyId,
  })
  // 12 months is past the 180-day horizon: only the barrier is booked yet.
  expect(visits.map((v) => [v.jobType, v.price])).toEqual([[BARRIER, 250000]])

  const card = page.getByRole('button', { name: new RegExp(BARRIER) })
  await expect(card).toBeVisible()
  await card.click()
  const row = repeatsRow(page.getByRole('dialog'))
  await expect(row).toContainText('Every 12 months')
  await expect(row).toContainText(`Repeat visits are for ${WARRANTY}`)

  // And the Recurring Job says what it started with.
  await page.goto(`/${s.slug}/job/recurring`)
  await expect(page.getByText('1 Recurring Job', { exact: true })).toBeVisible()
  await expect(page.getByText(`Started with ${BARRIER},`)).toBeVisible()
})

test('Make recurring on a barrier done over a year ago books the warranty inspection it missed', async ({
  page,
}) => {
  const s = await setup('repeat-type-late')
  // Done 400 days ago: its first 12-month repeat was due about 35 days ago,
  // which the engine never books after the fact by itself.
  const doneAt = Date.now() - 400 * DAY
  const jobId = await s.owner.client.mutation(api.jobs.create, {
    businessId: s.businessId,
    propertyId: s.propertyId,
    assignedMembershipId: s.membershipId,
    jobType: BARRIER,
    price: 250000,
    scheduledAt: doneAt,
    durationMinutes: 180,
  })
  await s.owner.client.mutation(api.jobs.complete, {
    businessId: s.businessId,
    jobId,
  })

  await signInViaUi(page, s.email)
  await page.goto(
    `/${s.slug}/schedule?date=${dayKeyOf(doneAt, ZONE)}&jobId=${jobId}`,
  )
  // The job sheet; the sheet it opens stacks over it as a second dialog.
  const detail = page.getByRole('dialog').first()
  const make = repeatsRow(detail).getByRole('button', {
    name: 'Make recurring',
  })
  const setupSheet = page.getByRole('dialog', { name: 'Make recurring' })
  // Opened from the link, the sheet may draw before the page hydrates, and a
  // click on server markup is lost.
  await clickUntil(make, () => expect(setupSheet).toBeVisible())

  await setupSheet.getByLabel('Repeat every').fill('12')
  await setupSheet.getByLabel('Repeat unit').selectOption('month')
  await pickTypes(page, setupSheet, 'Repeat visits are for', [WARRANTY])
  await expect(setupSheet.getByText(`This job stays ${BARRIER}.`)).toBeVisible()
  await setupSheet.getByLabel('Each repeat visit (AUD)').fill('0')

  // The missed one is offered, and adding it is the default.
  await expect(
    setupSheet.getByText(`The first ${WARRANTY} was due`),
  ).toBeVisible()
  await expect(
    setupSheet.getByRole('radio', { name: 'Add it to book' }),
  ).toBeChecked()
  await setupSheet.getByRole('button', { name: 'Make recurring' }).click()
  await expect(setupSheet).toBeHidden()

  const row = repeatsRow(detail)
  await expect(row).toContainText('Every 12 months')
  await expect(row).toContainText(`Repeat visits are for ${WARRANTY}`)

  const visits = await s.owner.client.query(api.properties.jobHistory, {
    businessId: s.businessId,
    propertyId: s.propertyId,
  })
  const barrier = visits.find((v) => v._id === jobId)
  expect(barrier?.jobType).toBe(BARRIER)
  expect(barrier?.status).toBe('completed')
  const missed = visits.filter(
    (v) => v._id !== jobId && v.scheduledAt < Date.now(),
  )
  expect(missed).toHaveLength(1)
  expect(missed[0]).toMatchObject({
    jobType: WARRANTY,
    price: 0,
    status: 'recurring',
  })
  // A year after the barrier, give or take the months' lengths.
  const gap = (missed[0].scheduledAt - doneAt) / DAY
  expect(gap).toBeGreaterThan(360)
  expect(gap).toBeLessThan(370)
})

test('changing what a running Recurring Job books leaves the visit already booked alone', async ({
  page,
}) => {
  const s = await setup('repeat-type-change')
  // A monthly series that has been booking the barrier's own service.
  const recurrenceId = await s.owner.client.mutation(api.recurrences.create, {
    businessId: s.businessId,
    propertyId: s.propertyId,
    assignedMembershipId: s.membershipId,
    intervalCount: 1,
    intervalUnit: 'month',
    jobType: BARRIER,
    price: 250000,
    anchorDate: Date.now() + DAY,
    durationMinutes: 60,
  })
  const booked = [
    ...(await s.owner.client.query(api.properties.jobHistory, {
      businessId: s.businessId,
      propertyId: s.propertyId,
    })),
  ].sort((a, b) => a.scheduledAt - b.scheduledAt)
  expect(booked.length).toBeGreaterThan(2)
  const [first, projected] = booked
  expect(first.status).toBe('pending')
  expect(projected.status).toBe('recurring')

  await signInViaUi(page, s.email)
  await page.goto(
    `/${s.slug}/schedule?date=${dayKeyOf(projected.scheduledAt, ZONE)}&jobId=${projected._id}`,
  )
  // The job sheet; the sheet it opens stacks over it as a second dialog.
  const detail = page.getByRole('dialog').first()
  const row = repeatsRow(detail)
  await expect(row).toContainText(`Repeat visits are for ${BARRIER}`)
  const changeSheet = page.getByRole('dialog', {
    name: 'Repeat visits are for',
  })
  await clickUntil(row.getByRole('button', { name: 'Change' }), () =>
    expect(changeSheet).toBeVisible(),
  )
  await pickTypes(page, changeSheet, 'Service', [WARRANTY])
  await changeSheet.getByRole('button', { name: 'Save' }).click()
  await expect(changeSheet).toBeHidden()

  // This visit now says what it is, and what it follows.
  await expect(row).toContainText(`Repeat visits are for ${WARRANTY}`)
  await expect(row).toContainText(`Follows ${BARRIER},`)

  const after = await s.owner.client.query(api.properties.jobHistory, {
    businessId: s.businessId,
    propertyId: s.propertyId,
  })
  const types = new Map(after.map((v) => [v._id, v]))
  // The hand-booked first visit keeps its service; every projected one moved.
  expect(types.get(first._id)?.jobType).toBe(BARRIER)
  for (const visit of after.filter((v) => v.status === 'recurring')) {
    expect(visit.recurrenceId).toBe(recurrenceId)
    expect(visit.jobType).toBe(WARRANTY)
  }
  const series = await s.owner.client.query(api.recurrences.listForBusiness, {
    businessId: s.businessId,
  })
  expect(series.find((r) => r._id === recurrenceId)?.jobType).toBe(WARRANTY)
})
