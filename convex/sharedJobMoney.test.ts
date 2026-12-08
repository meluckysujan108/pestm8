/// <reference types="vite/client" />
import { describe, expect, test } from 'vitest'
import { api } from './_generated/api'
import {
  createActor,
  createBusiness,
  daysAroundNow,
  handGrants,
  testApp,
} from '../test/harness'
import type { Id } from './_generated/dataModel'
import type { TestActor } from '../test/harness'

/**
 * A job one person leads with someone else also going is a job for both of
 * them and money for its lead only (`moneyInScope` in lib/jobScope.ts).
 *
 * So each person's own figures (My jobs, or one person chosen in Overview)
 * add up to the business's rather than more, and agree with Payments, which
 * splits money by person the same way. Job counts stay per person: the job
 * is on both people's day, and both worked it.
 *
 * The business this came from (5 Dec 2026): an owner leading jobs his one
 * subcontractor also goes on, the subcontractor seeing everyone's schedule.
 */

const DAY = 24 * 60 * 60 * 1000
const PRICE = 25000

async function shop() {
  const t = testApp()
  const terence = await createActor(t, {
    email: 'terence@money.test',
    name: 'Terence',
  })
  const { businessId, ownerMembershipId: terenceId } = await createBusiness(
    t,
    terence,
    'Money Pest',
  )
  const kevin = await createActor(t, {
    email: 'kevin@money.test',
    name: 'Kevin',
  })
  const now = Date.now()
  const { kevinId, propertyId } = await t.run(async (ctx) => {
    const member = await ctx.db.insert('memberships', {
      userId: kevin.userId,
      businessId,
      role: 'subcontractor',
      grants: handGrants('subcontractor', true),
      colour: '#DB2777',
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
    const property = await ctx.db.insert('properties', {
      businessId,
      clientId,
      addressLine: '12 Wattle Street',
      suburb: 'Bayswater',
      state: 'WA',
      postcode: '6053',
      createdAt: now,
    })
    return { kevinId: member, propertyId: property }
  })

  /** Booked by the owner, as on prod; then moved on to `status`. */
  const book = async (
    lead: Id<'memberships'>,
    opts: {
      alsoGoing?: Array<Id<'memberships'>>
      status?: 'completed' | 'invoiced'
      at?: number
    } = {},
  ) => {
    const at = opts.at ?? now
    const jobId = await terence.as.mutation(api.jobs.create, {
      businessId,
      propertyId,
      assignedMembershipId: lead,
      jobType: 'General Pest Control',
      price: PRICE,
      scheduledAt: at,
      durationMinutes: 60,
      ...(opts.alsoGoing && { alsoGoing: opts.alsoGoing }),
    })
    if (opts.status) {
      const status = opts.status
      await t.run((ctx) =>
        ctx.db.patch(jobId, {
          status,
          completedAt: at,
          ...(status === 'invoiced' && { invoicedAt: at }),
        }),
      )
    }
    return jobId
  }

  const view = (who: TestActor, kind: 'everyone' | 'mine') =>
    who.as.mutation(api.views.set, { businessId, view: { kind } })

  return {
    t,
    terence,
    kevin,
    businessId,
    terenceId,
    kevinId,
    now,
    book,
    view,
  }
}

type Shop = Awaited<ReturnType<typeof shop>>

const dashboard = (s: Shop, who: TestActor) =>
  who.as.query(api.dashboard.summary, { businessId: s.businessId })

const payments = (s: Shop, who: TestActor) =>
  who.as.query(api.payments.summary, { businessId: s.businessId })

const analytics = (s: Shop, who: TestActor, staff?: Id<'memberships'>) =>
  who.as.query(api.analytics.report, {
    businessId: s.businessId,
    ...daysAroundNow(),
    ...(staff && { staff }),
  })

const breakdowns = (s: Shop, who: TestActor, staff?: Id<'memberships'>) => {
  const { from, to } = daysAroundNow()
  return who.as.query(api.analytics.breakdowns, {
    businessId: s.businessId,
    from,
    to,
    ...(staff && { staff }),
  })
}

/** Three finished jobs: one each, and one Terence leads with Kevin too. */
async function finishedWork(s: Shop) {
  const terenceSolo = await s.book(s.terenceId, { status: 'completed' })
  const kevinSolo = await s.book(s.kevinId, { status: 'completed' })
  const shared = await s.book(s.terenceId, {
    status: 'completed',
    alsoGoing: [s.kevinId],
  })
  return { terenceSolo, kevinSolo, shared }
}

describe('My jobs: a shared job’s money is its lead’s', () => {
  test('To bill on the dashboard and Payments: Kevin’s own, Terence’s two, the business’s three', async () => {
    const s = await shop()
    await finishedWork(s)

    const kevin = await dashboard(s, s.kevin)
    const terence = await dashboard(s, s.terence)
    expect([kevin?.toBill, kevin?.toBillValue]).toEqual([1, PRICE])
    expect([terence?.toBill, terence?.toBillValue]).toEqual([2, 2 * PRICE])

    // The two people's own figures add up to the business's.
    await s.view(s.terence, 'everyone')
    const business = await dashboard(s, s.terence)
    expect([business?.toBill, business?.toBillValue]).toEqual([3, 3 * PRICE])

    const kevinsPayments = await payments(s, s.kevin)
    expect([kevinsPayments?.toBill, kevinsPayments?.toBillValue]).toEqual([
      1,
      PRICE,
    ])
    // Nobody else's money on Kevin's own page.
    expect(kevinsPayments?.byPerson.map((p) => p.membershipId)).toEqual([
      s.kevinId,
    ])
  })

  test('the To bill list is the jobs the figure counts', async () => {
    const s = await shop()
    const { kevinSolo, terenceSolo, shared } = await finishedWork(s)

    const listOf = async (who: TestActor) =>
      (
        await who.as.query(api.payments.outstanding, {
          businessId: s.businessId,
          list: 'toBill',
        })
      )?.rows.map((r) => r._id)
    expect(await listOf(s.kevin)).toEqual([kevinSolo])
    expect((await listOf(s.terence))?.sort()).toEqual(
      [terenceSolo, shared].sort(),
    )
  })

  test('Analytics: the shared job is one of Kevin’s jobs done, and none of his revenue', async () => {
    const s = await shop()
    await finishedWork(s)

    const kevin = await analytics(s, s.kevin)
    expect(kevin?.totals.completed).toBe(2)
    expect(kevin?.totals.revenue).toBe(PRICE)
    // The average of the jobs whose money is his, not of every job he did.
    expect(kevin?.totals.averageJob).toBe(PRICE)
    expect(kevin?.series.reduce((n, p) => n + (p.revenue ?? 0), 0)).toBe(PRICE)
    expect([kevin?.uninvoiced.count, kevin?.uninvoiced.value]).toEqual([
      1,
      PRICE,
    ])

    const terence = await analytics(s, s.terence)
    expect(terence?.totals.completed).toBe(2)
    expect(terence?.totals.revenue).toBe(2 * PRICE)

    const kevinsCards = await breakdowns(s, s.kevin)
    expect(kevinsCards?.completed).toBe(2)
    expect(kevinsCards?.revenue).toBe(PRICE)
  })

  test('Booked ahead: every job he is booked on, and the money of his own', async () => {
    const s = await shop()
    await s.book(s.kevinId, { at: s.now + 2 * DAY })
    await s.book(s.terenceId, { at: s.now + 2 * DAY, alsoGoing: [s.kevinId] })

    const kevin = await analytics(s, s.kevin)
    expect(kevin?.bookedAhead.count).toBe(2)
    expect(kevin?.bookedAhead.value).toBe(PRICE)
    // The dashboard's upcoming jobs are jobs: both.
    expect((await dashboard(s, s.kevin))?.upcomingCount).toBe(2)
  })

  test('money in on a shared job is the lead’s Paid, not the one who went too', async () => {
    const s = await shop()
    const shared = await s.book(s.terenceId, {
      status: 'invoiced',
      alsoGoing: [s.kevinId],
    })
    await s.t.run((ctx) =>
      ctx.db.insert('payments', {
        businessId: s.businessId,
        jobId: shared,
        method: 'cash',
        amount: 10000,
        receivedAt: s.now,
        recordedBy: s.terenceId,
        recordedAt: s.now,
      }),
    )

    const paidIn = (who: TestActor) =>
      who.as.query(api.payments.paidIn, { businessId: s.businessId })
    const card = (who: TestActor) =>
      who.as.query(api.analytics.payments, {
        businessId: s.businessId,
        ...(({ from, to }) => ({ from, to }))(daysAroundNow()),
      })

    expect((await payments(s, s.kevin))?.paidThisMonth).toBe(0)
    expect((await payments(s, s.kevin))?.owing).toBe(0)
    expect((await paidIn(s.kevin))?.rows).toEqual([])
    expect((await card(s.kevin))?.value).toBe(0)

    expect((await payments(s, s.terence))?.paidThisMonth).toBe(10000)
    expect((await payments(s, s.terence))?.owingValue).toBe(PRICE - 10000)
    expect((await paidIn(s.terence))?.rows).toHaveLength(1)
    expect((await card(s.terence))?.value).toBe(10000)
  })

  test('money in on a shared job marked as Kevin’s is his Paid, as Payments by person says', async () => {
    const s = await shop()
    const shared = await s.book(s.terenceId, {
      status: 'invoiced',
      alsoGoing: [s.kevinId],
    })
    await s.t.run((ctx) =>
      ctx.db.insert('payments', {
        businessId: s.businessId,
        jobId: shared,
        method: 'cash',
        amount: 10000,
        receivedAt: s.now,
        recordedBy: s.terenceId,
        recordedAt: s.now,
        handOver: {
          from: s.terenceId,
          to: s.kevinId,
          markedBy: s.terenceId,
          markedAt: s.now,
        },
      }),
    )

    const paidIn = (who: TestActor) =>
      who.as.query(api.payments.paidIn, { businessId: s.businessId })
    const card = (who: TestActor) =>
      who.as.query(api.analytics.payments, {
        businessId: s.businessId,
        ...(({ from, to }) => ({ from, to }))(daysAroundNow()),
      })

    // Kevin's own: the money is his, the bill still Terence's.
    expect((await payments(s, s.kevin))?.paidThisMonth).toBe(10000)
    expect((await dashboard(s, s.kevin))?.paidThisMonth).toBe(10000)
    expect((await paidIn(s.kevin))?.rows.map((r) => r.jobId)).toEqual([shared])
    expect((await card(s.kevin))?.value).toBe(10000)
    expect((await payments(s, s.kevin))?.owing).toBe(0)

    // Terence's own: the balance left on his bill, none of the money in.
    const terence = await payments(s, s.terence)
    expect(terence?.paidThisMonth).toBe(0)
    expect(terence?.owingValue).toBe(PRICE - 10000)
    expect((await paidIn(s.terence))?.rows).toEqual([])
    expect((await card(s.terence))?.value).toBe(0)

    // And both agree with the business's split by person.
    await s.view(s.terence, 'everyone')
    const byPerson = (await payments(s, s.terence))?.byPerson ?? []
    expect(
      byPerson.find((p) => p.membershipId === s.kevinId)?.paidThisMonth,
    ).toBe(10000)
    expect(
      byPerson.find((p) => p.membershipId === s.terenceId)?.paidThisMonth ?? 0,
    ).toBe(0)
    // Overview with Kevin chosen counts it too.
    const forKevin = await s.terence.as.query(api.analytics.payments, {
      businessId: s.businessId,
      ...(({ from, to }) => ({ from, to }))(daysAroundNow()),
      staff: s.kevinId,
    })
    expect(forKevin?.value).toBe(10000)
  })
})

describe('Overview, one person chosen', () => {
  test('Analytics’ To bill for Kevin agrees with Payments by person', async () => {
    const s = await shop()
    await finishedWork(s)
    await s.view(s.terence, 'everyone')

    const forKevin = await analytics(s, s.terence, s.kevinId)
    // Both jobs he was on are his jobs done; the money is his own one's.
    expect(forKevin?.totals.completed).toBe(2)
    expect(forKevin?.totals.revenue).toBe(PRICE)
    expect([forKevin?.uninvoiced.count, forKevin?.uninvoiced.value]).toEqual([
      1,
      PRICE,
    ])

    const byPerson = (await payments(s, s.terence))?.byPerson ?? []
    const row = (id: Id<'memberships'>) =>
      byPerson.find((p) => p.membershipId === id)
    expect([row(s.kevinId)?.toBill, row(s.kevinId)?.toBillValue]).toEqual([
      1,
      PRICE,
    ])
    expect([row(s.terenceId)?.toBill, row(s.terenceId)?.toBillValue]).toEqual([
      2,
      2 * PRICE,
    ])

    const kevinsCards = await breakdowns(s, s.terence, s.kevinId)
    expect(kevinsCards?.completed).toBe(2)
    expect(kevinsCards?.revenue).toBe(PRICE)
  })

  test('the whole business counts every job’s money once', async () => {
    const s = await shop()
    await finishedWork(s)
    await s.view(s.terence, 'everyone')

    const all = await analytics(s, s.terence)
    expect(all?.totals.completed).toBe(3)
    expect(all?.totals.revenue).toBe(3 * PRICE)
    expect(all?.totals.averageJob).toBe(PRICE)
    expect([all?.uninvoiced.count, all?.uninvoiced.value]).toEqual([
      3,
      3 * PRICE,
    ])
    // The Technician filter still counts the shared job for each person on
    // it: it is a job of each of theirs.
    const counts = Object.fromEntries(
      (all?.people ?? []).map((p) => [p.membershipId, p.count]),
    )
    expect(counts).toEqual({ [s.terenceId]: 2, [s.kevinId]: 2 })
  })
})
