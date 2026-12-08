import { expect, test } from '@playwright/test'
import {
  FIXTURE_PASSWORD,
  api,
  signInViaUi,
  signUpActor,
  uniqueEmail,
} from './fixtures'
import { addDaysToKey, zonedDateTimeToUtc } from '../convex/lib/dates'
import { weatherKeyOf } from '../convex/lib/forecastWindow'

const DAY = 86_400_000

function perthDayKey(ts: number) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Australia/Perth',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(ts))
}

async function seed(label: string) {
  const email = uniqueEmail(label)
  const owner = await signUpActor(email, FIXTURE_PASSWORD, 'Terence')
  const { businessId, slug } = await owner.client.mutation(
    api.businesses.create,
    { name: `${label} ${Date.now()}`, state: 'WA', timezone: 'Australia/Perth' },
  )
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
  return { email, owner, businessId, slug, propertyId, me: members[0]._id }
}

test('the month grid shows which days have work and picks one', async ({
  page,
}) => {
  const s = await seed('month-grid')

  // The sheet opens on the month of the day the Schedule shows. So that day
  // is read once, in Perth, and pinned with `?date=`: the page's own "today"
  // moves at Perth's midnight, and the runner's zone need not be Perth's.
  // The job goes on the 15th of the month after, reached by paging: the same
  // steps on every day of every month. "Two days out" left the grid on a
  // month's last two days (it failed on 30 Nov 2026, with the job on 1 Dec).
  const todayKey = perthDayKey(Date.now())
  const nextMonth = addDaysToKey(`${todayKey.slice(0, 7)}-01`, 31).slice(0, 7)
  const targetKey = `${nextMonth}-15`

  await s.owner.client.mutation(api.jobs.create, {
    businessId: s.businessId,
    propertyId: s.propertyId,
    assignedMembershipId: s.me,
    jobType: 'Termite Inspection',
    price: 38000,
    scheduledAt: zonedDateTimeToUtc(targetKey, 9, 30, 'Australia/Perth'),
    durationMinutes: 90,
  })

  await signInViaUi(page, s.email)
  await page.goto(`/${s.slug}/schedule?date=${todayKey}`)

  const monthKicker = page.getByRole('button', { name: /\d{4}$/ }).first()
  await expect(monthKicker).toBeEnabled()
  await monthKicker.click()

  const sheet = page.getByRole('dialog')
  await expect(sheet).toBeVisible()
  // Open on the Schedule's own day, marked as the one chosen.
  await expect(sheet.getByRole('button', { name: todayKey })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await expect(sheet.getByRole('button', { name: targetKey })).toHaveCount(0)

  await sheet.getByRole('button', { name: 'Next month' }).click()

  // The grid is a real month, not a repeat of the week strip.
  await expect(sheet.getByRole('button', { name: targetKey })).toBeVisible()
  await sheet.getByRole('button', { name: targetKey }).click()

  // Picking a day drives the schedule, and the day survives in the URL.
  await expect(page).toHaveURL(new RegExp(`date=${targetKey}`))
  await expect(
    page.getByRole('button', { name: /Termite Inspection/ }),
  ).toBeVisible()
})

test('a job shows the forecast for its own property and day', async ({
  page,
}) => {
  const s = await seed('job-weather')

  const base = new Date()
  base.setHours(9, 30, 0, 0)
  await s.owner.client.mutation(api.jobs.create, {
    businessId: s.businessId,
    propertyId: s.propertyId,
    assignedMembershipId: s.me,
    jobType: 'Termite Inspection',
    price: 38000,
    scheduledAt: base.getTime(),
    durationMinutes: 90,
  })

  await signInViaUi(page, s.email)
  // Explicitly the job's own day, not "today". The schedule correctly opens on
  // today *in the tenant's timezone*, which is not the machine's day whenever
  // the runner sits behind Australia/Perth — so bare `/schedule` made this test
  // fail every evening rather than on any real defect.
  await page.goto(`/${s.slug}/schedule?date=${perthDayKey(base.getTime())}`)
  // A tap before hydration opens nothing (e2e/fixtures `clickUntil`).
  await expect(page.getByRole('button', { name: 'New job' })).toBeEnabled()
  await page.getByRole('button', { name: /Termite Inspection/ }).click()

  const sheet = page.getByRole('dialog')
  // A row of the job's Details now, named on the left.
  await expect(sheet.getByText('Weather', { exact: true })).toBeVisible()
  // Named for the property's suburb, since two jobs on one day can sit in
  // different places.
  await expect(sheet.getByText(/Bayswater · \d+°/)).toBeVisible()
})

test('weather is returned per day, and omitted beyond the forecast window', async () => {
  const s = await seed('weather-window')

  const today = perthDayKey(Date.now())
  const soon = perthDayKey(Date.now() + 3 * DAY)
  // Well past where any forecast exists — must be absent rather than invented.
  const distant = perthDayKey(Date.now() + 120 * DAY)

  const result = await s.owner.client.action(api.weather.forDays, {
    businessId: s.businessId,
    state: 'WA',
    days: [today, soon, distant].map((dayKey) => ({
      dayKey,
      suburb: 'Bayswater',
      postcode: '6053',
    })),
  })

  // Keyed by suburb AND day, via the same helper the server keys with — this
  // assertion previously indexed by bare `dayKey` and so could never pass,
  // while the `toBeUndefined` beside it passed for the wrong reason.
  const key = (dayKey: string) => weatherKeyOf('Bayswater', '6053', dayKey)

  expect(result[key(today)]).toBeDefined()
  expect(result[key(soon)]).toBeDefined()
  expect(result[key(distant)]).toBeUndefined()

  // One call covering several days, each carrying its own numbers.
  expect(result[key(today)].suburb).toBe('Bayswater')
  expect(typeof result[key(soon)].maxTempC).toBe('number')
})
