import { Suspense, useEffect, useRef, useState } from 'react'
import { useMutation, useSuspenseQuery } from '@tanstack/react-query'
import { useConvexAction, useConvexMutation } from '@convex-dev/react-query'
import { Check, Copy, ExternalLink, Smartphone } from 'lucide-react'
import { api } from '../../../convex/_generated/api'
import { dayKeyOf } from '../../../convex/lib/dates'
import { nextChange, phoneState } from '../../../convex/lib/phoneState'
import { EmptyState } from '#/components/primitives/EmptyState'
import {
  LINK_BUTTON_COMPACT,
  NEUTRAL_BUTTON,
  SECONDARY_BUTTON_COMPACT,
} from '#/components/primitives/buttons'
import { FormAlert } from '#/components/forms/FormAlert'
import { describeError } from '#/components/forms/describeError'
import { SectionPending } from '#/components/shell/Pending'
import { ConfirmDialog } from '#/components/settings/ConfirmDialog'
import { ROW_CLASS, RowBody, SettingsGroup } from '#/components/settings/ui'
import { useAccess, useActing, useCan } from '#/lib/access'
import { formatJobDate, formatTime, todayKey } from '#/lib/format'
import { isOffline } from '#/lib/online'
import { rq } from '#/lib/routeQueries'
import { useHydrated } from '#/lib/useHydrated'
import {
  ADD_ERROR_COPY,
  ADD_PHONE,
  MAKING_LINK,
  NOT_SET_UP_BODY,
  NOT_SET_UP_TITLE,
  OWNERS_ONLY,
  OWNERS_ONLY_SWITCHED,
  PHONES_FOOTER,
  REMOVE_ERROR_COPY,
  SETUP_STEPS,
  WHAT_GOES,
  explainer,
  linkFooter,
  phoneRowCopy,
  removeCopy,
} from './phoneContactsCopy'
import type { FunctionReturnType } from 'convex/server'
import type { Id } from '../../../convex/_generated/dataModel'
import type { PhoneState } from '../../../convex/lib/phoneState'

/**
 * Settings → Phone contacts: the owner puts the business's clients on their
 * own iPhone, iPad or Mac as a contacts list of its own (docs/phone-contacts.md),
 * and sees and removes the phones that have them.
 *
 * A link is made on Add a phone and shown once (the server keeps only its
 * hash), with the steps to install it. The list below is live: a phone that
 * installs from the link turns from "Waiting for a phone" into its own name
 * while the page is open.
 */

type Business = {
  _id: Id<'businesses'>
  slug: string
  name: string
  timezone: string
}

type Phone = FunctionReturnType<typeof api.phoneContacts.list>['phones'][number]

/** A phone the page lists: every state but expired. */
type Listed = { phone: Phone; state: Exclude<PhoneState, 'expired'> }

/** Where focus goes once a Remove has gone through, its row gone with it:
 * Add a phone, or Copy link while a link is shown. */
const START_ID = 'phone-contacts-start'

/** A link just made: its address, when it stops downloading, and its row
 * in the list. */
type MadeLink = FunctionReturnType<typeof api.phoneContacts.createSetupLink>

/** A link on screen, and whether its row has been in the list yet: the
 * action can answer a moment before the list does. */
type ShownLink = MadeLink & { seen: boolean }

/**
 * The page's body, without its header (which needs the app's shell): what
 * the UI harness renders. Who may use it is read from `access.me` first,
 * which the layout already holds, so "Owners only" never waits on the list.
 */
export function PhoneContactsSection({ business }: { business: Business }) {
  const access = useAccess()
  const canManageBusiness = useCan('business.manage')
  const { isSwitched } = useActing()

  if (!canManageBusiness) {
    // `business.manage` is the owner's, and a switch into someone's account
    // drops it — so an owner here is working in another account.
    return (
      <EmptyState
        title="Owners only"
        body={
          access.role === 'owner' && isSwitched
            ? OWNERS_ONLY_SWITCHED
            : OWNERS_ONLY
        }
      />
    )
  }

  return (
    <Suspense fallback={<SectionPending />}>
      <PhoneContacts business={business} />
    </Suspense>
  )
}

function PhoneContacts({ business }: { business: Business }) {
  const { data } = useSuspenseQuery(rq.phoneContacts(business._id))
  // The page's, not Add a phone's own: that button mounts afresh each time
  // a link goes, and would be greyed out for its first render, just when
  // focus is sent to it.
  const hydrated = useHydrated()
  const [link, setLink] = useState<ShownLink | null>(null)
  const now = useClock(data.phones, link?.expiresAt)
  // The confirm is the list's, not a row's: a row goes as soon as its
  // removal lands, and its dialog, and where focus was, would go with it.
  const [removing, setRemoving] = useState<Listed | null>(null)
  const [confirming, setConfirming] = useState(false)

  // The link shows while its own row waits for a phone: not once a phone
  // has installed from it, its row has been removed, or its downloads are
  // used up — nor past its window. Until its row first comes, it shows.
  const linkRow = link && data.phones.find((p) => p._id === link.deviceId)
  const linkSeen = link !== null && (link.seen || linkRow !== undefined)
  useEffect(() => {
    if (linkSeen) setLink((l) => (l && !l.seen ? { ...l, seen: true } : l))
  }, [linkSeen])
  const shownLink =
    link &&
    now < link.expiresAt &&
    (linkRow ? phoneState(linkRow, now) === 'waiting' : !linkSeen)
      ? link
      : null

  // Once the link goes (Done, used, removed, run out), focus that was in it
  // would be left on nothing: it goes to Add a phone in its place.
  const showing = shownLink !== null
  const wasShowing = useRef(showing)
  useEffect(() => {
    const went = wasShowing.current && !showing
    wasShowing.current = showing
    if (!went) return
    const active = document.activeElement
    if (active === null || active === document.body) {
      document.getElementById(START_ID)?.focus({ preventScroll: true })
    }
  }, [showing])

  if (!data.configured) {
    return <EmptyState title={NOT_SET_UP_TITLE} body={NOT_SET_UP_BODY} />
  }

  const phones = data.phones.flatMap((phone): Array<Listed> => {
    const state = phoneState(phone, now)
    return state === 'expired' ? [] : [{ phone, state }]
  })

  return (
    <>
      <SettingsGroup footer={WHAT_GOES}>
        <div className="px-3.5 py-3.5">
          <p className="text-body text-ink">{explainer(business.name)}</p>
          <div className="mt-3.5">
            {shownLink ? (
              <SetupLink
                link={shownLink}
                timezone={business.timezone}
                onDone={() => setLink(null)}
              />
            ) : (
              <AddPhone
                businessId={business._id}
                hydrated={hydrated}
                onMade={(made) => setLink({ ...made, seen: false })}
              />
            )}
          </div>
        </div>
      </SettingsGroup>

      {phones.length > 0 && (
        <SettingsGroup title="Your phones" footer={PHONES_FOOTER}>
          {phones.map((listed) => (
            <PhoneRow
              key={listed.phone._id}
              listed={listed}
              timezone={business.timezone}
              onRemove={() => {
                setRemoving(listed)
                setConfirming(true)
              }}
            />
          ))}
        </SettingsGroup>
      )}

      <RemoveConfirm
        businessId={business._id}
        removing={removing}
        open={confirming}
        onOpenChange={setConfirming}
      />
    </>
  )
}

/**
 * The time now, moved on when a phone's state next changes by the clock
 * alone (a link closing, an install window ending, the link on screen
 * running out): nothing else on the page depends on it, so it doesn't tick
 * every minute. Read again whenever the page is seen again, since a timer
 * runs late, or not at all, while the phone sleeps.
 *
 * The server's render and the phone's read the clock apart, so a row whose
 * deadline falls between the two draws differently on each, and React draws
 * the section again on the phone: rare, and harmless.
 */
function useClock(phones: ReadonlyArray<Phone>, linkUntil?: number): number {
  const [now, setNow] = useState(() => Date.now())
  const next = nextChange([...phones, { linkOpenUntil: linkUntil }], now)
  useEffect(() => {
    if (next === null) return
    // A little after, so the change has happened when it is looked at; and
    // never more than a day, which a timer can't hold. On `now` as well as
    // `next`: a timer that fires early (the clock set back) sets another.
    const wait = Math.min(next - Date.now() + 1000, 24 * 60 * 60 * 1000)
    const timer = window.setTimeout(() => setNow(Date.now()), Math.max(wait, 0))
    return () => window.clearTimeout(timer)
  }, [next, now])
  useEffect(() => {
    const seen = () => {
      if (document.visibilityState === 'visible') setNow(Date.now())
    }
    document.addEventListener('visibilitychange', seen)
    window.addEventListener('pageshow', seen)
    return () => {
      document.removeEventListener('visibilitychange', seen)
      window.removeEventListener('pageshow', seen)
    }
  }, [])
  return now
}

/** Add a phone: makes a link. Nothing is saved for anyone until a phone
 * installs it, so the button is ink, not red. Fails fast with no signal. */
function AddPhone({
  businessId,
  hydrated,
  onMade,
}: {
  businessId: Id<'businesses'>
  hydrated: boolean
  onMade: (link: MadeLink) => void
}) {
  const convexCreate = useConvexAction(api.phoneContacts.createSetupLink)
  const create = useMutation({
    mutationFn: async () => {
      if (isOffline()) throw new Error('offline')
      return convexCreate({ businessId })
    },
    onSuccess: (made) => onMade(made),
  })

  return (
    <>
      <button
        id={START_ID}
        type="button"
        disabled={!hydrated || create.isPending}
        onClick={() => create.mutate()}
        className={`${NEUTRAL_BUTTON} w-full`}
      >
        {create.isPending ? MAKING_LINK : ADD_PHONE}
      </button>
      {create.isError && (
        <FormAlert
          className="mt-3"
          error={create.error}
          copy={ADD_ERROR_COPY}
        />
      )}
    </>
  )
}

/**
 * A link just made, shown once: the steps, the address, Copy and Open.
 * Open goes to a tab of its own — on an iPhone that is Safari, where a
 * profile installs from, and the installed app stays as it was.
 */
function SetupLink({
  link,
  timezone,
  onDone,
}: {
  link: MadeLink
  timezone: string
  onDone: () => void
}) {
  const [copied, setCopied] = useState(false)

  return (
    <div>
      <ol className="space-y-2">
        {SETUP_STEPS.map((step, i) => (
          <li key={step} className="flex gap-2.5 text-body text-ink-2">
            <span
              aria-hidden
              className="flex size-6 shrink-0 items-center justify-center rounded-full bg-surface-2 text-caption font-semibold text-ink"
            >
              {i + 1}
            </span>
            <span className="min-w-0 pt-px">{step}</span>
          </li>
        ))}
      </ol>

      <p className="mt-3.5 break-all rounded-xl bg-surface-2 px-3 py-2.5 font-mono text-caption text-ink-2">
        {link.url}
      </p>
      <p className="mt-1.5 px-1 text-caption text-muted">
        {linkFooter(formatTime(link.expiresAt, timezone))}
      </p>

      <div className="mt-3 flex gap-2">
        <button
          id={START_ID}
          type="button"
          onClick={() => {
            void navigator.clipboard.writeText(link.url).then(() => {
              setCopied(true)
              window.setTimeout(() => setCopied(false), 2000)
            })
          }}
          className={`${SECONDARY_BUTTON_COMPACT} flex flex-1 items-center justify-center gap-2`}
        >
          {copied ? (
            <Check aria-hidden size={16} strokeWidth={2.2} />
          ) : (
            <Copy aria-hidden size={16} strokeWidth={2} />
          )}
          {copied ? 'Copied' : 'Copy link'}
        </button>
        <a
          href={link.url}
          target="_blank"
          rel="noopener noreferrer"
          className={`${LINK_BUTTON_COMPACT} flex flex-1 items-center justify-center gap-2`}
        >
          <ExternalLink aria-hidden size={16} strokeWidth={2} />
          Open link
        </a>
      </div>
      <button
        type="button"
        onClick={onDone}
        className={`${SECONDARY_BUTTON_COMPACT} mt-2 w-full`}
      >
        Done
      </button>
    </div>
  )
}

/** "7:20pm" today, else "Tue 8 Dec": a time and a date together don't fit
 * one line beside Remove. Today is read off the clock, as `formatWhen`
 * does; a page drawn on the server just before midnight and shown just
 * after reads the other way once, which is harmless here. */
function checkedAt(ts: number, timezone: string): string {
  const today = todayKey(timezone)
  const day = dayKeyOf(ts, timezone)
  return day === today ? formatTime(ts, timezone) : formatJobDate(day, today)
}

/** One phone, or one link waiting for its phone, with Remove. */
function PhoneRow({
  listed: { phone, state },
  timezone,
  onRemove,
}: {
  listed: Listed
  timezone: string
  onRemove: () => void
}) {
  const hydrated = useHydrated()
  const { title, detail } = phoneRowCopy(state, {
    device: phone.device,
    lastChecked:
      phone.lastSeenAt !== undefined
        ? checkedAt(phone.lastSeenAt, timezone)
        : undefined,
    linkUntil:
      phone.linkOpenUntil !== undefined
        ? formatTime(phone.linkOpenUntil, timezone)
        : undefined,
  })

  return (
    <div className={ROW_CLASS}>
      <RowBody
        icon={Smartphone}
        tint={state === 'installed' ? 'green' : 'grey'}
        title={title}
        subtitle={detail}
      />
      <button
        type="button"
        disabled={!hydrated}
        onClick={onRemove}
        aria-haspopup="dialog"
        className={`${SECONDARY_BUTTON_COMPACT} shrink-0 px-3.5`}
      >
        Remove
      </button>
    </div>
  )
}

/**
 * Remove, asked first. Its words are decided as it opens and kept while it
 * is up, closing included. Fails fast with no signal, and stays up with the
 * refusal in it; once it has gone through, focus goes to the top of the
 * page, the row it was asked from being gone.
 */
function RemoveConfirm({
  businessId,
  removing,
  open,
  onOpenChange,
}: {
  businessId: Id<'businesses'>
  removing: Listed | null
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const convexRemove = useConvexMutation(api.phoneContacts.remove)
  const remove = useMutation({
    mutationFn: async (deviceId: Id<'phoneContactDevices'>) => {
      if (isOffline()) throw new Error('offline')
      return convexRemove({ businessId, deviceId })
    },
  })

  // A new ask starts clean, without the last one's refusal.
  const { reset } = remove
  useEffect(() => {
    if (open) reset()
  }, [open, reset])

  if (removing === null) return null
  const words = removeCopy(removing.state, removing.phone.device)
  return (
    <ConfirmDialog
      open={open}
      // Keep can't take back a removal already sent: the dialog stays, saying
      // "Removing…", until it lands.
      onOpenChange={(next) => {
        if (!next && remove.isPending) return
        onOpenChange(next)
      }}
      title={words.title}
      body={words.body}
      confirm={words.confirm}
      cancel={words.cancel}
      // Closed by this ask's removal only, per call: one from an earlier ask
      // landing late (its observer reset) leaves a later dialog alone.
      onConfirm={() =>
        remove.mutate(removing.phone._id, {
          onSuccess: () => onOpenChange(false),
        })
      }
      returnFocus={(confirmed) =>
        confirmed ? document.getElementById(START_ID) : null
      }
      pending={remove.isPending}
      pendingLabel="Removing…"
      closeOnConfirm={false}
      error={
        remove.isError
          ? describeError(remove.error, REMOVE_ERROR_COPY)
          : undefined
      }
    />
  )
}
