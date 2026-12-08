import { describe, expect, test } from 'vitest'
import {
  goingAlong,
  goingAlongCount,
  listOfIn,
  personOnRows,
  sharedWithNote,
} from './jobPeople'
import { offersPersonIn } from './access'

/**
 * A job one person leads with another also going, as on a customer's
 * account (Dec 2026): the owner leads 39 jobs his subcontractor also goes
 * on, and on the subcontractor's phone each read as the owner's job that
 * had leaked into My jobs.
 */

const TERENCE = { _id: 'm_terence', name: 'Terence Van Der Walt' }
const KEVIN = { _id: 'm_kevin', name: 'Kevin Edgar' }
const SAM = { _id: 'm_sam', name: 'Sam Lee' }
const BLUE = '#2563EB'
const PINK = '#DB2777'
const GREEN = '#16A34A'

const job = (
  lead: { _id: string; name: string },
  colour: string,
  alsoGoing: Array<{ _id: string; name: string; colour: string }> = [],
) => ({
  assignedMembershipId: lead._id,
  assigneeName: lead.name,
  assigneeColour: colour,
  alsoGoing,
})

const shared = job(TERENCE, BLUE, [{ ...KEVIN, colour: PINK }])
const kevinsOwn = job(KEVIN, PINK)
const samsWithKevin = job(SAM, GREEN, [{ ...KEVIN, colour: PINK }])

const access = (
  over: Partial<Parameters<typeof listOfIn>[0]> = {},
): Parameters<typeof listOfIn>[0] => ({
  membershipId: KEVIN._id,
  actingAs: null,
  view: { mode: 'mine' },
  ...over,
})

describe('whose list it is', () => {
  test('My jobs is yours', () => {
    expect(listOfIn(access())).toEqual({
      membershipId: KEVIN._id,
      name: null,
    })
  })

  test('a subcontractor who sees only their own, with no view to choose, is theirs', () => {
    expect(listOfIn(access({ view: null, listsOwnOnly: true }))).toEqual({
      membershipId: KEVIN._id,
      name: null,
    })
    // Seeing everyone's, with no view to choose: nobody's until chosen.
    expect(listOfIn(access({ view: null, listsOwnOnly: false }))).toBeNull()
  })

  test('someone else’s account is theirs, by first name', () => {
    expect(
      listOfIn(
        access({
          membershipId: TERENCE._id,
          view: { mode: 'account' },
          actingAs: { membershipId: KEVIN._id, name: KEVIN.name },
        }),
      ),
    ).toEqual({ membershipId: KEVIN._id, name: 'Kevin' })
  })

  test('Overview is nobody’s, until a person is chosen', () => {
    const overview = access({
      membershipId: TERENCE._id,
      view: { mode: 'everyone' },
    })
    expect(listOfIn(overview)).toBeNull()
    expect(
      listOfIn(overview, { membershipId: KEVIN._id, name: KEVIN.name }),
    ).toEqual({ membershipId: KEVIN._id, name: 'Kevin' })
    // Choosing yourself reads as you.
    expect(
      listOfIn(overview, { membershipId: TERENCE._id, name: TERENCE.name }),
    ).toEqual({ membershipId: TERENCE._id, name: null })
  })
})

describe('the card on a job someone else leads', () => {
  test('in My jobs: “Terence leads · you’re going too”, both colours', () => {
    expect(goingAlong(shared, listOfIn(access()))).toEqual({
      line: 'Terence leads · you’re going too',
      parts: ['Terence leads', 'you’re going too'],
      leadColour: BLUE,
      ownColour: PINK,
    })
  })

  test('in his account, or under his name in Overview: “Kevin’s going too”', () => {
    expect(
      goingAlong(shared, { membershipId: KEVIN._id, name: 'Kevin' })?.line,
    ).toBe('Terence leads · Kevin’s going too')
  })

  test('nothing on his own jobs, on jobs he isn’t on, or in Overview', () => {
    const mine = listOfIn(access())
    expect(goingAlong(kevinsOwn, mine)).toBeNull()
    expect(goingAlong(job(TERENCE, BLUE), mine)).toBeNull()
    expect(goingAlong(shared, null)).toBeNull()
    // The lead's own list: it is his job.
    expect(
      goingAlong(shared, { membershipId: TERENCE._id, name: null }),
    ).toBeNull()
  })

  test('a lead with no name to hand is still someone else', () => {
    const nameless = { ...shared, assigneeName: undefined }
    const mine = listOfIn(access())
    expect(goingAlong(nameless, mine)?.line).toBe(
      'Someone else leads · you’re going too',
    )
    expect(goingAlongCount([nameless], mine)).toBe('1 with someone else')
    expect(sharedWithNote([nameless], KEVIN._id)).toBe('1 with someone else')
    // Two leads, one of them nameless, are others.
    expect(goingAlongCount([nameless, samsWithKevin], mine)).toBe(
      '2 with others',
    )
  })

  test('the day counts them by who leads', () => {
    const mine = listOfIn(access())
    expect(goingAlongCount([kevinsOwn], mine)).toBeNull()
    expect(goingAlongCount([kevinsOwn, shared], mine)).toBe('1 with Terence')
    expect(goingAlongCount([shared, shared], mine)).toBe('2 with Terence')
    expect(goingAlongCount([shared, samsWithKevin], mine)).toBe('2 with others')
    expect(goingAlongCount([shared], null)).toBeNull()
  })
})

describe('the Technician filter says who a person’s shared jobs are with', () => {
  test('“1 with Kevin” under Terence, “1 with Terence” under Kevin', () => {
    const day = [shared, kevinsOwn, job(TERENCE, BLUE)]
    expect(sharedWithNote(day, TERENCE._id)).toBe('1 with Kevin')
    expect(sharedWithNote(day, KEVIN._id)).toBe('1 with Terence')
  })

  test('more than one other person is “others”; none is nothing', () => {
    expect(sharedWithNote([shared, samsWithKevin], KEVIN._id)).toBe(
      '2 with others',
    )
    expect(sharedWithNote([kevinsOwn], KEVIN._id)).toBeNull()
    expect(sharedWithNote([shared], SAM._id)).toBeNull()
  })
})

test('a person is named from the rows, as lead or as going along', () => {
  expect(personOnRows([shared], TERENCE._id)).toEqual({
    membershipId: TERENCE._id,
    name: TERENCE.name,
  })
  expect(personOnRows([shared], KEVIN._id)).toEqual({
    membershipId: KEVIN._id,
    name: KEVIN.name,
  })
  expect(personOnRows([shared], SAM._id)).toBeNull()
})

test('a list’s filters offer a person only in Overview, in your own account', () => {
  expect(offersPersonIn({ view: { mode: 'everyone' }, actingAs: null })).toBe(
    true,
  )
  expect(offersPersonIn({ view: { mode: 'mine' }, actingAs: null })).toBe(false)
  // Someone else's account lists their own work (convex/lib/actor.ts).
  const inKevins = { membershipId: KEVIN._id as never, name: KEVIN.name }
  expect(
    offersPersonIn({ view: { mode: 'account' }, actingAs: inKevins }),
  ).toBe(false)
  // Anyone else switched has no menu, and the same one-person list.
  expect(offersPersonIn({ view: null, actingAs: inKevins })).toBe(false)
  // No menu, in their own account: whatever they may see.
  expect(offersPersonIn({ view: null, actingAs: null })).toBe(true)
})
