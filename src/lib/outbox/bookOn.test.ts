import { describe, expect, test } from 'vitest'
import { MAX_JOB_NOTES_LENGTH } from '../../../convex/lib/jobNotes'
import { normaliseDirectory } from '#/lib/directory'
import { bookOnBooking } from './bookOn'
import { DISPLAY, bookingFor, itemFor } from './outboxStore.fixtures'
import type { Id } from '../../../convex/_generated/dataModel'
import type { Directory } from '#/lib/directory'
import type { BookingArgs, CheckRefusal, OutboxItem } from './outboxItem'

/**
 * Book on a client the server found, for a booking kept on the phone
 * (2c-J's D5): as New Job's own Book on does it, at their site where the
 * server matched one, else a new site of theirs at the address typed; who
 * rang in Notes, or a business's site contact; the card theirs; nothing sent
 * as the fix's own.
 */

const C = (id: string) => id as Id<'clients'>
const P = (id: string) => id as Id<'properties'>

type Candidate = Extract<
  CheckRefusal,
  { code: 'MATCHED_CLIENT' }
>['candidates'][number]

const JANE: Candidate = {
  clientId: C('c-jane'),
  name: 'Jane Nguyen',
  suburb: 'Wellard',
  evidence: ['mobile'],
  auto: false,
}
const MART: Candidate = {
  clientId: C('c-mart'),
  name: 'Mahal Mart',
  kind: 'business',
  suburb: 'Wellard',
  evidence: ['mobile'],
  auto: false,
}

const DIRECTORY: Directory = {
  clients: [
    {
      _id: C('c-jane'),
      _creationTime: 1,
      name: 'Jane Nguyen',
      kind: 'person',
      phone: '0400 111 222',
      email: 'jane@example.com',
      clientNumber: 7,
      createdAt: 1,
    },
    {
      _id: C('c-mart'),
      _creationTime: 2,
      name: 'Mahal Mart',
      kind: 'business',
      phone: '08 9300 0000',
      clientNumber: 8,
      createdAt: 2,
    },
  ],
  sites: [
    {
      _id: P('p-jane'),
      clientId: C('c-jane'),
      addressLine: '12 Wattle St',
      suburb: 'Wellard',
      postcode: '6170',
      createdAt: 1,
    },
  ],
  capped: false,
}

const ANN = {
  _id: 'm-ann' as Id<'memberships'>,
  name: 'Ann',
  colour: '#16a34a',
}

const TYPED = {
  addressLine: '12 Wattle St',
  suburb: 'Wellard',
  state: 'WA',
  postcode: '6170',
}

function keptFor(
  property: BookingArgs['property'],
  notes?: string,
): OutboxItem {
  return itemFor('u1', {
    state: 'needsLook',
    booking: bookingFor({ property, ...(notes !== undefined && { notes }) }),
    display: {
      ...DISPLAY,
      clientName: 'Tom Nguyen',
      addressLine: '12 Wattle St',
      assigneeName: 'Kevin',
      alsoGoing: [ANN],
    },
  })
}

const newClient = (extra: Record<string, string> = {}, notes?: string) =>
  keptFor(
    {
      newClient: {
        clientName: 'Tom Nguyen',
        kind: 'person',
        phone: '0499 888 777',
        ...TYPED,
        ...extra,
      },
    },
    notes,
  )

const at = (directory: Directory | null) => ({
  directory: directory ? normaliseDirectory(directory) : null,
  businessState: 'WA',
})

describe('Book on', () => {
  test('their site the server found: booked there, who rang first in Notes, the card theirs from the list, who is going kept', () => {
    const item = newClient({}, 'Side gate')
    const { booking, display } = bookOnBooking(
      item,
      { ...JANE, propertyId: P('p-jane') },
      at(DIRECTORY),
    )
    expect(booking).toEqual({
      ...item.booking,
      property: { propertyId: P('p-jane') },
      notes: 'Caller: Tom Nguyen, 0499 888 777\nSide gate',
    })
    expect(booking).not.toHaveProperty('applied')
    expect(display).toMatchObject({
      clientName: 'Jane Nguyen',
      clientPhone: '0400 111 222',
      clientNumber: 7,
      addressLine: '12 Wattle St',
      suburb: 'Wellard',
      assigneeName: 'Kevin',
      alsoGoing: [ANN],
    })
  })

  test('says whose it went to, and the line it put first in Notes only when it put one (2c-J J3: the sender keeps what was typed)', () => {
    const site = { ...JANE, propertyId: P('p-jane') }
    expect(
      bookOnBooking(newClient({}, 'Side gate'), site, at(DIRECTORY)),
    ).toMatchObject({
      clientId: C('c-jane'),
      line: 'Caller: Tom Nguyen, 0499 888 777',
    })
    for (const made of [
      bookOnBooking(
        newClient({ clientName: 'Jane Nguyen', phone: '0400 111 222' }),
        site,
        at(DIRECTORY),
      ),
      bookOnBooking(
        newClient({}, 'x'.repeat(MAX_JOB_NOTES_LENGTH - 5)),
        site,
        at(DIRECTORY),
      ),
    ]) {
      expect(made.clientId).toBe(C('c-jane'))
      expect(made).not.toHaveProperty('line')
    }
  })

  test('who rang is the client already: no line, and no Notes where there were none', () => {
    const item = newClient({ clientName: 'Jane Nguyen', phone: '0400 111 222' })
    const { booking } = bookOnBooking(
      item,
      { ...JANE, propertyId: P('p-jane') },
      at(DIRECTORY),
    )
    expect(booking).not.toHaveProperty('notes')
  })

  test('a line that would take Notes past their limit is left off', () => {
    const full = 'x'.repeat(MAX_JOB_NOTES_LENGTH - 5)
    const { booking } = bookOnBooking(
      newClient({}, full),
      { ...JANE, propertyId: P('p-jane') },
      at(DIRECTORY),
    )
    expect(booking.notes).toBe(full)
  })

  test('nothing of theirs at the address: a new site of theirs there, as typed, who rang in Notes', () => {
    const addressCheck = 'picked' as const
    const item = newClient({}, undefined)
    const withCheck = {
      ...item,
      booking: {
        ...item.booking,
        property: {
          newClient: {
            ...(item.booking.property as { newClient: object }).newClient,
            addressCheck,
          },
        },
      } as BookingArgs,
    }
    const { booking, display } = bookOnBooking(withCheck, JANE, at(DIRECTORY))
    expect(booking.property).toEqual({
      newProperty: { clientId: C('c-jane'), ...TYPED, addressCheck },
    })
    expect(booking.notes).toBe('Caller: Tom Nguyen, 0499 888 777')
    expect(display).toMatchObject({
      clientName: 'Jane Nguyen',
      addressLine: '12 Wattle St',
      propertyState: 'WA',
    })
  })

  test('a business’s new site: the caller as its site contact, and nothing added to Notes', () => {
    const { booking } = bookOnBooking(
      newClient({}, 'Side gate'),
      MART,
      at(DIRECTORY),
    )
    expect(booking.property).toEqual({
      newProperty: {
        clientId: C('c-mart'),
        ...TYPED,
        siteContactName: 'Tom Nguyen',
        siteContactPhone: '0499 888 777',
      },
    })
    expect(booking.notes).toBe('Side gate')
  })

  test('a business’s new site with a site contact typed: that one', () => {
    const { booking } = bookOnBooking(
      newClient({
        siteContactName: 'Jan Kowalski',
        siteContactPhone: '0433 222 111',
      }),
      MART,
      at(DIRECTORY),
    )
    expect(booking.property).toEqual({
      newProperty: {
        clientId: C('c-mart'),
        ...TYPED,
        siteContactName: 'Jan Kowalski',
        siteContactPhone: '0433 222 111',
      },
    })
  })

  test('the client list not on the phone: the client as the server named them, at the address typed', () => {
    const { booking, display } = bookOnBooking(
      newClient(),
      { ...JANE, propertyId: P('p-jane'), evidence: ['site'] },
      at(null),
    )
    expect(booking.property).toEqual({ propertyId: P('p-jane') })
    expect(booking.notes).toBe('Caller: Tom Nguyen, 0499 888 777')
    expect(display).toMatchObject({
      clientName: 'Jane Nguyen',
      clientKind: 'person',
      addressLine: '12 Wattle St',
      suburb: 'Wellard',
      postcode: '6170',
      propertyState: 'WA',
      assigneeName: 'Kevin',
    })
    expect(display).not.toHaveProperty('clientNumber')
  })

  test('…the mobile and email typed stay on the card where the server found a person by them, so it can still Call, Text and Email; never a business’s, nor what it didn’t find them by', () => {
    const typed = newClient({
      clientName: 'Jane Nguyen',
      email: 'jane@example.com',
    })
    const jane = { ...JANE, propertyId: P('p-jane') }
    const found = (
      evidence: Candidate['evidence'],
      candidate: Candidate = jane,
    ) => bookOnBooking(typed, { ...candidate, evidence }, at(null)).display
    expect(found(['name', 'mobile', 'email'])).toMatchObject({
      clientPhone: '0499 888 777',
      clientEmail: 'jane@example.com',
    })
    // At a new site of hers too.
    expect(found(['name', 'mobile'], JANE)).toMatchObject({
      clientPhone: '0499 888 777',
      clientEmail: '',
    })
    expect(found(['name', 'site'])).toMatchObject({
      clientPhone: '',
      clientEmail: '',
    })
    expect(found(['name', 'mobile'], MART)).toMatchObject({
      clientPhone: '',
    })
    // The list holds her: her own number, never the one typed.
    expect(
      bookOnBooking(
        typed,
        { ...jane, evidence: ['name', 'mobile'] },
        at(DIRECTORY),
      ).display.clientPhone,
    ).toBe('0400 111 222')
  })

  test('…what the server found them by says what of the caller’s is theirs already, as the list would: their number, their name', () => {
    const jane = { ...JANE, propertyId: P('p-jane') }
    const withMobile = { ...jane, evidence: ['mobile' as const] }
    // Her mobile, typed under another name: the name alone.
    expect(bookOnBooking(newClient(), withMobile, at(null)).booking.notes).toBe(
      'Caller: Tom Nguyen',
    )
    // Her name and her mobile: nobody else rang, so nothing.
    expect(
      bookOnBooking(
        newClient({ clientName: 'Jane Nguyen' }),
        { ...jane, evidence: ['name', 'mobile'] },
        at(null),
      ).booking,
    ).not.toHaveProperty('notes')
    // A list that doesn't hold her (past its limit): the same.
    const without = { ...DIRECTORY, clients: DIRECTORY.clients.slice(1) }
    expect(
      bookOnBooking(newClient(), withMobile, at(without)).booking.notes,
    ).toBe('Caller: Tom Nguyen')
    // A business's new site, its landline typed by a contact person of
    // theirs: no site contact, as with the list.
    const mart = { ...MART, evidence: ['name' as const, 'landline' as const] }
    expect(
      bookOnBooking(
        newClient({ clientName: 'Priya Shah', phone: '08 9300 0000' }),
        mart,
        at(null),
      ).booking.property,
    ).toEqual({ newProperty: { clientId: C('c-mart'), ...TYPED } })
  })

  test('a new site for a client chosen: at theirs, with nobody typed to say rang', () => {
    const item = keptFor({
      newProperty: { clientId: C('c-jane'), ...TYPED },
    })
    const { booking } = bookOnBooking(
      item,
      { ...JANE, propertyId: P('p-jane'), evidence: ['site'] },
      at(DIRECTORY),
    )
    expect(booking.property).toEqual({ propertyId: P('p-jane') })
    expect(booking).not.toHaveProperty('notes')
  })

  test('never for a booking at a site already chosen', () => {
    expect(() =>
      bookOnBooking(keptFor({ propertyId: P('p1') }), JANE, at(DIRECTORY)),
    ).toThrow()
  })
})
