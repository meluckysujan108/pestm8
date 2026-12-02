/// <reference types="vite/client" />
import { describe, expect, test } from 'vitest'
import { api } from './_generated/api'
import {
  createActor,
  createBusiness,
  handGrants,
  inOverview,
  testApp,
} from '../test/harness'
import { getTemplate } from '../src/lib/reportTemplates'
import type { Doc, Id } from './_generated/dataModel'
import type { TestActor } from '../test/harness'

/**
 * The Reports library's filters and order (`reports.list` and
 * `reports.search`, with `form`, `staffId`, `since` and `sort`): each filter
 * narrows the segment it is used in, and a value from a mistyped link matches
 * nothing rather than refusing. Also `reports.counts` and
 * `reports.staleDrafts`, which count the same people's reports the list
 * shows.
 */

async function setup() {
  const t = testApp()
  const owner = await createActor(t, { email: 'terence@coastal.test' })
  const tech = await createActor(t, { email: 'kevin@coastal.test' })
  const { businessId, ownerMembershipId } = await createBusiness(t, owner)
  const ids = await t.run(async (ctx) => {
    const now = Date.now()
    const techMembershipId = await ctx.db.insert('memberships', {
      userId: tech.userId,
      businessId,
      role: 'subcontractor',
      grants: handGrants('subcontractor'),
      colour: '#0A84FF',
      status: 'active',
      createdAt: now,
    })
    const clientId = await ctx.db.insert('clients', {
      businessId,
      kind: 'person',
      name: 'J. Nguyen',
      createdAt: now,
      updatedAt: now,
    })
    const propertyId = await ctx.db.insert('properties', {
      businessId,
      clientId,
      addressLine: '12 Wattle Street',
      suburb: 'Bayswater',
      state: 'WA',
      postcode: '6053',
      createdAt: now,
    })
    const customTemplateId = await ctx.db.insert('customReportTemplates', {
      businessId,
      name: 'Bird proofing',
      shortName: 'Birds',
      legalBasis: '',
      blurb: '',
      sections: [],
      boilerplate: '',
      createdByMembershipId: ownerMembershipId,
      createdAt: now,
      updatedAt: now,
    })
    return { techMembershipId, propertyId, customTemplateId }
  })
  // Every device opens in My jobs; these tests read the owner's library as
  // the whole business, so his phone is in Overview.
  await inOverview(t, owner, businessId)
  return { t, owner, tech, businessId, ownerMembershipId, ...ids }
}

type Setup = Awaited<ReturnType<typeof setup>>

function report(
  s: Setup,
  extra: Partial<Doc<'reports'>> = {},
): Promise<Id<'reports'>> {
  return s.t.run((ctx) =>
    ctx.db.insert('reports', {
      businessId: s.businessId,
      propertyId: s.propertyId,
      authorMembershipId: s.ownerMembershipId,
      template: 'serviceReport',
      templateVersion: getTemplate('serviceReport').version,
      legalBasis: 'APVMA',
      status: 'draft',
      data: {},
      photoIds: [],
      searchText: 'j. nguyen 12 wattle street bayswater',
      createdAt: Date.now(),
      updatedAt: Date.now(),
      ...extra,
    }),
  )
}

async function listed(
  s: Setup,
  who: TestActor,
  narrow: {
    form?: string
    staffId?: string
    since?: number
    sort?: 'updated' | 'newest' | 'oldest'
    filter?: 'all' | 'draft' | 'trash'
    mine?: boolean
  },
) {
  const { form, staffId, since, sort, filter = 'all', mine } = narrow
  const ids: Array<Id<'reports'>> = []
  let cursor: string | null = null
  for (let i = 0; i < 20; i++) {
    const page: {
      page: Array<{ _id: Id<'reports'> }>
      isDone: boolean
      continueCursor: string
    } = await who.as.query(api.reports.list, {
      businessId: s.businessId,
      filter,
      ...(form !== undefined && { form }),
      ...(staffId !== undefined && { staffId }),
      ...(since !== undefined && { since }),
      ...(sort !== undefined && { sort }),
      ...(mine !== undefined && { mine }),
      paginationOpts: { numItems: 25, cursor },
    })
    ids.push(...page.page.map((row) => row._id))
    if (page.isDone) return ids
    cursor = page.continueCursor
  }
  throw new Error('never finished')
}

describe('the library’s Form filter', () => {
  test('narrows to one built-in form', async () => {
    const s = await setup()
    const service = await report(s)
    await report(s, {
      template: 'treatmentRecord',
      templateVersion: getTemplate('treatmentRecord').version,
    })

    expect(await listed(s, s.owner, { form: 'serviceReport' })).toEqual([
      service,
    ])
  })

  test('narrows to one custom form by its id', async () => {
    const s = await setup()
    await report(s)
    const birds = await report(s, {
      template: 'custom',
      customTemplateId: s.customTemplateId,
    })

    expect(await listed(s, s.owner, { form: s.customTemplateId })).toEqual([
      birds,
    ])
  })

  test('keeps to the segment it is used in', async () => {
    const s = await setup()
    const draft = await report(s)
    await report(s, { status: 'finalised', finalisedAt: Date.now() })

    expect(
      await listed(s, s.owner, { form: 'serviceReport', filter: 'draft' }),
    ).toEqual([draft])
  })
})

describe('the library’s Technician filter', () => {
  test('narrows to whoever wrote each report', async () => {
    const s = await setup()
    await report(s)
    const his = await report(s, { authorMembershipId: s.techMembershipId })

    expect(await listed(s, s.owner, { staffId: s.techMembershipId })).toEqual([
      his,
    ])
  })

  test('never widens a list: a subcontractor asking for the owner’s gets none', async () => {
    const s = await setup()
    await report(s)
    const his = await report(s, { authorMembershipId: s.techMembershipId })

    expect(await listed(s, s.tech, { staffId: s.ownerMembershipId })).toEqual(
      [],
    )
    expect(await listed(s, s.tech, { staffId: s.techMembershipId })).toEqual([
      his,
    ])
  })
})

describe('both filters', () => {
  test('narrow together, in the list and in a search', async () => {
    const s = await setup()
    await report(s)
    await report(s, {
      template: 'treatmentRecord',
      templateVersion: getTemplate('treatmentRecord').version,
      authorMembershipId: s.techMembershipId,
    })
    const both = await report(s, { authorMembershipId: s.techMembershipId })

    const narrow = { form: 'serviceReport', staffId: s.techMembershipId }
    expect(await listed(s, s.owner, narrow)).toEqual([both])
    const found = await s.owner.as.query(api.reports.search, {
      businessId: s.businessId,
      term: 'wattle',
      filter: 'all',
      ...narrow,
    })
    expect(found.map((row) => row._id)).toEqual([both])
  })

  test('answer a mistyped or foreign value with nothing, not a refusal', async () => {
    const s = await setup()
    await report(s)

    for (const narrow of [
      { form: 'not-a-form' },
      { form: s.propertyId },
      { staffId: 'not-an-id' },
      { staffId: s.propertyId },
    ]) {
      expect(await listed(s, s.owner, narrow)).toEqual([])
      expect(
        await s.owner.as.query(api.reports.search, {
          businessId: s.businessId,
          term: 'wattle',
          filter: 'all',
          ...narrow,
        }),
      ).toEqual([])
    }
  })

  test('leave the unfiltered list as it was', async () => {
    const s = await setup()
    const older = await report(s)
    const newer = await report(s, { authorMembershipId: s.techMembershipId })

    expect(await listed(s, s.owner, {})).toEqual([newer, older])
  })
})

const DAY = 24 * 60 * 60 * 1000

/** Many of someone's reports at once, newest last: a busy business's year. */
function reports(
  s: Setup,
  count: number,
  extra: (i: number) => Partial<Doc<'reports'>>,
): Promise<void> {
  return s.t.run(async (ctx) => {
    for (let i = 0; i < count; i++) {
      await ctx.db.insert('reports', {
        businessId: s.businessId,
        propertyId: s.propertyId,
        authorMembershipId: s.ownerMembershipId,
        template: 'serviceReport',
        templateVersion: getTemplate('serviceReport').version,
        legalBasis: 'APVMA',
        status: 'draft',
        data: {},
        photoIds: [],
        searchText: 'j. nguyen 12 wattle street bayswater',
        createdAt: Date.now(),
        updatedAt: Date.now(),
        ...extra(i),
      })
    }
  })
}

describe('the library’s order', () => {
  /** Started a, b, c in that order; last touched c, a, b. */
  async function three(s: Setup) {
    const base = Date.now() - 30 * DAY
    const a = await report(s, { createdAt: base, updatedAt: base + 5 * DAY })
    const b = await report(s, {
      createdAt: base + DAY,
      updatedAt: base + 2 * DAY,
    })
    const c = await report(s, {
      createdAt: base + 2 * DAY,
      updatedAt: base + 3 * DAY,
    })
    return { a, b, c }
  }

  test('is the one last touched first unless asked otherwise', async () => {
    const s = await setup()
    const { a, b, c } = await three(s)

    expect(await listed(s, s.owner, {})).toEqual([a, c, b])
    expect(await listed(s, s.owner, { sort: 'updated' })).toEqual([a, c, b])
  })

  test('is by when each was started for Newest and Oldest', async () => {
    const s = await setup()
    const { a, b, c } = await three(s)

    expect(await listed(s, s.owner, { sort: 'newest' })).toEqual([c, b, a])
    expect(await listed(s, s.owner, { sort: 'oldest' })).toEqual([a, b, c])
  })

  test('holds within a segment, a filter and Recently deleted', async () => {
    const s = await setup()
    const { a, b, c } = await three(s)
    const gone = await report(s, {
      createdAt: Date.now() - 40 * DAY,
      deletedAt: Date.now(),
    })
    const goneLater = await report(s, {
      createdAt: Date.now() - 20 * DAY,
      deletedAt: Date.now(),
    })

    expect(
      await listed(s, s.owner, {
        sort: 'oldest',
        filter: 'draft',
        form: 'serviceReport',
      }),
    ).toEqual([a, b, c])
    expect(
      await listed(s, s.owner, { sort: 'newest', filter: 'trash' }),
    ).toEqual([goneLater, gone])
  })

  test('orders a search’s matches the same way', async () => {
    const s = await setup()
    const { a, b, c } = await three(s)

    for (const [sort, expected] of [
      ['updated', [a, c, b]],
      ['newest', [c, b, a]],
      ['oldest', [a, b, c]],
    ] as const) {
      const found = await s.owner.as.query(api.reports.search, {
        businessId: s.businessId,
        term: 'wattle',
        filter: 'all',
        sort,
      })
      expect(found.map((row) => row._id)).toEqual(expected)
    }
  })
})

describe('the library’s Started filter', () => {
  test('keeps the reports started since then, in every order', async () => {
    const s = await setup()
    const since = Date.now() - 7 * DAY
    // Started before, but touched since: Last updated still leaves it out.
    await report(s, { createdAt: since - DAY, updatedAt: since + DAY })
    const onTheDot = await report(s, { createdAt: since, updatedAt: since })
    const lately = await report(s, {
      createdAt: since + 2 * DAY,
      updatedAt: since + 2 * DAY,
    })

    expect(await listed(s, s.owner, { since })).toEqual([lately, onTheDot])
    expect(await listed(s, s.owner, { since, sort: 'oldest' })).toEqual([
      onTheDot,
      lately,
    ])
    const found = await s.owner.as.query(api.reports.search, {
      businessId: s.businessId,
      term: 'wattle',
      filter: 'all',
      since,
    })
    expect(found.map((row) => row._id)).toEqual([lately, onTheDot])
  })

  test('narrows nothing for a number that is no instant', async () => {
    const s = await setup()
    const only = await report(s)

    expect(await listed(s, s.owner, { since: Number.NaN })).toEqual([only])
  })
})

describe('one person’s library', () => {
  test('in My jobs is the person’s own, however many others wrote since', async () => {
    const s = await setup()
    const mine = await report(s, { createdAt: Date.now() - 60 * DAY })
    await reports(s, 30, () => ({ authorMembershipId: s.techMembershipId }))
    // The owner's phone back in My jobs.
    await s.owner.as.mutation(api.views.set, {
      businessId: s.businessId,
      view: { kind: 'mine' },
    })

    const me = await s.owner.as.query(api.access.me, {
      businessId: s.businessId,
    })
    expect(me.listsOwnOnly).toBe(true)

    // Read off the person's own index: one page, and done.
    const first = await s.owner.as.query(api.reports.list, {
      businessId: s.businessId,
      filter: 'all',
      mine: true,
      paginationOpts: { numItems: 25, cursor: null },
    })
    expect(first.page.map((row) => row._id)).toEqual([mine])
    expect(first.isDone).toBe(true)
    expect(await listed(s, s.owner, { mine: true, sort: 'oldest' })).toEqual([
      mine,
    ])
    expect(
      await listed(s, s.owner, { mine: true, staffId: s.techMembershipId }),
    ).toEqual([])
    // A phone that doesn't say so pages the business's and gets the same.
    expect(await listed(s, s.owner, {})).toEqual([mine])
    expect(await listed(s, s.owner, { staffId: s.techMembershipId })).toEqual(
      [],
    )
  })

  test('a phone still saying `mine` after Switch to Overview gets nothing until it asks again', async () => {
    const s = await setup()
    const ownersOwn = await report(s, {
      createdAt: Date.now() - DAY,
      updatedAt: Date.now() - DAY,
    })
    const techs = await report(s, { authorMembershipId: s.techMembershipId })
    await s.owner.as.mutation(api.views.set, {
      businessId: s.businessId,
      view: { kind: 'mine' },
    })
    expect(await listed(s, s.owner, { mine: true })).toEqual([ownersOwn])

    await s.owner.as.mutation(api.views.set, {
      businessId: s.businessId,
      view: { kind: 'everyone' },
    })
    const me = await s.owner.as.query(api.access.me, {
      businessId: s.businessId,
    })
    expect(me.listsOwnOnly).toBe(false)
    // Never the other index's rows under the old list's place.
    const stale = await s.owner.as.query(api.reports.list, {
      businessId: s.businessId,
      filter: 'all',
      mine: true,
      paginationOpts: { numItems: 25, cursor: null },
    })
    expect(stale).toEqual({ page: [], isDone: true, continueCursor: '' })
    expect(await listed(s, s.owner, {})).toEqual([techs, ownersOwn])
  })

  test('searches among the person’s own, not the business’s forty best', async () => {
    const s = await setup()
    await reports(s, 45, () => ({ authorMembershipId: s.ownerMembershipId }))
    const his = await report(s, { authorMembershipId: s.techMembershipId })

    const found = await s.tech.as.query(api.reports.search, {
      businessId: s.businessId,
      term: 'wattle',
      filter: 'all',
    })
    expect(found.map((row) => row._id)).toEqual([his])
  })
})

describe('the counts', () => {
  test('say whose they are', async () => {
    const s = await setup()
    await report(s)

    const overview = await s.owner.as.query(api.reports.counts, {
      businessId: s.businessId,
    })
    expect(overview).toMatchObject({ all: 1, scope: 'business', capped: false })
    const sub = await s.tech.as.query(api.reports.counts, {
      businessId: s.businessId,
    })
    expect(sub).toMatchObject({ all: 0, scope: 'own', capped: false })
  })

  test('find a subcontractor’s own past the business’s newest 200', async () => {
    const s = await setup()
    await report(s, {
      authorMembershipId: s.techMembershipId,
      status: 'finalised',
      finalisedAt: Date.now() - 90 * DAY,
      createdAt: Date.now() - 90 * DAY,
      updatedAt: Date.now() - 90 * DAY,
    })
    await report(s, {
      authorMembershipId: s.techMembershipId,
      createdAt: Date.now() - 80 * DAY,
      updatedAt: Date.now() - 80 * DAY,
      deletedAt: Date.now() - 80 * DAY,
    })
    await reports(s, 201, () => ({}))

    expect(
      await s.tech.as.query(api.reports.counts, { businessId: s.businessId }),
    ).toEqual({
      all: 1,
      draft: 0,
      finalised: 1,
      sent: 0,
      trash: 1,
      capped: false,
      scope: 'own',
    })
    // The whole business's stops at 200 and says so.
    expect(
      await s.owner.as.query(api.reports.counts, { businessId: s.businessId }),
    ).toMatchObject({ capped: true, scope: 'business' })
  })

  test('find old drafts of the person’s own past 200 older ones of others', async () => {
    const s = await setup()
    await reports(s, 201, (i) => ({
      createdAt: Date.now() - 400 * DAY + i,
      updatedAt: Date.now() - 400 * DAY + i,
    }))
    const stale = Date.now() - 100 * DAY
    const forgotten = await report(s, {
      authorMembershipId: s.techMembershipId,
      createdAt: stale,
      updatedAt: stale,
    })

    const his = await s.tech.as.query(api.reports.staleDrafts, {
      businessId: s.businessId,
      olderThanMs: 30 * DAY,
    })
    expect(his).toEqual({ count: 1, oldest: forgotten })
  })
})
