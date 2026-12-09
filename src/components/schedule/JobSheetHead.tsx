import { ChevronRight, StickyNote } from 'lucide-react'
import { ContactButtons } from '#/components/primitives/ContactButtons'
import type { ReactNode, Ref } from 'react'

/**
 * The parts of a job's sheet that the live sheet (`JobDetailSheet`) and the
 * copy kept on the phone (`KeptJobView`) draw alike, so that nothing above
 * the tabs moves when PestM8 answers and one takes the other's place.
 */

/**
 * Whose job it is and where: the client's name (with their number, as on
 * their own sheet), the street, and who to ask for when Call reaches
 * someone other than the client (`contactToCall`'s `askFor`, the job card's
 * "Contact Jan Morris"); and a business site's contact who has no number of
 * their own, so Call can't reach them, but who is still who to ask for at
 * the door. With `onOpen`, a row that opens the client's sheet over the
 * job's; without it (the kept copy), the same row with its chevron held
 * unseen, so the name wraps where the live one does.
 */
export function JobClientRow({
  name,
  clientNumber,
  address,
  askFor,
  siteContactName,
  onOpen,
  disabled = false,
  ref,
}: {
  name: string
  clientNumber: number | undefined
  address: {
    addressLine?: string
    suburb?: string
    state?: string
    postcode?: string
  }
  askFor: string | undefined
  /** The site's contact, when the site has no number of its own. */
  siteContactName?: string
  onOpen?: () => void
  /** Until the page hydrates, so a tap is never swallowed by inert markup. */
  disabled?: boolean
  /** Where focus goes back to as the client's sheet closes. */
  ref?: Ref<HTMLButtonElement>
}) {
  const place = [address.suburb, address.state, address.postcode]
    .filter(Boolean)
    .join(' ')
  const street = [address.addressLine, place].filter(Boolean).join(', ')
  const atDoor =
    siteContactName !== undefined && siteContactName !== askFor
      ? siteContactName
      : undefined
  const body = (
    <>
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline justify-between gap-2">
          <span className="min-w-0 text-row-title text-ink">{name}</span>
          {clientNumber !== undefined && (
            <span className="shrink-0 text-caption tabular-nums text-muted">
              Client #{clientNumber}
            </span>
          )}
        </span>
        {street && <span className="block text-body text-ink-2">{street}</span>}
        {askFor && (
          <span className="block text-caption">
            <span className="text-muted">Contact</span>{' '}
            <span className="font-semibold text-ink-2">{askFor}</span>
          </span>
        )}
        {atDoor && (
          <span className="block text-caption">
            <span className="text-muted">Site contact</span>{' '}
            <span className="font-semibold text-ink-2">{atDoor}</span>
          </span>
        )}
      </span>
      <ChevronRight
        aria-hidden
        size={17}
        strokeWidth={2.2}
        className={`shrink-0 text-muted-2 ${onOpen ? '' : 'invisible'}`}
      />
    </>
  )
  const shape =
    'mt-3 flex w-full items-center gap-2 rounded-2xl border border-hairline bg-surface px-3.5 py-2.5 text-left shadow-elevation'
  if (!onOpen) return <div className={shape}>{body}</div>
  return (
    <button
      ref={ref}
      type="button"
      aria-haspopup="dialog"
      disabled={disabled}
      onClick={onOpen}
      className={`${shape} outline-none transition focus-visible:ring-2 focus-visible:ring-blue active:bg-surface-2`}
    >
      {body}
    </button>
  )
}

/**
 * The job's own Call, Text, Email and Map, in one row under its client:
 * Call and Text reach whoever `contactToCall` says (the site's contact, the
 * contact person, else the client's line), Email the client, and Map the
 * site where the job card has one (`cardActionsFor`).
 */
export function JobContactButtons({
  callName,
  phone,
  clientName,
  email,
  address,
  map,
}: {
  callName: string
  phone: string | undefined
  clientName: string
  email: string | undefined
  address: { addressLine?: string; suburb?: string; postcode?: string }
  map: boolean
}) {
  if (!phone && !email && !map) return null
  return (
    <div className="mt-3">
      <ContactButtons
        name={callName}
        emailName={clientName}
        phone={phone}
        email={email}
        address={address}
        show={
          map ? ['call', 'text', 'email', 'map'] : ['call', 'text', 'email']
        }
      />
    </div>
  )
}

/**
 * The job's latest note, two lines at most, above the tabs: a gate code or
 * "ring first" is never a tab away. "See all notes" opens the Notes tab; on
 * the kept copy, which has no tabs, it is held unseen so the words wrap
 * where the live strip's do. Nothing at all where there is no note.
 */
export function JobNoteStrip({
  text,
  onAllNotes,
  disabled = false,
}: {
  text: string
  onAllNotes?: () => void
  /** Until the page hydrates. */
  disabled?: boolean
}) {
  return (
    <div className="mt-3 flex items-start gap-2.5 rounded-xl bg-surface-2 px-3 py-2.5">
      <StickyNote
        aria-hidden
        size={15}
        strokeWidth={2}
        className="mt-0.5 shrink-0 text-muted"
      />
      <p className="line-clamp-2 min-w-0 flex-1 whitespace-pre-line text-body text-ink-2 [overflow-wrap:anywhere]">
        <span className="sr-only">Latest note: </span>
        {text}
      </p>
      {onAllNotes ? (
        <button
          type="button"
          onClick={onAllNotes}
          disabled={disabled}
          className="relative tap-target shrink-0 self-end text-caption font-semibold text-blue"
        >
          See all notes
        </button>
      ) : (
        <span
          aria-hidden
          className="invisible shrink-0 self-end text-caption font-semibold"
        >
          See all notes
        </span>
      )}
    </div>
  )
}

/**
 * Everyone else to reach about the visit, each with their own Call and Text:
 * a business site's contact, the client's contact person, and the client's
 * own line as "Head office" when the job's Call rings someone else. Only for
 * a business client with either of the first two: otherwise the job's own
 * buttons reach everyone there is.
 */
export function JobContacts({
  siteContact,
  contactPerson,
  client,
}: {
  siteContact: { name: string | undefined; phone: string | undefined } | null
  contactPerson: { name: string; phone: string | undefined } | null
  client: { name: string; phone: string | undefined; email: string | undefined }
}) {
  if (siteContact === null && contactPerson === null) return null
  // The client's own line, captioned, only beside another Call: without
  // one, the job's own Call is the client's.
  const headOffice =
    (Boolean(siteContact?.phone) || Boolean(contactPerson?.phone)) &&
    Boolean(client.phone || client.email)
  return (
    <section className="mt-6">
      <h3 className="section-label mb-2">Contacts</h3>
      <div className="divide-y divide-hairline-2 overflow-hidden rounded-2xl border border-hairline bg-surface shadow-elevation">
        {siteContact && (
          <ContactBlock label="Site contact" name={siteContact.name}>
            {siteContact.phone && (
              <>
                <p className="text-caption text-muted">{siteContact.phone}</p>
                <div className="mt-2">
                  <ContactButtons
                    name={siteContact.name ?? 'site contact'}
                    phone={siteContact.phone}
                    show={['call', 'text']}
                  />
                </div>
              </>
            )}
          </ContactBlock>
        )}
        {contactPerson && (
          <ContactBlock label="Contact person" name={contactPerson.name}>
            {contactPerson.phone && (
              <>
                <p className="text-caption text-muted">{contactPerson.phone}</p>
                <div className="mt-2">
                  <ContactButtons
                    name={contactPerson.name}
                    phone={contactPerson.phone}
                    show={['call', 'text']}
                  />
                </div>
              </>
            )}
          </ContactBlock>
        )}
        {headOffice && (
          <ContactBlock label="Head office" name={client.name}>
            <div className="mt-2">
              <ContactButtons
                name={client.name}
                phone={client.phone}
                email={client.email}
              />
            </div>
          </ContactBlock>
        )}
      </div>
    </section>
  )
}

function ContactBlock({
  label,
  name,
  children,
}: {
  label: string
  name: string | undefined
  children: ReactNode
}) {
  return (
    <div className="p-3.5">
      <h4 className="section-label mb-1">{label}</h4>
      {name && <p className="text-body text-ink">{name}</p>}
      {children}
    </div>
  )
}
