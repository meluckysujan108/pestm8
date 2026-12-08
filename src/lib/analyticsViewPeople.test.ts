import { expect, test } from 'vitest'
import { offersPeopleOn } from './analyticsView'

/**
 * Analytics' filter and a person in the address (Pest M8, Dec 2026): the
 * owner filtered to Kevin in Overview, then switched to My jobs, saw "1 on"
 * on figures that were only ever his own.
 */
test('offers a person on the whole business’s figures only', () => {
  expect(offersPeopleOn('business', 'mine')).toBe(true)
  expect(offersPeopleOn('assignee', 'everyone')).toBe(false)
  expect(offersPeopleOn('assignee', null)).toBe(false)
})

test('until the figures come, by the view, so the count doesn’t change when they land', () => {
  expect(offersPeopleOn(undefined, 'everyone')).toBe(true)
  expect(offersPeopleOn(undefined, null)).toBe(true)
  expect(offersPeopleOn(undefined, 'mine')).toBe(false)
  // Someone else's account lists that person's own work (convex/lib/actor.ts).
  expect(offersPeopleOn(undefined, 'account')).toBe(false)
})
