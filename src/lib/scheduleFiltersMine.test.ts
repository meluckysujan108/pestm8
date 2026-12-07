import { afterEach, describe, expect, test, vi } from 'vitest'
import { hookHarness } from '#/lib/offline/hooks.fixtures'
import { useScheduleFilters } from './scheduleFilters'
import type { ScheduleFilterSearch } from './scheduleFilters'
import type * as React from 'react'

/**
 * The Schedule's filters against the view (Overview, My jobs), wired as
 * src/routes/$businessSlug/schedule.tsx wires them: `defaultStaffId` 'all'
 * for anyone with the view menu, `resetKey` the view and the account, and no
 * person offered in My jobs.
 *
 * Pest M8, Dec 2026: the owner, filtered to Kevin in Overview, came back to
 * My jobs (Back to a day opened from the week, or after switching on another
 * page) showing only the jobs Kevin was also going on, with no filter icon
 * in the week to say why.
 */

vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<typeof React>()),
  ...(await import('#/lib/offline/hooks.fixtures')).hookHarness.hooks,
}))

const TERENCE = 'terence'
const KEVIN = 'kevin'

// Terence's My jobs on a day: two of his own, and one he leads with Kevin
// also going, in the server's order.
const MY_JOBS = [
  {
    _id: 'a',
    status: 'booked' as const,
    jobType: 'General Pest Control',
    assignedMembershipId: TERENCE,
    assigneeName: 'Terence',
    scheduledAt: 1,
    suburb: 'Morley',
  },
  {
    _id: 'shared',
    status: 'booked' as const,
    jobType: 'Termites',
    assignedMembershipId: KEVIN,
    assigneeName: 'Kevin',
    alsoGoing: [{ _id: TERENCE }],
    scheduledAt: 2,
    suburb: 'Inglewood',
  },
  {
    _id: 'b',
    status: 'completed' as const,
    jobType: 'General Pest Control',
    assignedMembershipId: TERENCE,
    assigneeName: 'Terence',
    scheduledAt: 3,
    suburb: 'Bayswater',
  },
]

function mountSchedule(initial: {
  mode: 'everyone' | 'mine'
  search: ScheduleFilterSearch
}) {
  const state = { mode: initial.mode, search: initial.search }
  const writes: Array<ScheduleFilterSearch> = []
  const onSearchChange = (next: ScheduleFilterSearch) => {
    writes.push(next)
    state.search = next
  }
  const view = hookHarness.mount(() =>
    useScheduleFilters({
      jobs: MY_JOBS,
      search: state.search,
      onSearchChange,
      defaultStaffId: 'all',
      resetKey: `${state.mode}:${TERENCE}`,
      offersPerson: state.mode !== 'mine',
    }),
  )
  return { state, writes, view }
}

const ids = (jobs: ReadonlyArray<{ _id: string }>) => jobs.map((j) => j._id)

afterEach(() => hookHarness.mount(() => null).unmount())

describe('a person left in the address, arriving in My jobs', () => {
  test('is no filter: every one of his jobs is there', () => {
    const { view } = mountSchedule({ mode: 'mine', search: { staff: KEVIN } })
    expect(view.current().staffId).toBe('all')
    expect(ids(view.current().filteredJobs)).toEqual(['a', 'shared', 'b'])
  })

  test('is taken out of the address, the rest kept', () => {
    const { writes } = mountSchedule({
      mode: 'mine',
      search: { staff: KEVIN, status: 'booked', service: 'Termites' },
    })
    expect(writes).toEqual([
      { status: 'booked', service: 'Termites', sort: undefined },
    ])
  })

  test('a filter picked there writes no person', () => {
    const { view, writes } = mountSchedule({ mode: 'mine', search: {} })
    view.current().setStatus('booked')
    expect(writes.at(-1)).toEqual({
      status: 'booked',
      staff: undefined,
      service: undefined,
      sort: undefined,
    })
  })

  test('in Overview it still narrows the day to the person', () => {
    const { view, writes } = mountSchedule({
      mode: 'everyone',
      search: { staff: KEVIN },
    })
    expect(view.current().staffId).toBe(KEVIN)
    expect(ids(view.current().filteredJobs)).toEqual(['shared'])
    expect(writes).toEqual([])
  })
})

describe('switching Overview → My jobs on the Schedule', () => {
  test('still starts the filters over, without putting them back', () => {
    const { state, view, writes } = mountSchedule({
      mode: 'everyone',
      search: { staff: KEVIN, status: 'booked' },
    })
    state.mode = 'mine'
    view.rerender()
    expect(view.current().staffId).toBe('all')
    expect(view.current().status).toBe('all')
    expect(writes).toEqual([{ sort: undefined }])
  })
})

describe('the sort by technician, in My jobs', () => {
  test('is by time there, as the sort sheet says', () => {
    const { view } = mountSchedule({
      mode: 'mine',
      search: { sort: 'technician' },
    })
    expect(view.current().sort).toBe('time')
    expect(ids(view.current().filteredJobs)).toEqual(['a', 'shared', 'b'])
  })

  test('stays in the address for Overview, where it is by technician again', () => {
    const { state, view, writes } = mountSchedule({
      mode: 'mine',
      search: { sort: 'technician' },
    })
    expect(writes).toEqual([])
    state.mode = 'everyone'
    view.rerender()
    expect(view.current().sort).toBe('technician')
    // Kevin's run, then Terence's, finished work still last.
    expect(ids(view.current().filteredJobs)).toEqual(['shared', 'a', 'b'])
  })
})
