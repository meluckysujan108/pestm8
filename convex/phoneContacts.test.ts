/// <reference types="vite/client" />
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { api, internal } from './_generated/api'
import { isLinkPreview } from './phoneContactsHttp'
import { phoneState } from './lib/phoneState'
import {
  createActor,
  createBusiness,
  joinBusiness,
  testApp,
} from '../test/harness'
import type { Id } from './_generated/dataModel'
import type { TestActor, TestApp } from '../test/harness'

/**
 * Phone contacts end to end, as an iPhone meets it through the relay
 * (relay/contacts): the set-up link's profile, then the sync iOS 27.2 was
 * seen to make on a real phone (tools/contacts-feed-spike/README.md), every
 * request a POST to /carddav with the phone's method in a header.
 */

const FEED = 'https://contacts.example.test'
const IOS = 'iOS/27.2 (24B115) dataaccessd/1.0'
/** Messages fetching a link for its preview, as seen on a real iPhone. */
const MESSAGES_PREVIEW =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_11_1) AppleWebKit/601.2.4 (KHTML, like Gecko) Version/9.0.1 Safari/601.2.4 facebookexternalhit/1.1 Facebot Twitterbot/1.0'
const SAFARI =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1'
const DAY = 24 * 60 * 60 * 1000
const METHOD = 'X-PestM8-DAV-Method'

beforeEach(() => {
  vi.stubEnv('CONTACTS_FEED_URL', FEED)
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

type Login = { user: string; password: string }

async function dav(
  t: TestApp,
  method: string,
  path: string,
  opts: {
    login?: Login
    depth?: string
    body?: string
    userAgent?: string
  } = {},
): Promise<{ status: number; text: string; headers: Headers }> {
  const headers: Record<string, string> = {
    [METHOD]: method,
    'User-Agent': opts.userAgent ?? IOS,
  }
  if (opts.login) {
    headers.Authorization = `Basic ${btoa(`${opts.login.user}:${opts.login.password}`)}`
  }
  if (opts.depth !== undefined) headers.Depth = opts.depth
  if (opts.body) headers['Content-Type'] = 'text/xml; charset=utf-8'
  const res = await t.fetch(`/carddav${path}`, {
    method: 'POST',
    headers,
    body: opts.body,
  })
  return { status: res.status, text: await res.text(), headers: res.headers }
}

const plist = (xml: string, key: string) =>
  new RegExp(`<key>${key}</key><string>([^<]*)</string>`).exec(xml)?.[1]

async function setUp(owner: TestActor, businessId: Id<'businesses'>) {
  const { url, deviceId } = await owner.as.action(
    api.phoneContacts.createSetupLink,
    { businessId },
  )
  expect(url.startsWith(`${FEED}/profile/`)).toBe(true)
  // The screen ties the link it shows to this row of the list.
  const { phones } = await owner.as.query(api.phoneContacts.list, {
    businessId,
  })
  expect(phones.map((p) => p._id)).toContain(deviceId)
  return url.slice(FEED.length)
}

async function download(
  t: TestApp,
  link: string,
): Promise<Login & { principal: string }> {
  const res = await dav(t, 'GET', link)
  expect(res.status).toBe(200)
  expect(res.headers.get('content-type')).toBe(
    'application/x-apple-aspen-config',
  )
  const principalUrl = plist(res.text, 'CardDAVPrincipalURL')!
  expect(plist(res.text, 'CardDAVHostName')).toBe('contacts.example.test')
  return {
    user: plist(res.text, 'CardDAVUsername')!,
    password: plist(res.text, 'CardDAVPassword')!,
    principal: new URL(principalUrl).pathname,
  }
}

const propfind = (props: string) =>
  `<?xml version="1.0" encoding="UTF-8"?><A:propfind xmlns:A="DAV:"><A:prop>${props}</A:prop></A:propfind>`
const multiget = (hrefs: Array<string>) =>
  `<?xml version="1.0" encoding="UTF-8"?><C:addressbook-multiget xmlns:C="urn:ietf:params:xml:ns:carddav"><B:prop xmlns:B="DAV:"><B:getetag/><C:address-data/></B:prop>${hrefs.map((h) => `<B:href xmlns:B="DAV:">${h}</B:href>`).join('')}</C:addressbook-multiget>`
const unxml = (s: string) =>
  s
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')

/** The whole first sync, in iOS's order: the cards it ends up holding, by
 * client name, with each card's href and ETag. */
async function sync(t: TestApp, login: Login & { principal: string }) {
  expect((await dav(t, 'OPTIONS', login.principal)).status).toBe(200)

  const me = await dav(t, 'PROPFIND', login.principal, {
    login,
    depth: '0',
    body: propfind(
      '<C:addressbook-home-set xmlns:C="urn:ietf:params:xml:ns:carddav"/><A:displayname/>',
    ),
  })
  expect(me.status).toBe(207)
  const home = /<card:addressbook-home-set><d:href>([^<]+)</.exec(me.text)![1]

  const books = await dav(t, 'PROPFIND', home, {
    login,
    depth: '1',
    body: propfind(
      '<A:resourcetype/><A:displayname/><A:current-user-privilege-set/>',
    ),
  })
  expect(books.status).toBe(207)
  const book = `${home}clients/`
  expect(books.text).toContain(`<d:href>${book}</d:href>`)

  const tag = await dav(t, 'PROPFIND', book, {
    login,
    depth: '0',
    body: propfind(
      '<D:getctag xmlns:D="http://calendarserver.org/ns/"/><A:sync-token/>',
    ),
  })
  expect(tag.status).toBe(207)
  const ctag = /<cs:getctag>([^<]+)</.exec(tag.text)![1]

  const list = await dav(t, 'PROPFIND', book, {
    login,
    depth: '1',
    body: propfind('<A:getetag/>'),
  })
  expect(list.status).toBe(207)
  const etags = new Map<string, string>()
  for (const m of list.text.matchAll(
    /<d:href>([^<]+\.vcf)<\/d:href><d:propstat><d:prop><d:getetag>([^<]+)</g,
  )) {
    etags.set(m[1], unxml(m[2]))
  }

  const got = await dav(t, 'REPORT', book, {
    login,
    body: multiget([...etags.keys()]),
  })
  expect(got.status).toBe(207)
  const cards = new Map<string, { href: string; etag: string; vcard: string }>()
  for (const m of got.text.matchAll(
    /<d:href>([^<]+)<\/d:href>[\s\S]*?<d:getetag>([^<]+)<\/d:getetag>[\s\S]*?<card:address-data>([^<]*)<\/card:address-data>/g,
  )) {
    // A card's ETag is the same built alone as in the listing, or the phone
    // would fetch it again at every check.
    expect(unxml(m[2])).toBe(etags.get(m[1]))
    const vcard = unxml(m[3]).replace(/\r\n /g, '')
    const name = /\r\nFN:([^\r]*)/.exec(vcard)![1].replace(/\\(.)/g, '$1')
    cards.set(name, { href: m[1], etag: etags.get(m[1])!, vcard })
  }
  expect(cards.size).toBe(etags.size)
  return { ctag, cards, book }
}

async function addClient(
  t: TestApp,
  businessId: Id<'businesses'>,
  fields: {
    name: string
    kind?: 'person' | 'business'
    phone?: string
    email?: string
    status?: 'active' | 'lead' | 'inactive'
    archived?: true
    binned?: true
    site?: {
      addressLine: string
      suburb: string
      siteContactName?: string
      siteContactPhone?: string
    }
    people?: Array<{
      name: string
      role?: string
      phone?: string
      isPrimary?: true
    }>
    abn?: string
  },
): Promise<Id<'clients'>> {
  return t.run(async (ctx) => {
    const now = Date.now()
    const clientId = await ctx.db.insert('clients', {
      businessId,
      kind: fields.kind ?? 'person',
      name: fields.name,
      phone: fields.phone,
      email: fields.email,
      status: fields.status,
      abn: fields.abn,
      createdAt: Date.UTC(2026, 9, 3, 2),
      updatedAt: now,
      ...(fields.archived ? { archivedAt: now } : {}),
      ...(fields.binned ? { deletedAt: now } : {}),
    })
    if (fields.site) {
      await ctx.db.insert('properties', {
        businessId,
        clientId,
        addressLine: fields.site.addressLine,
        suburb: fields.site.suburb,
        state: 'WA',
        postcode: '6050',
        siteContactName: fields.site.siteContactName,
        siteContactPhone: fields.site.siteContactPhone,
        createdAt: now,
      })
    }
    for (const p of fields.people ?? []) {
      await ctx.db.insert('clientContacts', {
        businessId,
        clientId,
        ...p,
        createdAt: now,
      })
    }
    return clientId
  })
}

describe('phone contacts', () => {
  test('a phone set up from its link gets the business’s clients as cards, and nothing else', async () => {
    const t = testApp()
    const owner = await createActor(t, { email: 'owner@example.com' })
    const { businessId } = await createBusiness(t, owner, 'Coastal Pest')
    const other = await createActor(t, { email: 'other@example.com' })
    const { businessId: elsewhere } = await createBusiness(
      t,
      other,
      'Other Pest',
    )

    await addClient(t, businessId, {
      name: 'Amy Lo',
      phone: '9345 6789 / 0412 345 678',
      email: 'amy@example.com',
      site: { addressLine: '7 Railway Pde', suburb: 'Mount Lawley' },
    })
    await addClient(t, businessId, {
      name: 'Bayswater Realty',
      kind: 'business',
      phone: '08 5550 4321',
      abn: '51824753556',
      site: {
        addressLine: '4 Beaufort St',
        suburb: 'Inglewood',
        siteContactName: 'Ron',
        siteContactPhone: '0491 570 159',
      },
      people: [
        { name: 'Tom Lee', role: 'Property manager', phone: '0491 570 158' },
        {
          name: 'Jane Nguyen',
          role: 'Accounts',
          phone: '0491 570 157',
          isPrimary: true,
        },
      ],
    })
    await addClient(t, businessId, {
      name: 'Lena Lead',
      status: 'lead',
      phone: '0400 111 222',
    })
    await addClient(t, businessId, { name: 'Ian Inactive', status: 'inactive' })
    await addClient(t, businessId, { name: 'Archie Archived', archived: true })
    await addClient(t, businessId, { name: 'Bina Binned', binned: true })
    await addClient(t, elsewhere, { name: 'Otto Other' })

    const link = await setUp(owner, businessId)
    const login = await download(t, link)
    const { cards } = await sync(t, login)

    expect([...cards.keys()].sort()).toEqual(
      ['Amy Lo', 'Bayswater Realty', 'Ian Inactive', 'Lena Lead'].sort(),
    )

    const amy = cards.get('Amy Lo')!.vcard
    expect(amy).toContain('N:Lo;Amy;;;')
    // Two numbers in one field are two, and the local one gets its area code.
    expect(amy).toContain('TEL;type=HOME;type=VOICE;type=pref:08 9345 6789')
    expect(amy).toContain('TEL;type=CELL;type=VOICE:0412 345 678')
    expect(amy).toContain('EMAIL;type=INTERNET;type=pref:amy@example.com')
    expect(amy).toMatch(
      /item\d\.ADR:;;7 Railway Pde;Mount Lawley;WA;6050;Australia/,
    )
    expect(amy).toMatch(
      /item(\d)\.X-ABDATE:2026-10-03\r\nitem\1\.X-ABLabel:In PestM8 since/,
    )
    expect(amy).toMatch(
      /item(\d)\.URL:http:\/\/localhost:3000\/coastal-pest\/clients\?q=Amy%20Lo\r\nitem\1\.X-ABLabel:PestM8/,
    )

    const realty = cards.get('Bayswater Realty')!.vcard
    expect(realty).toContain('ORG:Bayswater Realty')
    expect(realty).toContain('X-ABShowAs:COMPANY')
    // The main contact person first, each number labelled with whose it is.
    expect(realty).toMatch(
      /item1\.TEL;type=VOICE:0491 570 157\r\nitem1\.X-ABLabel:Jane Nguyen \(Accounts\)/,
    )
    expect(realty).toMatch(
      /item2\.TEL;type=VOICE:0491 570 158\r\nitem2\.X-ABLabel:Tom Lee \(Property manager\)/,
    )
    expect(realty).toMatch(
      /TEL;type=VOICE:0491 570 159\r\nitem\d\.X-ABLabel:Ron \(site\)/,
    )
    // Never the ABN.
    expect(realty).not.toContain('51824753556')
    expect(realty).not.toContain('51 824 753 556')
  })

  test('a second tap on the link works; the first install keeps its password and closes the link', async () => {
    const t = testApp()
    const owner = await createActor(t, { email: 'owner@example.com' })
    const { businessId } = await createBusiness(t, owner)
    await addClient(t, businessId, { name: 'Amy Lo' })

    const link = await setUp(owner, businessId)
    const first = await download(t, link)
    const second = await download(t, link)
    expect(second.user).toBe(first.user)
    expect(second.password).not.toBe(first.password)

    const before = await owner.as.query(api.phoneContacts.list, { businessId })
    expect(before.phones.map((p) => phoneState(p, Date.now()))).toEqual([
      'waiting',
    ])

    // The second download is the one installed.
    expect((await sync(t, second)).cards.has('Amy Lo')).toBe(true)
    const book = `/dav/principals/${second.user}/`
    expect(
      (await dav(t, 'PROPFIND', book, { login: first, depth: '0' })).status,
    ).toBe(401)
    expect((await dav(t, 'GET', link)).status).toBe(410)

    const after = await owner.as.query(api.phoneContacts.list, { businessId })
    expect(after.phones).toMatchObject([{ device: 'iPhone or iPad, iOS 27.2' }])
    expect(phoneState(after.phones[0], Date.now())).toBe('installed')
    // An installed phone has no link or install window left to show.
    expect(after.phones[0].linkOpenUntil).toBeUndefined()
    expect(after.phones[0].installBy).toBeUndefined()
  })

  test('a link not downloaded in time is closed', async () => {
    const t = testApp()
    const owner = await createActor(t, { email: 'owner@example.com' })
    const { businessId } = await createBusiness(t, owner)
    const link = await setUp(owner, businessId)
    await t.run(async (ctx) => {
      const row = await ctx.db.query('phoneContactDevices').first()
      await ctx.db.patch(row!._id, { setupExpiresAt: Date.now() - 1 })
    })
    expect((await dav(t, 'GET', link)).status).toBe(410)
    expect(
      (await dav(t, 'GET', '/profile/not-a-real-link-at-all-000')).status,
    ).toBe(410)
  })

  test('no password, a wrong one, or another device’s path is refused', async () => {
    const t = testApp()
    const owner = await createActor(t, { email: 'owner@example.com' })
    const { businessId } = await createBusiness(t, owner)
    const login = await download(t, await setUp(owner, businessId))
    const book = `/dav/addressbooks/${login.user}/clients/`

    const none = await dav(t, 'PROPFIND', book, { depth: '1' })
    expect(none.status).toBe(401)
    expect(none.headers.get('www-authenticate')).toContain('Basic')
    expect(
      (
        await dav(t, 'PROPFIND', book, {
          login: { ...login, password: 'nope' },
          depth: '1',
        })
      ).status,
    ).toBe(401)
    expect(
      (
        await dav(t, 'PROPFIND', book, {
          login: { ...login, user: 'someone' },
          depth: '1',
        })
      ).status,
    ).toBe(401)
    expect(
      (
        await dav(t, 'PROPFIND', '/dav/addressbooks/someone-else/clients/', {
          login,
          depth: '1',
        })
      ).status,
    ).toBe(403)
    expect((await dav(t, 'PROPFIND', book, { login, depth: '1' })).status).toBe(
      207,
    )
  })

  test('a phone can’t change a client', async () => {
    const t = testApp()
    const owner = await createActor(t, { email: 'owner@example.com' })
    const { businessId } = await createBusiness(t, owner)
    await addClient(t, businessId, { name: 'Amy Lo' })
    const login = await download(t, await setUp(owner, businessId))
    const { cards } = await sync(t, login)
    const { href } = cards.get('Amy Lo')!

    for (const method of ['PUT', 'DELETE', 'PROPPATCH']) {
      const res = await dav(t, method, href, {
        login,
        body: 'BEGIN:VCARD\r\nFN:Amy Hacked\r\nEND:VCARD\r\n',
      })
      expect(res.status).toBe(403)
    }
    expect((await sync(t, login)).cards.has('Amy Lo')).toBe(true)
  })

  test('a changed client changes only its own card, and the book’s tag', async () => {
    const t = testApp()
    const owner = await createActor(t, { email: 'owner@example.com' })
    const { businessId } = await createBusiness(t, owner)
    const amy = await addClient(t, businessId, {
      name: 'Amy Lo',
      phone: '0412 345 678',
    })
    await addClient(t, businessId, { name: 'Sam Wu', phone: '0491 570 156' })
    const login = await download(t, await setUp(owner, businessId))

    const before = await sync(t, login)
    await t.run((ctx) => ctx.db.patch(amy, { phone: '0412 999 999' }))
    const after = await sync(t, login)

    expect(after.ctag).not.toBe(before.ctag)
    expect(after.cards.get('Amy Lo')!.etag).not.toBe(
      before.cards.get('Amy Lo')!.etag,
    )
    expect(after.cards.get('Sam Wu')!.etag).toBe(
      before.cards.get('Sam Wu')!.etag,
    )
    expect(after.cards.get('Amy Lo')!.vcard).toContain('0412 999 999')
  })

  test('removing the phone, or the owner stopping being one, signs it out', async () => {
    const t = testApp()
    const owner = await createActor(t, { email: 'owner@example.com' })
    const { businessId, ownerMembershipId } = await createBusiness(t, owner)
    const login = await download(t, await setUp(owner, businessId))
    const book = `/dav/addressbooks/${login.user}/clients/`
    expect((await dav(t, 'PROPFIND', book, { login, depth: '0' })).status).toBe(
      207,
    )

    await t.run((ctx) => ctx.db.patch(ownerMembershipId, { status: 'removed' }))
    expect((await dav(t, 'PROPFIND', book, { login, depth: '0' })).status).toBe(
      401,
    )
    await t.run((ctx) => ctx.db.patch(ownerMembershipId, { status: 'active' }))
    expect((await dav(t, 'PROPFIND', book, { login, depth: '0' })).status).toBe(
      207,
    )

    const { phones } = await owner.as.query(api.phoneContacts.list, {
      businessId,
    })
    await owner.as.mutation(api.phoneContacts.remove, {
      businessId,
      deviceId: phones[0]._id,
    })
    expect((await dav(t, 'PROPFIND', book, { login, depth: '0' })).status).toBe(
      401,
    )
    const audit = await t.run((ctx) => ctx.db.query('auditLog').collect())
    expect(audit.map((a) => a.action)).toEqual([
      'phone_contacts.link_made',
      'phone_contacts.installed',
      'phone_contacts.removed',
    ])
  })

  test('only the owner makes a link, lists phones or removes one', async () => {
    const t = testApp()
    const owner = await createActor(t, { email: 'owner@example.com' })
    const member = await createActor(t, { email: 'member@example.com' })
    const { businessId } = await createBusiness(t, owner)
    await joinBusiness(t, owner, member, businessId, 'contractor')

    await expect(
      member.as.action(api.phoneContacts.createSetupLink, { businessId }),
    ).rejects.toThrow(/NO_ACCESS/)
    await expect(
      member.as.query(api.phoneContacts.list, { businessId }),
    ).rejects.toThrow(/NO_ACCESS/)

    await download(t, await setUp(owner, businessId))
    const { phones } = await owner.as.query(api.phoneContacts.list, {
      businessId,
    })
    await expect(
      member.as.mutation(api.phoneContacts.remove, {
        businessId,
        deviceId: phones[0]._id,
      }),
    ).rejects.toThrow(/NO_ACCESS/)
  })

  test('the well-known address points a phone at the feed', async () => {
    const t = testApp()
    const res = await t.fetch('/carddav/.well-known/carddav', {
      method: 'POST',
      headers: { [METHOD]: 'PROPFIND' },
      redirect: 'manual',
    })
    expect(res.status).toBe(301)
    expect(res.headers.get('location')).toBe('/dav/')
  })

  test('a deployment without CONTACTS_FEED_URL answers nothing and makes no link', async () => {
    vi.stubEnv('CONTACTS_FEED_URL', '')
    const t = testApp()
    const owner = await createActor(t, { email: 'owner@example.com' })
    const { businessId } = await createBusiness(t, owner)
    expect((await dav(t, 'OPTIONS', '/dav/')).status).toBe(404)
    await expect(
      owner.as.action(api.phoneContacts.createSetupLink, { businessId }),
    ).rejects.toThrow(/PHONE_CONTACTS_NOT_CONFIGURED/)
    const { configured } = await owner.as.query(api.phoneContacts.list, {
      businessId,
    })
    expect(configured).toBe(false)
  })

  test('a profile downloaded in time may wait a day to be installed, not longer', async () => {
    const t = testApp()
    const owner = await createActor(t, { email: 'owner@example.com' })
    const { businessId } = await createBusiness(t, owner)
    await addClient(t, businessId, { name: 'Amy Lo' })
    /** The link's window closing, as `closeSetup` does when it's due. */
    const closeLink = (handle: string) =>
      t.run(async (ctx) => {
        const row = await ctx.db
          .query('phoneContactDevices')
          .withIndex('by_handle', (q) => q.eq('handle', handle))
          .unique()
        await ctx.db.patch(row!._id, {
          setupTokenHash: undefined,
          setupExpiresAt: Date.now() - 1,
        })
      })

    // Downloaded, then the link closed: still installable, and making
    // another link doesn't throw it away.
    const late = await download(t, await setUp(owner, businessId))
    await closeLink(late.user)
    await setUp(owner, businessId)
    const states = await owner.as.query(api.phoneContacts.list, { businessId })
    expect(states.phones.map((p) => phoneState(p, Date.now())).sort()).toEqual([
      'downloaded',
      'waiting',
    ])
    expect((await sync(t, late)).cards.has('Amy Lo')).toBe(true)

    // Downloaded and left for more than a day: refused, and shown as such.
    const stale = await download(t, await setUp(owner, businessId))
    await closeLink(stale.user)
    await t.run(async (ctx) => {
      const row = (await ctx.db.query('phoneContactDevices').collect()).find(
        (d) => d.handle === stale.user,
      )!
      await ctx.db.patch(row._id, { createdAt: Date.now() - DAY - 1 })
    })
    const book = `/dav/addressbooks/${stale.user}/clients/`
    expect(
      (await dav(t, 'PROPFIND', book, { login: stale, depth: '0' })).status,
    ).toBe(401)
    const after = await owner.as.query(api.phoneContacts.list, { businessId })
    expect(after.phones.map((p) => phoneState(p, Date.now())).sort()).toEqual([
      'expired',
      'installed',
      'waiting',
    ])
  })

  test('a link check (HEAD) or a messaging app’s preview hands out no password', async () => {
    const t = testApp()
    const owner = await createActor(t, { email: 'owner@example.com' })
    const { businessId } = await createBusiness(t, owner)
    const link = await setUp(owner, businessId)

    for (let i = 0; i < 6; i++) {
      const head = await dav(t, 'HEAD', link)
      expect(head.status).toBe(200)
      expect(head.text).toBe('')
      const preview = await dav(t, 'GET', link, {
        userAgent: MESSAGES_PREVIEW,
      })
      expect(preview.status).toBe(200)
      expect(preview.headers.get('content-type')).toContain('text/html')
      expect(preview.text).toContain('Open this link in Safari')
      expect(preview.text).not.toContain('CardDAVPassword')
    }
    const row = await t.run((ctx) =>
      ctx.db.query('phoneContactDevices').first(),
    )
    expect(row!.setupSecretHashes ?? []).toEqual([])

    // The five real downloads are all still there, and a sixth isn't.
    for (let i = 0; i < 5; i++) {
      const res = await dav(t, 'GET', link, { userAgent: SAFARI })
      expect(res.text).toContain('CardDAVPassword')
    }
    expect((await dav(t, 'GET', link, { userAgent: SAFARI })).status).toBe(410)
    expect((await dav(t, 'HEAD', link)).status).toBe(410)

    // Used up, the list stops saying when the link closes: the row is a
    // profile waiting to be installed, not a link waiting for a phone.
    const { phones } = await owner.as.query(api.phoneContacts.list, {
      businessId,
    })
    expect(phones[0].linkOpenUntil).toBeUndefined()
    expect(phoneState(phones[0], Date.now())).toBe('downloaded')

    expect(isLinkPreview(SAFARI)).toBe(false)
    expect(isLinkPreview(IOS)).toBe(false)
    expect(isLinkPreview('WhatsApp/2.24.1.78 i')).toBe(true)
    expect(isLinkPreview('Slackbot-LinkExpanding 1.0')).toBe(true)
  })

  test('whoever added a phone is emailed when it first signs in, once', async () => {
    vi.useFakeTimers()
    vi.stubEnv('RESEND_API_KEY', 're_test')
    vi.stubEnv('RESEND_ACCOUNT_FROM_EMAIL', 'noreply@pestm8.com.au')
    const sent: Array<{ to: Array<string>; subject: string; text: string }> = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_input: unknown, init?: RequestInit) => {
        sent.push(JSON.parse(String(init?.body)))
        return new Response(JSON.stringify({ id: `msg_${sent.length}` }))
      }),
    )
    const t = testApp()
    const owner = await createActor(t, { email: 'owner@example.com' })
    const { businessId } = await createBusiness(t, owner, 'Coastal Pest')
    const login = await download(t, await setUp(owner, businessId))
    await sync(t, login)
    await sync(t, login)
    await t.finishAllScheduledFunctions(vi.runAllTimers)

    expect(sent).toHaveLength(1)
    const [email] = sent
    expect(email.to).toEqual(['owner@example.com'])
    expect(email.subject).toBe(
      'A device now has Coastal Pest’s clients as contacts',
    )
    expect(email.text).toContain(
      'Your PestM8 account added a device to Coastal Pest’s phone contacts on ',
    )
    expect(email.text).toContain(': iPhone or iPad, iOS 27.2.')
    expect(email.text).toContain('That signs every phone out too.')
    expect(email.text).toContain('http://localhost:3000/coastal-pest/settings')
    expect(email.text).not.toMatch(/reply to this|email us|get in touch/i)

    // The installed phone outlived every scheduled clean-up.
    expect(
      (await dav(t, 'PROPFIND', login.principal, { login, depth: '0' })).status,
    ).toBe(207)
  })

  test('a password reset signs out every phone the person added', async () => {
    const t = testApp()
    const owner = await createActor(t, { email: 'owner@example.com' })
    const { businessId } = await createBusiness(t, owner)
    const { businessId: second } = await createBusiness(t, owner, 'Second Pest')
    const one = await download(t, await setUp(owner, businessId))
    const two = await download(t, await setUp(owner, second))
    await sync(t, one)
    await sync(t, two)

    await t.mutation(internal.phoneContacts.signOutPhones, {
      userId: owner.userId,
    })
    for (const login of [one, two]) {
      expect(
        (await dav(t, 'PROPFIND', login.principal, { login, depth: '0' }))
          .status,
      ).toBe(401)
    }
    const audit = await t.run((ctx) => ctx.db.query('auditLog').collect())
    expect(
      audit
        .filter((a) => a.action === 'phone_contacts.removed')
        .map((a) => a.meta),
    ).toEqual([
      { installed: true, reason: 'password_reset' },
      { installed: true, reason: 'password_reset' },
    ])
  })

  test('a multiget never gives another business’s client, or one no longer in the book', async () => {
    const t = testApp()
    const owner = await createActor(t, { email: 'owner@example.com' })
    const { businessId } = await createBusiness(t, owner)
    const other = await createActor(t, { email: 'other@example.com' })
    const { businessId: elsewhere } = await createBusiness(t, other, 'Other')
    const amy = await addClient(t, businessId, { name: 'Amy Lo' })
    const binned = await addClient(t, businessId, {
      name: 'Bina Binned',
      binned: true,
    })
    const otto = await addClient(t, elsewhere, { name: 'Otto Other' })
    const login = await download(t, await setUp(owner, businessId))
    const { book } = await sync(t, login)

    const res = await dav(t, 'REPORT', book, {
      login,
      body: multiget(
        [amy, binned, otto, 'not-an-id'].map((id) => `${book}${id}.vcf`),
      ),
    })
    expect(res.status).toBe(207)
    expect(res.text).toContain('Amy Lo')
    expect(res.text).not.toContain('Bina Binned')
    expect(res.text).not.toContain('Otto Other')
    expect(res.text.match(/HTTP\/1.1 404 Not Found/g)).toHaveLength(3)
    expect((await dav(t, 'GET', `${book}${otto}.vcf`, { login })).status).toBe(
      404,
    )
  })

  test('a book of more cards than are read one by one syncs whole, with the same tags', async () => {
    const t = testApp()
    const owner = await createActor(t, { email: 'owner@example.com' })
    const { businessId } = await createBusiness(t, owner)
    await t.run(async (ctx) => {
      for (let i = 0; i < 130; i++) {
        await ctx.db.insert('clients', {
          businessId,
          kind: 'person',
          name: `Client ${String(i).padStart(3, '0')}`,
          phone: '0412 345 678',
          createdAt: Date.UTC(2026, 9, 3, 2) + i,
          updatedAt: Date.now(),
        })
      }
    })
    const login = await download(t, await setUp(owner, businessId))
    // sync checks every card's ETag against the listing's.
    const { cards } = await sync(t, login)
    expect(cards.size).toBe(130)
  })
})
