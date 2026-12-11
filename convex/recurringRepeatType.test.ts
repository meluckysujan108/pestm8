/// <reference types="vite/client" />
import { describe, expect, test } from 'vitest'
import { api } from './_generated/api'
import {
  createActor,
  createBusiness,
  inOverview,
  testApp,
} from '../test/harness'
import { missedOccurrence } from './lib/recurrence'
import type { Id } from './_generated/dataModel'
import type { TestActor } from '../test/harness'

/**
 * A Recurring Job whose repeats are for something other than the visit it
 * started from: a termite barrier, then a "12-Month Warranty Inspection"
 * every year (Terence, Dec 2026). Booked that way from New Job or from Make
 * recurring, said on each visit ("Follows Termite Barrier"), and changed
 * later on the visits nobody has acted on yet.
 */

const DAY = 24 * 60 * 60 * 1000
const BARRIER = 'Termite Barrier'
const WARRANTY = 'Termite Barrier 12-Month Warranty Inspection'

async function setup() {
  const t = testApp()
  const owner = await createActor(t, { email: 'terence@coastal.test' })
  const { businessId, ownerMembershipId } = await createBusiness(t, owner)
  await inOverview(t, owner, businessId)
  const propertyId = await t.run(async (ctx) => {
    const now = Date.now()
    const clientId = await ctx.db.insert('clients', {
      businessId,
      kind: 'person',
      name: 'J. Morgan',
      createdAt: now,
      updatedAt: now,
    })
    return ctx.db.insert('properties', {
      businessId,
      clientId,
      addressLine: '14 Banksia Street',
      suburb: 'Duncraig',
      state: 'WA',
      postcode: '6023',
      createdAt: now,
    })
  })
  const timezone = await t.run(
    async (ctx) => (await ctx.db.get(businessId))!.timezone,
  )
  return { t, owner, businessId, ownerMembershipId, propertyId, timezone }
}

type Setup = Awaited<ReturnType<typeof setup>>

/** A one-off job, as New Job leaves it, on `scheduledAt`. */
function aJob(s: Setup, scheduledAt: number, status: 'pending' | 'completed') {
  return s.t.run((ctx) =>
    ctx.db.insert('jobs', {
      businessId: s.businessId,
      propertyId: s.propertyId,
      assignedMembershipId: s.ownerMembershipId,
      jobType: BARRIER,
      price: 240000,
      scheduledAt,
      durationMinutes: 120,
      status,
      createdAt: Date.now(),
      jobNumber: 1042,
    }),
  )
}

function visitsOf(s: Setup, recurrenceId: Id<'recurrences'>) {
  return s.t.run(async (ctx) =>
    (
      await ctx.db
        .query('jobs')
        .withIndex('by_recurrence', (q) => q.eq('recurrenceId', recurrenceId))
        .collect()
    ).sort((a, b) => a.scheduledAt - b.scheduledAt),
  )
}

async function join(s: Setup, invitee: TestActor) {
  const { url } = await s.owner.as.action(api.invitations.create, {
    businessId: s.businessId,
    email: invitee.email,
    role: 'subcontractor',
  })
  await invitee.as.action(api.invitations.redeem, {
    token: url.split('/join/')[1],
  })
}

function newSeries(
  s: Setup,
  repeat: { repeatJobType?: string; repeatPrice?: number },
  anchorDate = Date.now() + DAY,
) {
  return s.owner.as.mutation(api.recurrences.create, {
    businessId: s.businessId,
    propertyId: s.propertyId,
    assignedMembershipId: s.ownerMembershipId,
    intervalCount: 1,
    intervalUnit: 'month',
    jobType: BARRIER,
    price: 240000,
    anchorDate,
    durationMinutes: 120,
    ...repeat,
  })
}

describe('New Job: the first visit, then repeats for something else', () => {
  test('the first visit is the barrier, every repeat the warranty at its own price', async () => {
    const s = await setup()
    const recurrenceId = await newSeries(s, {
      repeatJobType: WARRANTY,
      repeatPrice: 0,
    })

    const [first, ...rest] = await visitsOf(s, recurrenceId)
    expect(first).toMatchObject({
      jobType: BARRIER,
      price: 240000,
      status: 'pending',
    })
    expect(rest.length).toBeGreaterThan(0)
    for (const visit of rest) {
      expect(visit).toMatchObject({
        jobType: WARRANTY,
        price: 0,
        status: 'recurring',
      })
    }
    const series = await s.t.run((ctx) => ctx.db.get(recurrenceId))
    expect(series).toMatchObject({ jobType: WARRANTY, price: 0 })
  })

  test('without a price for them, the repeats cost what the first visit does', async () => {
    const s = await setup()
    const recurrenceId = await newSeries(s, { repeatJobType: WARRANTY })
    const visits = await visitsOf(s, recurrenceId)
    expect(visits.every((v) => v.price === 240000)).toBe(true)
    expect(visits.at(-1)?.jobType).toBe(WARRANTY)
  })

  test('asked for nothing else, every visit is what was booked — as before', async () => {
    const s = await setup()
    // Blank is nothing: a cleared field, not a service called "".
    const recurrenceId = await newSeries(s, {
      repeatJobType: '  ',
      repeatPrice: 0,
    })
    const visits = await visitsOf(s, recurrenceId)
    expect(visits.every((v) => v.jobType === BARRIER)).toBe(true)
    expect(visits.every((v) => v.price === 240000)).toBe(true)
  })

  test('a negative price is refused, and nothing is written', async () => {
    const s = await setup()
    await expect(
      newSeries(s, { repeatJobType: WARRANTY, repeatPrice: -1 }),
    ).rejects.toThrow('INVALID_PRICE')
    const series = await s.t.run((ctx) => ctx.db.query('recurrences').collect())
    expect(series).toHaveLength(0)
  })
})

describe('Make recurring: a barrier done, then its warranty inspections', () => {
  test('the job stays the barrier; the series and its visits are the warranty', async () => {
    const s = await setup()
    const jobId = await aJob(s, Date.now() + DAY, 'pending')
    const recurrenceId = await s.owner.as.mutation(
      api.recurrences.convertJobToRecurring,
      {
        businessId: s.businessId,
        jobId,
        intervalCount: 1,
        intervalUnit: 'month',
        jobType: WARRANTY,
        price: 15000,
      },
    )

    const [first, ...rest] = await visitsOf(s, recurrenceId)
    expect(first).toMatchObject({ _id: jobId, jobType: BARRIER, price: 240000 })
    expect(rest.length).toBeGreaterThan(0)
    expect(rest.every((v) => v.jobType === WARRANTY && v.price === 15000)).toBe(
      true,
    )
  })

  test('asked for nothing else, the repeats are the job’s own service, as before', async () => {
    const s = await setup()
    const jobId = await aJob(s, Date.now() + DAY, 'pending')
    const recurrenceId = await s.owner.as.mutation(
      api.recurrences.convertJobToRecurring,
      {
        businessId: s.businessId,
        jobId,
        intervalCount: 1,
        intervalUnit: 'month',
      },
    )
    const visits = await visitsOf(s, recurrenceId)
    expect(visits.every((v) => v.jobType === BARRIER)).toBe(true)
  })

  test('done 13 months ago: the missed warranty is added to book when asked', async () => {
    const s = await setup()
    const doneAt = Date.now() - 400 * DAY
    const jobId = await aJob(s, doneAt, 'completed')
    const missed = missedOccurrence(
      { anchorDate: doneAt, count: 12, unit: 'month' },
      s.timezone,
      Date.now(),
    )
    // About five weeks ago: inside the window the schedule looks back over.
    expect(missed).not.toBeNull()
    expect(missed!).toBeLessThan(Date.now() - DAY)

    const recurrenceId = await s.owner.as.mutation(
      api.recurrences.convertJobToRecurring,
      {
        businessId: s.businessId,
        jobId,
        intervalCount: 12,
        intervalUnit: 'month',
        jobType: WARRANTY,
        addMissed: true,
      },
    )
    const visits = await visitsOf(s, recurrenceId)
    expect(visits.map((v) => v._id)).toContain(jobId)
    const added = visits.find((v) => v._id !== jobId)
    expect(added).toMatchObject({
      jobType: WARRANTY,
      status: 'recurring',
      scheduledAt: missed,
      occurrenceAt: missed,
    })
    expect(visits).toHaveLength(2)
  })

  test('…and left alone when not: nothing is invented for a date gone', async () => {
    const s = await setup()
    const jobId = await aJob(s, Date.now() - 400 * DAY, 'completed')
    const recurrenceId = await s.owner.as.mutation(
      api.recurrences.convertJobToRecurring,
      {
        businessId: s.businessId,
        jobId,
        intervalCount: 12,
        intervalUnit: 'month',
        jobType: WARRANTY,
      },
    )
    // The next is ~11 months out, past the horizon: only the job itself.
    expect((await visitsOf(s, recurrenceId)).map((v) => v._id)).toEqual([jobId])
  })

  test('a job made recurring on time has nothing missed to add', async () => {
    const s = await setup()
    const doneAt = Date.now() - 30 * DAY
    expect(
      missedOccurrence(
        { anchorDate: doneAt, count: 12, unit: 'month' },
        s.timezone,
        Date.now(),
      ),
    ).toBeNull()
    const jobId = await aJob(s, doneAt, 'completed')
    const recurrenceId = await s.owner.as.mutation(
      api.recurrences.convertJobToRecurring,
      {
        businessId: s.businessId,
        jobId,
        intervalCount: 12,
        intervalUnit: 'month',
        addMissed: true,
      },
    )
    expect((await visitsOf(s, recurrenceId)).map((v) => v._id)).toEqual([jobId])
  })
})

describe('each visit says what it follows', () => {
  test('a warranty visit’s sheet names the barrier and its date', async () => {
    const s = await setup()
    const startAt = Date.now() + DAY
    const recurrenceId = await newSeries(
      s,
      { repeatJobType: WARRANTY },
      startAt,
    )
    const [first, second] = await visitsOf(s, recurrenceId)

    const sheet = await s.owner.as.query(api.jobs.get, {
      businessId: s.businessId,
      jobId: second._id,
    })
    expect(sheet?.recurrence).toMatchObject({
      jobType: WARRANTY,
      startedWith: { jobId: first._id, jobType: BARRIER, scheduledAt: startAt },
    })

    const view = await s.owner.as.query(api.recurrences.services, {
      businessId: s.businessId,
      startOfToday: Date.now() - DAY,
    })
    expect(view.services[0]).toMatchObject({
      jobType: WARRANTY,
      startedWith: { jobType: BARRIER, scheduledAt: startAt },
    })
  })

  test('a series that repeats what it started with says nothing', async () => {
    const s = await setup()
    const recurrenceId = await newSeries(s, {})
    const [, second] = await visitsOf(s, recurrenceId)
    const sheet = await s.owner.as.query(api.jobs.get, {
      businessId: s.businessId,
      jobId: second._id,
    })
    expect(sheet?.recurrence?.startedWith).toBeNull()
  })
})

describe('changing what a running series is for', () => {
  test('only visits nobody has acted on change; each says so in its Activity', async () => {
    const s = await setup()
    const recurrenceId = await newSeries(s, {})
    const [first, booked, ...projected] = await visitsOf(s, recurrenceId)
    // Someone booked the second visit with the client already.
    await s.t.run((ctx) => ctx.db.patch(booked._id, { status: 'booked' }))

    const result = await s.owner.as.mutation(api.recurrences.setJobType, {
      businessId: s.businessId,
      recurrenceId,
      jobType: WARRANTY,
    })
    expect(result.changed).toBe(projected.length)

    const after = await visitsOf(s, recurrenceId)
    const byId = new Map(after.map((v) => [v._id, v]))
    expect(byId.get(first._id)?.jobType).toBe(BARRIER)
    expect(byId.get(booked._id)?.jobType).toBe(BARRIER)
    for (const visit of projected) {
      expect(byId.get(visit._id)?.jobType).toBe(WARRANTY)
    }
    expect((await s.t.run((ctx) => ctx.db.get(recurrenceId)))?.jobType).toBe(
      WARRANTY,
    )

    const activity = await s.t.run((ctx) =>
      ctx.db
        .query('jobActivity')
        .filter((q) => q.eq(q.field('jobId'), projected[0]._id))
        .collect(),
    )
    expect(activity.at(-1)).toMatchObject({
      action: 'job.update',
      changes: [{ field: 'jobType', from: BARRIER, to: WARRANTY }],
    })

    // And the sheet now says what the series started with.
    const sheet = await s.owner.as.query(api.jobs.get, {
      businessId: s.businessId,
      jobId: projected[0]._id,
    })
    expect(sheet?.recurrence?.startedWith?.jobType).toBe(BARRIER)
  })

  test('the same service again changes nothing', async () => {
    const s = await setup()
    const recurrenceId = await newSeries(s, {})
    const result = await s.owner.as.mutation(api.recurrences.setJobType, {
      businessId: s.businessId,
      recurrenceId,
      jobType: BARRIER,
    })
    expect(result.changed).toBe(0)
  })

  test('someone who may not edit the series is refused, and nothing changes', async () => {
    const s = await setup()
    const recurrenceId = await newSeries(s, {})
    const kevin = await createActor(s.t, { email: 'kevin@coastal.test' })
    await join(s, kevin)
    await expect(
      kevin.as.mutation(api.recurrences.setJobType, {
        businessId: s.businessId,
        recurrenceId,
        jobType: WARRANTY,
      }),
    ).rejects.toThrow('NO_ACCESS')
    const visits = await visitsOf(s, recurrenceId)
    expect(visits.every((v) => v.jobType === BARRIER)).toBe(true)
  })

  test('a stopped series is not changed', async () => {
    const s = await setup()
    const recurrenceId = await newSeries(s, {})
    await s.owner.as.mutation(api.recurrences.setActive, {
      businessId: s.businessId,
      recurrenceId,
      active: false,
    })
    await expect(
      s.owner.as.mutation(api.recurrences.setJobType, {
        businessId: s.businessId,
        recurrenceId,
        jobType: WARRANTY,
      }),
    ).rejects.toThrow('NOT_RECURRING')
  })
})
