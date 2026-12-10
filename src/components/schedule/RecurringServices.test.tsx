import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, test } from 'vitest'
import { RecurringServices } from './RecurringServices'
import type { ComponentProps } from 'react'

/**
 * The Recurring Job view by service, asked for one Recurring Job by its id
 * (`?series=`, a "Booked on {client}" panel's Open the Recurring Job, 2c-J
 * J3): that one's card first, whatever the order, and opened; the others
 * as they were.
 */

const TZ = 'Australia/Perth'
const TODAY = Date.UTC(2026, 11, 4, 16)
const DAY = {
  key: '2026-12-05',
  startOfToday: TODAY,
  startOfTomorrow: TODAY + 86_400_000,
  timezone: TZ,
}

type Data = ComponentProps<typeof RecurringServices>['data']

function service(id: string, clientName: string) {
  return {
    _id: id,
    clientName,
    jobType: 'General Pest Control',
    interval: { count: 3, unit: 'month' },
    addressLine: '12 Wattle St',
    suburb: 'Bayswater',
    propertyId: `p-${id}`,
    assignedMembershipId: 'm1',
    active: true,
    anchorDate: TODAY + 30 * 86_400_000,
  }
}

const DATA = {
  services: [service('r-amy', 'Amy Lo'), service('r-jane', 'Jane Nguyen')],
  visits: [],
  loose: [],
} as unknown as Data

const cards = (first?: string) =>
  renderToStaticMarkup(
    <RecurringServices
      data={DATA}
      day={DAY}
      roster={[]}
      businessSlug="demo"
      onOpenJob={() => {}}
      sort="client"
      first={first}
    />,
  )
    .split('<li>')
    .slice(1)

describe('one Recurring Job asked for', () => {
  test('its card first and opened; the others in their order, closed', () => {
    const [jane, amy] = cards('r-jane')
    expect(jane).toContain('Jane Nguyen')
    expect(jane).toContain('aria-expanded="true"')
    expect(jane).toContain('Coming up')
    expect(amy).toContain('Amy Lo')
    expect(amy).toContain('aria-expanded="false"')
  })

  test('none asked for, or one not among them: the order as it was, every card closed', () => {
    for (const asked of [undefined, 'r-gone']) {
      const [amy, jane] = cards(asked)
      expect(amy).toContain('Amy Lo')
      expect(jane).toContain('Jane Nguyen')
      expect(`${amy}${jane}`).not.toContain('aria-expanded="true"')
    }
  })
})

describe('a Recurring Job for something else than its first visit', () => {
  test('its card says what it started with, and when', () => {
    const data = {
      services: [
        {
          ...service('r-morgan', 'J. Morgan'),
          jobType: 'Termite Barrier 12-Month Warranty Inspection',
          interval: { count: 12, unit: 'month' },
          startedWith: {
            jobId: 'j-1042',
            jobType: 'Termite Barrier',
            // 15 Jan 2026, 9am in Perth.
            scheduledAt: Date.UTC(2026, 0, 15, 1),
          },
        },
        service('r-amy', 'Amy Lo'),
      ],
      visits: [],
      loose: [],
    } as unknown as Data
    const html = renderToStaticMarkup(
      <RecurringServices
        data={data}
        day={DAY}
        roster={[]}
        businessSlug="demo"
        onOpenJob={() => {}}
        sort="client"
      />,
    )
    const [amy, morgan] = html.split('<li>').slice(1)
    expect(morgan).toContain('Termite Barrier 12-Month Warranty Inspection')
    expect(morgan).toContain('Started with Termite Barrier, Thu 15 Jan')
    expect(amy).not.toContain('Started with')
  })
})
