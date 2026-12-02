import { expect, test } from '@playwright/test'
import {
  FIXTURE_PASSWORD,
  api,
  clickUntil,
  expectRejected,
  setupBusinessWithSub,
  signInViaUi,
  signUpActor,
  uniqueEmail,
} from './fixtures'
import {
  createCustomReport,
  createReport,
  customTemplateArgs,
  finaliseReport,
} from './fixtures/reportPayloads'
import { getTemplate } from '../src/lib/reportTemplates'

// Row names come from the templates themselves, matched exactly: Playwright's
// default is a case-insensitive substring, which would let a renamed form pass.
const CERTIFICATE = getTemplate('termiteManagementCert').name
const TIMBER = getTemplate('timberPestInspection').name
const SERVICE = getTemplate('serviceReport').name
const WALKTHROUGH = 'Site Walkthrough'
const exact = { exact: true } as const

/**
 * The reports list page's count, status tabs and search
 * (`src/routes/$businessSlug/reports/index.tsx`): that "Draft" / "Finalised"
 * / "Sent" bucketing and the free-text search over client/suburb/template
 * compose correctly. "Sent" itself (finalised + `emailedAt`) isn't exercised
 * here — that needs a real Resend send, which needs `RESEND_API_KEY`
 * configured (see `e2e/email.spec.ts`), so this sticks to what's reachable
 * without it.
 */
test('the reports list buckets by status and searches across client, suburb, and form name', async ({
  page,
}) => {
  const email = uniqueEmail('reportslist-owner')
  const owner = await signUpActor(email, FIXTURE_PASSWORD, 'Terence')

  const { businessId, slug } = await owner.client.mutation(api.businesses.create, {
    name: `Reports List Co ${Date.now()}`,
    state: 'WA',
    timezone: 'Australia/Perth',
  })

  const nguyen = await owner.client.mutation(api.properties.create, {
    businessId,
    clientName: 'J. Nguyen',
    addressLine: '12 Wattle Street',
    suburb: 'Bayswater',
    state: 'WA',
    postcode: '6053',
  })
  const roberts = await owner.client.mutation(api.properties.create, {
    businessId,
    clientName: 'M. Roberts',
    addressLine: '9 Banksia Road',
    suburb: 'Morley',
    state: 'WA',
    postcode: '6062',
  })

  // Two drafts for Nguyen, one draft for Roberts, one finalised for Nguyen —
  // deliberately uneven so the counts can't pass by accident (e.g. 2 and 2).
  await createReport(
    owner.client,
    { businessId, propertyId: nguyen },
    'termiteManagementCert',
  )
  await createReport(
    owner.client,
    { businessId, propertyId: nguyen },
    'timberPestInspection',
  )
  // A business-authored form for Roberts, so every draft has a distinct name.
  const walkthrough = await owner.client.mutation(api.customTemplates.create, {
    businessId,
    ...customTemplateArgs({ name: WALKTHROUGH }),
  })
  await createCustomReport(
    owner.client,
    { businessId, propertyId: roberts },
    walkthrough,
  )
  const finalisedReportId = await createReport(
    owner.client,
    { businessId, propertyId: nguyen },
    'serviceReport',
  )
  await finaliseReport(
    owner.client,
    { businessId },
    finalisedReportId, 'serviceReport',
  )

  await signInViaUi(page, email)
  await page.goto(`/${slug}/reports`)

  // The count over the title is every report; a status's count is in the
  // line under the tabs once that status is chosen.
  await expect(page.getByText('4 reports', exact)).toBeVisible()

  // Filter tab: Draft shows exactly the 3 unfinalised reports, and excludes
  // the finalised report even though it shares a template name with none of
  // the drafts (deliberately — a same-named draft/finalised pair would make
  // this assertion pass by accident). The counts above are server-rendered, so
  // they are no readiness signal; the tabs stay disabled until hydration.
  // The tab is checked as selected before the list is read: until the tap
  // resolves, the All list stays on screen, and it shows the three drafts too.
  await expect(page.getByRole('tab', { name: 'Draft' })).toBeEnabled()
  await page.getByRole('tab', { name: 'Draft' }).click()
  await expect(page.getByRole('tab', { name: 'Draft' })).toHaveAttribute(
    'aria-selected',
    'true',
  )
  await expect(page.getByText('3 drafts · Last updated first')).toBeVisible()
  await expect(page.getByText(CERTIFICATE, exact)).toBeVisible()
  await expect(page.getByText(TIMBER, exact)).toBeVisible()
  await expect(page.getByText(WALKTHROUGH, exact)).toBeVisible()
  await expect(page.getByText(SERVICE, exact)).toHaveCount(0)

  // Filter tab: Finalised shows the one locked report.
  await page.getByRole('tab', { name: 'Finalised', exact: true }).click()
  await expect(page.getByText(TIMBER, exact)).toHaveCount(0)
  await expect(page.getByText(SERVICE, exact)).toBeVisible()

  // Back to All, then search narrows across client/suburb/template together.
  await page.getByRole('tab', { name: 'All' }).click()
  await page.getByPlaceholder('Client, street, form or #number').fill('Morley')
  await expect(page.getByText(WALKTHROUGH, exact)).toBeVisible()
  await expect(page.getByText(TIMBER, exact)).toHaveCount(0)
  await expect(page.getByText(SERVICE, exact)).toHaveCount(0)

  // Search + filter compose: Nguyen text search while on the Draft tab
  // excludes Nguyen's *finalised* report and Roberts entirely.
  await page.getByPlaceholder('Client, street, form or #number').fill('Nguyen')
  await page.getByRole('tab', { name: 'Draft' }).click()
  await expect(page.getByText(TIMBER, exact)).toBeVisible()
  await expect(page.getByText(WALKTHROUGH, exact)).toHaveCount(0)
  await expect(page.getByText(SERVICE, exact)).toHaveCount(0)

  // No matches — the empty state, not a blank list.
  await page.getByPlaceholder('Client, street, form or #number').fill('nobody-lives-here')
  await expect(page.getByText('No matches')).toBeVisible()
})

test('the library’s Form and Technician filters are one icon, kept in its address', async ({
  page,
}) => {
  const s = await setupBusinessWithSub('list-narrow')
  await createReport(s.owner.client, s, 'serviceReport')
  await createReport(s.owner.client, s, 'timberPestInspection')
  await createReport(s.sub.client, s, 'termiteManagementCert')

  await signInViaUi(page, s.owner.email)
  await page.goto(`/${s.slug}/reports`)

  // Cards read in the page alone: the sheet's Form chips carry the same names.
  const list = page.locator('main')
  await expect(list.getByText(SERVICE, exact)).toBeVisible()
  await expect(list.getByText(TIMBER, exact)).toBeVisible()
  await expect(list.getByText(CERTIFICATE, exact)).toBeVisible()

  const icon = page.getByRole('button', { name: /^Filter and sort/ })
  const sheet = page.getByRole('dialog', { name: 'Filter and sort' })
  await clickUntil(icon, () => expect(sheet).toBeVisible({ timeout: 2_000 }))
  // Exact: the form's own groups are "Your templates" and "Standard forms".
  await sheet
    .getByRole('group', { name: 'Form', exact: true })
    .getByRole('button', { name: SERVICE, exact: true })
    .click()
  await expect(page).toHaveURL(/[?&]form=serviceReport/)
  await sheet.getByRole('button', { name: 'Done' }).click()

  await expect(icon).toHaveAccessibleName('Filter and sort, 1 on')
  await expect(list.getByText(SERVICE, exact)).toBeVisible()
  await expect(list.getByText(TIMBER, exact)).toHaveCount(0)
  await expect(list.getByText(CERTIFICATE, exact)).toHaveCount(0)

  // A refresh keeps it.
  await page.reload()
  await expect(list.getByText(SERVICE, exact)).toBeVisible()
  await expect(list.getByText(TIMBER, exact)).toHaveCount(0)
  await expect(icon).toHaveAccessibleName('Filter and sort, 1 on')
  await expect(icon).toBeEnabled()

  // Whose: whoever wrote it, here Kevin's one report.
  const form = sheet.getByRole('group', { name: 'Form', exact: true })
  await clickUntil(icon, () => expect(sheet).toBeVisible({ timeout: 2_000 }))
  await form.getByRole('button', { name: 'All forms', exact: true }).click()
  await sheet.getByRole('button', { name: 'Kevin', exact: true }).click()
  await expect(page).toHaveURL(new RegExp(`[?&]staff=${s.subMembershipId}(&|$)`))
  await expect(page).not.toHaveURL(/form=/)
  await sheet.getByRole('button', { name: 'Done' }).click()
  await expect(icon).toHaveAccessibleName('Filter and sort, 1 on')
  await expect(list.getByText(CERTIFICATE, exact)).toBeVisible()
  await expect(list.getByText(SERVICE, exact)).toHaveCount(0)
  await expect(list.getByText(TIMBER, exact)).toHaveCount(0)

  // Kevin wrote no service report, so the two together leave nothing, and
  // the page's own Clear filters lets every report back.
  await clickUntil(icon, () => expect(sheet).toBeVisible({ timeout: 2_000 }))
  await form.getByRole('button', { name: SERVICE, exact: true }).click()
  await sheet.getByRole('button', { name: 'Done' }).click()
  await expect(icon).toHaveAccessibleName('Filter and sort, 2 on')
  await expect(list.getByText('No reports match these filters.')).toBeVisible()
  await list.getByRole('button', { name: 'Clear filters' }).click()
  await expect(page).not.toHaveURL(/form=|staff=/)
  await expect(icon).toHaveAccessibleName('Filter and sort')
  await expect(list.getByText(SERVICE, exact)).toBeVisible()
  await expect(list.getByText(TIMBER, exact)).toBeVisible()
  await expect(list.getByText(CERTIFICATE, exact)).toBeVisible()
})

test('the library sorts, and keeps Recently deleted at its foot as a page of its own', async ({
  page,
}) => {
  const s = await setupBusinessWithSub('list-sort-trash')
  // Started in this order: service, then timber, then the one deleted.
  await createReport(s.owner.client, s, 'serviceReport')
  await createReport(s.owner.client, s, 'timberPestInspection')
  const gone = await createReport(s.owner.client, s, 'termiteManagementCert')
  await s.owner.client.mutation(api.reports.softDelete, {
    businessId: s.businessId,
    reportId: gone,
  })

  await signInViaUi(page, s.owner.email)
  await page.goto(`/${s.slug}/reports`)
  const list = page.locator('main')
  const cards = list.getByRole('link').filter({ hasText: /Service|Timber/ })
  await expect(cards).toHaveCount(2)
  await expect(list.getByText(CERTIFICATE, exact)).toHaveCount(0)
  await expect(list.getByText('Last updated first')).toBeVisible()

  // Oldest first: the order is a sort, never counted on the icon.
  const icon = page.getByRole('button', { name: /^Filter and sort/ })
  const sheet = page.getByRole('dialog', { name: 'Filter and sort' })
  await clickUntil(icon, () => expect(sheet).toBeVisible({ timeout: 2_000 }))
  await sheet.getByRole('radio', { name: 'Oldest' }).click()
  await expect(page).toHaveURL(/[?&]sort=oldest/)
  await sheet.getByRole('button', { name: 'Done' }).click()
  await expect(icon).toHaveAccessibleName('Filter and sort')
  await expect(list.getByText('Oldest first')).toBeVisible()
  await expect(cards.first()).toContainText(SERVICE)
  await expect(cards.last()).toContainText(TIMBER)

  // Recently deleted: a row at the foot, then a page with its own way back.
  const trashRow = list.getByRole('button', { name: /Recently deleted/ })
  await expect(trashRow).toContainText('1')
  await trashRow.click()
  await expect(page).toHaveURL(/[?&]seg=trash/)
  await expect(
    page.getByRole('heading', { name: 'Recently deleted', level: 1 }),
  ).toBeVisible()
  // Opened as it is: the list's order and filters stay with the list.
  await expect(page).not.toHaveURL(/sort=oldest/)
  await expect(list.getByText(CERTIFICATE, exact)).toBeVisible()
  await expect(list.getByRole('button', { name: 'Restore' })).toBeVisible()
  // An order chosen in here still leaves "‹ Reports" going back, not
  // stacking a second list on the first.
  await clickUntil(icon, () => expect(sheet).toBeVisible({ timeout: 2_000 }))
  await sheet.getByRole('radio', { name: 'Newest' }).click()
  await expect(page).toHaveURL(/[?&]sort=newest/)
  await sheet.getByRole('button', { name: 'Done' }).click()
  await expect(sheet).toBeHidden()
  // The header's "‹ Reports", not the sidebar's or the dock's.
  await page
    .locator('header')
    .filter({ hasText: 'Recently deleted' })
    .getByRole('link', { name: 'Reports', exact: true })
    .click()
  await expect(page).not.toHaveURL(/seg=trash/)
  await expect(page.getByRole('heading', { name: 'Reports', level: 1 })).toBeVisible()
  // Back where it was: the order kept.
  await expect(page).toHaveURL(/[?&]sort=oldest/)
  await expect(list.getByText('Oldest first')).toBeVisible()
  // And one entry back, not two: Back again leaves Reports.
  await page.goBack()
  await expect(page).not.toHaveURL(/\/reports/)
})

test.describe('retiring a draft', () => {
  test('a draft goes to Deleted and comes back; a finalised report only by the owner', async () => {
    const s = await setupBusinessWithSub('list-delete')
    const draftId = await createReport(s.owner.client, s, 'serviceReport')
    const lockedId = await createReport(s.sub.client, s, 'serviceReport')
    await finaliseReport(s.sub.client, s, lockedId, 'serviceReport')

    await s.owner.client.mutation(api.reports.softDelete, {
      businessId: s.businessId,
      reportId: draftId,
    })

    // Out of the list, into Deleted — with its photos, which are evidence
    // that somebody stood somewhere and took them.
    const drafts = await s.owner.client.query(api.reports.list, {
      businessId: s.businessId,
      filter: 'draft',
      paginationOpts: { numItems: 25, cursor: null },
    })
    expect(drafts.page.map((r) => r._id)).not.toContain(draftId)

    const trash = await s.owner.client.query(api.reports.list, {
      businessId: s.businessId,
      filter: 'trash',
      paginationOpts: { numItems: 25, cursor: null },
    })
    expect(trash.page.map((r) => r._id)).toContain(draftId)

    await s.owner.client.mutation(api.reports.restore, {
      businessId: s.businessId,
      reportId: draftId,
    })
    const back = await s.owner.client.query(api.reports.list, {
      businessId: s.businessId,
      filter: 'draft',
      paginationOpts: { numItems: 25, cursor: null },
    })
    expect(back.page.map((r) => r._id)).toContain(draftId)

    // A finalised report is a signed record the business may be required to
    // keep, so throwing one away is the owner's decision (reports.softDelete)
    // — not even the technician who signed it may.
    await expectRejected(
      () =>
        s.sub.client.mutation(api.reports.softDelete, {
          businessId: s.businessId,
          reportId: lockedId,
        }),
      'NO_ACCESS',
    )
    await s.owner.client.mutation(api.reports.softDelete, {
      businessId: s.businessId,
      reportId: lockedId,
    })
    const deleted = await s.owner.client.query(api.reports.list, {
      businessId: s.businessId,
      filter: 'trash',
      paginationOpts: { numItems: 25, cursor: null },
    })
    expect(deleted.page.map((r) => r._id)).toContain(lockedId)
    await s.owner.client.mutation(api.reports.restore, {
      businessId: s.businessId,
      reportId: lockedId,
    })
    const finalised = await s.owner.client.query(api.reports.list, {
      businessId: s.businessId,
      filter: 'finalised',
      paginationOpts: { numItems: 25, cursor: null },
    })
    expect(finalised.page.map((r) => r._id)).toContain(lockedId)
  })

  test('an owner can clear a subcontractor’s abandoned draft; a stranger cannot', async () => {
    const s = await setupBusinessWithSub('list-delete-access')
    const draftId = await createReport(s.sub.client, s, 'serviceReport')

    const outsider = await signUpActor(
      uniqueEmail('list-delete-outsider'),
      FIXTURE_PASSWORD,
      'Nadia',
    )
    await expectRejected(
      () =>
        outsider.client.mutation(api.reports.softDelete, {
          businessId: s.businessId,
          reportId: draftId,
        }),
      'NO_ACCESS',
    )

    // The owner can: an abandoned draft on someone else's name still clutters
    // the business's own list.
    await s.owner.client.mutation(api.reports.softDelete, {
      businessId: s.businessId,
      reportId: draftId,
    })
    const trash = await s.owner.client.query(api.reports.list, {
      businessId: s.businessId,
      filter: 'trash',
      paginationOpts: { numItems: 25, cursor: null },
    })
    expect(trash.page.map((r) => r._id)).toContain(draftId)
  })

  test('deleting permanently only works from Deleted', async () => {
    const s = await setupBusinessWithSub('list-remove')
    const draftId = await createReport(s.owner.client, s, 'serviceReport')

    await expectRejected(
      () =>
        s.owner.client.mutation(api.reports.remove, {
          businessId: s.businessId,
          reportId: draftId,
        }),
      'NOT_IN_TRASH',
    )

    await s.owner.client.mutation(api.reports.softDelete, {
      businessId: s.businessId,
      reportId: draftId,
    })
    await s.owner.client.mutation(api.reports.remove, {
      businessId: s.businessId,
      reportId: draftId,
    })
    expect(
      await s.owner.client.query(api.reports.get, {
        businessId: s.businessId,
        reportId: draftId,
      }),
    ).toBeNull()
  })
})

test('a finalised report is findable by the number the client quotes', async () => {
  const s = await setupBusinessWithSub('list-search-number')
  const reportId = await createReport(s.owner.client, s, 'serviceReport')
  await finaliseReport(s.owner.client, s, reportId, 'serviceReport')

  const report = await s.owner.client.query(api.reports.get, {
    businessId: s.businessId,
    reportId,
  })
  expect(typeof report!.reportNumber).toBe('number')

  // The number on the printed footer is the only thing a client is likely to
  // have in front of them on the phone.
  const found = await s.owner.client.query(api.reports.search, {
    businessId: s.businessId,
    term: `#${report!.reportNumber}`,
    filter: 'all',
  })
  expect(found.map((r) => r._id)).toContain(reportId)
})

test('a subcontractor sees their own reports even when newer ones are not theirs', async ({
  page,
}) => {
  const s = await setupBusinessWithSub('list-sub-paging')

  // The sub's report first, then enough of the owner's to fill a page on top
  // of it. Visibility is applied after the page is drawn, so the sub's first
  // page is entirely other people's reports — and a list that stopped there
  // would tell them they have none.
  const theirs = await createReport(s.sub.client, s, 'serviceReport')
  // In parallel: twenty-six sequential creates is a minute of setup under
  // worker contention, and this test is about the paging, not the seeding.
  await Promise.all(
    Array.from({ length: 26 }, () => createReport(s.owner.client, s, 'serviceReport')),
  )

  await signInViaUi(page, s.sub.email)
  await page.goto(`/${s.slug}/reports`)

  await expect(page.getByRole('tab', { name: 'All' })).toBeEnabled()
  await expect(
    page.getByRole('link', { name: new RegExp(SERVICE.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) }),
  ).toHaveCount(1, { timeout: 25_000 })

  // Walked to the end rather than read off page one, because page one is
  // legitimately empty: visibility is applied AFTER the page is drawn, so the
  // sub's first 25 rows are all the owner's and all filtered away. That is
  // the whole reason the list advances until a row survives.
  //
  // The old assertion here read `page.every(...)` on page one alone, which
  // `[].every()` makes `true` — so a regression that showed the sub nothing
  // at all passed as brightly as one that worked.
  const seen: Array<string> = []
  // Annotated because the loop assigns the cursor from its own result, and
  // TypeScript cannot infer a type that refers to itself.
  let cursor: string | null = null
  for (let hop = 0; hop < 10; hop += 1) {
    const chunk: {
      page: Array<{ _id: string }>
      isDone: boolean
      continueCursor: string
    } = await s.sub.client.query(api.reports.list, {
      businessId: s.businessId,
      filter: 'all',
      paginationOpts: { numItems: 25, cursor },
    })
    seen.push(...chunk.page.map((r) => r._id))
    if (chunk.isDone) break
    cursor = chunk.continueCursor
  }

  // Exactly theirs, and nothing of the twenty-six that are not.
  expect(seen).toEqual([theirs])
})

test('a report left unfinished is said so, where somebody is looking', async ({
  page,
}) => {
  const s = await setupBusinessWithSub('list-stale')
  const stale = await createReport(s.owner.client, s, 'serviceReport')

  // Asked for with a threshold of nothing, because no test can wait four days
  // and a backdating mutation would be a production endpoint that exists only
  // for tests. The threshold is a real argument: "drafts older than a day" is
  // a question worth being able to ask.
  const flagged = await s.owner.client.query(api.reports.staleDrafts, {
    businessId: s.businessId,
    olderThanMs: 0,
  })
  expect(flagged.count).toBe(1)
  expect(flagged.oldest).toBe(stale)

  // And a draft made this minute is not nagged about: WA's Pesticides
  // Regulations give an operator two business days, and a banner that fires
  // immediately is one nobody reads by the end of the week.
  const quiet = await s.owner.client.query(api.reports.staleDrafts, {
    businessId: s.businessId,
  })
  expect(quiet.count).toBe(0)

  await signInViaUi(page, s.owner.email)
  await page.goto(`/${s.slug}/reports`)
  await expect(page.getByRole('tab', { name: 'All' })).toBeEnabled()
  await expect(page.getByText(/left unfinished/)).toHaveCount(0)
})

test('a report history is only readable by someone who may read the report', async () => {
  const s = await setupBusinessWithSub('audit-visibility')

  // The owner's own report. A subcontractor without Other people's jobs cannot
  // open it — `reports.get` returns null — and its history says who the
  // client is, where the document went and when.
  const reportId = await createReport(s.owner.client, s, 'serviceReport')
  await finaliseReport(s.owner.client, { businessId: s.businessId }, reportId, 'serviceReport')

  expect(
    await s.sub.client.query(api.reports.get, {
      businessId: s.businessId,
      reportId,
    }),
  ).toBeNull()

  // So the side door has to be shut too: answering the history would hand
  // over exactly what the front door refuses.
  expect(
    await s.sub.client.query(api.auditLog.forEntity, {
      businessId: s.businessId,
      entityType: 'reports',
      entityId: reportId,
    }),
  ).toEqual([])

  // The owner, who may read the report, gets its history.
  const theirs = await s.owner.client.query(api.auditLog.forEntity, {
    businessId: s.businessId,
    entityType: 'reports',
    entityId: reportId,
  })
  expect(theirs.some((row) => row.action === 'report.finalise')).toBe(true)
})
