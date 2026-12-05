import { areaCodeOf } from '../../../convex/lib/contactKeys'
import { callerLine, siteContactCarry } from '#/lib/clientMatchRows'
import { withCallerLine } from '#/lib/callerLine'
import { clientOf, normaliseDirectory, sitesWithClients } from '#/lib/directory'
import { bookingDisplay, contactPersonFor } from './outboxRow'
import type { MatchClient } from '../../../convex/lib/clientMatch'
import type { NormalisedDirectory } from '#/lib/directory'
import type {
  BookingArgs,
  CheckRefusal,
  OutboxDisplay,
  OutboxItem,
} from './outboxItem'

/**
 * Book on a client the server found, for a booking kept on the phone that
 * it refused for them (`MATCHED_CLIENT`, 2c-J's D5): the booking as it then
 * goes, and its card. Loaded when the button is pressed, as New Job is: it
 * brings the matcher's words for who rang (lib/clientMatchRows.ts), which a
 * booking's sheet opened to read never needs.
 *
 * As New Job's own Book on does it (`planMatchFix`): at the site of theirs
 * the server matched at the address typed, with the caller in Notes where
 * who rang isn't them already (`callerLine`, never past the notes' limit);
 * or, where nothing of theirs is at it, a new site of theirs there, a
 * business's with the caller as its site contact instead (`siteContactCarry`)
 * unless one was typed. Nothing else of the booking changes, and nothing is
 * sent as the fix's own (no `applied`): the server checks it afresh.
 *
 * The sender's automatic move (2c-J J3, sender.ts `rewrite`) is built here
 * too, with the client list the phone holds, as the sheet's Book on reads
 * it, or none (`directory: null`): the client as the server named them, and
 * who rang said where the server didn't find them by it. `line`, the caller
 * line, only when it went into the notes.
 */

/** The client list as the query cache holds it, normalised for
 * `bookOnBooking`: loaded with it, so the sender, which loads this only for
 * a move, never carries it. */
export { normaliseDirectory }

type Candidate = Extract<
  CheckRefusal,
  { code: 'MATCHED_CLIENT' }
>['candidates'][number]

/**
 * What of the caller's the server found a client by, for one the phone's
 * client list doesn't hold (not read yet, or past its limit), as a contact
 * person of theirs holding it: so who rang is said only where it isn't them
 * already, as with the list (`callerLine`, `siteContactCarry`). `mobile` or
 * `landline`: the number typed is theirs alone (a shared one is `shared`,
 * never these); `name` or `nameNear`: the name typed agrees with theirs or
 * a contact person's. Nothing for anything else.
 */
function vouchedBy(
  candidate: Candidate,
  person: { name: string; phone: string },
): Array<{ clientId: string; name: string; phone?: string }> {
  const by = new Set<string>(candidate.evidence)
  const name = by.has('name') || by.has('nameNear')
  const phone = by.has('mobile') || by.has('landline')
  if (!name && !phone) return []
  return [
    {
      clientId: candidate.clientId,
      name: name ? person.name : candidate.name,
      ...(phone && { phone: person.phone }),
    },
  ]
}

export function bookOnBooking(
  item: OutboxItem,
  candidate: Candidate,
  from: {
    /** The client list, when the phone holds it: the client's own number
     * and contact people, for who rang and the card. */
    directory: NormalisedDirectory | null
    /** The business's, for the area code a number is read with, and the
     * state of a site the list doesn't say. */
    businessState: string
  },
): {
  booking: BookingArgs
  display: OutboxDisplay
  /** Whom it is booked on. */
  clientId: Candidate['clientId']
  /** The caller line put first in its notes, only when it was. */
  line?: string
} {
  const booking = item.booking
  const property = booking.property
  if (!('newClient' in property) && !('newProperty' in property)) {
    throw new Error('Book on is for a new client or site')
  }
  const typed =
    'newClient' in property ? property.newClient : property.newProperty
  // Who rang: the new client as typed. A new site for a client chosen has
  // nobody typed but that client.
  const person =
    'newClient' in property
      ? {
          name: property.newClient.clientName,
          phone: property.newClient.phone ?? '',
        }
      : null
  const listed = from.directory
    ? clientOf(from.directory, candidate.clientId)
    : undefined
  const client: MatchClient = listed
    ? {
        _id: listed._id,
        name: listed.name,
        kind: listed.kind,
        ...(listed.phone !== undefined && { phone: listed.phone }),
        ...(listed.email !== undefined && { email: listed.email }),
      }
    : {
        _id: candidate.clientId,
        name: candidate.name,
        kind: candidate.kind ?? 'person',
      }
  const contacts = from.directory?.contacts ?? []
  // Whose the caller's name and number are already: the list's, and, for a
  // client it doesn't hold, what the server found them by, which says it
  // as the list would (`vouchedBy`).
  const theirs = [
    ...contacts,
    ...(listed || !person ? [] : vouchedBy(candidate, person)),
  ]
  const areaCode = areaCodeOf(from.businessState)
  const business = client.kind === 'business'
  const notes = booking.notes ?? ''
  const noted = (line: string | null) => {
    const next = withCallerLine(notes, line)
    return next.trim() === '' ? undefined : next
  }
  const line = person ? callerLine(person, client, theirs, areaCode) : null

  let next: BookingArgs
  if (candidate.propertyId !== undefined) {
    next = {
      ...booking,
      property: { propertyId: candidate.propertyId },
      notes: noted(line),
    }
  } else {
    const typedContact =
      (typed.siteContactName ?? '').trim() !== '' ||
      (typed.siteContactPhone ?? '').trim() !== ''
    const contact = typedContact
      ? {
          siteContactName: typed.siteContactName ?? '',
          siteContactPhone: typed.siteContactPhone ?? '',
        }
      : business && person
        ? siteContactCarry(person, client, theirs, areaCode)
        : { siteContactName: '', siteContactPhone: '' }
    next = {
      ...booking,
      property: {
        newProperty: {
          clientId: candidate.clientId,
          addressLine: typed.addressLine,
          suburb: typed.suburb,
          state: typed.state,
          postcode: typed.postcode,
          ...(typed.addressCheck !== undefined && {
            addressCheck: typed.addressCheck,
          }),
          // A person's site contact is never shown, so never sent.
          ...(business && {
            ...(contact.siteContactName.trim() !== '' && {
              siteContactName: contact.siteContactName.trim(),
            }),
            ...(contact.siteContactPhone.trim() !== '' && {
              siteContactPhone: contact.siteContactPhone.trim(),
            }),
          }),
        },
      },
      // A business's new site has the caller as its site contact instead.
      notes: business ? booking.notes : noted(line),
    }
  }
  if (next.notes === undefined) delete next.notes

  // The card: who the client is and how to reach them, from the client
  // list, at the address typed, which is where the server matched them;
  // who is going stays as it was.
  const sites = from.directory ? sitesWithClients(from.directory) : []
  const site =
    candidate.propertyId !== undefined
      ? sites.find((s) => s._id === candidate.propertyId)
      : undefined
  const drawn = bookingDisplay(next, {
    sites,
    siteClient: {
      name: client.name,
      kind: client.kind,
      ...(client.phone !== undefined && { phone: client.phone }),
      ...(client.email !== undefined && { email: client.email }),
      ...(listed?.clientNumber !== undefined && {
        clientNumber: listed.clientNumber,
      }),
    },
    roster: [],
    businessState: from.businessState,
    contactPerson: contactPersonFor(
      client,
      contacts.filter((c) => c.clientId === client._id),
      null,
    ),
  })
  const display: OutboxDisplay = {
    ...drawn,
    // A site the list doesn't hold yet: the address typed, which the server
    // matched it at, and the client as the server named them.
    ...(candidate.propertyId !== undefined &&
      site === undefined && {
        clientName: client.name,
        clientKind: client.kind,
        clientPhone: client.phone ?? '',
        clientEmail: client.email ?? '',
        siteContactName: '',
        siteContactPhone: '',
        addressLine: typed.addressLine,
        suburb: typed.suburb,
        postcode: typed.postcode,
        propertyState: typed.state,
      }),
    assigneeName: item.display.assigneeName,
    assigneeColour: item.display.assigneeColour,
    alsoGoing: item.display.alsoGoing,
  }
  if (display.clientNumber === undefined) delete display.clientNumber
  if (display.clientKind === undefined) delete display.clientKind
  // A person the list doesn't hold: the number and email typed, where the
  // server found them by it (theirs alone, `vouchedBy`), rather than none,
  // so the card can still Call, Text and Email them. A business's number
  // may be a contact person's, never theirs to show as the business's.
  if (!listed && person && client.kind !== 'business') {
    const by = new Set<string>(candidate.evidence)
    const typedEmail =
      'newClient' in property ? (property.newClient.email ?? '').trim() : ''
    if (!display.clientPhone && (by.has('mobile') || by.has('landline'))) {
      display.clientPhone = person.phone.trim()
    }
    if (!display.clientEmail && by.has('email') && typedEmail !== '') {
      display.clientEmail = typedEmail
    }
  }
  return {
    booking: next,
    display,
    clientId: candidate.clientId,
    ...(line !== null && (next.notes ?? '') !== notes && { line }),
  }
}
