import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import relay, { METHOD_HEADER, targetOf } from './index'

const env = { UPSTREAM: 'https://example-123.convex.site' }
let calls: Array<{ url: string; init: RequestInit }>
let answer: () => Response

beforeEach(() => {
  calls = []
  answer = () =>
    new Response('<d:multistatus/>', {
      status: 207,
      headers: {
        'Content-Type': 'application/xml; charset=utf-8',
        DAV: '1, 3, addressbook',
      },
    })
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url, init })
      return answer()
    }),
  )
})
afterEach(() => {
  vi.unstubAllGlobals()
})

const phone = (method: string, path: string, init: RequestInit = {}) =>
  new Request(`https://pestm8-contacts.example.workers.dev${path}`, {
    method,
    ...init,
  })

describe('contacts relay', () => {
  test('a PROPFIND goes on as a POST under /carddav, with what the feed reads and nothing else', async () => {
    const res = await relay.fetch(
      phone('PROPFIND', '/dav/addressbooks/dev1/clients/', {
        headers: {
          Authorization: 'Basic ZGV2MTpwdw==',
          Depth: '1',
          'Content-Type': 'text/xml',
          'User-Agent': 'iOS/27.2 (24B115) dataaccessd/1.0',
          Cookie: 'a=b',
          'CF-Connecting-IP': '203.0.113.9',
        },
        body: '<A:propfind xmlns:A="DAV:"/>',
      }),
      env,
    )
    expect(res.status).toBe(207)
    expect(res.headers.get('dav')).toBe('1, 3, addressbook')
    expect(await res.text()).toBe('<d:multistatus/>')

    const [{ url, init }] = calls
    expect(url).toBe(
      'https://example-123.convex.site/carddav/dav/addressbooks/dev1/clients/',
    )
    expect(init.method).toBe('POST')
    expect(init.redirect).toBe('manual')
    const headers = init.headers as Headers
    expect(headers.get(METHOD_HEADER)).toBe('PROPFIND')
    expect(headers.get('authorization')).toBe('Basic ZGV2MTpwdw==')
    expect(headers.get('depth')).toBe('1')
    expect(headers.get('user-agent')).toContain('dataaccessd')
    expect(headers.get('cookie')).toBeNull()
    expect(headers.get('cf-connecting-ip')).toBeNull()
    expect(new TextDecoder().decode(init.body as ArrayBuffer)).toBe(
      '<A:propfind xmlns:A="DAV:"/>',
    )
  })

  test('a redirect comes back for the phone to follow', async () => {
    answer = () =>
      new Response(null, { status: 301, headers: { Location: '/dav/' } })
    const res = await relay.fetch(phone('GET', '/.well-known/carddav'), env)
    expect(res.status).toBe(301)
    expect(res.headers.get('location')).toBe('/dav/')
    expect(calls[0].init.body).toBeNull()
  })

  test('nothing outside /carddav is reachable, however the path is written', async () => {
    for (const path of [
      '/../api/auth/sign-in/email',
      '/%2e%2e/api/auth/sign-in/email',
      '/%2E%2E/xero/callback',
      '/dav%2f..%2f..%2fapi',
      '/..%5capi',
    ]) {
      const res = await relay.fetch(phone('POST', path), env)
      expect([207, 404], path).toContain(res.status)
    }
    // Dot segments are gone before the relay sees the path, so what is left
    // stays under /carddav; an encoded slash or backslash isn't sent at all.
    expect(calls.map((c) => c.url)).toEqual([
      'https://example-123.convex.site/carddav/api/auth/sign-in/email',
      'https://example-123.convex.site/carddav/api/auth/sign-in/email',
      'https://example-123.convex.site/carddav/xero/callback',
    ])
    const raw = { pathname: '/%2e%2e/api/auth' } as URL
    expect(targetOf(env.UPSTREAM, raw)).toBeNull()
  })

  test('HEAD answers without a body', async () => {
    const res = await relay.fetch(phone('HEAD', '/dav/'), env)
    expect(res.status).toBe(207)
    expect(await res.text()).toBe('')
  })

  test('a body too large is refused before it is sent', async () => {
    const res = await relay.fetch(
      phone('REPORT', '/dav/', { body: 'x'.repeat(2 * 1024 * 1024 + 1) }),
      env,
    )
    expect(res.status).toBe(413)
    expect(calls).toEqual([])
  })

  test('PestM8 out of reach is a 502, so the phone tries again later', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Promise.reject(new Error('down'))),
    )
    expect((await relay.fetch(phone('PROPFIND', '/dav/'), env)).status).toBe(
      502,
    )
  })

  test('without an https upstream it is not set up', async () => {
    expect(
      (await relay.fetch(phone('GET', '/dav/'), { UPSTREAM: '' })).status,
    ).toBe(503)
    expect(
      (
        await relay.fetch(phone('GET', '/dav/'), {
          UPSTREAM: 'http://example.convex.site',
        })
      ).status,
    ).toBe(503)
    expect(calls).toEqual([])
  })
})
