import { useId, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { Check } from 'lucide-react'
import { useConvexMutation } from '@convex-dev/react-query'
import { api } from '../../../convex/_generated/api'
import {
  MAX_REVIEW_LINK_LENGTH,
  MAX_REVIEW_MESSAGE_LENGTH,
  SAMPLE_REVIEW_LINK_CODE,
  checkReviewLink,
  checkReviewMessage,
  fillReviewMessage,
  reviewLinkUrl,
  standardReviewMessage,
} from '../../../convex/lib/reviews'
import { FieldMessage } from '#/components/forms/FieldMessage'
import { FormAlert } from '#/components/forms/FormAlert'
import { FIELD_SURFACE, fieldInputClass } from '#/components/forms/FormField'
import { LoadFailed } from '#/components/primitives/EmptyState'
import { ListPending } from '#/components/shell/Pending'
import { rq } from '#/lib/routeQueries'
import { useHydrated } from '#/lib/useHydrated'
import {
  FieldRow,
  ROW_CLASS,
  RowBody,
  SaveBar,
  SettingsGroup,
  SettingsLinkRow,
} from './ui'
import { useSavedFlash } from './useJustSaved'
import type {
  ReviewLinkCheck,
  ReviewMessageCheck,
  ReviewWarnWithin,
} from '../../../convex/lib/reviews'
import type { ErrorCopy } from '#/components/forms/describeError'
import type { Id } from '../../../convex/_generated/dataModel'

const SAVE_ERROR_COPY: ErrorCopy = {
  INVALID_LINK:
    'Could not save: the review link isn’t a web address. Paste the whole link, starting https://.',
  LINK_TOO_LONG:
    'Could not save: the review link is too long to text. Use the short link Google gives you.',
  MESSAGE_BLANK:
    'Could not save: the message is empty. Write one, or use the standard message.',
  MESSAGE_TOO_LONG: `Could not save: keep the message to ${MAX_REVIEW_MESSAGE_LENGTH} characters.`,
  MESSAGE_NO_LINK:
    'Could not save: the message needs {link}, where the review link goes.',
  MESSAGE_UNKNOWN_FILL_IN:
    'Could not save: something in braces in the message isn’t a fill-in. Use the ones listed under it.',
}

/**
 * Rows rather than the `Segmented` control a four-way choice would be: at a
 * phone's width four segments wrap "3 months" onto two lines.
 */
const WARN_OPTIONS: Array<{ value: ReviewWarnWithin; label: string }> = [
  { value: 'threeMonths', label: 'Within 3 months' },
  { value: 'sixMonths', label: 'Within 6 months' },
  { value: 'oneYear', label: 'Within a year' },
  { value: 'never', label: 'Never warn' },
]

/** Where the link goes in the preview while none is saved. */
const SAMPLE_LINK = 'https://g.page/r/…/review'

/** Who the preview greets. */
const SAMPLE_FIRST_NAME = 'Jane'

type Saved = {
  link: string
  message: string
  standard: boolean
  warnWithin: ReviewWarnWithin
  shortLinkSite: string | null
  page: { on: boolean }
  sample: { business: string; phone: string; technician: string }
}

/** Where the link goes: rows, as the warning's choice is. */
const GOES_OPTIONS: Array<{ value: boolean; label: string; words: string }> = [
  {
    value: true,
    label: 'Ask how we went first',
    words: 'Stars first, then the page you set up.',
  },
  {
    value: false,
    label: 'Go straight to Google',
    words: 'The link opens your Google review page.',
  },
]

/**
 * Settings → Reviews: the business's Google review link and the words of the
 * text the job sheet opens to ask for a review (`reviews.settings`), with a
 * preview of the text as a client gets it. One Save for both.
 */
export function ReviewSettingsSection({
  businessId,
  businessSlug,
}: {
  businessId: Id<'businesses'>
  businessSlug: string
}) {
  const query = useQuery(rq.reviewSettings(businessId))
  const data = query.data

  if (data === undefined) {
    return query.isError ? (
      <LoadFailed
        what="your review settings"
        onRetry={() => void query.refetch()}
      />
    ) : (
      <ListPending label="Loading review settings" count={3} />
    )
  }
  if (data === null) return null
  return (
    <ReviewSettingsForm
      businessId={businessId}
      businessSlug={businessSlug}
      saved={data}
    />
  )
}

function ReviewSettingsForm({
  businessId,
  businessSlug,
  saved,
}: {
  businessId: Id<'businesses'>
  businessSlug: string
  saved: Saved
}) {
  const id = useId()
  const hydrated = useHydrated()
  // Only what has been typed; otherwise what is saved, live.
  const [linkDraft, setLinkDraft] = useState<string | null>(null)
  const [messageDraft, setMessageDraft] = useState<string | null>(null)
  const [warnDraft, setWarnDraft] = useState<ReviewWarnWithin | null>(null)
  const [asksDraft, setAsksDraft] = useState<boolean | null>(null)
  // Errors show once a field is left, or a Save is refused: not mid-word.
  const [linkLeft, setLinkLeft] = useState(false)
  const [messageLeft, setMessageLeft] = useState(false)
  const flash = useSavedFlash()

  const link = linkDraft ?? saved.link
  const warnWithin = warnDraft ?? saved.warnWithin
  const asksFirst = asksDraft ?? saved.page.on
  const linkCheck = link.trim() === '' ? null : checkReviewLink(link)
  // A Google link goes as the short link, which can open the page first;
  // any other goes as typed, straight there.
  const shortLink = saved.shortLinkSite !== null && linkCheck?.level === 'ok'
  const standardMessage = standardReviewMessage(asksFirst && shortLink)
  // The standard follows where the link goes, until the owner writes their own.
  const savedMessage = saved.standard ? standardMessage : saved.message
  const message = messageDraft ?? savedMessage
  const messageCheck = checkReviewMessage(message)
  const dirty =
    link.trim() !== saved.link ||
    message.trim() !== savedMessage.trim() ||
    warnWithin !== saved.warnWithin ||
    asksFirst !== saved.page.on
  const refused = linkCheck?.level === 'error' || !messageCheck.ok

  const convexSave = useConvexMutation(api.reviews.saveSettings)
  const save = useMutation({
    mutationFn: (sent: {
      link: string
      message: string
      warnWithin: ReviewWarnWithin
      asksFirst: boolean
    }) => convexSave({ businessId, ...sent }),
    onSuccess: (_, sent) => {
      // Typed again while it saved: that stays, as it isn't saved yet.
      setLinkDraft((now) => (now === sent.link ? null : now))
      setMessageDraft((now) => (now === sent.message ? null : now))
      setWarnDraft((now) => (now === sent.warnWithin ? null : now))
      setAsksDraft((now) => (now === sent.asksFirst ? null : now))
      flash.mark()
    },
  })

  const linkId = `${id}-link`
  const linkLineId = `${id}-link-line`
  const messageId = `${id}-message`
  const messageLineId = `${id}-message-line`
  const linkLine = linkLeft && linkCheck ? linkWords(linkCheck) : null
  const messageLine = messageLeft
    ? (messageWords(messageCheck) ?? optOutWarning(message))
    : null

  const preview = fillReviewMessage(
    messageCheck.ok || messageCheck.reason !== 'blank'
      ? message
      : standardMessage,
    {
      'first name': SAMPLE_FIRST_NAME,
      business: saved.sample.business,
      technician: saved.sample.technician || 'Kevin',
      phone: saved.sample.phone,
      // What the client gets: a Google link goes as the short link that
      // counts taps (convex/lib/reviews.ts), any other as typed.
      link:
        link.trim() === ''
          ? SAMPLE_LINK
          : shortLink && saved.shortLinkSite !== null
            ? reviewLinkUrl(saved.shortLinkSite, SAMPLE_REVIEW_LINK_CODE)
            : link.trim(),
    },
  )

  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault()
        if (!dirty || save.isPending) return
        if (refused) {
          setLinkLeft(true)
          setMessageLeft(true)
          return
        }
        save.mutate({
          link: link.trim(),
          message: message.trim(),
          warnWithin,
          asksFirst,
        })
      }}
    >
      <SettingsGroup
        title="Google review link"
        footer={
          saved.shortLinkSite === null
            ? 'In your Google Business Profile, choose Ask for reviews and copy the link. Left blank, the job sheet offers no review texts.'
            : 'In your Google Business Profile, choose Ask for reviews and copy the link. Texts carry a short link that goes straight on to it and counts taps. Left blank, the job sheet offers no review texts.'
        }
      >
        <FieldRow id={linkId} label="Review link">
          <input
            id={linkId}
            type="url"
            value={link}
            onChange={(event) => {
              save.reset()
              setLinkDraft(event.target.value)
            }}
            onBlur={() => setLinkLeft(true)}
            disabled={!hydrated}
            maxLength={MAX_REVIEW_LINK_LENGTH + 50}
            inputMode="url"
            autoComplete="off"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="next"
            placeholder="https://g.page/r/…/review"
            aria-invalid={linkLine?.tone === 'error' || undefined}
            aria-describedby={linkLine ? linkLineId : undefined}
            className={`${fieldInputClass('lg', linkLine?.tone === 'error')} disabled:opacity-50`}
          />
          {linkLine && (
            <FieldMessage
              id={linkLineId}
              tone={linkLine.tone}
              fix={
                linkCheck?.level === 'error' && linkCheck.fix !== undefined
                  ? {
                      label: 'Add https://',
                      onApply: () => {
                        const fixed = linkCheck.fix
                        if (fixed !== undefined) setLinkDraft(fixed)
                      },
                    }
                  : undefined
              }
            >
              {linkLine.words}
            </FieldMessage>
          )}
        </FieldRow>
      </SettingsGroup>

      <SettingsGroup
        title="When the link is tapped"
        footer={
          asksFirst && !shortLink && link.trim() !== ''
            ? 'The page needs a Google link. This link goes as typed, straight there.'
            : undefined
        }
      >
        <div role="radiogroup" aria-label="When the link is tapped">
          {GOES_OPTIONS.map(({ value, label, words }) => {
            const selected = value === asksFirst
            return (
              <button
                key={label}
                type="button"
                role="radio"
                aria-checked={selected}
                disabled={!hydrated}
                onClick={() => {
                  save.reset()
                  setAsksDraft(value)
                }}
                className={`${ROW_CLASS} border-hairline disabled:opacity-50 [&:not(:first-child)]:border-t`}
              >
                <RowBody title={label} subtitle={words} />
                {selected && (
                  <Check
                    aria-hidden
                    size={18}
                    strokeWidth={2}
                    className="shrink-0 text-blue"
                  />
                )}
              </button>
            )
          })}
        </div>
      </SettingsGroup>
      {saved.page.on && asksFirst && (
        <SettingsGroup>
          <SettingsLinkRow
            to="/$businessSlug/settings/reviews/page"
            params={{ businessSlug }}
            title="Feedback page"
            subtitle="Words, colours, who sees Google"
          />
        </SettingsGroup>
      )}

      <SettingsGroup
        title="Message"
        footer={
          <>
            Fill-ins: {'{first name}'}, {'{business}'}, {'{technician}'},{' '}
            {'{phone}'} and {'{link}'}. The text opens on the technician’s
            phone, from their own number, for them to send.
          </>
        }
      >
        <FieldRow id={messageId} label="Text to the client">
          <textarea
            id={messageId}
            value={message}
            onChange={(event) => {
              save.reset()
              setMessageDraft(event.target.value)
            }}
            onBlur={() => setMessageLeft(true)}
            disabled={!hydrated}
            rows={6}
            maxLength={MAX_REVIEW_MESSAGE_LENGTH + 100}
            autoCapitalize="sentences"
            enterKeyHint="enter"
            aria-invalid={messageLine?.tone === 'error' || undefined}
            aria-describedby={messageLine ? messageLineId : undefined}
            className={`${FIELD_SURFACE} w-full py-3 leading-relaxed disabled:opacity-50 ${messageLine?.tone === 'error' ? 'ring-2 ring-red' : ''}`}
          />
          {messageLine && (
            <FieldMessage
              id={messageLineId}
              tone={messageLine.tone}
              fix={
                !messageCheck.ok && messageCheck.reason === 'noLink'
                  ? {
                      label: 'Add {link} at the end',
                      onApply: () =>
                        setMessageDraft(`${message.trimEnd()} {link}`),
                    }
                  : undefined
              }
            >
              {messageLine.words}
            </FieldMessage>
          )}
        </FieldRow>
        {message.trim() !== standardMessage && (
          <div className="px-3.5 py-1">
            <button
              type="button"
              disabled={!hydrated}
              onClick={() => {
                save.reset()
                setMessageDraft(standardMessage)
                setMessageLeft(false)
              }}
              className="tap-target relative py-2 text-body font-semibold text-blue disabled:opacity-50"
            >
              Use the standard message
            </button>
          </div>
        )}
      </SettingsGroup>

      <SettingsGroup
        title="Warn if already asked"
        footer="The job sheet says when a client was asked again too soon, and still lets you ask. Google takes one review per person, so a second ask rarely gets another."
      >
        <div role="radiogroup" aria-label="Warn if already asked">
          {WARN_OPTIONS.map(({ value, label }) => {
            const selected = value === warnWithin
            return (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={selected}
                disabled={!hydrated}
                onClick={() => {
                  save.reset()
                  setWarnDraft(value)
                }}
                // The card's hairlines are drawn between its direct
                // children, and the radiogroup is its only one.
                className={`${ROW_CLASS} border-hairline disabled:opacity-50 [&:not(:first-child)]:border-t`}
              >
                <RowBody title={label} />
                {selected && (
                  <Check
                    aria-hidden
                    size={18}
                    strokeWidth={2}
                    className="shrink-0 text-blue"
                  />
                )}
              </button>
            )
          })}
        </div>
      </SettingsGroup>

      <SettingsGroup
        title="Preview"
        footer="Ask every client, never only the happy ones, and offer nothing for a review: Google removes reviews that break its rules. When someone replies STOP, turn off review texts on their client sheet."
      >
        <div className="px-3.5 py-3">
          <p className="text-caption text-muted">
            To {SAMPLE_FIRST_NAME}, from {saved.sample.technician || 'Kevin'}
          </p>
          <p className="mt-1.5 rounded-2xl bg-surface-2 px-3.5 py-2.5 text-body break-words whitespace-pre-wrap text-ink">
            {preview}
          </p>
        </div>
      </SettingsGroup>

      {save.isError && (
        <FormAlert className="mt-3" error={save.error} copy={SAVE_ERROR_COPY} />
      )}
      <SaveBar
        visible={dirty || save.isPending || flash.recently}
        pending={save.isPending}
        label={!dirty && flash.recently ? 'Saved' : 'Save'}
        disabled={!dirty}
      />
    </form>
  )
}

type Line = { tone: 'error' | 'warning'; words: string }

/** What the link field says under it, if anything. */
function linkWords(check: ReviewLinkCheck): Line | null {
  if (check.level === 'ok') return null
  if (check.level === 'warning') {
    return {
      tone: 'warning',
      words: 'This isn’t a Google link. Check it opens your review page.',
    }
  }
  return check.reason === 'tooLong'
    ? {
        tone: 'error',
        words: 'Too long to text. Use the short link Google gives you.',
      }
    : {
        tone: 'error',
        words: 'Paste the whole link, starting https://.',
      }
}

/**
 * A message that gives no way to stop more: saved if the owner wants it, but
 * a review request is likely a commercial message under the Spam Act, which
 * asks for one.
 */
function optOutWarning(message: string): Line | null {
  return /\bstop\b|opt[\s-]?out|unsubscribe/i.test(message)
    ? null
    : {
        tone: 'warning',
        words:
          'It gives no way to stop more texts, like “Reply STOP to opt out.” The Spam Act asks for one.',
      }
}

/** What the message field says under it, if anything. */
function messageWords(check: ReviewMessageCheck): Line | null {
  if (check.ok) return null
  switch (check.reason) {
    case 'blank':
      return {
        tone: 'error',
        words: 'Write the message, or use the standard one.',
      }
    case 'tooLong':
      return {
        tone: 'error',
        words: `Keep it to ${MAX_REVIEW_MESSAGE_LENGTH} characters.`,
      }
    case 'noLink':
      return {
        tone: 'error',
        words: 'Put {link} where the review link goes.',
      }
    case 'unknownFillIn':
      return {
        tone: 'error',
        words: `${check.fillIn} isn’t a fill-in, so it would be sent as typed.`,
      }
  }
}
