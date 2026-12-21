/// <reference types="vite/client" />
import { afterEach, describe, expect, test, vi } from 'vitest'
import { api } from './_generated/api'
import {
  createActor,
  createBusiness,
  joinBusiness,
  testApp,
} from '../test/harness'
import { DEFAULT_REVIEW_PAGE } from './lib/reviewPage'
import { DEFAULT_REVIEW_MESSAGE, REVIEW_LINK_PEEK_HEADER } from './lib/reviews'
import type { Id } from './_generated/dataModel'
import type { TestActor } from '../test/harness'

/**
 * Asking a client for a Google review (convex/reviews.ts): the owner's
 * settings, what the job sheet offers once a job is done, the line it
 * leaves in the job's History, and a client who wants no more.
 *
 * Terence owns Coastal Pest. Kevin is a subcontractor who leads the job at
 * Jane Nguyen's. Jo is another subcontractor, not on it.
 */

const DAY = 24 * 60 * 60 * 1000
const LINK = 'https://g.page/r/CdEfGh12345/review'

async function setup() {
  const t = testApp()
  const terence = await createActor(t, {
    email: 'terence@pestm8.test',
    name: 'Terence Walsh',
  })
  const { businessId, ownerMembershipId } = await createBusiness(t, terence)
  const kevin = await createActor(t, {
    email: 'kevin@pestm8.test',
    name: 'Kevin Edgar',
  })
  const kevinId = await joinBusiness(
    t,
    terence,
    kevin,
    businessId,
    'subcontractor',
  )
  const jo = await createActor(t, { email: 'jo@pestm8.test', name: 'Jo' })
  await joinBusiness(t, terence, jo, businessId, 'subcontractor')
  const { clientId, propertyId } = await t.run(async (ctx) => {
    const now = Date.now()
    await ctx.db.patch(businessId, { phone: '08 9000 0000' })
    const janeId = await ctx.db.insert('clients', {
      businessId,
      kind: 'person',
      name: 'Jane Nguyen',
      phone: '0412 345 678',
      createdAt: now,
      updatedAt: now,
    })
    const siteId = await ctx.db.insert('properties', {
      businessId,
      clientId: janeId,
      addressLine: '12 Wattle Street',
      suburb: 'Bayswater',
      state: 'WA',
      postcode: '6053',
      createdAt: now,
    })
    return { clientId: janeId, propertyId: siteId }
  })
  return {
    t,
    terence,
    kevin,
    jo,
    businessId,
    ownerId: ownerMembershipId,
    kevinId,
    clientId,
    propertyId,
  }
}

type Setup = Awaited<ReturnType<typeof setup>>

/** Kevin's job at Jane's, done unless asked otherwise. */
async function kevinsJob(
  s: Setup,
  opts: { done?: boolean; propertyId?: Id<'properties'> } = {},
) {
  const jobId = await s.terence.as.mutation(api.jobs.create, {
    businessId: s.businessId,
    propertyId: opts.propertyId ?? s.propertyId,
    assignedMembershipId: s.kevinId,
    jobType: 'General Pest Control',
    price: 19500,
    scheduledAt: Date.now() - DAY,
    durationMinutes: 60,
  })
  if (opts.done !== false) {
    await s.kevin.as.mutation(api.jobs.complete, {
      businessId: s.businessId,
      jobId,
    })
  }
  return jobId
}

/** Review texts on, going straight on to Google unless asked to ask how
 * we went first (the "How did we go?" page, tested below). */
function turnOn(
  s: Setup,
  message = DEFAULT_REVIEW_MESSAGE,
  { asksFirst = false }: { asksFirst?: boolean } = {},
) {
  return s.terence.as.mutation(api.reviews.saveSettings, {
    businessId: s.businessId,
    link: LINK,
    message,
    asksFirst,
  })
}

function sheet(s: Setup, who: TestActor, jobId: Id<'jobs'>) {
  return who.as.query(api.reviews.forJob, { businessId: s.businessId, jobId })
}

function ask(s: Setup, who: TestActor, jobId: Id<'jobs'>) {
  return who.as.mutation(api.reviews.recordAsk, {
    businessId: s.businessId,
    jobId,
  })
}

describe('Settings → Reviews', () => {
  test('starts with no link and the standard message', async () => {
    const s = await setup()
    expect(
      await s.terence.as.query(api.reviews.settings, {
        businessId: s.businessId,
      }),
    ).toEqual({
      link: '',
      message: DEFAULT_REVIEW_MESSAGE,
      standard: true,
      warnWithin: 'sixMonths',
      shortLinkSite: 'http://localhost:3000',
      page: DEFAULT_REVIEW_PAGE,
      alertsTo: null,
      canEmail: false,
      logo: { light: null, dark: null },
      sample: {
        business: 'Coastal Pest',
        phone: '08 9000 0000',
        technician: 'Terence',
        jobLine: expect.stringMatching(
          /^General pest treatment · \w{3} \d{1,2} \w{3} · Terence$/,
        ),
      },
    })
  })

  test('is the owner’s alone', async () => {
    const s = await setup()
    await expect(
      s.kevin.as.query(api.reviews.settings, { businessId: s.businessId }),
    ).rejects.toThrow('NO_ACCESS')
    await expect(
      s.kevin.as.mutation(api.reviews.saveSettings, {
        businessId: s.businessId,
        link: LINK,
        message: DEFAULT_REVIEW_MESSAGE,
      }),
    ).rejects.toThrow('NO_ACCESS')
  })

  test('refuses what could never be texted', async () => {
    const s = await setup()
    const save = (link: string, message: string) =>
      s.terence.as.mutation(api.reviews.saveSettings, {
        businessId: s.businessId,
        link,
        message,
      })
    await expect(
      save('g.page/r/x/review', DEFAULT_REVIEW_MESSAGE),
    ).rejects.toThrow('INVALID_LINK')
    await expect(save(LINK, 'Please review us')).rejects.toThrow(
      'MESSAGE_NO_LINK',
    )
    await expect(save(LINK, 'Hi {name}: {link}')).rejects.toThrow(
      'MESSAGE_UNKNOWN_FILL_IN',
    )
    await expect(save(LINK, '  ')).rejects.toThrow('MESSAGE_BLANK')
  })

  test('keeps the owner’s words, and the standard message as absent', async () => {
    const s = await setup()
    await turnOn(s, 'Thanks {first name}! {link}')
    let business = await s.t.run((ctx) => ctx.db.get(s.businessId))
    expect(business).toMatchObject({
      reviewLink: LINK,
      reviewMessage: 'Thanks {first name}! {link}',
    })

    await turnOn(s)
    business = await s.t.run((ctx) => ctx.db.get(s.businessId))
    expect(business?.reviewMessage).toBeUndefined()
  })

  test('keeps how long to warn, the standard as absent, and leaves it when not given', async () => {
    const s = await setup()
    const save = (
      warnWithin?: 'threeMonths' | 'sixMonths' | 'oneYear' | 'never',
    ) =>
      s.terence.as.mutation(api.reviews.saveSettings, {
        businessId: s.businessId,
        link: LINK,
        message: DEFAULT_REVIEW_MESSAGE,
        ...(warnWithin !== undefined && { warnWithin }),
      })
    const stored = async () =>
      (await s.t.run((ctx) => ctx.db.get(s.businessId)))?.reviewWarnWithin

    await save('oneYear')
    expect(await stored()).toBe('oneYear')
    expect(
      await s.terence.as.query(api.reviews.settings, {
        businessId: s.businessId,
      }),
    ).toMatchObject({ warnWithin: 'oneYear' })

    // An older screen that sends none leaves it as it is.
    await save()
    expect(await stored()).toBe('oneYear')

    await save('sixMonths')
    expect(await stored()).toBeUndefined()

    // The job sheet is told, to warn by it.
    await save('never')
    const jobId = await kevinsJob(s)
    expect(await sheet(s, s.kevin, jobId)).toMatchObject({
      kind: 'ready',
      warnWithin: 'never',
    })
  })

  test('a blank link turns review texts off', async () => {
    const s = await setup()
    await turnOn(s)
    await s.terence.as.mutation(api.reviews.saveSettings, {
      businessId: s.businessId,
      link: ' ',
      message: DEFAULT_REVIEW_MESSAGE,
    })
    const jobId = await kevinsJob(s)
    expect(await sheet(s, s.terence, jobId)).toEqual({
      kind: 'notSetUp',
      canSetUp: true,
    })
  })
})

describe('the job sheet', () => {
  test('before a link is set, offers set-up to the owner only', async () => {
    const s = await setup()
    const jobId = await kevinsJob(s)
    expect(await sheet(s, s.terence, jobId)).toEqual({
      kind: 'notSetUp',
      canSetUp: true,
    })
    expect(await sheet(s, s.kevin, jobId)).toEqual({
      kind: 'notSetUp',
      canSetUp: false,
    })
  })

  test('writes the text in the words of whoever holds the phone', async () => {
    const s = await setup()
    await turnOn(s)
    const jobId = await kevinsJob(s)

    expect(await sheet(s, s.kevin, jobId)).toEqual({
      kind: 'ready',
      clientId: s.clientId,
      to: { name: 'Jane Nguyen', phone: '0412 345 678' },
      body: `Hi Jane, thanks for choosing Coastal Pest. If you have a minute, an honest Google review would really help us: ${LINK} — Kevin, Coastal Pest 08 9000 0000. Reply STOP to opt out.`,
      askedAt: null,
      warnWithin: 'sixMonths',
      canAsk: true,
      // The Google link until the job's short link is made.
      code: null,
      needsLink: true,
      opens: null,
      feedback: null,
    })
    const owners = await sheet(s, s.terence, jobId)
    expect(owners?.kind === 'ready' && owners.body).toContain(
      '— Terence, Coastal Pest',
    )
  })

  test('greets a business reached on its own line as “there”', async () => {
    const s = await setup()
    await turnOn(s)
    const propertyId = await s.t.run(async (ctx) => {
      const now = Date.now()
      const clientId = await ctx.db.insert('clients', {
        businessId: s.businessId,
        kind: 'business',
        name: 'Acme Strata',
        phone: '0498 765 432',
        createdAt: now,
        updatedAt: now,
      })
      return ctx.db.insert('properties', {
        businessId: s.businessId,
        clientId,
        addressLine: '1 Hay Street',
        suburb: 'Perth',
        state: 'WA',
        postcode: '6000',
        createdAt: now,
      })
    })
    const jobId = await kevinsJob(s, { propertyId })
    const read = await sheet(s, s.kevin, jobId)
    expect(read?.kind === 'ready' && read.body).toMatch(/^Hi there, /)
  })

  test('says so when the number is a landline', async () => {
    const s = await setup()
    await turnOn(s)
    await s.t.run((ctx) => ctx.db.patch(s.clientId, { phone: '08 9123 4567' }))
    const jobId = await kevinsJob(s)
    expect(await sheet(s, s.kevin, jobId)).toEqual({
      kind: 'noMobile',
      name: 'Jane Nguyen',
      hasPhone: true,
      askedAt: null,
      warnWithin: 'sixMonths',
      canAsk: true,
      feedback: null,
    })
  })

  test('is nothing to someone who cannot open the job', async () => {
    const s = await setup()
    await turnOn(s)
    const jobId = await kevinsJob(s)
    expect(await sheet(s, s.jo, jobId)).toBeNull()
    await expect(ask(s, s.jo, jobId)).rejects.toThrow()
  })
})

describe('recording an ask', () => {
  test('waits until the job is done', async () => {
    const s = await setup()
    await turnOn(s)
    const jobId = await kevinsJob(s, { done: false })
    await expect(ask(s, s.kevin, jobId)).rejects.toThrow('JOB_NOT_DONE')
  })

  test('leaves a line in the job’s History and marks the client asked', async () => {
    const s = await setup()
    await turnOn(s)
    const jobId = await kevinsJob(s)

    const { askedAt } = await ask(s, s.kevin, jobId)

    const history = await s.terence.as.query(api.jobActivity.list, {
      businessId: s.businessId,
      jobId,
    })
    expect(history?.entries[0]).toMatchObject({
      action: 'review.ask',
      by: { name: 'Kevin Edgar' },
      reviewTo: 'Jane Nguyen',
      changes: [],
    })
    const client = await s.t.run((ctx) => ctx.db.get(s.clientId))
    expect(client?.reviewAskedAt).toBe(askedAt)

    // The next job at Jane's says she was asked.
    const next = await kevinsJob(s)
    expect(await sheet(s, s.terence, next)).toMatchObject({
      kind: 'ready',
      askedAt,
    })

    // Found under Settings → Activity's "Review texts".
    const topics = await s.t.run((ctx) =>
      ctx.db
        .query('jobActivityTopics')
        .withIndex('by_businessId_and_topic_and_at', (q) =>
          q.eq('businessId', s.businessId).eq('topic', 'review'),
        )
        .collect(),
    )
    expect(topics).toHaveLength(1)
  })

  test('the same ask twice in a minute is one line', async () => {
    const s = await setup()
    await turnOn(s)
    const jobId = await kevinsJob(s)
    const first = await ask(s, s.kevin, jobId)
    const second = await ask(s, s.kevin, jobId)
    expect(second.askedAt).toBe(first.askedAt)

    // Later, it is a new ask.
    await s.t.run(async (ctx) => {
      const line = await ctx.db
        .query('jobActivity')
        .withIndex('by_jobId_and_at', (q) => q.eq('jobId', jobId))
        .order('desc')
        .first()
      await ctx.db.patch('jobActivity', line!._id, {
        at: first.askedAt - 2 * 60_000,
      })
    })
    await ask(s, s.kevin, jobId)
    const history = await s.kevin.as.query(api.jobActivity.list, {
      businessId: s.businessId,
      jobId,
    })
    expect(
      history?.entries.filter((e) => e.action === 'review.ask'),
    ).toHaveLength(2)
  })

  test('another of the client’s jobs asked a moment later gets its own line', async () => {
    const s = await setup()
    await turnOn(s)
    const first = await kevinsJob(s)
    const second = await kevinsJob(s)
    await ask(s, s.kevin, first)
    await ask(s, s.kevin, second)
    const history = await s.kevin.as.query(api.jobActivity.list, {
      businessId: s.businessId,
      jobId: second,
    })
    expect(history?.entries[0]).toMatchObject({ action: 'review.ask' })
  })

  test('is refused without a link', async () => {
    const s = await setup()
    const jobId = await kevinsJob(s)
    await expect(ask(s, s.kevin, jobId)).rejects.toThrow('REVIEWS_NOT_SET_UP')
  })
})

describe('whether review texts are offered', () => {
  test('is yes once a link is saved, for anyone in the business', async () => {
    const s = await setup()
    const offered = () =>
      s.kevin.as.query(api.reviews.offered, { businessId: s.businessId })
    expect(await offered()).toBe(false)
    await turnOn(s)
    expect(await offered()).toBe(true)
  })
})

describe('a client who wants no more', () => {
  test('anyone who can see them stops the texts; only a manager restarts them', async () => {
    const s = await setup()
    await turnOn(s)
    const jobId = await kevinsJob(s)
    const set = (who: TestActor, wanted: boolean) =>
      who.as.mutation(api.reviews.setReviewTexts, {
        businessId: s.businessId,
        clientId: s.clientId,
        wanted,
      })

    await set(s.kevin, false)
    expect(await sheet(s, s.kevin, jobId)).toMatchObject({
      kind: 'textsOff',
      clientName: 'Jane Nguyen',
      canAllow: false,
    })
    await expect(ask(s, s.kevin, jobId)).rejects.toThrow('REVIEW_TEXTS_OFF')

    await expect(set(s.kevin, true)).rejects.toThrow('NO_ACCESS')
    expect(await sheet(s, s.terence, jobId)).toMatchObject({
      kind: 'textsOff',
      canAllow: true,
    })
    await set(s.terence, true)
    expect(await sheet(s, s.kevin, jobId)).toMatchObject({ kind: 'ready' })
  })

  test('stopping twice keeps the first day', async () => {
    const s = await setup()
    const set = () =>
      s.kevin.as.mutation(api.reviews.setReviewTexts, {
        businessId: s.businessId,
        clientId: s.clientId,
        wanted: false,
      })
    await set()
    const first = await s.t.run((ctx) => ctx.db.get(s.clientId))
    await set()
    const second = await s.t.run((ctx) => ctx.db.get(s.clientId))
    expect(second?.reviewTextsOffAt).toBe(first?.reviewTextsOffAt)
  })
})

describe('the short link', () => {
  const IPHONE =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1'
  const IMESSAGE_PREVIEW =
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_11_1) AppleWebKit/601.2.4 (KHTML, like Gecko) Version/9.0.1 Safari/601.2.4 facebookexternalhit/1.1 Facebot Twitterbot/1.0'

  function prepare(s: Setup, who: TestActor, jobId: Id<'jobs'>) {
    return who.as.mutation(api.reviews.prepareLink, {
      businessId: s.businessId,
      jobId,
    })
  }

  function tap(
    s: Setup,
    code: string,
    init: { userAgent?: string; method?: string; peek?: boolean } = {},
  ) {
    return s.t.fetch(`/r/${code}`, {
      method: init.method ?? 'GET',
      headers: {
        'user-agent': init.userAgent ?? IPHONE,
        ...(init.peek ? { [REVIEW_LINK_PEEK_HEADER]: '1' } : {}),
      },
    })
  }

  /** Kevin's done job, its link made and texted. */
  async function asked(s: Setup) {
    const jobId = await kevinsJob(s)
    const code = await prepare(s, s.kevin, jobId)
    if (code === null) throw new Error('no short link')
    await s.kevin.as.mutation(api.reviews.recordAsk, {
      businessId: s.businessId,
      jobId,
      code,
    })
    return { jobId, code }
  }

  test('is made once per job, and the text carries it from then on', async () => {
    const s = await setup()
    await turnOn(s)
    const jobId = await kevinsJob(s)

    const code = await prepare(s, s.kevin, jobId)
    expect(code).toMatch(/^[A-Za-z0-9]{8}$/)
    expect(await prepare(s, s.terence, jobId)).toBe(code)

    const kevins = await sheet(s, s.kevin, jobId)
    expect(kevins).toMatchObject({ kind: 'ready', code, needsLink: false })
    const body = kevins?.kind === 'ready' ? kevins.body : ''
    expect(body).toContain(`http://localhost:3000/r/${code} — Kevin`)
    expect(body).not.toContain(LINK)
    // Not yet texted: nothing to count.
    expect(kevins?.kind === 'ready' && kevins.opens).toBeNull()
  })

  test('is made only by someone who may ask, on a done job, for a Google link', async () => {
    const s = await setup()
    await turnOn(s)
    const jobId = await kevinsJob(s)
    await expect(prepare(s, s.jo, jobId)).rejects.toThrow()

    const notDone = await kevinsJob(s, { done: false })
    expect(await prepare(s, s.kevin, notDone)).toBeNull()

    await s.terence.as.mutation(api.reviews.saveSettings, {
      businessId: s.businessId,
      link: 'https://coastalpest.example/review',
      message: DEFAULT_REVIEW_MESSAGE,
    })
    expect(await prepare(s, s.kevin, jobId)).toBeNull()
    const kevins = await sheet(s, s.kevin, jobId)
    expect(kevins).toMatchObject({
      kind: 'ready',
      code: null,
      needsLink: false,
    })
    expect(kevins?.kind === 'ready' && kevins.body).toContain(
      'https://coastalpest.example/review',
    )
  })

  test('goes straight on to the Google link, and counts a person’s taps', async () => {
    const s = await setup()
    await turnOn(s)
    const { jobId, code } = await asked(s)
    expect(await sheet(s, s.kevin, jobId)).toMatchObject({
      opens: { count: 0, lastAt: null },
    })

    // Previews, an empty name, a look and a team member: each forwarded,
    // none counted.
    for (const not of [
      { userAgent: IMESSAGE_PREVIEW },
      { userAgent: '' },
      { method: 'HEAD' },
      { peek: true },
    ]) {
      const answer = await tap(s, code, not)
      expect(answer.status).toBe(302)
      expect(answer.headers.get('location')).toBe(LINK)
    }
    expect(await sheet(s, s.kevin, jobId)).toMatchObject({
      opens: { count: 0, lastAt: null },
    })

    // A person's tap is.
    const answer = await tap(s, code)
    expect(answer.status).toBe(302)
    expect(answer.headers.get('location')).toBe(LINK)
    expect(answer.headers.get('referrer-policy')).toBe('no-referrer')
    expect(answer.headers.get('cache-control')).toBe('no-store')
    expect(await sheet(s, s.kevin, jobId)).toMatchObject({
      opens: { count: 1 },
    })

    // The same tap again within a minute is the same tap.
    expect((await tap(s, code)).status).toBe(302)
    expect(await sheet(s, s.kevin, jobId)).toMatchObject({
      opens: { count: 1 },
    })

    // A minute later, a second tap.
    await s.t.run(async (ctx) => {
      const row = await ctx.db
        .query('reviewLinks')
        .withIndex('by_code', (q) => q.eq('code', code))
        .unique()
      if (row?.lastOpenedAt === undefined) throw new Error('not tapped')
      await ctx.db.patch(row._id, { lastOpenedAt: row.lastOpenedAt - 61_000 })
    })
    await tap(s, code)
    const now = await sheet(s, s.kevin, jobId)
    expect(now?.kind === 'ready' && now.opens?.count).toBe(2)
    expect(now?.kind === 'ready' && now.opens?.lastAt).toBeGreaterThan(0)
  })

  test('is a page, not a forward, for a code that is no link’s or once texts are off', async () => {
    const s = await setup()
    await turnOn(s)
    const { code } = await asked(s)

    for (const unknown of ['Zz9Zz9Zz', 'short', 'Zz9Zz9Zz9']) {
      const answer = await tap(s, unknown)
      expect(answer.status).toBe(404)
      expect(answer.headers.get('location')).toBeNull()
      expect(await answer.text()).toContain('This review link no longer works.')
    }

    await s.terence.as.mutation(api.reviews.saveSettings, {
      businessId: s.businessId,
      link: '',
      message: DEFAULT_REVIEW_MESSAGE,
    })
    expect((await tap(s, code)).status).toBe(404)
  })

  test('an ask whose text carried the Google link leaves the short link untexted', async () => {
    const s = await setup()
    await turnOn(s)
    const jobId = await kevinsJob(s)
    // The hold came before the link was back: no code with the ask.
    await prepare(s, s.kevin, jobId)
    await ask(s, s.kevin, jobId)
    expect(await sheet(s, s.kevin, jobId)).toMatchObject({ opens: null })
    // Nor one with a code that isn't the job's.
    await s.kevin.as.mutation(api.reviews.recordAsk, {
      businessId: s.businessId,
      jobId,
      code: 'AAAAAAAA',
    })
    expect(await sheet(s, s.kevin, jobId)).toMatchObject({ opens: null })
  })

  test('Settings → Reviews lists the latest asks, newest first, for the owner', async () => {
    const s = await setup()
    await turnOn(s)
    const first = await asked(s)
    const second = await asked(s)
    await tap(s, first.code)

    const { asks } = await s.terence.as.query(api.reviews.recentAsks, {
      businessId: s.businessId,
    })
    expect(asks.map((a) => [a.jobId, a.to, a.opens])).toEqual([
      [second.jobId, 'Jane Nguyen', 0],
      [first.jobId, 'Jane Nguyen', 1],
    ])
    await expect(
      s.kevin.as.query(api.reviews.recentAsks, { businessId: s.businessId }),
    ).rejects.toThrow()
  })

  describe('the “How did we go?” page', () => {
    function post(s: Setup, code: string, body: unknown, peek = false) {
      return s.t.fetch(`/r/${code}`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'user-agent': IPHONE,
          ...(peek ? { [REVIEW_LINK_PEEK_HEADER]: '1' } : {}),
        },
        body: JSON.stringify(body),
      })
    }

    function row(s: Setup, code: string) {
      return s.t.run((ctx) =>
        ctx.db
          .query('reviewLinks')
          .withIndex('by_code', (q) => q.eq('code', code))
          .unique(),
      )
    }

    test('opens in place of Google, for this client and job, and the text asks how it went', async () => {
      const s = await setup()
      await turnOn(s, undefined, { asksFirst: true })
      const settings = await s.terence.as.query(api.reviews.settings, {
        businessId: s.businessId,
      })
      expect(settings?.message).toContain('How did we go today?')

      const { jobId, code } = await asked(s)
      const kevins = await sheet(s, s.kevin, jobId)
      expect(kevins?.kind === 'ready' && kevins.body).toContain(
        `How did we go today? It takes ten seconds: http://localhost:3000/r/${code}`,
      )

      const answer = await tap(s, code)
      expect(answer.status).toBe(200)
      expect(answer.headers.get('content-type')).toContain('text/html')
      expect(answer.headers.get('cache-control')).toBe('no-store')
      const csp = answer.headers.get('content-security-policy') ?? ''
      const nonce = /script-src 'nonce-([^']+)'/.exec(csp)?.[1]
      expect(nonce).toBeTruthy()
      const html = await answer.text()
      expect(html).toContain(`<script nonce="${nonce}">`)
      expect(html).toContain('How did we go, Jane?')
      expect(html).toMatch(/General Pest Control · \w{3} \d{1,2} \w{3} · Kevin/)
      expect(html).toContain(`href="${LINK}"`)
      // The tap is counted as before.
      expect(await sheet(s, s.kevin, jobId)).toMatchObject({
        opens: { count: 1 },
      })
    })

    test('keeps the client’s stars and words, and the job sheet shows them', async () => {
      const s = await setup()
      await turnOn(s, undefined, { asksFirst: true })
      const { jobId, code } = await asked(s)

      expect((await post(s, code, { rating: 2 })).status).toBe(204)
      expect(await sheet(s, s.kevin, jobId)).toMatchObject({
        feedback: { rating: 2, words: null, sorry: true, googleAt: null },
      })
      await post(s, code, {
        rating: 2,
        words: '  Still seeing ants in the kitchen. ',
        call: true,
        back: true,
        done: true,
      })
      await post(s, code, { rating: 2, words: 'Ants', google: true })
      await post(s, code, { rating: 2, google: true })
      const read = await sheet(s, s.kevin, jobId)
      expect(read).toMatchObject({
        feedback: {
          rating: 2,
          words: 'Ants',
          wantsCall: true,
          wantsVisit: true,
          sorry: true,
          sortedAt: null,
          canSort: true,
        },
      })
      const kept = await row(s, code)
      // The first tap on Google is kept, not the second.
      expect(kept?.googleAt).toBeDefined()
      expect(kept?.finishedAt).toBeDefined()

      // Kevin follows it up.
      await s.kevin.as.mutation(api.reviews.markSorted, {
        businessId: s.businessId,
        jobId,
        sorted: true,
      })
      expect(await sheet(s, s.kevin, jobId)).toMatchObject({
        feedback: { sortedAt: expect.any(Number) },
      })
      // Jo isn't on the job.
      await expect(
        s.jo.as.mutation(api.reviews.markSorted, {
          businessId: s.businessId,
          jobId,
          sorted: false,
        }),
      ).rejects.toThrow()

      const { asks } = await s.terence.as.query(api.reviews.recentAsks, {
        businessId: s.businessId,
      })
      expect(asks[0]).toMatchObject({ rating: 2, sorry: true, sorted: true })
    })

    test('saves nothing for someone signed in to PestM8 or a link preview, and refuses what isn’t a rating', async () => {
      const s = await setup()
      await turnOn(s, undefined, { asksFirst: true })
      const { code } = await asked(s)

      expect((await post(s, code, { rating: 5 }, true)).status).toBe(204)
      await s.t.fetch(`/r/${code}`, {
        method: 'POST',
        headers: { 'user-agent': IMESSAGE_PREVIEW },
        body: JSON.stringify({ rating: 5 }),
      })
      expect((await row(s, code))?.rating).toBeUndefined()

      for (const bad of [
        { rating: 0 },
        { rating: 6 },
        { rating: 4.5 },
        { rating: '5' },
        { rating: 5, words: 7 },
        { rating: 5, google: 'yes' },
        [5],
        null,
      ]) {
        expect((await post(s, code, bad)).status).toBe(400)
      }
      expect((await post(s, 'Zz9Zz9Zz', { rating: 5 })).status).toBe(400)
      const long = await post(s, code, { rating: 5, words: 'a'.repeat(9000) })
      expect(long.status).toBe(400)
      expect((await row(s, code))?.rating).toBeUndefined()
    })

    describe('the email to the business', () => {
      type Sent = {
        to: Array<string>
        subject: string
        text: string
        key: string
      }
      let sent: Array<Sent>
      let failNext: Array<number>

      async function ready() {
        vi.stubEnv('RESEND_API_KEY', 're_test')
        vi.stubEnv('RESEND_ACCOUNT_FROM_EMAIL', 'noreply@pestm8.com.au')
        sent = []
        failNext = []
        vi.stubGlobal(
          'fetch',
          vi.fn(async (url: string, init: RequestInit) => {
            expect(url).toBe('https://api.resend.com/emails')
            const status = failNext.shift()
            if (status !== undefined) return new Response('busy', { status })
            const body = JSON.parse(String(init.body)) as Omit<Sent, 'key'>
            const headers = new Headers(init.headers)
            sent.push({ ...body, key: headers.get('Idempotency-Key') ?? '' })
            return new Response('{"id":"msg"}', { status: 200 })
          }),
        )
        vi.useFakeTimers()
        const s = await setup()
        await turnOn(s, undefined, { asksFirst: true })
        await s.t.run((ctx) =>
          ctx.db.patch(s.businessId, { email: 'office@coastalpest.test' }),
        )
        return s
      }
      const settle = (s: Setup) =>
        s.t.finishAllScheduledFunctions(vi.runAllTimers)

      afterEach(() => {
        vi.unstubAllEnvs()
        vi.unstubAllGlobals()
        vi.useRealTimers()
      })

      test('goes once for a sorry rating, with their words, and never for a happy one', async () => {
        const s = await ready()
        const happy = await asked(s)
        await post(s, happy.code, { rating: 5, done: true })
        expect((await row(s, happy.code))?.alertQueuedAt).toBeUndefined()

        const unhappy = await asked(s)
        await post(s, unhappy.code, { rating: 1 })
        expect((await row(s, unhappy.code))?.alertQueuedAt).toBeDefined()
        await post(s, unhappy.code, {
          rating: 1,
          words: 'Ants are back',
          call: true,
          done: true,
        })
        await settle(s)
        expect(sent).toHaveLength(1)
        const linkId = (await row(s, unhappy.code))?._id
        expect(sent[0]).toMatchObject({
          to: ['office@coastalpest.test'],
          subject: 'Jane Nguyen rated you 1 of 5 — worth a call',
          key: `review-alert-${linkId}-1`,
        })
        expect(sent[0].text).toContain('“Ants are back”')
        expect(sent[0].text).toContain('They’d like a call.')
        expect(sent[0].text).toContain('Their number: 0412 345 678')
        expect(sent[0].text).toMatch(/Job #\d+ · General Pest Control · /)
        expect(sent[0].text).toContain(
          `http://localhost:3000/${(await s.t.run((ctx) => ctx.db.get(s.businessId)))?.slug}/schedule?jobId=${unhappy.jobId}`,
        )

        // The same again, and Google tapped after: nothing new to tell.
        await post(s, unhappy.code, { rating: 1, google: true })
        await post(s, unhappy.code, { rating: 1, done: true })
        await settle(s)
        expect(sent).toHaveLength(1)
        // Their words stay: an empty box never wipes them.
        expect((await row(s, unhappy.code))?.words).toBe('Ants are back')
      })

      test('words that come after the email go in an update, up to three', async () => {
        const s = await ready()
        const { code } = await asked(s)
        await post(s, code, { rating: 2 })
        await settle(s) // the wait ran out before they pressed Send
        expect(sent).toHaveLength(1)
        expect(sent[0].text).not.toContain('since the last email')

        await post(s, code, { rating: 2, words: 'Roaches again', done: true })
        await settle(s)
        expect(sent).toHaveLength(2)
        expect(sent[1].text).toContain(
          'They’ve changed or added to what they said since the last email.',
        )
        expect(sent[1].text).toContain('“Roaches again”')
        expect(sent[1].key).toMatch(/-2$/)

        await post(s, code, { rating: 1, done: true })
        await post(s, code, { rating: 2, words: 'Still here', done: true })
        await settle(s)
        await post(s, code, { rating: 1, words: 'Call me', done: true })
        await settle(s)
        expect(sent.length).toBe(3)
      })

      test('a rating changed away and back is still told; Resend busy is tried again', async () => {
        const s = await ready()
        const { code } = await asked(s)
        await post(s, code, { rating: 2 })
        await post(s, code, { rating: 5 })
        await settle(s)
        expect(sent).toHaveLength(0)
        expect((await row(s, code))?.alertQueuedAt).toBeUndefined()

        failNext = [503, 429]
        await post(s, code, { rating: 2, done: true })
        await settle(s)
        expect(sent).toHaveLength(1)
        expect(sent[0].key).toMatch(/-1$/)
        const after = await row(s, code)
        expect(after?.alertError).toBeUndefined()
        expect(after?.alertCount).toBe(1)
      })

      test('a sorted rating with something new to follow up is not sorted any more', async () => {
        const s = await ready()
        const { jobId, code } = await asked(s)
        await post(s, code, { rating: 2, words: 'Ants', done: true })
        await s.terence.as.mutation(api.reviews.markSorted, {
          businessId: s.businessId,
          jobId,
          sorted: true,
        })
        expect((await row(s, code))?.sortedAt).toBeDefined()
        await post(s, code, { rating: 2, done: true })
        expect((await row(s, code))?.sortedAt).toBeDefined()
        await post(s, code, { rating: 2, words: 'Ants are back', done: true })
        expect((await row(s, code))?.sortedAt).toBeUndefined()
      })

      test('no email without a way to send it, and nothing queued', async () => {
        const s = await ready()
        vi.stubEnv('RESEND_ACCOUNT_FROM_EMAIL', '')
        const { code } = await asked(s)
        await post(s, code, { rating: 1, done: true })
        await settle(s)
        expect(sent).toHaveLength(0)
        expect((await row(s, code))?.alertQueuedAt).toBeUndefined()
        expect((await row(s, code))?.rating).toBe(1)
      })
    })

    test('the owner changes its words, colours and which ratings see Google', async () => {
      const s = await setup()
      await turnOn(s, undefined, { asksFirst: true })
      const page = {
        thanksFor: [5],
        googleFor: [4, 5],
        buttonColour: '#0f6b3a',
        starColour: '#FFB400',
        background: 'dark' as const,
        emailAbout: 'all' as const,
        words: {
          startHeading: 'G’day {first name}, how was {technician}?',
          google: 'Leave us a review',
          // As the standard: kept as the standard.
          startPrompt: 'Tap a star',
          sorryText: '   ',
        },
      }
      await s.terence.as.mutation(api.reviews.saveReviewPage, {
        businessId: s.businessId,
        page,
      })
      const kept = await s.t.run((ctx) => ctx.db.get(s.businessId))
      // Only what differs from the standard page is kept.
      expect(kept?.reviewPage).toEqual({
        thanksFor: [5],
        googleFor: [4, 5],
        buttonColour: '#0F6B3A',
        background: 'dark',
        emailAbout: 'all',
        words: {
          startHeading: 'G’day {first name}, how was {technician}?',
          google: 'Leave us a review',
        },
      })

      const { code } = await asked(s)
      const html = await (await tap(s, code)).text()
      expect(html).toContain('G’day Jane, how was Kevin?')
      expect(html).toContain('Leave us a review')
      expect(html).toContain('"googleFor":[4,5]')
      expect(html).toContain('"thanksFor":[5]')
      expect(html).toContain('class="bg-dark"')

      for (const [bad, error] of [
        [{ words: { google: '{price}' } }, 'PAGE_UNKNOWN_FILL_IN:google'],
        [{ words: { google: 'x'.repeat(41) } }, 'PAGE_TOO_LONG:google'],
        [{ words: { nope: 'x' } }, 'PAGE_UNKNOWN_WORDS'],
        [{ buttonColour: 'green' }, 'PAGE_COLOUR'],
      ] as const) {
        await expect(
          s.terence.as.mutation(api.reviews.saveReviewPage, {
            businessId: s.businessId,
            page: bad,
          }),
        ).rejects.toThrow(error)
      }
      await expect(
        s.kevin.as.mutation(api.reviews.saveReviewPage, {
          businessId: s.businessId,
          page,
        }),
      ).rejects.toThrow()
    })

    test('escapes what the business and the client wrote', async () => {
      const s = await setup()
      await turnOn(s, undefined, { asksFirst: true })
      await s.t.run((ctx) =>
        ctx.db.patch(s.businessId, { name: 'Coastal <b>Pest</b>' }),
      )
      await s.terence.as.mutation(api.reviews.saveReviewPage, {
        businessId: s.businessId,
        page: { words: { startPrompt: '<script>alert(1)</script>' } },
      })
      const { code } = await asked(s)
      const html = await (await tap(s, code)).text()
      expect(html).not.toContain('<script>alert(1)</script>')
      expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
      expect(html).not.toContain('<b>Pest</b>')
    })

    test('turned off, the link goes straight on to Google again', async () => {
      const s = await setup()
      await turnOn(s, undefined, { asksFirst: true })
      const { code } = await asked(s)
      await turnOn(s)
      const answer = await tap(s, code)
      expect(answer.status).toBe(302)
      expect(answer.headers.get('location')).toBe(LINK)
    })
  })
})
