/// <reference types="vite/client" />
import { describe, expect, test } from 'vitest'
import { api, internal } from '../_generated/api'
import { createActor, createBusiness, testApp } from '../../test/harness'

/**
 * The backfill that gives every line of Activity written before "What
 * changed" its topics (migrations/activityTopicsV1.ts), as every line
 * written since gets them.
 */

async function setup() {
  const t = testApp()
  const owner = await createActor(t, { email: 'terence@coastal.test' })
  const { businessId, ownerMembershipId } = await createBusiness(t, owner)
  const propertyId = await t.run(async (ctx) => {
    const now = Date.now()
    const clientId = await ctx.db.insert('clients', {
      businessId,
      kind: 'person',
      name: 'J. Nguyen',
      createdAt: now,
      updatedAt: now,
    })
    return ctx.db.insert('properties', {
      businessId,
      clientId,
      addressLine: '12 Wattle Street',
      suburb: 'Bayswater',
      state: 'WA',
      postcode: '6053',
      createdAt: now,
    })
  })
  const jobId = await owner.as.mutation(api.jobs.create, {
    businessId,
    propertyId,
    assignedMembershipId: ownerMembershipId,
    jobType: 'General Pest Control',
    price: 19500,
    scheduledAt: Date.now() + 86_400_000,
    durationMinutes: 60,
  })
  await owner.as.mutation(api.jobs.update, {
    businessId,
    jobId,
    price: 22000,
    durationMinutes: 90,
  })
  // As the lines were before this shipped: no topics.
  await t.run(async (ctx) => {
    for (const row of await ctx.db.query('jobActivityTopics').collect()) {
      await ctx.db.delete('jobActivityTopics', row._id)
    }
  })
  const topics = () =>
    t.run((ctx) => ctx.db.query('jobActivityTopics').collect())
  const lines = () => t.run((ctx) => ctx.db.query('jobActivity').collect())
  return { t, businessId, ownerMembershipId, topics, lines }
}

describe('giving old lines their topics', () => {
  test('counts the lines without them', async () => {
    const s = await setup()
    expect(
      await s.t.query(internal.migrations.activityTopicsV1.remaining, {}),
    ).toMatchObject({ read: 2, missing: 2, isDone: true })
  })

  test('a dry run says what it would write and writes nothing', async () => {
    const s = await setup()
    expect(
      await s.t.mutation(internal.migrations.activityTopicsV1.run, {
        dryRun: true,
      }),
    ).toEqual({
      dryRun: true,
      read: 2,
      linesDone: 2,
      rowsWritten: 3,
      isDone: true,
    })
    expect(await s.topics()).toEqual([])
  })

  test('each line’s topics, as a line written now gets them; a second run writes nothing', async () => {
    const s = await setup()
    await s.t.mutation(internal.migrations.activityTopicsV1.run, {})

    const [booked, edited] = (await s.lines()).sort((a, b) => a.at - b.at)
    const rows = (await s.topics()).map((row) => ({
      activityId: row.activityId,
      topic: row.topic,
      at: row.at,
      actorMembershipId: row.actorMembershipId,
      businessId: row.businessId,
    }))
    const of = (line: typeof booked, topic: string) => ({
      activityId: line._id,
      topic,
      at: line.at,
      actorMembershipId: s.ownerMembershipId,
      businessId: s.businessId,
    })
    expect(rows).toEqual(
      expect.arrayContaining([
        of(booked, 'booked'),
        of(edited, 'moved'),
        of(edited, 'money'),
      ]),
    )
    expect(rows).toHaveLength(3)

    expect(
      await s.t.mutation(internal.migrations.activityTopicsV1.run, {}),
    ).toMatchObject({ linesDone: 0, rowsWritten: 0 })
    expect(await s.topics()).toHaveLength(3)
    expect(
      await s.t.query(internal.migrations.activityTopicsV1.remaining, {}),
    ).toMatchObject({ missing: 0, isDone: true })
  })

  test('a line written since, already with its topics, is left alone', async () => {
    const s = await setup()
    await s.t.mutation(internal.migrations.activityTopicsV1.run, {})
    const before = await s.topics()
    await s.t.mutation(internal.migrations.activityTopicsV1.run, {})
    expect(await s.topics()).toEqual(before)
  })
})
