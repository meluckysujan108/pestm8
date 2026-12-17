import { describe, expect, it } from 'vitest'
import { mergeNamed } from './mergeNamed'

const row = (_id: string, updatedAt: number, createdAt = updatedAt) => ({
  _id,
  updatedAt,
  createdAt,
})

describe('a person’s list with the reports that name them', () => {
  it('places each named report in the list’s order', () => {
    const pages = [row('a', 50), row('b', 30), row('c', 10)]
    const named = [row('x', 40), row('y', 5)]
    expect(
      mergeNamed(pages, named, 'updated', false).map((r) => r._id),
    ).toEqual(['a', 'x', 'b', 'c', 'y'])
  })

  it('holds back a named report past the last page loaded until it arrives', () => {
    const pages = [row('a', 50), row('b', 30)]
    const named = [row('x', 40), row('y', 5)]
    expect(mergeNamed(pages, named, 'updated', true).map((r) => r._id)).toEqual(
      ['a', 'x', 'b'],
    )
  })

  it('lists a report once when it is on a page too', () => {
    const pages = [row('a', 50), row('b', 30)]
    expect(
      mergeNamed(pages, [row('a', 50)], 'updated', false).map((r) => r._id),
    ).toEqual(['a', 'b'])
  })

  it('orders by when each was started for Newest and Oldest', () => {
    const pages = [row('a', 99, 10), row('b', 99, 30)]
    const named = [row('x', 1, 20)]
    expect(mergeNamed(pages, named, 'oldest', false).map((r) => r._id)).toEqual(
      ['a', 'x', 'b'],
    )
  })

  it('lists named reports when the person wrote none', () => {
    expect(
      mergeNamed([], [row('x', 4), row('y', 2)], 'updated', false).map(
        (r) => r._id,
      ),
    ).toEqual(['x', 'y'])
  })
})
