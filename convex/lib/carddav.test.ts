import { describe, expect, test } from 'vitest'
import { answerDav, davPaths, hrefsOf, requestedProps } from './carddav'
import { ctagOf } from './contactCard'
import type { DavFeed } from './carddav'

const card = {
  id: 'a',
  etag: '"aa"',
  vcard: 'BEGIN:VCARD\r\nFN:A & B\x0B\x00C\r\nEND:VCARD\r\n',
}
/** What the feed was asked for, per call of `cards`. */
const asked: Array<ReadonlyArray<string>> = []
const feed: DavFeed = {
  handle: 'dev1',
  bookName: 'PestM8',
  book: async () => ({
    ctag: ctagOf([card]),
    entries: [{ id: card.id, etag: card.etag }],
  }),
  cards: async (ids) => {
    asked.push(ids)
    return ids.includes(card.id) ? [card] : []
  },
}
const paths = davPaths('dev1')

describe('carddav', () => {
  test('reads the props iOS asks for, each in its namespace', () => {
    const body =
      '<?xml version="1.0" encoding="UTF-8"?><A:propfind xmlns:A="DAV:"><A:prop><D:getctag xmlns:D="http://calendarserver.org/ns/"/><A:sync-token/></A:prop></A:propfind>'
    expect(requestedProps(body)).toEqual([
      { ns: 'http://calendarserver.org/ns/', name: 'getctag' },
      { ns: 'DAV:', name: 'sync-token' },
    ])
    expect(requestedProps('')).toBeNull()
  })

  test('reads hrefs written with their own namespace', () => {
    expect(
      hrefsOf(
        '<B:href xmlns:B="DAV:">/dav/x/a%20b.vcf</B:href><href>/y.vcf</href>',
      ),
    ).toEqual(['/dav/x/a b.vcf', '/y.vcf'])
  })

  test('a prop the book doesn’t have comes back 404, the rest 200', async () => {
    const res = await answerDav(
      {
        method: 'PROPFIND',
        path: paths.book,
        depth: '0',
        body: '<A:propfind xmlns:A="DAV:"><A:prop><A:sync-token/><A:displayname/></A:prop></A:propfind>',
      },
      feed,
    )
    const text = await res.text()
    expect(res.status).toBe(207)
    expect(text).toContain('<d:displayname>PestM8</d:displayname>')
    expect(text).toMatch(
      /<x:sync-token xmlns:x="DAV:"\/><\/d:prop><d:status>HTTP\/1.1 404/,
    )
  })

  test('a multiget answers each card asked for, escaped, and 404 for one gone', async () => {
    const res = await answerDav(
      {
        method: 'REPORT',
        path: paths.book,
        depth: null,
        body: `<C:addressbook-multiget xmlns:C="urn:ietf:params:xml:ns:carddav"><B:prop xmlns:B="DAV:"><B:getetag/><C:address-data/></B:prop><B:href xmlns:B="DAV:">${paths.card('a')}</B:href><B:href xmlns:B="DAV:">${paths.card('gone')}</B:href></C:addressbook-multiget>`,
      },
      feed,
    )
    const text = await res.text()
    expect(res.status).toBe(207)
    expect(text).toContain('<d:getetag>&quot;aa&quot;</d:getetag>')
    // Escaped, and without what XML can't carry at all.
    expect(text).toContain('FN:A &amp; BC')
    // Only the cards asked for are built, each once.
    expect(asked.at(-1)).toEqual(['a', 'gone'])
    expect(text).toContain(
      `<d:href>${paths.card('gone')}</d:href><d:status>HTTP/1.1 404 Not Found</d:status>`,
    )
  })

  test('a card can be read on its own; anything else is not found', async () => {
    const get = await answerDav(
      { method: 'GET', path: paths.card('a'), depth: null, body: '' },
      feed,
    )
    expect(get.status).toBe(200)
    expect(get.headers.get('etag')).toBe('"aa"')
    const missing = await answerDav(
      { method: 'GET', path: `${paths.book}x.vcf`, depth: null, body: '' },
      feed,
    )
    expect(missing.status).toBe(404)
  })

  test('a card’s path gives its id; any other path gives none', () => {
    expect(paths.idOf(paths.card('k57abc'))).toBe('k57abc')
    expect(paths.idOf(`${paths.book}`)).toBeNull()
    expect(paths.idOf(`${paths.book}.vcf`)).toBeNull()
    expect(paths.idOf(`${paths.book}a/b.vcf`)).toBeNull()
    expect(paths.idOf(davPaths('dev2').card('k57abc'))).toBeNull()
  })

  test('the listing comes from the book alone, without building a card', async () => {
    const before = asked.length
    const res = await answerDav(
      {
        method: 'PROPFIND',
        path: paths.book,
        depth: '1',
        body: '<A:propfind xmlns:A="DAV:"><A:prop><A:getetag/></A:prop></A:propfind>',
      },
      feed,
    )
    const text = await res.text()
    expect(text).toContain(
      `<d:href>${paths.card('a')}</d:href><d:propstat><d:prop><d:getetag>&quot;aa&quot;</d:getetag>`,
    )
    expect(asked.length).toBe(before)
  })
})
