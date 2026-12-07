import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { whoMayStop } from '#/lib/assignees'
import type { ReactNode } from 'react'
import type * as ReactQuery from '@tanstack/react-query'
import type { QueryKey } from '@tanstack/react-query'
import type { Id } from '../../../convex/_generated/dataModel'

/**
 * What the screens say in My jobs where Overview left something behind, or
 * where the viewer has none of their own (Pest M8, Dec 2026): Analytics'
 * filter icon, the Recurring view with nothing of theirs, and a visit of a
 * Recurring Job someone else leads.
 */

// The sheet's contents drawn inline (no router here), to be read with the
// icon that opens it.
vi.mock('#/components/primitives/Sheet', () => ({
  Sheet: ({ children }: { children: ReactNode }) =>
    createElement('div', { 'data-sheet': '' }, children),
}))
vi.mock('#/lib/connectionLog', () => ({ logConnection: () => {} }))
vi.mock('#/lib/useHydrated', () => ({ useHydrated: () => true }))
vi.mock('#/lib/offline/useKept', () => ({
  useReadable: () => true,
  useReadableAll: () => true,
}))
vi.mock('#/lib/weather', () => ({
  useJobsWeather: () => ({
    cellFor: () => ({ status: 'outOfWindow' }),
    showsAny: () => false,
  }),
}))
vi.mock('#/lib/useBusinessDay', () => ({
  useBusinessDay: () => ({
    key: '2026-12-05',
    startOfToday: 1,
    startOfTomorrow: 2,
    timezone: 'Australia/Perth',
  }),
}))

const access = { mode: 'mine' as 'mine' | 'everyone' }
vi.mock('#/lib/access', () => ({
  useAccess: () => ({
    membershipId: 'kevin',
    role: 'subcontractor',
    caps: {},
    actingAs: null,
    expiresAt: null,
    degraded: null,
    view: { mode: access.mode },
    listsEverything: access.mode === 'everyone',
    listsOwnOnly: access.mode === 'mine',
  }),
  useViewMode: () => access.mode,
}))

// Kevin leads no Recurring Job: in My jobs the server reads him none.
const NONE: Record<string, unknown> = {
  'recurrences:services': { services: [], loose: [] },
  'jobs:recurringSummary': { seriesCount: 0, visitCount: 0, horizonDays: 180 },
  'jobs:listRecurring': { jobs: [], seriesCount: 0, horizonDays: 180 },
  'memberships:listForBusiness': [],
}
vi.mock('@tanstack/react-query', async (importOriginal) => {
  const answer = (opts: { queryKey: QueryKey }) => ({
    data: NONE[String(opts.queryKey[1])],
    isError: false,
    error: null,
  })
  return {
    ...(await importOriginal<typeof ReactQuery>()),
    useQuery: answer,
    useSuspenseQuery: answer,
  }
})

const { RecurringView } = await import('./RecurringView')
const { AnalyticsFilterButton } =
  await import('#/components/analytics/AnalyticsFilterButton')

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

beforeEach(() => {
  access.mode = 'mine'
})

describe('Analytics’ filter icon, with a person left from Overview', () => {
  const draw = (offersPeople: boolean) =>
    renderToStaticMarkup(
      createElement(AnalyticsFilterButton, {
        service: undefined,
        staffId: 'kevin',
        services: [{ name: 'General Pest Control', count: 4 }],
        people: [],
        offersPeople,
        onChange: () => {},
      }),
    )

  test('in My jobs counts nothing on and offers no technician', () => {
    // The figures are the viewer's own whatever `?staff=` says.
    const html = draw(false)
    expect(html).toContain('aria-label="Filters"')
    expect(text(html)).not.toContain('Technician')
  })

  test('on the whole business’s figures still says the person is chosen', () => {
    const html = draw(true)
    expect(html).toContain('aria-label="Filters, 1 on"')
    expect(text(html)).toContain('Technician')
  })
})

describe('the Recurring view with none of the viewer’s', () => {
  const draw = (byDate: boolean) =>
    text(
      renderToStaticMarkup(
        createElement(RecurringView, {
          business: {
            _id: 'b1' as Id<'businesses'>,
            slug: 'pest-m8',
            state: 'WA',
            timezone: 'Australia/Perth',
          },
          byDate,
          onByDateChange: () => {},
          onOpenJob: () => {},
        }),
      ),
    )

  test('in My jobs says they are the viewer’s, and where everyone’s are', () => {
    for (const byDate of [false, true]) {
      const words = draw(byDate)
      expect(words).toContain('No Recurring Jobs for you yet')
      // Only those they lead: a Recurring Job's visits are its lead's alone
      // (`recurrences.services`, `withShared: false`).
      expect(words).toContain('Recurring Jobs you lead appear here')
      expect(words).toContain('Overview shows everyone’s')
    }
  })

  test('in Overview is the business’s first Recurring Job to make', () => {
    access.mode = 'everyone'
    for (const byDate of [false, true]) {
      const words = draw(byDate)
      expect(words).toContain('No Recurring Jobs yet')
      expect(words).toContain('Make recurring')
    }
  })
})

describe('a visit of a Recurring Job someone else leads', () => {
  const terence = {
    _id: 'terence' as Id<'memberships'>,
    name: 'Terence',
    role: 'owner' as const,
  }
  const jo = {
    _id: 'jo' as Id<'memberships'>,
    name: 'Jo',
    role: 'contractor' as const,
  }

  test('names its lead where Stop repeating would be refused', () => {
    expect(
      whoMayStop(terence._id, [terence, jo], 'kevin' as Id<'memberships'>),
    ).toBe('Terence leads this Recurring Job — ask them to stop it.')
    expect(whoMayStop(jo._id, [terence, jo])).toBe(
      'Jo leads this Recurring Job — ask them or the business owner to stop it.',
    )
  })

  test('with no name to give, says to ask the owner', () => {
    // A lead since removed from the team, or none.
    expect(whoMayStop('gone' as Id<'memberships'>, [terence])).toBe(
      'Ask the business owner to stop this Recurring Job.',
    )
    expect(whoMayStop(undefined, [terence])).toBe(
      'Ask the business owner to stop this Recurring Job.',
    )
  })

  test('the owner in someone’s account, on his own, is told where to stop it', () => {
    expect(whoMayStop(terence._id, [terence, jo], terence._id)).toBe(
      'You lead this Recurring Job — stop it from Overview or My jobs.',
    )
  })
})
