import { describe, expect, test } from 'vitest'
import { contactCard, ctagOf, etagOf, fold } from './contactCard'
import type { CardClient } from './contactCard'

const base: CardClient = {
  id: 'c1',
  kind: 'person',
  name: 'Sam Wu',
  sites: [],
  people: [],
  sinceDay: '2026-10-03',
}
const biz = { name: 'Coastal Pest', state: 'WA' }

const lines = (vcard: string) => vcard.replace(/\r\n /g, '').split('\r\n')

describe('contactCard', () => {
  test('a card is vCard 3.0 with CRLF line ends, its UID the client’s', () => {
    const { vcard } = contactCard(base, biz)
    expect(vcard.startsWith('BEGIN:VCARD\r\nVERSION:3.0\r\n')).toBe(true)
    expect(vcard.endsWith('END:VCARD\r\n')).toBe(true)
    expect(lines(vcard)).toContain('UID:pestm8-c1')
  })

  test('text that would break a line or a field is escaped', () => {
    const { vcard } = contactCard(
      { ...base, name: 'Lo, Amy; Jr\nthe second' },
      biz,
    )
    expect(lines(vcard)).toContain('FN:Lo\\, Amy\\; Jr the second')
  })

  test('long lines fold at 75 bytes without splitting a character', () => {
    const name = 'Ŝ'.repeat(60)
    const { vcard } = contactCard({ ...base, name }, biz)
    for (const line of vcard.split('\r\n')) {
      expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75)
    }
    expect(lines(vcard)).toContain(`FN:${name}`)
  })

  test('folding counts bytes as TextEncoder does, without calling it', () => {
    // The fold before Dec 2026, which encoded every character: too slow for a
    // whole book in one query, so kept here only as the reference.
    const reference = (line: string) => {
      const enc = new TextEncoder()
      const out: Array<string> = []
      let cur = ''
      let bytes = 0
      for (const ch of line) {
        const n = enc.encode(ch).length
        if (bytes + n > (out.length ? 74 : 75)) {
          out.push(cur)
          cur = ''
          bytes = 0
        }
        cur += ch
        bytes += n
      }
      out.push(cur)
      return out.join('\r\n ')
    }
    const samples = [
      '',
      'FN:Sam Wu',
      'x'.repeat(75),
      'x'.repeat(76),
      'x'.repeat(300),
      'é'.repeat(80),
      'a' + 'é'.repeat(40),
      '日本語'.repeat(30),
      '🐜'.repeat(25),
      `NOTE:${'a'.repeat(73)}🐜b`,
      `lone ${'\ud800'.repeat(30)} surrogate`,
      'mixed: Ŝ日🐜 '.repeat(12),
    ]
    for (const line of samples) expect(fold(line)).toBe(reference(line))
  })

  test('no TextEncoder is made while building a card', () => {
    const Real = globalThis.TextEncoder
    let made = 0
    globalThis.TextEncoder = class extends Real {
      constructor() {
        super()
        made += 1
      }
    }
    try {
      contactCard(
        { ...base, name: 'Ŝ'.repeat(60), email: 'a'.repeat(90) + '@x.au' },
        biz,
      )
    } finally {
      globalThis.TextEncoder = Real
    }
    expect(made).toBe(0)
  })

  test('a number nobody could read is kept as typed', () => {
    const { vcard } = contactCard({ ...base, phone: 'ask at the office' }, biz)
    expect(lines(vcard)).toContain(
      'TEL;type=HOME;type=VOICE;type=pref:ask at the office',
    )
  })

  test('a 1300 number and a foreign one are written to be dialled', () => {
    const { vcard } = contactCard(
      { ...base, phone: '1300 123 456, +64 21 555 1234' },
      biz,
    )
    expect(lines(vcard)).toContain(
      'TEL;type=HOME;type=VOICE;type=pref:1300 123 456',
    )
    expect(lines(vcard)).toContain('TEL;type=HOME;type=VOICE:+64215551234')
  })

  test('a person’s site contact isn’t on their card', () => {
    const { vcard } = contactCard(
      {
        ...base,
        sites: [
          {
            addressLine: '1 A St',
            suburb: 'Perth',
            state: 'WA',
            postcode: '6000',
          },
        ],
      },
      biz,
    )
    expect(lines(vcard)).toContain('item1.X-ABLabel:Site')
  })

  test('no link without an app address, and no date when there is none', () => {
    const { vcard } = contactCard({ ...base, sinceDay: '' }, biz)
    expect(vcard).not.toContain('URL')
    expect(vcard).not.toContain('X-ABDATE')
  })

  test('the ETag is the same for the same card and changes with it', () => {
    expect(contactCard(base, biz).etag).toBe(contactCard(base, biz).etag)
    expect(
      contactCard({ ...base, email: 'sam@example.com' }, biz).etag,
    ).not.toBe(contactCard(base, biz).etag)
    expect(etagOf('a')).toMatch(/^"[0-9a-f]{16}"$/)
  })

  test('the book’s tag changes when a card comes, goes or changes', () => {
    const a = { id: 'a', etag: '"1"' }
    const b = { id: 'b', etag: '"2"' }
    expect(ctagOf([a, b])).toBe(ctagOf([a, b]))
    expect(ctagOf([a])).not.toBe(ctagOf([a, b]))
    expect(ctagOf([a, { ...b, etag: '"3"' }])).not.toBe(ctagOf([a, b]))
  })

  test('a local number takes the first state filled in, not an empty one', () => {
    const { vcard } = contactCard(
      {
        ...base,
        kind: 'business',
        name: 'Harbour Strata',
        phone: '9345 6789',
        office: {
          addressLine: '1 Pitt St',
          suburb: 'Sydney',
          state: '',
          postcode: '',
        },
        sites: [
          {
            addressLine: '2 Bay Rd',
            suburb: 'Manly',
            state: ' ',
            postcode: '2095',
          },
        ],
      },
      { name: 'Coastal Pest', state: 'NSW' },
    )
    expect(lines(vcard)).toContain(
      'TEL;type=WORK;type=VOICE;type=pref:02 9345 6789',
    )
  })

  test('a control character never reaches a card; a break of any kind is a space', () => {
    const { vcard } = contactCard(
      {
        ...base,
        name: 'Acme\vPty\u0000 Ltd',
        email: 'a\u0007@example.com',
      },
      biz,
    )
    expect(lines(vcard)).toContain('FN:Acme Pty Ltd')
    expect(lines(vcard)).toContain(
      'EMAIL;type=INTERNET;type=pref:a@example.com',
    )
    expect(vcard.replace(/\r\n/g, '')).not.toMatch(/\p{Cc}/u)
  })
})
