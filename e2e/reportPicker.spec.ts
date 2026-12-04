import { expect, test } from '@playwright/test'
import {
  api,
  clickUntil,
  setupBusinessWithSub,
  signInViaUi,
  skipNearPerthMidnight,
} from './fixtures'
import { customTemplateArgs } from './fixtures/reportPayloads'
import type { Page } from '@playwright/test'

/**
 * Starting a report (Release 2 of the reports redo): one picker, as a sheet
 * over Reports (its +) and over a job ("Choose another template"), with the
 * business's own templates offered beside the standard forms.
 */

const BAIT = 'Bait Station Check'

async function openJob(page: Page, slug: string, day: string) {
  await page.goto(`/${slug}/schedule?date=${day}`)
  await expect(page.getByRole('button', { name: 'New job' })).toBeEnabled()
  const sheet = page.getByRole('dialog')
  await clickUntil(
    page.getByRole('button', { name: /Termite Inspection/ }).first(),
    () =>
      expect(
        sheet.getByRole('heading', { name: 'Property', exact: true }),
      ).toBeVisible({ timeout: 3_000 }),
  )
  // The live sheet rather than the kept copy, which has no Notes and no
  // report buttons.
  await expect(
    sheet.getByRole('heading', { name: 'Notes', exact: true }),
  ).toBeVisible()
  return sheet
}

test('a job’s own template is one sheet away, and Reports’ + opens the same picker', async ({
  page,
}) => {
  // Which visit is today's is by the page's own clock.
  skipNearPerthMidnight('past Perth midnight the fixture’s job is yesterday’s')
  const s = await setupBusinessWithSub('report-picker')
  const templateId = await s.owner.client.mutation(api.customTemplates.create, {
    businessId: s.businessId,
    ...customTemplateArgs({ name: BAIT }),
  })
  const reportsHere = () =>
    s.owner.client.query(api.reports.listByProperty, {
      businessId: s.businessId,
      propertyId: s.propertyId,
    })

  await signInViaUi(page, s.owner.email)

  // From the job: the form its service produces, and the rest a sheet away.
  const job = await openJob(page, s.slug, s.ownerJobDay)
  await expect(
    job.getByRole('button', { name: 'Start Inspection' }),
  ).toBeVisible()
  await job.getByRole('button', { name: 'Choose another template' }).click()
  const forVisit = page.getByRole('dialog', { name: 'Report for this visit' })
  // The client and visit are the job's, said rather than asked.
  await expect(forVisit.getByText('J. Nguyen')).toBeVisible()
  await expect(forVisit.getByLabel('Visit')).toHaveCount(0)
  await expect(
    forVisit.getByRole('heading', { name: 'Your templates' }),
  ).toBeVisible()
  await forVisit.getByRole('button', { name: new RegExp(BAIT) }).click()

  await expect(page).toHaveURL(/\/reports\/(?!new\b)[^/?]+/)
  await expect
    .poll(async () =>
      (await reportsHere()).map((report) => ({
        jobId: report.jobId,
        customTemplateId: report.customTemplateId,
      })),
    )
    .toEqual([{ jobId: s.ownerJobId, customTemplateId: templateId }])

  // With a report on the job, its section offers another rather than the
  // same form again.
  const again = await openJob(page, s.slug, s.ownerJobDay)
  await expect(
    again.getByRole('button', { name: 'Add another report' }),
  ).toBeVisible()
  await expect(
    again.getByRole('button', { name: 'Start Inspection' }),
  ).toHaveCount(0)

  // From Reports: the same picker, asking which visit. Today's is chosen and
  // its form suggested; "Not for a visit" suggests nothing.
  await page.goto(`/${s.slug}/reports`)
  await page.getByRole('button', { name: 'New report', exact: true }).click()
  const sheet = page.getByRole('dialog', { name: 'New report' })
  const visit = sheet.getByLabel('Visit')
  await expect(visit).toHaveValue(s.ownerJobId)
  await expect(sheet.getByText(/^For Termite Inspection/)).toBeVisible()
  await visit.selectOption('')
  await expect(sheet.getByRole('heading', { name: 'Suggested' })).toHaveCount(0)
  await sheet
    .getByRole('button', { name: /Pest Service Report/ })
    .first()
    .click()

  await expect(page).toHaveURL(/\/reports\/(?!new\b)[^/?]+/)
  await expect
    .poll(async () =>
      (await reportsHere())
        .filter((report) => report.template === 'serviceReport')
        .map((report) => report.jobId ?? null),
    )
    .toEqual([null])
})

test('a service set to the business’s own template starts it from the job in one tap', async ({
  page,
}) => {
  // Which visit is today's is by the page's own clock.
  skipNearPerthMidnight('past Perth midnight the fixture’s job is yesterday’s')
  const s = await setupBusinessWithSub('report-jobtype-template')
  const templateId = await s.owner.client.mutation(api.customTemplates.create, {
    businessId: s.businessId,
    ...customTemplateArgs({ name: BAIT }),
  })

  await signInViaUi(page, s.owner.email)

  // Settings → Job types: the owner's templates come first in the choice.
  await page.goto(`/${s.slug}/settings/job-types`)
  await page.getByRole('button', { name: /^Termite Inspection Timber/ }).click()
  const sheet = page.getByRole('dialog', { name: 'Termite Inspection' })
  await expect(
    sheet.getByRole('heading', { name: 'Your templates' }),
  ).toBeVisible()
  await sheet.getByRole('radio', { name: BAIT }).click()
  await sheet.getByRole('button', { name: 'Save' }).click()
  await expect(sheet).toBeHidden()
  await expect(
    page.getByRole('button', {
      name: new RegExp(`^Termite Inspection ${BAIT}`),
    }),
  ).toBeVisible()

  // The job's section offers it by its short name, and one tap starts it.
  const job = await openJob(page, s.slug, s.ownerJobDay)
  await expect(
    job.getByRole('button', { name: 'Start Inspection' }),
  ).toHaveCount(0)
  await job.getByRole('button', { name: 'Start Walkthrough' }).click()

  await expect(page).toHaveURL(/\/reports\/(?!new\b)[^/?]+/)
  await expect
    .poll(async () =>
      (
        await s.owner.client.query(api.reports.listByProperty, {
          businessId: s.businessId,
          propertyId: s.propertyId,
        })
      ).map((report) => ({
        jobId: report.jobId,
        customTemplateId: report.customTemplateId,
      })),
    )
    .toEqual([{ jobId: s.ownerJobId, customTemplateId: templateId }])
})
