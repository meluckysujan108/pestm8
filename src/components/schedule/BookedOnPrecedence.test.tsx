import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, test, vi } from 'vitest'
import { JobCard } from './JobCard'
import { JobBlock } from './WeekView'
import type { JobRow } from './JobCard'

// The Week View reaches the phone's bookings, and so who is signed in,
// which reads a server function: never loaded here.
vi.mock('#/lib/initialState', () => ({ getInitialState: vi.fn() }))

/**
 * Precedence on a card (2c §9.6; 2c-J J3): "Needs a look", then "Booked
 * on {client}". A booking's own card, drawn with its chip (`outbox`),
 * never says "Booked on", flagged or not; a job's card without one does.
 * On the Schedule's card (`JobCard`) and the Week View's block
 * (`JobBlock`) alike.
 */

const JOB: JobRow = {
  _id: 'job-jane',
  jobNumber: 1041,
  jobType: 'General Pest Control',
  price: 18_000,
  scheduledAt: Date.UTC(2026, 11, 5, 1),
  durationMinutes: 60,
  status: 'booked',
  addressLine: '12 Wattle St',
  suburb: 'Bayswater',
  clientName: 'Jane Nguyen',
  assigneeColour: '#0A84FF',
  assigneeName: 'Terence Walsh',
  assignedMembershipId: 'm1',
}

const LOOK = { chip: 'needsLook' as const, lineLive: true, onOpen: () => {} }
const TZ = 'Australia/Perth'

const card = (outbox?: typeof LOOK) =>
  renderToStaticMarkup(
    <JobCard
      job={JOB}
      timezone={TZ}
      onOpen={() => {}}
      outbox={outbox}
      bookedOn
    />,
  )

const block = (outbox?: typeof LOOK) =>
  renderToStaticMarkup(
    <JobBlock
      job={JOB}
      timezone={TZ}
      onOpen={() => {}}
      outbox={outbox}
      bookedOn
    />,
  )

describe('Needs a look, then “Booked on”', () => {
  test.each([
    ['the Schedule’s card', card],
    ['the Week View’s block', block],
  ])('%s: flagged, it says so; with its chip, the chip alone', (_on, draw) => {
    expect(draw()).toContain('Booked on Jane Nguyen')
    const held = draw(LOOK)
    expect(held).toContain('Needs a look')
    expect(held).not.toContain('Booked on')
  })
})
