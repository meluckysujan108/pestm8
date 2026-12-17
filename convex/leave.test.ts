/// <reference types="vite/client" />
import { afterEach, describe, expect, test, vi } from 'vitest'
import { api } from './_generated/api'
import {
  createActor,
  createBusiness,
  inOverview,
  testApp,
} from '../test/harness'
import type { Id } from './_generated/dataModel'
import type { TestActor, TestApp } from '../test/harness'
import { addDaysToKey, dayKeyOf } from './lib/dates'

/**
 * Leave (six changes plan, R6a): Kevin sets his own, the owner sets anyone's,
 * and everyone sees who is away on the Schedule, the kind only by the person
 * and the owner (D11).
 */

const DAY = 24 * 60 * 60 * 1000

afterEach(() => {
  vi.useRealTimers()
})

async function join(
  t: TestApp,
  owner: TestActor,
  invitee: TestActor,
  businessId: Id<'businesses'>,
  role: 'subcontractor' | 'contractor',
) {
  const { url } = await owner.as.action(api.invitations.create, {
    businessId,
    email: invitee.email,
    role,
  })
  await invitee.as.action(api.invitations.redeem, {
    token: url.split('/join/')[1],
  })
  const membership = await t.run(async (ctx) =>
    ctx.db
      .query('memberships')
      .withIndex('by_user_business', (q) =>
        q.eq('userId', invitee.userId).eq('businessId', businessId),
      )
      .unique(),
  )
  return membership!._id
}

async function setup() {
  const t = testApp()
  const owner = await createActor(t, { email: 'terence@pestm8.test' })
  const { businessId, ownerMembershipId } = await createBusiness(t, owner)
  // Every device opens in My jobs; these tests read the owner's day and
  // workload as the whole business, so his phone is in Overview.
  await inOverview(t, owner, businessId)
  const kevin = await createActor(t, { email: 'kevin@pestm8.test' })
  const kevinId = await join(t, owner, kevin, businessId, 'subcontractor')
  const sam = await createActor(t, { email: 'sam@pestm8.test' })
  const samId = await join(t, owner, sam, businessId, 'subcontractor')
  const propertyId = await t.run(async (ctx) => {
    const now = Date.now()
    const clientId = await ctx.db.insert('clients', {
      businessId,
      kind: 'business',
      name: 'Karratha Primary School',
      createdAt: now,
      updatedAt: now,
    })
    return ctx.db.insert('properties', {
      businessId,
      clientId,
      addressLine: '14 Balmoral Rd',
      suburb: 'Bulgarra',
      state: 'WA',
      postcode: '6714',
      createdAt: now,
    })
  })
  return {
    t,
    owner,
    kevin,
    sam,
    businessId,
    ownerId: ownerMembershipId,
    kevinId,
    samId,
    propertyId,
  }
}

type Setup = Awaited<ReturnType<typeof setup>>

const today = () => dayKeyOf(Date.now(), 'Australia/Perth')
const day = (n: number) => addDaysToKey(today(), n)

function add(
  s: Setup,
  who: TestActor,
  opts: {
    first: number
    last: number
    whose?: Id<'memberships'>
    kind?: 'holiday' | 'sick' | 'other'
  },
) {
  return who.as.mutation(api.leave.add, {
    businessId: s.businessId,
    ...(opts.whose && { membershipId: opts.whose }),
    firstDay: day(opts.first),
    lastDay: day(opts.last),
    kind: opts.kind ?? 'holiday',
    note: 'Back Monday',
  })
}

function board(s: Setup, who: TestActor) {
  return who.as.query(api.leave.board, {
    businessId: s.businessId,
    today: today(),
  })
}

function bookFor(s: Setup, lead: Id<'memberships'>, daysAhead: number) {
  return s.owner.as.mutation(api.jobs.create, {
    businessId: s.businessId,
    propertyId: s.propertyId,
    assignedMembershipId: lead,
    jobType: 'General Pest Control',
    price: 25000,
    scheduledAt: Date.now() + daysAhead * DAY,
    durationMinutes: 60,
  })
}

describe('Kevin sets his own leave', () => {
  test('the owner hears of it, with its kind and the jobs it hits', async () => {
    const s = await setup()
    await bookFor(s, s.kevinId, 3)
    await bookFor(s, s.kevinId, 9)
    await bookFor(s, s.ownerId, 3)
    const leaveId = await add(s, s.kevin, { first: 2, last: 5, kind: 'sick' })

    const forOwner = await board(s, s.owner)
    expect(forOwner.news).toHaveLength(1)
    expect(forOwner.news[0]).toMatchObject({
      leaveId,
      membershipId: s.kevinId,
      kind: 'sick',
      note: 'Back Monday',
      jobs: 1,
      mine: false,
    })
    expect(forOwner.ahead.map((l) => l.leaveId)).toEqual([leaveId])
  })

  test('Kevin set it, so it is no news to him', async () => {
    const s = await setup()
    const leaveId = await add(s, s.kevin, { first: 2, last: 5 })
    const forKevin = await board(s, s.kevin)
    expect(forKevin.news).toEqual([])
    expect(forKevin.ahead[0]).toMatchObject({ leaveId, mine: true })
  })

  test('Sam reads "on leave", never why, and not Kevin’s jobs', async () => {
    const s = await setup()
    await add(s, s.kevin, { first: 2, last: 5, kind: 'sick' })
    const [forSam] = (await board(s, s.sam)).news
    expect(forSam.kind).toBeUndefined()
    expect(forSam.note).toBeUndefined()
    expect(forSam.jobs).toBeNull()
  })

  test('put away, it is gone from the news on every device', async () => {
    const s = await setup()
    const leaveId = await add(s, s.kevin, { first: 2, last: 5 })
    await s.owner.as.mutation(api.leave.dismiss, {
      businessId: s.businessId,
      leaveId,
    })
    const after = await board(s, s.owner)
    expect(after.news).toEqual([])
    // Still on the strip: it starts within the fortnight.
    expect(after.ahead.map((l) => l.leaveId)).toEqual([leaveId])
  })

  test('leave a month off is news, not yet on the strip', async () => {
    const s = await setup()
    await add(s, s.kevin, { first: 30, last: 34 })
    const forOwner = await board(s, s.owner)
    expect(forOwner.news).toHaveLength(1)
    expect(forOwner.ahead).toEqual([])
  })
})

describe('the owner sets someone’s leave (D8)', () => {
  test('Kevin rings in sick and the owner enters it; Kevin is told', async () => {
    const s = await setup()
    const leaveId = await add(s, s.owner, {
      first: 0,
      last: 1,
      whose: s.kevinId,
      kind: 'sick',
    })
    const forKevin = await board(s, s.kevin)
    expect(forKevin.news[0]).toMatchObject({ leaveId, kind: 'sick' })
    expect((await board(s, s.owner)).news).toEqual([])
  })

  test('nobody else may set Kevin’s', async () => {
    const s = await setup()
    await expect(
      add(s, s.sam, { first: 1, last: 2, whose: s.kevinId }),
    ).rejects.toThrow(/NO_ACCESS/)
  })
})

describe('what a leave may be', () => {
  test('whole days, first before last, a year at most', async () => {
    const s = await setup()
    await expect(add(s, s.kevin, { first: 5, last: 2 })).rejects.toThrow(
      /LEAVE_DAYS/,
    )
    await expect(add(s, s.kevin, { first: 1, last: 400 })).rejects.toThrow(
      /LEAVE_TOO_LONG/,
    )
    await expect(
      s.kevin.as.mutation(api.leave.add, {
        businessId: s.businessId,
        firstDay: '2026-02-30',
        lastDay: '2026-03-02',
        kind: 'other',
      }),
    ).rejects.toThrow(/LEAVE_DAYS/)
  })

  test('never twice on the same day', async () => {
    const s = await setup()
    await add(s, s.kevin, { first: 2, last: 5 })
    await expect(add(s, s.kevin, { first: 5, last: 8 })).rejects.toThrow(
      /LEAVE_OVERLAPS/,
    )
    await add(s, s.kevin, { first: 6, last: 8 })
  })
})

describe('back early, or not going after all', () => {
  test('ending early makes yesterday the last day', async () => {
    const s = await setup()
    const leaveId = await add(s, s.kevin, { first: -3, last: 4 })
    await s.kevin.as.mutation(api.leave.endEarly, {
      businessId: s.businessId,
      leaveId,
      today: today(),
    })
    const row = await s.t.run((ctx) => ctx.db.get(leaveId))
    expect(row?.lastDay).toBe(day(-1))
    expect((await board(s, s.owner)).ahead).toEqual([])
  })

  test('ending one not yet begun cancels it', async () => {
    const s = await setup()
    const leaveId = await add(s, s.kevin, { first: 3, last: 4 })
    await s.kevin.as.mutation(api.leave.endEarly, {
      businessId: s.businessId,
      leaveId,
      today: today(),
    })
    const row = await s.t.run((ctx) => ctx.db.get(leaveId))
    expect(row?.cancelledAt).toBeDefined()
  })

  test('cancelled, it is gone from the board and the list', async () => {
    const s = await setup()
    const leaveId = await add(s, s.kevin, { first: 2, last: 4 })
    await s.kevin.as.mutation(api.leave.cancel, {
      businessId: s.businessId,
      leaveId,
    })
    expect(await board(s, s.owner)).toEqual({ news: [], ahead: [] })
    expect(
      await s.kevin.as.query(api.leave.list, {
        businessId: s.businessId,
        today: today(),
      }),
    ).toEqual([])
  })

  test('Sam may not end Kevin’s', async () => {
    const s = await setup()
    const leaveId = await add(s, s.kevin, { first: 2, last: 4 })
    await expect(
      s.sam.as.mutation(api.leave.cancel, {
        businessId: s.businessId,
        leaveId,
      }),
    ).rejects.toThrow(/NO_ACCESS/)
  })
})

describe('Settings → Leave', () => {
  test('Kevin lists his own; the owner lists everyone’s', async () => {
    const s = await setup()
    await add(s, s.kevin, { first: 2, last: 4 })
    await add(s, s.sam, { first: 0, last: 1 })
    const kevins = await s.kevin.as.query(api.leave.list, {
      businessId: s.businessId,
      today: today(),
    })
    expect(kevins.map((l) => l.membershipId)).toEqual([s.kevinId])
    expect(kevins[0].state).toBe('ahead')
    const all = await s.owner.as.query(api.leave.list, {
      businessId: s.businessId,
      today: today(),
    })
    expect(all.map((l) => l.membershipId)).toEqual([s.samId, s.kevinId])
    expect(all[0].state).toBe('now')
  })
})

describe('the days for job lines and the staff picker (R6b)', () => {
  test('everyone reads who is away on which days, never why', async () => {
    const s = await setup()
    const leaveId = await add(s, s.kevin, { first: 2, last: 5, kind: 'sick' })
    await add(s, s.sam, { first: -3, last: -1 })
    const forSam = await s.sam.as.query(api.leave.days, {
      businessId: s.businessId,
      today: today(),
    })
    // Sam's own, ended yesterday, is gone; Kevin's is there, bare.
    expect(forSam).toEqual([
      {
        leaveId,
        membershipId: s.kevinId,
        name: expect.any(String),
        firstDay: day(2),
        lastDay: day(5),
        mine: false,
      },
    ])
  })

  test('a cancelled leave is no longer a day away', async () => {
    const s = await setup()
    const leaveId = await add(s, s.kevin, { first: 2, last: 5 })
    await s.kevin.as.mutation(api.leave.cancel, {
      businessId: s.businessId,
      leaveId,
    })
    expect(
      await s.owner.as.query(api.leave.days, {
        businessId: s.businessId,
        today: today(),
      }),
    ).toEqual([])
  })
})

describe('everyone else is emailed (R6b, D10)', () => {
  type LeaveEmail = {
    to: string
    mine: boolean
    kind?: string
    jobs?: number
    setByName?: string
  }

  /** Who a leave was emailed to, and with what, from the queued sends. */
  async function emailed(s: Setup): Promise<Array<LeaveEmail>> {
    return s.t.run(async (ctx) => {
      const rows = await ctx.db.query('accountEmails').collect()
      const sends = await ctx.db.system.query('_scheduled_functions').collect()
      return rows
        .filter((row) => row.kind === 'leaveSet')
        .map((row) => {
          const send = sends.find(
            (job) => (job.args[0] as { emailId?: string }).emailId === row._id,
          )
          const facts = (send?.args[0] as { leave: Omit<LeaveEmail, 'to'> })
            .leave
          return {
            to: row.email,
            mine: facts.mine,
            ...(facts.kind !== undefined && { kind: facts.kind }),
            ...(facts.jobs !== undefined && { jobs: facts.jobs }),
            ...(facts.setByName !== undefined && {
              setByName: facts.setByName,
            }),
          }
        })
        .sort((a, b) => a.to.localeCompare(b.to))
    })
  }

  test('Kevin sets his: the owner gets the kind and his jobs, Sam neither', async () => {
    vi.stubEnv('RESEND_API_KEY', 're_test')
    vi.stubEnv('RESEND_ACCOUNT_FROM_EMAIL', 'noreply@pestm8.com.au')
    try {
      vi.useFakeTimers()
      const s = await setup()
      await bookFor(s, s.kevinId, 3)
      await add(s, s.kevin, { first: 2, last: 5, kind: 'sick' })
      expect(await emailed(s)).toEqual([
        { to: 'sam@pestm8.test', mine: false },
        { to: 'terence@pestm8.test', mine: false, kind: 'Sick', jobs: 1 },
      ])
    } finally {
      vi.unstubAllEnvs()
    }
  })

  test('the owner sets Kevin’s: Kevin is told who did, and the owner isn’t emailed', async () => {
    vi.stubEnv('RESEND_API_KEY', 're_test')
    vi.stubEnv('RESEND_ACCOUNT_FROM_EMAIL', 'noreply@pestm8.com.au')
    try {
      vi.useFakeTimers()
      const s = await setup()
      await add(s, s.owner, { first: 0, last: 1, whose: s.kevinId })
      const sent = await emailed(s)
      expect(sent.map((email) => email.to)).toEqual([
        'kevin@pestm8.test',
        'sam@pestm8.test',
      ])
      expect(sent[0]).toMatchObject({
        mine: true,
        kind: 'Holiday',
        jobs: 0,
        setByName: expect.any(String),
      })
    } finally {
      vi.unstubAllEnvs()
    }
  })

  test('nothing is queued where account email isn’t set up', async () => {
    const s = await setup()
    await add(s, s.kevin, { first: 2, last: 5 })
    expect(await emailed(s)).toEqual([])
  })
})
