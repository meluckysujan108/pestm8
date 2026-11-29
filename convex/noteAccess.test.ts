/// <reference types="vite/client" />
import { convexTest } from 'convex-test'
import { handGrants } from '../test/harness'
import { describe, expect, test } from 'vitest'
import schema from './schema'
import { canDeleteNote, canReadNote, canWriteNote, noteKind } from './lib/noteAccess'
import { factsFromMembership } from './lib/membershipFacts'
import { capabilitiesOf, jobScope } from './lib/capabilities'
import type { NoteViewer } from './lib/noteAccess'
import type { Doc, Id } from './_generated/dataModel'
import type { MutationCtx } from './_generated/server'
import type { MembershipFacts, Role } from './lib/capabilities'

const modules = import.meta.glob('./**/*.ts')

/**
 * The knowledge-first policy, exercised directly against the database:
 * no auth component in the loop, since `canReadNote` takes the resolved
 * viewer explicitly and that is the whole surface under test.
 */
async function seed(ctx: MutationCtx) {
  const now = Date.now()
  const businessId = await ctx.db.insert('businesses', {
    name: 'Bugs Away',
    slug: 'bugs-away',
    state: 'WA',
    timezone: 'Australia/Perth',
    createdAt: now,
  })
  const insertMember = (userId: string, role: Role, otherSchedules = false) =>
    ctx.db.insert('memberships', {
      userId,
      businessId,
      role,
      grants: handGrants(role, otherSchedules),
      colour: '#000000',
      status: 'active',
      createdAt: now,
    })
  const ownerId = await insertMember('u-owner', 'owner', true)
  const subId = await insertMember('u-sub', 'subcontractor')
  const seniorId = await insertMember('u-senior', 'subcontractor', true)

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
  const job = (assignedMembershipId: Id<'memberships'>) =>
    ctx.db.insert('jobs', {
      businessId,
      propertyId,
      assignedMembershipId,
      jobType: 'Termites',
      price: 20000,
      scheduledAt: now,
      durationMinutes: 60,
      status: 'booked',
      createdAt: now,
    })
  const subJobId = await job(subId)
  const ownerJobId = await job(ownerId)

  const note = (
    author: Id<'memberships'>,
    links: Partial<Pick<Doc<'notes'>, 'jobId' | 'propertyId' | 'clientId' | 'deletedAt'>>,
  ) =>
    ctx.db.insert('notes', {
      businessId,
      authorMembershipId: author,
      lastEditedByMembershipId: author,
      ...links,
      title: 'x',
      preview: '',
      plainText: 'x',
      createdAt: now,
      updatedAt: now,
    })

  return {
    ownerId,
    subId,
    seniorId,
    teamNote: await note(ownerId, {}),
    siteNote: await note(ownerId, { propertyId, clientId }),
    noteOnSubsJob: await note(ownerId, { jobId: subJobId, propertyId, clientId }),
    noteOnOwnersJob: await note(ownerId, { jobId: ownerJobId, propertyId, clientId }),
    subsOwnDeletedNote: await note(subId, { deletedAt: now }),
    mention: (noteId: Id<'notes'>, membershipId: Id<'memberships'>) =>
      ctx.db.insert('noteMentions', {
        businessId,
        noteId,
        membershipId,
        mentionedByMembershipId: ownerId,
        createdAt: now,
      }),
  }
}

/** The shape `noteViewer` returns: two membership facts plus the row scopes
 * derived from each. Built here so a test can pin the real/scope asymmetry
 * without a request. */
function viewer(
  real: MembershipFacts,
  scope: MembershipFacts,
  godView = false,
): NoteViewer {
  return {
    godView,
    real,
    scope,
    readRows: jobScope(capabilitiesOf(scope), scope, []),
    ownRows: jobScope(capabilitiesOf(real), real, []),
    pickerRows: jobScope(capabilitiesOf(real), real, []),
  }
}

async function member(ctx: MutationCtx, id: Id<'memberships'>) {
  const m = await ctx.db.get(id)
  if (!m) throw new Error('missing membership')
  // The note gates take resolved facts, not the stored row — the same shape
  // `requireActor` hands them in production.
  return factsFromMembership(m)
}

async function read(ctx: MutationCtx, real: Id<'memberships'>, noteId: Id<'notes'>, scope = real) {
  const note = await ctx.db.get(noteId)
  if (!note) throw new Error('missing note')
  return canReadNote(ctx, viewer(await member(ctx, real), await member(ctx, scope)), note)
}

describe('canReadNote', () => {
  test('site and team notes are shared knowledge: any active member reads them', async () => {
    const t = convexTest(schema, modules)
    await t.run(async (ctx) => {
      const s = await seed(ctx)
      expect(await read(ctx, s.subId, s.teamNote)).toBe(true)
      expect(await read(ctx, s.subId, s.siteNote)).toBe(true)
    })
  })

  test("the tech on a job sees the owner's notes about it", async () => {
    const t = convexTest(schema, modules)
    await t.run(async (ctx) => {
      const s = await seed(ctx)
      expect(await read(ctx, s.subId, s.noteOnSubsJob)).toBe(true)
    })
  })

  test("job notes on someone else's job stay hidden without Other people’s jobs", async () => {
    const t = convexTest(schema, modules)
    await t.run(async (ctx) => {
      const s = await seed(ctx)
      expect(await read(ctx, s.subId, s.noteOnOwnersJob)).toBe(false)
      expect(await read(ctx, s.seniorId, s.noteOnOwnersJob)).toBe(true)
    })
  })

  test('being @mentioned grants read on that note', async () => {
    const t = convexTest(schema, modules)
    await t.run(async (ctx) => {
      const s = await seed(ctx)
      await s.mention(s.noteOnOwnersJob, s.subId)
      expect(await read(ctx, s.subId, s.noteOnOwnersJob)).toBe(true)
    })
  })

  test('"view as" narrows job visibility but never changes who you are', async () => {
    const t = convexTest(schema, modules)
    await t.run(async (ctx) => {
      const s = await seed(ctx)
      // Owner viewing as the sub: the owner's own note is still theirs...
      expect(await read(ctx, s.ownerId, s.noteOnOwnersJob, s.subId)).toBe(true)
      // ...but a senior sub viewing as the junior loses the owner's job.
      expect(await read(ctx, s.seniorId, s.noteOnOwnersJob, s.subId)).toBe(false)
    })
  })

  test('a mention is matched against who you really are, never who you view as', async () => {
    // Forward: the senior sub is mentioned; viewing as the junior keeps it.
    const forward = convexTest(schema, modules)
    await forward.run(async (ctx) => {
      const s = await seed(ctx)
      await s.mention(s.noteOnOwnersJob, s.seniorId)
      expect(await read(ctx, s.seniorId, s.noteOnOwnersJob, s.subId)).toBe(true)
    })
    // Reverse: only the junior is mentioned; the senior viewing as the
    // junior must NOT inherit the junior's mention.
    const reverse = convexTest(schema, modules)
    await reverse.run(async (ctx) => {
      const s = await seed(ctx)
      await s.mention(s.noteOnOwnersJob, s.subId)
      expect(await read(ctx, s.seniorId, s.noteOnOwnersJob, s.subId)).toBe(false)
    })
  })

  test('deleted notes are only visible to their author or the owner', async () => {
    const t = convexTest(schema, modules)
    await t.run(async (ctx) => {
      const s = await seed(ctx)
      expect(await read(ctx, s.subId, s.subsOwnDeletedNote)).toBe(true)
      expect(await read(ctx, s.ownerId, s.subsOwnDeletedNote)).toBe(true)
      expect(await read(ctx, s.seniorId, s.subsOwnDeletedNote)).toBe(false)
    })
  })
})

describe('canWriteNote', () => {
  test('readable and live means editable; trashed notes are read-only', async () => {
    const t = convexTest(schema, modules)
    await t.run(async (ctx) => {
      const s = await seed(ctx)
      const sub = await member(ctx, s.subId)
      const trashed = (await ctx.db.get(s.subsOwnDeletedNote))!
      const site = (await ctx.db.get(s.siteNote))!
      expect(await canReadNote(ctx, viewer(sub, sub), trashed)).toBe(true)
      expect(await canWriteNote(ctx, viewer(sub, sub), trashed)).toBe(false)
      expect(await canWriteNote(ctx, viewer(sub, sub), site)).toBe(true)
    })
  })

  test('"view as" never widens or narrows what you may write', async () => {
    const t = convexTest(schema, modules)
    await t.run(async (ctx) => {
      const s = await seed(ctx)
      const senior = await member(ctx, s.seniorId)
      const sub = await member(ctx, s.subId)
      const note = (await ctx.db.get(s.noteOnOwnersJob))!
      // The senior can see the whole business; viewing as the junior hides
      // this note from them but must not stop them editing it as themselves.
      expect(await canReadNote(ctx, viewer(senior, sub), note)).toBe(false)
      expect(await canWriteNote(ctx, viewer(senior, sub), note)).toBe(true)
      // And the junior viewing as the senior gains nothing.
      expect(await canWriteNote(ctx, viewer(sub, senior), note)).toBe(false)
    })
  })
})

/**
 * Phase 5.3: a personal note is its author's, readable by the business owner
 * and by nobody else — decided on who is REALLY asking, before job scope,
 * lenses or @mentions are consulted at all.
 */
describe('personal notes', () => {
  async function personal(ctx: MutationCtx) {
    const s = await seed(ctx)
    const owner = (await ctx.db.get(s.ownerId))!
    const now = Date.now()
    const contractorId = await ctx.db.insert('memberships', {
      userId: 'u-contractor',
      businessId: owner.businessId,
      role: 'contractor',
      grants: handGrants('contractor'),
      colour: '#000000',
      status: 'active',
      createdAt: now,
    })
    // The author is on this contractor's team.
    await ctx.db.patch(s.subId, { parentMembershipId: contractorId })
    const privateNote = (author: Id<'memberships'>, deletedAt?: number) =>
      ctx.db.insert('notes', {
        businessId: owner.businessId,
        authorMembershipId: author,
        lastEditedByMembershipId: author,
        title: 'mine',
        preview: '',
        plainText: 'mine',
        createdAt: now,
        updatedAt: now,
        visibility: 'private',
        ...(deletedAt !== undefined && { deletedAt }),
      })
    return {
      ...s,
      contractorId,
      subsPersonal: await privateNote(s.subId),
      ownersPersonal: await privateNote(s.ownerId),
      subsBinnedPersonal: await privateNote(s.subId, now),
    }
  }

  async function write(ctx: MutationCtx, real: Id<'memberships'>, noteId: Id<'notes'>, scope = real) {
    const note = (await ctx.db.get(noteId))!
    return canWriteNote(ctx, viewer(await member(ctx, real), await member(ctx, scope)), note)
  }

  test('its author reads and writes it', async () => {
    const t = convexTest(schema, modules)
    await t.run(async (ctx) => {
      const s = await personal(ctx)
      expect(await read(ctx, s.subId, s.subsPersonal)).toBe(true)
      expect(await write(ctx, s.subId, s.subsPersonal)).toBe(true)
    })
  })

  test('the owner reads it but cannot write it', async () => {
    const t = convexTest(schema, modules)
    await t.run(async (ctx) => {
      const s = await personal(ctx)
      expect(await read(ctx, s.ownerId, s.subsPersonal)).toBe(true)
      expect(await write(ctx, s.ownerId, s.subsPersonal)).toBe(false)
    })
  })

  test('nobody else reads it — not business-wide job scope, not the author’s own contractor', async () => {
    const t = convexTest(schema, modules)
    await t.run(async (ctx) => {
      const s = await personal(ctx)
      expect(await read(ctx, s.seniorId, s.subsPersonal)).toBe(false)
      expect(await read(ctx, s.contractorId, s.subsPersonal)).toBe(false)
      expect(await write(ctx, s.contractorId, s.subsPersonal)).toBe(false)
      // Nor looking through the author's account.
      expect(await read(ctx, s.contractorId, s.subsPersonal, s.subId)).toBe(false)
      expect(await read(ctx, s.subId, s.ownersPersonal)).toBe(false)
      expect(await read(ctx, s.seniorId, s.ownersPersonal)).toBe(false)
    })
  })

  test('an @mention grants nothing on a personal note', async () => {
    const t = convexTest(schema, modules)
    await t.run(async (ctx) => {
      const s = await personal(ctx)
      await s.mention(s.subsPersonal, s.seniorId)
      expect(await read(ctx, s.seniorId, s.subsPersonal)).toBe(false)
    })
  })

  test('looking through the author grants nothing; the owner reads as himself', async () => {
    const t = convexTest(schema, modules)
    await t.run(async (ctx) => {
      const s = await personal(ctx)
      // The senior sub viewing as the author: still the senior.
      expect(await read(ctx, s.seniorId, s.subsPersonal, s.subId)).toBe(false)
      expect(await write(ctx, s.seniorId, s.subsPersonal, s.subId)).toBe(false)
      // The owner viewing as the author reads it — as the owner — and still
      // cannot write it.
      expect(await read(ctx, s.ownerId, s.subsPersonal, s.subId)).toBe(true)
      expect(await write(ctx, s.ownerId, s.subsPersonal, s.subId)).toBe(false)
      // And the author viewing as the owner gains nothing on his.
      expect(await read(ctx, s.subId, s.ownersPersonal, s.ownerId)).toBe(false)
    })
  })

  test('in Recently Deleted: the author and the owner, and nobody writes it', async () => {
    const t = convexTest(schema, modules)
    await t.run(async (ctx) => {
      const s = await personal(ctx)
      expect(await read(ctx, s.subId, s.subsBinnedPersonal)).toBe(true)
      expect(await read(ctx, s.ownerId, s.subsBinnedPersonal)).toBe(true)
      expect(await read(ctx, s.seniorId, s.subsBinnedPersonal)).toBe(false)
      expect(await write(ctx, s.subId, s.subsBinnedPersonal)).toBe(false)
    })
  })

  test('deleting keeps the author-or-owner rule', async () => {
    const t = convexTest(schema, modules)
    await t.run(async (ctx) => {
      const s = await personal(ctx)
      const note = (await ctx.db.get(s.subsPersonal))!
      expect(canDeleteNote(await member(ctx, s.subId), note)).toBe(true)
      expect(canDeleteNote(await member(ctx, s.ownerId), note)).toBe(true)
      expect(canDeleteNote(await member(ctx, s.seniorId), note)).toBe(false)
    })
  })

  test('it is still a team-kind note by its links: visibility is separate', async () => {
    const t = convexTest(schema, modules)
    await t.run(async (ctx) => {
      const s = await personal(ctx)
      expect(noteKind((await ctx.db.get(s.subsPersonal))!)).toBe('team')
    })
  })
})

describe('canDeleteNote', () => {
  test('what you wrote, or anything if you own the business', async () => {
    const t = convexTest(schema, modules)
    await t.run(async (ctx) => {
      const s = await seed(ctx)
      const ownersNote = (await ctx.db.get(s.teamNote))!
      const subsNote = (await ctx.db.get(s.subsOwnDeletedNote))!
      expect(canDeleteNote(await member(ctx, s.ownerId), subsNote)).toBe(true)
      expect(canDeleteNote(await member(ctx, s.subId), subsNote)).toBe(true)
      expect(canDeleteNote(await member(ctx, s.subId), ownersNote)).toBe(false)
      expect(canDeleteNote(await member(ctx, s.seniorId), subsNote)).toBe(false)
    })
  })
})

test('noteKind reads the links, most specific first', () => {
  const ids = {
    jobId: 'j' as Id<'jobs'>,
    propertyId: 'p' as Id<'properties'>,
    clientId: 'c' as Id<'clients'>,
  }
  expect(noteKind(ids)).toBe('job')
  expect(noteKind({ propertyId: ids.propertyId, clientId: ids.clientId })).toBe('site')
  expect(noteKind({ clientId: ids.clientId })).toBe('client')
  expect(noteKind({})).toBe('team')
})
