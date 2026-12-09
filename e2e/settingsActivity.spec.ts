import { expect, test } from '@playwright/test'
import {
  api,
  clickUntil,
  setupBusinessWithSub,
  signInViaUi,
  skipNearPerthMidnight,
} from './fixtures'
import type { Locator, Page } from '@playwright/test'

/**
 * The owner's Settings → Activity (convex/jobActivity.ts `feed`): every
 * change to every job, newest first, each line the job's own Activity line
 * under the job it is about. A line opens its job's sheet; it sorts the
 * other way round and narrows to one kind of change, a few days, or one
 * person's changes from its Filter and sort sheet; a job in the Recycle bin
 * is named and opens nothing; and nobody but the owner reads it.
 *
 * The fixture's owner is Terence, who reads his own changes as "You", and
 * Kevin is his subcontractor.
 */

type Setup = Awaited<ReturnType<typeof setupBusinessWithSub>>

const HOUR = 60 * 60 * 1000

/** Kevin's own job, which he lengthens; then the owner reprices his. */
async function changeTwoJobs(s: Setup) {
  const kevinsJob = await s.owner.client.mutation(api.jobs.create, {
    businessId: s.businessId,
    propertyId: s.propertyId,
    assignedMembershipId: s.subMembershipId,
    jobType: 'General Pest Control',
    price: 19500,
    scheduledAt: s.ownerJobAt + 2 * HOUR,
    durationMinutes: 60,
  })
  await s.sub.client.mutation(api.jobs.update, {
    businessId: s.businessId,
    jobId: kevinsJob,
    durationMinutes: 120,
  })
  await s.owner.client.mutation(api.jobs.update, {
    businessId: s.businessId,
    jobId: s.ownerJobId,
    price: 42000,
  })
  return kevinsJob
}

/** The page's lines: inside `main`, away from the sidebar's own list. */
function feedLines(page: Page) {
  return page.getByRole('main').getByRole('listitem')
}

/** Signed in as the owner, from the Settings hub's Activity row. */
async function openActivity(page: Page, s: Setup) {
  await signInViaUi(page, s.owner.email, undefined, `/${s.slug}/settings`)
  await clickUntil(
    page.getByRole('link', { name: 'Activity', exact: true }),
    () =>
      expect(page).toHaveURL(new RegExp(`/${s.slug}/settings/activity`), {
        timeout: 3_000,
      }),
  )
  await expect(
    page.getByRole('heading', { name: 'Activity', level: 1 }),
  ).toBeVisible()
}

test('the owner reads every change, newest first, and opens a job from it', async ({
  page,
}) => {
  skipNearPerthMidnight('today’s changes are under “Today”')
  const s = await setupBusinessWithSub('activity')
  await changeTwoJobs(s)

  await openActivity(page, s)
  await expect(page.getByRole('heading', { name: 'Today' })).toBeVisible()

  // Each line is who, the job it is about, and what they did to it — in the
  // job sheet's own words — the newest at the top.
  const lines = feedLines(page)
  const repriced = lines.filter({
    hasText: 'Changed the price from $380 to $420',
  })
  const lengthened = lines.filter({
    hasText: 'Changed the length from 1 hr to 2 hr',
  })
  await expect(repriced).toContainText('You')
  await expect(repriced).toContainText('Termite Inspection · J. Nguyen')
  await expect(lengthened).toContainText('Kevin')
  await expect(lengthened).toContainText('General Pest Control · J. Nguyen')
  await expect(lines.first()).toContainText('Changed the price')
  // Two bookings, a lengthening and a new price; and as the business began
  // with its history, that's all there is.
  await expect(lines).toHaveCount(4)
  await expect(page.getByText('That’s every change.')).toBeVisible()

  // A line opens its job's sheet over the list, on its History tab with the
  // job's own Activity (8 Dec 2026), and closing it comes back.
  const sheet = page.getByRole('dialog')
  await clickUntil(repriced.getByRole('link'), () =>
    expect(sheet.getByRole('tab', { name: 'History' })).toHaveAttribute(
      'aria-selected',
      'true',
      { timeout: 3_000 },
    ),
  )
  await expect(
    sheet.getByRole('heading', { name: 'Activity', exact: true }),
  ).toBeVisible()
  await expect(page).toHaveURL(new RegExp(`jobId=${s.ownerJobId}`))
  await expect(sheet.getByText('Termite Inspection').first()).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(sheet).toBeHidden()
  await expect(page).not.toHaveURL(/jobId=/)
  await expect(repriced).toBeVisible()
})

test('narrowed to one person, only the changes they made', async ({ page }) => {
  skipNearPerthMidnight('today’s changes are under “Today”')
  const s = await setupBusinessWithSub('activity-person')
  await changeTwoJobs(s)

  await openActivity(page, s)
  const lines = feedLines(page)
  await expect(lines).toHaveCount(4)

  const filters = page.getByRole('button', { name: /^Filter and sort/ })
  await expect(filters).toBeEnabled()
  await filters.click()
  const sheet = page.getByRole('dialog')
  await sheet.getByRole('button', { name: 'Kevin', exact: true }).click()
  await sheet.getByRole('button', { name: 'Done' }).click()
  await expect(sheet).toBeHidden()

  await expect(page).toHaveURL(new RegExp(`staff=${s.subMembershipId}`))
  await expect(
    page.getByText('Changes made by Kevin, newest first.'),
  ).toBeVisible()
  await expect(lines).toHaveCount(1)
  await expect(lines.first()).toContainText(
    'Changed the length from 1 hr to 2 hr',
  )
  await expect(page.getByText('Nothing earlier by Kevin.')).toBeVisible()
  await expect(
    page.getByRole('button', { name: 'Filter and sort, 1 on' }),
  ).toBeVisible()

  // Opened again from the address, it is still Kevin's.
  await page.reload()
  await expect(lines).toHaveCount(1)

  // "all" is what the filter sheet calls everyone, so an address saying so
  // is everyone's changes, not nobody's.
  await page.goto(`/${s.slug}/settings/activity?staff=all`)
  await expect(lines).toHaveCount(4)
  await expect(
    page.getByText('Every change to every job, newest first.'),
  ).toBeVisible()
  await expect(
    page.getByRole('button', { name: 'Filter and sort', exact: true }),
  ).toBeVisible()
})

test('oldest first, one kind of change, today: the address keeps them, and Clear filters keeps the order', async ({
  page,
}) => {
  skipNearPerthMidnight('“Today” is the day the changes were made')
  const s = await setupBusinessWithSub('activity-sorted')
  await changeTwoJobs(s)

  await openActivity(page, s)
  const lines = feedLines(page)
  await expect(lines).toHaveCount(4)

  const icon = page.getByRole('button', { name: /^Filter and sort/ })
  const sheet = page.getByRole('dialog', { name: 'Filter and sort' })
  /** Opens the sheet, makes each choice in turn, and closes it. */
  async function choose(...choices: Array<Locator>) {
    await expect(icon).toBeEnabled()
    await clickUntil(icon, () => expect(sheet).toBeVisible({ timeout: 2_000 }))
    for (const choice of choices) await choice.click()
    await sheet.getByRole('button', { name: 'Done' }).click()
    await expect(sheet).toBeHidden()
  }
  const chip = (name: string) =>
    sheet.getByRole('button', { name, exact: true })

  // The other way round: the bookings first, the new price last. The order
  // hides nothing, so it isn't counted.
  await choose(sheet.getByRole('radio', { name: 'Oldest first' }))
  await expect(page).toHaveURL(/[?&]sort=oldest/)
  await expect(
    page.getByText('Every change to every job, oldest first.'),
  ).toBeVisible()
  await expect(lines.first()).toContainText('Booked this job')
  await expect(lines.last()).toContainText('Changed the price')
  await expect(icon).toHaveAccessibleName('Filter and sort')

  // One kind of change: the new price, and only that; then both bookings.
  await choose(chip('Price and payments'))
  await expect(page).toHaveURL(/[?&]what=money/)
  await expect(lines).toHaveCount(1)
  await expect(lines.first()).toContainText(
    'Changed the price from $380 to $420',
  )
  await choose(chip('Booked'))
  await expect(page).toHaveURL(/[?&]what=booked/)
  await expect(lines).toHaveCount(2)

  // Kevin's longer visit, and only today's, which every change is.
  await choose(chip('Moved'), chip('Today'))
  await expect(page).toHaveURL(/[?&]when=today/)
  await expect(
    page.getByText('Changes to day, time or length today, oldest first.'),
  ).toBeVisible()
  await expect(lines).toHaveCount(1)
  await expect(lines.first()).toContainText(
    'Changed the length from 1 hr to 2 hr',
  )
  await expect(
    page.getByText('Nothing later matches these filters.'),
  ).toBeVisible()
  await expect(icon).toHaveAccessibleName('Filter and sort, 2 on')

  // Its job opens over the list, and closes back to the same list.
  await clickUntil(lines.first().getByRole('link'), () =>
    expect(page).toHaveURL(/[?&]jobId=/, { timeout: 3_000 }),
  )
  await expect(page).toHaveURL(/[?&]what=moved/)
  await page.keyboard.press('Escape')
  await expect(page).not.toHaveURL(/jobId=/)
  await expect(page).toHaveURL(/[?&]what=moved/)
  await expect(lines).toHaveCount(1)

  // Opened again from the address, it is still the same list.
  await page.reload()
  await expect(lines).toHaveCount(1)
  await expect(
    page.getByText('Changes to day, time or length today, oldest first.'),
  ).toBeVisible()

  // Nothing deleted: said so, with Clear filters, which keeps the order.
  await page.goto(`/${s.slug}/settings/activity?sort=oldest&what=bin`)
  await expect(page.getByText('No deletes or restores.')).toBeVisible()
  await page
    .getByRole('main')
    .getByRole('button', { name: 'Clear filters' })
    .click()
  await expect(lines).toHaveCount(4)
  await expect(page).toHaveURL(/[?&]sort=oldest/)
  await expect(page).not.toHaveURL(/what=/)
  await expect(
    page.getByText('Every change to every job, oldest first.'),
  ).toBeVisible()
})

test('a job in the Recycle bin is named, and opens nothing', async ({
  page,
}) => {
  skipNearPerthMidnight('today’s changes are under “Today”')
  const s = await setupBusinessWithSub('activity-bin')
  const kevinsJob = await changeTwoJobs(s)
  await s.owner.client.mutation(api.bin.deleteJob, {
    businessId: s.businessId,
    jobId: kevinsJob,
  })

  await openActivity(page, s)
  const deleted = feedLines(page).filter({ hasText: 'Deleted this job' })
  await expect(deleted).toContainText(
    'General Pest Control · J. Nguyen, Bayswater',
  )
  await expect(deleted).toContainText('In the Recycle bin')
  await expect(deleted.getByRole('link')).toHaveCount(0)
  // Every line of it says so, and none of them opens it.
  const lengthened = feedLines(page).filter({
    hasText: 'Changed the length from 1 hr to 2 hr',
  })
  await expect(lengthened).toContainText('In the Recycle bin')
  await expect(lengthened.getByRole('link')).toHaveCount(0)
})

test('nobody but the owner', async ({ page }) => {
  const s = await setupBusinessWithSub('activity-owner-only')
  await changeTwoJobs(s)

  await signInViaUi(page, s.sub.email, undefined, `/${s.slug}/settings`)
  await expect(
    page.getByRole('heading', { name: 'Settings', level: 1 }),
  ).toBeVisible()
  await expect(
    page.getByRole('link', { name: 'Activity', exact: true }),
  ).toHaveCount(0)

  await page.goto(`/${s.slug}/settings/activity`)
  await expect(page.getByText('Owners only')).toBeVisible()
  await expect(page.getByText('Changed the length')).toHaveCount(0)
})
