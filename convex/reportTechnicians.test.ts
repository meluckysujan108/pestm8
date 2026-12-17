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

/**
 * Several technicians on one report (six changes plan, R5): the people beside
 * the technician a form names (`technician__also`), listed by `reportPeople`
 * so each person's Reports finds a report someone else wrote that names them.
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

function book(
  s: Setup,
  opts: { lead?: Id<'memberships'>; alsoGoing?: Array<Id<'memberships'>> } = {},
) {
  return s.owner.as.mutation(api.jobs.create, {
    businessId: s.businessId,
    propertyId: s.propertyId,
    assignedMembershipId: opts.lead ?? s.ownerId,
    jobType: 'General Pest Control',
    price: 25000,
    scheduledAt: Date.now() - DAY,
    durationMinutes: 60,
    ...(opts.alsoGoing && { alsoGoing: opts.alsoGoing }),
  })
}

function write(s: Setup, who: TestActor, jobId?: Id<'jobs'>) {
  return who.as.mutation(api.reports.create, {
    businessId: s.businessId,
    propertyId: s.propertyId,
    ...(jobId && { jobId }),
    template: 'serviceReport',
    legalBasis: 'APVMA',
    data: {},
  })
}

async function answers(s: Setup, reportId: Id<'reports'>) {
  const report = await s.t.run((ctx) => ctx.db.get(reportId))
  return (report?.data ?? {}) as Record<string, unknown>
}

async function versionOf(s: Setup, reportId: Id<'reports'>) {
  return (await s.t.run((ctx) => ctx.db.get(reportId)))!.templateVersion
}

async function people(s: Setup, reportId: Id<'reports'>) {
  const rows = await s.t.run((ctx) =>
    ctx.db
      .query('reportPeople')
      .withIndex('by_report', (q) => q.eq('reportId', reportId))
      .collect(),
  )
  return rows.map((row) => row.membershipId).sort()
}

async function namedFor(s: Setup, who: TestActor, staffId?: string) {
  const rows = await who.as.query(api.reports.listNamed, {
    businessId: s.businessId,
    filter: 'all',
    ...(staffId && { staffId }),
  })
  return rows.map((r) => r._id)
}

async function save(
  s: Setup,
  who: TestActor,
  reportId: Id<'reports'>,
  patch: Record<string, unknown>,
) {
  const base = await answers(s, reportId)
  await who.as.mutation(api.reports.saveDraft, {
    businessId: s.businessId,
    reportId,
    data: { ...base, ...patch },
    base,
    templateVersion: await versionOf(s, reportId),
  })
}

describe('a report on a job two people did', () => {
  test('names everyone on the job, the lead as technician', async () => {
    const s = await setup()
    const jobId = await book(s, { alsoGoing: [s.kevinId] })
    const reportId = await write(s, s.owner, jobId)
    const data = await answers(s, reportId)
    expect(data.technician).toBe(s.ownerId)
    expect(data.technician__also).toEqual([s.kevinId])
    expect(await people(s, reportId)).toEqual([s.kevinId])
  })

  test('Kevin writing it is its technician, beside the lead', async () => {
    const s = await setup()
    const jobId = await book(s, { alsoGoing: [s.kevinId] })
    const reportId = await write(s, s.kevin, jobId)
    const data = await answers(s, reportId)
    expect(data.technician).toBe(s.kevinId)
    expect(data.technician__also).toEqual([s.ownerId])
    // The author's own list has it already: only the owner is a row.
    expect(await people(s, reportId)).toEqual([s.ownerId])
  })

  test('a job for one names nobody else', async () => {
    const s = await setup()
    const reportId = await write(s, s.owner, await book(s))
    expect((await answers(s, reportId)).technician__also).toBeUndefined()
    expect(await people(s, reportId)).toEqual([])
  })
})

describe('whose Reports list it is in', () => {
  test('Kevin’s, beside his own, and not Sam’s', async () => {
    const s = await setup()
    const jobId = await book(s, { alsoGoing: [s.kevinId] })
    const reportId = await write(s, s.owner, jobId)
    expect(await namedFor(s, s.kevin)).toEqual([reportId])
    expect(await namedFor(s, s.sam)).toEqual([])
  })

  test('the owner’s Technician filter for Kevin finds it; his whole list adds nothing', async () => {
    const s = await setup()
    const jobId = await book(s, { alsoGoing: [s.kevinId] })
    const reportId = await write(s, s.owner, jobId)
    expect(await namedFor(s, s.owner, s.kevinId)).toEqual([reportId])
    expect(await namedFor(s, s.owner)).toEqual([])
  })

  test('a deleted report leaves it', async () => {
    const s = await setup()
    const jobId = await book(s, { alsoGoing: [s.kevinId] })
    const reportId = await write(s, s.owner, jobId)
    await s.t.run((ctx) => ctx.db.patch(reportId, { deletedAt: Date.now() }))
    expect(await namedFor(s, s.kevin)).toEqual([])
  })
})

describe('changing who is on it', () => {
  test('the owner adds Sam, who may then open it, and takes him off again', async () => {
    const s = await setup()
    const reportId = await write(s, s.owner, await book(s))
    expect(
      await s.sam.as.query(api.reports.get, {
        businessId: s.businessId,
        reportId,
      }),
    ).toBeNull()

    await save(s, s.owner, reportId, { technician__also: [s.samId] })
    expect(await people(s, reportId)).toEqual([s.samId])
    const forSam = await s.sam.as.query(api.reports.get, {
      businessId: s.businessId,
      reportId,
    })
    expect(forSam?._id).toBe(reportId)
    expect(await namedFor(s, s.sam)).toEqual([reportId])

    await save(s, s.owner, reportId, { technician__also: [] })
    expect(await people(s, reportId)).toEqual([])
    expect(
      await s.sam.as.query(api.reports.get, {
        businessId: s.businessId,
        reportId,
      }),
    ).toBeNull()
  })

  test('Kevin may name the people on the job, not anyone else', async () => {
    const s = await setup()
    const jobId = await book(s, { alsoGoing: [s.kevinId] })
    const reportId = await write(s, s.kevin, jobId)
    await save(s, s.kevin, reportId, {
      technician__also: [s.ownerId, s.samId],
    })
    expect((await answers(s, reportId)).technician__also).toEqual([s.ownerId])
    expect(await people(s, reportId)).toEqual([s.ownerId])
  })

  test('a save without a base is held to the same rule', async () => {
    const s = await setup()
    const jobId = await book(s, { alsoGoing: [s.kevinId] })
    const reportId = await write(s, s.kevin, jobId)
    const data = await answers(s, reportId)
    await s.kevin.as.mutation(api.reports.saveDraft, {
      businessId: s.businessId,
      reportId,
      data: { ...data, technician__also: [s.samId] },
      templateVersion: await versionOf(s, reportId),
    })
    expect((await answers(s, reportId)).technician__also).toEqual([])
    expect(await people(s, reportId)).toEqual([])
  })

  test('naming the person beside them as technician lists them once', async () => {
    const s = await setup()
    const jobId = await book(s, { alsoGoing: [s.kevinId] })
    const reportId = await write(s, s.owner, jobId)
    await save(s, s.owner, reportId, { technician: s.kevinId })
    // Kevin is named, and no longer beside himself on the document.
    expect(await people(s, reportId)).toEqual([s.kevinId])
  })
})

describe('the draft as it prints', () => {
  test('freezes every named person’s name with the report', async () => {
    const s = await setup()
    const jobId = await book(s, { alsoGoing: [s.kevinId] })
    const reportId = await write(s, s.owner, jobId)
    const report = await s.owner.as.query(api.reports.get, {
      businessId: s.businessId,
      reportId,
    })
    const roster = report!.context.roster ?? {}
    expect(Object.keys(roster)).toEqual(
      expect.arrayContaining([s.ownerId, s.kevinId]),
    )
    // Kevin may only be added by the owner, who may add anyone.
    expect(report!.roster.every((m) => m.addable)).toBe(true)
    const forKevin = await s.kevin.as.query(api.reports.get, {
      businessId: s.businessId,
      reportId,
    })
    const addable = Object.fromEntries(
      forKevin!.roster.map((m) => [m.id, m.addable]),
    )
    expect(addable[s.ownerId]).toBe(true)
    expect(addable[s.kevinId]).toBe(true)
    expect(addable[s.samId]).toBe(false)
  })
})
