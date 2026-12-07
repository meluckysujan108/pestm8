/// <reference types="vite/client" />
import { describe, expect, test } from 'vitest'
import { api } from './_generated/api'
import { createActor, createBusiness, testApp } from '../test/harness'
import type { Id } from './_generated/dataModel'
import type { TestActor, TestApp } from '../test/harness'

/**
 * Each of these is a specific way the audit found to reach across a boundary.
 * They are grouped here rather than spread through feature tests because what
 * they have in common is the shape of the mistake: a document id accepted as an
 * argument and used without asking who it belongs to.
 */

async function twoBusinesses() {
  const t = testApp()

  const terence = await createActor(t, { email: 'terence@coastal.test' })
  const coastal = await createBusiness(t, terence, 'Coastal Pest')

  const rival = await createActor(t, { email: 'rival@other.test' })
  const other = await createBusiness(t, rival, 'Other Pest')

  const kevin = await createActor(t, { email: 'kevin@coastal.test' })
  const kevinMembershipId = await join(t, terence, kevin, coastal.businessId)

  const property = await seedProperty(t, coastal.businessId)

  return {
    t,
    terence,
    rival,
    kevin,
    coastal,
    other,
    kevinMembershipId,
    property,
  }
}

async function join(
  t: TestApp,
  owner: TestActor,
  invitee: TestActor,
  businessId: Id<'businesses'>,
) {
  const { url } = await owner.as.action(api.invitations.create, {
    businessId,
    email: invitee.email,
    role: 'subcontractor',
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

async function seedProperty(t: TestApp, businessId: Id<'businesses'>) {
  return t.run(async (ctx) => {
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
}

describe('who work can be booked onto', () => {
  test('a rival cannot push jobs onto another business member', async () => {
    const s = await twoBusinesses()
    const rivalProperty = await seedProperty(s.t, s.other.businessId)

    // The attacker owns their own business and knows a membership id from the
    // victim's — ids are handed to every member by the team roster.
    await expect(
      s.rival.as.mutation(api.jobs.create, {
        businessId: s.other.businessId,
        propertyId: rivalProperty,
        assignedMembershipId: s.kevinMembershipId,
        jobType: 'General Pest Control',
        price: 20000,
        scheduledAt: Date.now() + 86_400_000,
        durationMinutes: 60,
      }),
    ).rejects.toThrow(/INVALID_ASSIGNEE/)
  })

  test('nor onto a repeating series, which the cron would keep re-booking', async () => {
    const s = await twoBusinesses()
    const rivalProperty = await seedProperty(s.t, s.other.businessId)

    await expect(
      s.rival.as.mutation(api.recurrences.create, {
        businessId: s.other.businessId,
        propertyId: rivalProperty,
        assignedMembershipId: s.kevinMembershipId,
        intervalCount: 3,
        intervalUnit: 'month',
        jobType: 'General Pest Control',
        price: 20000,
        anchorDate: Date.now(),
        durationMinutes: 60,
      }),
    ).rejects.toThrow(/INVALID_ASSIGNEE/)
  })

  test('nor by reassigning an existing job across the boundary', async () => {
    const s = await twoBusinesses()
    const rivalProperty = await seedProperty(s.t, s.other.businessId)

    const jobId = await s.rival.as.mutation(api.jobs.create, {
      businessId: s.other.businessId,
      propertyId: rivalProperty,
      assignedMembershipId: s.other.ownerMembershipId,
      jobType: 'General Pest Control',
      price: 20000,
      scheduledAt: Date.now() + 86_400_000,
      durationMinutes: 60,
    })

    await expect(
      s.rival.as.mutation(api.jobs.update, {
        businessId: s.other.businessId,
        jobId,
        assignedMembershipId: s.kevinMembershipId,
      }),
    ).rejects.toThrow(/INVALID_ASSIGNEE/)
  })

  test('work cannot be booked onto someone who has been removed', async () => {
    const s = await twoBusinesses()
    await s.terence.as.mutation(api.team.remove, {
      businessId: s.coastal.businessId,
      membershipId: s.kevinMembershipId,
    })

    await expect(
      s.terence.as.mutation(api.jobs.create, {
        businessId: s.coastal.businessId,
        propertyId: s.property,
        assignedMembershipId: s.kevinMembershipId,
        jobType: 'General Pest Control',
        price: 20000,
        scheduledAt: Date.now() + 86_400_000,
        durationMinutes: 60,
      }),
    ).rejects.toThrow(/INVALID_ASSIGNEE/)
  })
})

describe('invoiced jobs', () => {
  // Invoiced used to be closed to edits entirely: the invoicing flow owned it.
  // On 2026-09-22 the owner made it an ordinary status for whoever may edit
  // the job (Phase 1 status rules). What still holds is WHO: nobody outside
  // the job's edit gate can set it, and an invoiced job's billed details stay
  // put until its status is moved back out.
  test('can be set by whoever may edit the job, and by nobody else', async () => {
    const s = await twoBusinesses()
    const jobId = await s.terence.as.mutation(api.jobs.create, {
      businessId: s.coastal.businessId,
      propertyId: s.property,
      assignedMembershipId: s.kevinMembershipId,
      jobType: 'General Pest Control',
      price: 20000,
      scheduledAt: Date.now() + 86_400_000,
      durationMinutes: 60,
    })

    // Another business's owner cannot reach across and invoice it.
    await expect(
      s.rival.as.mutation(api.jobs.update, {
        businessId: s.coastal.businessId,
        jobId,
        status: 'invoiced',
      }),
    ).rejects.toThrow()

    // The assignee can.
    await s.kevin.as.mutation(api.jobs.update, {
      businessId: s.coastal.businessId,
      jobId,
      status: 'invoiced',
    })
    expect((await s.t.run(async (ctx) => ctx.db.get(jobId)))?.status).toBe(
      'invoiced',
    )
  })

  test('keep their billed details until the status is moved back out', async () => {
    const s = await twoBusinesses()
    const jobId = await s.terence.as.mutation(api.jobs.create, {
      businessId: s.coastal.businessId,
      propertyId: s.property,
      assignedMembershipId: s.kevinMembershipId,
      jobType: 'General Pest Control',
      price: 20000,
      scheduledAt: Date.now() + 86_400_000,
      durationMinutes: 60,
    })
    await s.kevin.as.mutation(api.jobs.update, {
      businessId: s.coastal.businessId,
      jobId,
      status: 'invoiced',
    })

    // No re-pricing or moving what was billed — not even alongside a status.
    await expect(
      s.kevin.as.mutation(api.jobs.update, {
        businessId: s.coastal.businessId,
        jobId,
        price: 1,
      }),
    ).rejects.toThrow(/JOB_INVOICED/)
    await expect(
      s.kevin.as.mutation(api.jobs.update, {
        businessId: s.coastal.businessId,
        jobId,
        status: 'booked',
        scheduledAt: Date.now(),
      }),
    ).rejects.toThrow(/JOB_INVOICED/)

    // Its status moves freely, and with it the details reopen. (The re-price
    // is Terence's: Kevin cannot see prices, so his would be dropped.)
    await s.kevin.as.mutation(api.jobs.update, {
      businessId: s.coastal.businessId,
      jobId,
      status: 'booked',
    })
    await s.terence.as.mutation(api.jobs.update, {
      businessId: s.coastal.businessId,
      jobId,
      price: 25000,
    })
    const job = await s.t.run(async (ctx) => ctx.db.get(jobId))
    expect(job?.status).toBe('booked')
    expect(job?.price).toBe(25000)
  })
})

describe('stopping a repeating service', () => {
  test('one visit does not give authority over the whole series', async () => {
    const s = await twoBusinesses()

    // Terence owns the quarterly contract.
    const recurrenceId = await s.terence.as.mutation(api.recurrences.create, {
      businessId: s.coastal.businessId,
      propertyId: s.property,
      assignedMembershipId: s.coastal.ownerMembershipId,
      intervalCount: 3,
      intervalUnit: 'month',
      jobType: 'General Pest Control',
      price: 20000,
      anchorDate: Date.now() + 86_400_000,
      durationMinutes: 60,
    })

    // One visit is handed to Kevin to cover.
    const visits = await s.t.run(async (ctx) =>
      ctx.db
        .query('jobs')
        .withIndex('by_recurrence', (q) => q.eq('recurrenceId', recurrenceId))
        .collect(),
    )
    expect(visits.length).toBeGreaterThan(0)
    const covered = visits[0]
    await s.terence.as.mutation(api.jobs.update, {
      businessId: s.coastal.businessId,
      jobId: covered._id,
      assignedMembershipId: s.kevinMembershipId,
    })

    // The sheet asks first, so it never offers what this refuses: his visit
    // to change, Terence's Recurring Job to stop.
    const kevinsSheet = await s.kevin.as.query(api.jobs.get, {
      businessId: s.coastal.businessId,
      jobId: covered._id,
    })
    expect(kevinsSheet?.canEdit).toBe(true)
    expect(kevinsSheet?.recurrence).toMatchObject({
      active: true,
      canStop: false,
      leadMembershipId: s.coastal.ownerMembershipId,
    })

    await expect(
      s.kevin.as.mutation(api.recurrences.stopFromJob, {
        businessId: s.coastal.businessId,
        jobId: covered._id,
      }),
    ).rejects.toThrow(/NO_ACCESS/)

    const stillActive = await s.t.run(async (ctx) => ctx.db.get(recurrenceId))
    expect(stillActive?.active).toBe(true)

    // Terence, who leads it, is offered the stop on the same visit.
    const terencesSheet = await s.terence.as.query(api.jobs.get, {
      businessId: s.coastal.businessId,
      jobId: covered._id,
    })
    expect(terencesSheet?.recurrence?.canStop).toBe(true)
  })

  test('going along on a visit is not authority over the series either', async () => {
    // Pest M8, Dec 2026: Kevin "also going" on visits of Terence's Recurring
    // Jobs was offered Stop repeating, and refused without a word.
    const s = await twoBusinesses()
    const recurrenceId = await s.terence.as.mutation(api.recurrences.create, {
      businessId: s.coastal.businessId,
      propertyId: s.property,
      assignedMembershipId: s.coastal.ownerMembershipId,
      intervalCount: 4,
      intervalUnit: 'week',
      jobType: 'General Pest Control',
      price: 18000,
      anchorDate: Date.now() + 86_400_000,
      durationMinutes: 60,
    })
    const [visit] = await s.t.run(async (ctx) =>
      ctx.db
        .query('jobs')
        .withIndex('by_recurrence', (q) => q.eq('recurrenceId', recurrenceId))
        .collect(),
    )
    await s.terence.as.mutation(api.jobs.update, {
      businessId: s.coastal.businessId,
      jobId: visit._id,
      alsoGoing: [s.kevinMembershipId],
    })

    const sheet = await s.kevin.as.query(api.jobs.get, {
      businessId: s.coastal.businessId,
      jobId: visit._id,
    })
    expect(sheet?.canEdit).toBe(true)
    expect(sheet?.recurrence?.canStop).toBe(false)
    await expect(
      s.kevin.as.mutation(api.recurrences.stopFromJob, {
        businessId: s.coastal.businessId,
        jobId: visit._id,
      }),
    ).rejects.toThrow(/NO_ACCESS/)
  })

  test('the owner stopping it cancels future visits instead of deleting them', async () => {
    const s = await twoBusinesses()
    const recurrenceId = await s.terence.as.mutation(api.recurrences.create, {
      businessId: s.coastal.businessId,
      propertyId: s.property,
      assignedMembershipId: s.coastal.ownerMembershipId,
      intervalCount: 3,
      intervalUnit: 'month',
      jobType: 'General Pest Control',
      price: 20000,
      anchorDate: Date.now() + 86_400_000,
      durationMinutes: 60,
    })

    const before = await s.t.run(async (ctx) =>
      ctx.db
        .query('jobs')
        .withIndex('by_recurrence', (q) => q.eq('recurrenceId', recurrenceId))
        .collect(),
    )

    await s.terence.as.mutation(api.recurrences.setActive, {
      businessId: s.coastal.businessId,
      recurrenceId,
      active: false,
    })

    const after = await s.t.run(async (ctx) => ctx.db.query('jobs').collect())
    // Nothing vanished — the owner can still see what was dropped.
    expect(after).toHaveLength(before.length)
    expect(after.every((j) => j.status === 'cancelled')).toBe(true)
  })
})

describe('audit history visibility', () => {
  test('a subcontractor cannot read the history of a report that is not theirs', async () => {
    const s = await twoBusinesses()

    const reportId = await s.t.run(async (ctx) => {
      const id = await ctx.db.insert('reports', {
        businessId: s.coastal.businessId,
        propertyId: s.property,
        authorMembershipId: s.coastal.ownerMembershipId,
        template: 'treatmentRecord',
        templateVersion: 1,
        legalBasis: 'APVMA',
        status: 'finalised',
        data: {},
        photoIds: [],
        createdAt: Date.now(),
        finalisedAt: Date.now(),
      })
      await ctx.db.insert('auditLog', {
        businessId: s.coastal.businessId,
        actorMembershipId: s.coastal.ownerMembershipId,
        action: 'report.email',
        entityType: 'reports',
        entityId: id,
        // Exactly the kind of thing that must not leak: who the client is.
        meta: { to: 'client@example.test' },
        at: Date.now(),
      })
      return id
    })

    // Kevin did not write it and has no view-all grant.
    await expect(
      s.kevin.as.query(api.auditLog.forEntity, {
        businessId: s.coastal.businessId,
        entityType: 'reports',
        entityId: reportId,
      }),
    ).resolves.toEqual([])

    // The owner sees the whole history.
    const ownerView = await s.terence.as.query(api.auditLog.forEntity, {
      businessId: s.coastal.businessId,
      entityType: 'reports',
      entityId: reportId,
    })
    expect(ownerView).toHaveLength(1)
  })

  test('team and invitation history is management-only', async () => {
    const s = await twoBusinesses()
    await expect(
      s.kevin.as.query(api.auditLog.forEntity, {
        businessId: s.coastal.businessId,
        entityType: 'memberships',
        entityId: s.kevinMembershipId,
      }),
    ).resolves.toEqual([])
  })
})

describe('licence changes', () => {
  test('are recorded, with what the number was before', async () => {
    const s = await twoBusinesses()

    await s.terence.as.mutation(api.memberships.setLicence, {
      businessId: s.coastal.businessId,
      membershipId: s.kevinMembershipId,
      licenceNumber: 'PMT-1111',
    })
    await s.terence.as.mutation(api.memberships.setLicence, {
      businessId: s.coastal.businessId,
      membershipId: s.kevinMembershipId,
      licenceNumber: 'PMT-2222',
    })

    const history = await s.terence.as.query(api.auditLog.forEntity, {
      businessId: s.coastal.businessId,
      entityType: 'memberships',
      entityId: s.kevinMembershipId,
    })
    const licenceRows = history.filter(
      (row) => row.action === 'membership.setLicence',
    )
    expect(licenceRows).toHaveLength(2)
    // Not by position: both writes land in the same millisecond here, and
    // forEntity sorts on that timestamp, so their relative order is arbitrary.
    expect(licenceRows.map((row) => row.meta)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ from: '', to: 'PMT-1111' }),
        expect.objectContaining({ from: 'PMT-1111', to: 'PMT-2222' }),
      ]),
    )
  })
})
