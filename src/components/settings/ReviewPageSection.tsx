import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { useConvexMutation } from '@convex-dev/react-query'
import { RadioGroup } from 'radix-ui'
import { Check, TriangleAlert } from 'lucide-react'
import { api } from '../../../convex/_generated/api'
import { normaliseColour } from '../../../convex/lib/colours'
import {
  REVIEW_PAGE_COLOURS,
  REVIEW_PAGE_WORDS,
  STAR_COLOURS,
  STAR_COUNTS,
  checkPageWord,
  checkReviewPage,
  hidesGoogle,
  keptReviewPage,
  renderReviewPage,
  resolveReviewPage,
} from '../../../convex/lib/reviewPage'
import { FieldMessage } from '#/components/forms/FieldMessage'
import { FormAlert } from '#/components/forms/FormAlert'
import { FIELD_SURFACE, fieldInputClass } from '#/components/forms/FormField'
import { LoadFailed } from '#/components/primitives/EmptyState'
import { Segmented } from '#/components/primitives/Segmented'
import { ListPending } from '#/components/shell/Pending'
import { rq } from '#/lib/routeQueries'
import { useHydrated } from '#/lib/useHydrated'
import { ReportSwitchRow } from './ReportSwitchRow'
import { FieldRow, ROW_CLASS, RowBody, SaveBar, SettingsGroup } from './ui'
import { useSavedFlash } from './useJustSaved'
import type {
  ReviewPage,
  ReviewPageBackground,
  ReviewPageEmail,
  ReviewPageWordKey,
} from '../../../convex/lib/reviewPage'
import type { ErrorCopy } from '#/components/forms/describeError'
import type { Id } from '../../../convex/_generated/dataModel'

const SAVE_ERROR_COPY: ErrorCopy = {
  PAGE_COLOUR:
    'Could not save: a colour isn’t a colour code. Use six letters and numbers after #, like #1A73E8.',
  default:
    'Could not save the page. Check the words marked below and try again.',
}

/** Where the preview's Google button would go while no link is saved. */
const SAMPLE_LINK = 'https://g.page/r/…/review'

/** Who the preview greets. */
const SAMPLE_FIRST_NAME = 'Jane'

/** The preview's height until the page in it says its own, and its bounds. */
const PREVIEW_HEIGHT = 420
const MIN_PREVIEW_HEIGHT = 240
const MAX_PREVIEW_HEIGHT = 1400

/** How long after the last change the preview is redrawn. */
const PREVIEW_WAIT_MS = 250

const BACKGROUNDS: Array<{ value: ReviewPageBackground; label: string }> = [
  { value: 'phone', label: 'Match the client’s phone' },
  { value: 'light', label: 'Always light' },
  { value: 'dark', label: 'Always dark' },
]

const EMAILS: Array<{ value: ReviewPageEmail; label: string }> = [
  { value: 'sorry', label: 'Ratings that get the sorry page' },
  { value: 'all', label: 'Every rating' },
  { value: 'none', label: 'Don’t email' },
]

/** The page's words, screen by screen, as Settings names them. */
const WORD_GROUPS: Array<{
  title: string
  fields: Array<[ReviewPageWordKey, string]>
}> = [
  {
    title: 'Words: first screen',
    fields: [
      ['startHeading', 'Heading'],
      ['startPrompt', 'Under the stars'],
    ],
  },
  {
    title: 'Words: thank-you page',
    fields: [
      ['thanksHeading', 'Heading'],
      ['thanksText', 'Words'],
      ['thanksHint', 'Inside the box'],
      ['google', 'Google button'],
      ['thanksCopy', 'Under the Google button'],
      ['thanksSkip', 'Button to finish'],
      ['thanksSend', 'Button to finish, without the Google button'],
    ],
  },
  {
    title: 'Words: sorry page',
    fields: [
      ['sorryHeading', 'Heading'],
      ['sorryText', 'Words'],
      ['sorryHint', 'Inside the box'],
      ['callMe', 'Call tick box'],
      ['comeBack', 'Return visit tick box'],
      ['sorrySend', 'Send button'],
      ['sorryGoogle', 'Above the Google button'],
    ],
  },
  {
    title: 'Words: last screen',
    fields: [
      ['doneHeading', 'Heading'],
      ['doneThanks', 'After the thank-you page'],
      ['doneSorry', 'After the sorry page'],
    ],
  },
]

type Saved = {
  link: string
  page: ReviewPage
  alertsTo: string | null
  canEmail: boolean
  logo: { light: string | null; dark: string | null }
  sample: { business: string; technician: string; jobLine: string }
}

/**
 * Settings → Reviews → Feedback page: everything about the "How did we
 * go?" page a review text's short link opens (convex/lib/reviewPage.ts),
 * with a live preview of it as a client gets it, to tap through. One Save.
 */
export function ReviewPageSection({
  businessId,
}: {
  businessId: Id<'businesses'>
}) {
  const query = useQuery(rq.reviewSettings(businessId))
  const data = query.data

  if (data === undefined) {
    return query.isError ? (
      <LoadFailed
        what="your feedback page"
        onRetry={() => void query.refetch()}
      />
    ) : (
      <ListPending label="Loading the feedback page" count={4} />
    )
  }
  if (data === null) return null
  return <ReviewPageForm businessId={businessId} saved={data} />
}

/** What Save sends: everything but whether the page is on, which
 * Settings → Reviews keeps. */
function toSend(page: ReviewPage) {
  const { on: _on, ...rest } = keptReviewPage(page)
  return rest
}

function ReviewPageForm({
  businessId,
  saved,
}: {
  businessId: Id<'businesses'>
  saved: Saved
}) {
  const id = useId()
  const hydrated = useHydrated()
  const [draft, setDraft] = useState<ReviewPage | null>(null)
  // Words are checked once left, or when a Save is refused: not mid-word.
  const [left, setLeft] = useState<Set<ReviewPageWordKey>>(new Set())
  const [refusedOnce, setRefusedOnce] = useState(false)
  const flash = useSavedFlash()

  const page = draft ?? saved.page
  const sending = toSend(page)
  const dirty =
    draft !== null &&
    JSON.stringify(sending) !== JSON.stringify(toSend(saved.page))
  const check = checkReviewPage(page)

  const convexSave = useConvexMutation(api.reviews.saveReviewPage)
  const save = useMutation({
    mutationFn: (sent: ReturnType<typeof toSend>) =>
      convexSave({ businessId, page: sent }),
    onSuccess: (_, sent) => {
      // Changed again while it saved: that stays, as it isn't saved yet.
      setDraft((now) =>
        now !== null && JSON.stringify(toSend(now)) === JSON.stringify(sent)
          ? null
          : now,
      )
      setRefusedOnce(false)
      flash.mark()
    },
  })

  const change = (patch: Partial<ReviewPage>) => {
    save.reset()
    setDraft({ ...page, ...patch })
  }
  const word = (key: ReviewPageWordKey) =>
    page.words[key] ?? REVIEW_PAGE_WORDS[key].standard
  const setWord = (key: ReviewPageWordKey, value: string) =>
    change({ words: { ...page.words, [key]: value } })
  const toggleStar = (list: Array<number>, n: number, on: boolean) =>
    on
      ? [...new Set([...list, n])].sort((a, b) => a - b)
      : list.filter((m) => m !== n)

  // The preview: the page as a client gets it, saving nothing. It reopens on
  // the last rating tapped in it, so an edit to the sorry page shows there.
  // It sizes itself to the page shown in it, as it reports its height.
  const frame = useRef<HTMLIFrameElement>(null)
  const lastRating = useRef(0)
  const [frameHeight, setFrameHeight] = useState(PREVIEW_HEIGHT)
  useEffect(() => {
    const listen = (event: MessageEvent) => {
      if (event.source !== frame.current?.contentWindow) return
      const said = event.data as {
        pestm8ReviewPreview?: unknown
        pestm8ReviewPreviewHeight?: unknown
      } | null
      if (typeof said?.pestm8ReviewPreview === 'number') {
        lastRating.current = said.pestm8ReviewPreview
      }
      const height = said?.pestm8ReviewPreviewHeight
      if (typeof height === 'number' && Number.isFinite(height)) {
        setFrameHeight(
          Math.min(MAX_PREVIEW_HEIGHT, Math.max(MIN_PREVIEW_HEIGHT, height)),
        )
      }
    }
    window.addEventListener('message', listen)
    return () => window.removeEventListener('message', listen)
  }, [])
  const html = useMemo(
    () =>
      renderReviewPage(resolveReviewPage(page), {
        businessName: saved.sample.business,
        logo: saved.logo,
        firstName: SAMPLE_FIRST_NAME,
        technician: saved.sample.technician || 'Kevin',
        jobLine: saved.sample.jobLine,
        googleLink: saved.link || SAMPLE_LINK,
        live: false,
        peek: false,
        nonce: null,
        startAt: lastRating.current,
      }),
    [page, saved],
  )
  // Redrawn a moment after the last keystroke, not on every one.
  const [shownHtml, setShownHtml] = useState(html)
  useEffect(() => {
    const wait = window.setTimeout(() => setShownHtml(html), PREVIEW_WAIT_MS)
    return () => window.clearTimeout(wait)
  }, [html])

  const gating = hidesGoogle(page)

  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault()
        if (!dirty || save.isPending) return
        if (!check.ok) {
          setRefusedOnce(true)
          return
        }
        save.mutate(sending)
      }}
    >
      <SettingsGroup
        title="Preview"
        footer="Tap a star to see each page. Nothing is saved here, and the Google button goes nowhere."
      >
        <iframe
          ref={frame}
          title="Preview of the feedback page"
          sandbox="allow-scripts"
          srcDoc={shownHtml}
          style={{ height: frameHeight }}
          className="block w-full border-0"
        />
      </SettingsGroup>

      <SettingsGroup title="Button colour">
        <ColourRow
          label="Button colour"
          colours={REVIEW_PAGE_COLOURS}
          value={page.buttonColour}
          disabled={!hydrated}
          onChange={(colour) => change({ buttonColour: colour })}
        />
      </SettingsGroup>

      <SettingsGroup title="Star colour">
        <ColourRow
          label="Star colour"
          colours={STAR_COLOURS}
          value={page.starColour}
          disabled={!hydrated}
          onChange={(colour) => change({ starColour: colour })}
        />
      </SettingsGroup>

      <SettingsGroup title="Background">
        <TickRows
          label="Background"
          options={BACKGROUNDS}
          value={page.background}
          disabled={!hydrated}
          onChange={(background) => change({ background })}
        />
      </SettingsGroup>

      <SettingsGroup
        title="At the top"
        footer="Your logo comes from Settings → Business."
      >
        <ReportSwitchRow
          title="Show your logo"
          checked={page.showLogo}
          disabled={!hydrated}
          failed={false}
          onCheckedChange={(showLogo) => change({ showLogo })}
        />
        <ReportSwitchRow
          title="Show the job, its day and technician"
          checked={page.showJob}
          disabled={!hydrated}
          failed={false}
          onCheckedChange={(showJob) => change({ showJob })}
        />
      </SettingsGroup>

      <SettingsGroup
        title="Which page each rating gets"
        footer="The thank-you page asks them to share it on Google. The sorry page asks what went wrong."
      >
        {[...STAR_COUNTS].reverse().map((n) => {
          const captionId = `${id}-page-${n}`
          return (
            <div key={n} className={ROW_CLASS}>
              <span
                id={captionId}
                className="min-w-0 flex-1 text-body text-ink"
              >
                {starsWords(n)}
              </span>
              <div className="w-48 shrink-0">
                <Segmented
                  kind="choice"
                  labelledBy={captionId}
                  disabled={!hydrated}
                  value={page.thanksFor.includes(n) ? 'thanks' : 'sorry'}
                  options={[
                    { value: 'thanks', label: 'Thank you' },
                    { value: 'sorry', label: 'Sorry' },
                  ]}
                  onChange={(value) =>
                    change({
                      thanksFor: toggleStar(
                        page.thanksFor,
                        n,
                        value === 'thanks',
                      ),
                    })
                  }
                />
              </div>
            </div>
          )
        })}
      </SettingsGroup>

      <SettingsGroup
        title="Who sees the Google button"
        footer={
          gating ? (
            <span className="flex items-start gap-1.5 text-amber-ink">
              <TriangleAlert
                aria-hidden
                size={14}
                strokeWidth={2}
                className="mt-0.5 shrink-0"
              />
              <span>
                Hiding the button from some ratings is review gating. Google’s
                rules ban it: Google can stop new reviews, take down the ones
                you have, or warn people on your listing. It can also break
                Australian consumer law.
              </span>
            </span>
          ) : (
            'Every rating sees it, as Google’s rules ask. Turn one off to hide the button from that rating.'
          )
        }
      >
        {[...STAR_COUNTS].reverse().map((n) => (
          <ReportSwitchRow
            key={n}
            title={starsWords(n)}
            checked={page.googleFor.includes(n)}
            disabled={!hydrated}
            failed={false}
            onCheckedChange={(on) =>
              change({ googleFor: toggleStar(page.googleFor, n, on) })
            }
          />
        ))}
      </SettingsGroup>

      <SettingsGroup title="On the pages">
        <ReportSwitchRow
          title="A box for their words on the thank-you page"
          checked={page.thanksBox}
          disabled={!hydrated}
          failed={false}
          onCheckedChange={(thanksBox) => change({ thanksBox })}
        />
        <ReportSwitchRow
          title="A box for their words on the sorry page"
          checked={page.sorryBox}
          disabled={!hydrated}
          failed={false}
          onCheckedChange={(sorryBox) => change({ sorryBox })}
        />
        <ReportSwitchRow
          title={`“${word('callMe')}” on the sorry page`}
          checked={page.callMe}
          disabled={!hydrated}
          failed={false}
          onCheckedChange={(callMe) => change({ callMe })}
        />
        <ReportSwitchRow
          title={`“${word('comeBack')}” on the sorry page`}
          checked={page.comeBack}
          disabled={!hydrated}
          failed={false}
          onCheckedChange={(comeBack) => change({ comeBack })}
        />
      </SettingsGroup>

      {WORD_GROUPS.map((group) => (
        <SettingsGroup
          key={group.title}
          title={group.title}
          footer={
            <>
              Fill-ins: {'{first name}'}, {'{business}'} and {'{technician}'}.
              Left blank, the standard words are used.
            </>
          }
        >
          {group.fields.map(([key, label]) => {
            const fieldId = `${id}-${key}`
            const lineId = `${fieldId}-line`
            const value = word(key)
            const wordCheck = checkPageWord(key, value)
            const shown = left.has(key) || refusedOnce
            const line =
              shown && !wordCheck.ok
                ? wordCheck.reason === 'tooLong'
                  ? `Keep it to ${REVIEW_PAGE_WORDS[key].max} characters.`
                  : `${wordCheck.fillIn} isn’t a fill-in, so it would show as typed.`
                : null
            const long = REVIEW_PAGE_WORDS[key].max >= 200
            const common = {
              id: fieldId,
              value,
              disabled: !hydrated,
              maxLength: REVIEW_PAGE_WORDS[key].max + 50,
              placeholder: REVIEW_PAGE_WORDS[key].standard,
              autoCapitalize: 'sentences',
              'aria-invalid': line !== null || undefined,
              'aria-describedby': line ? lineId : undefined,
              onBlur: () => setLeft((now) => new Set(now).add(key)),
            }
            return (
              <FieldRow key={key} id={fieldId} label={label}>
                {long ? (
                  <textarea
                    {...common}
                    rows={3}
                    onChange={(event) => setWord(key, event.target.value)}
                    className={`${FIELD_SURFACE} w-full py-3 leading-relaxed disabled:opacity-50 ${line ? 'ring-2 ring-red' : ''}`}
                  />
                ) : (
                  <input
                    {...common}
                    type="text"
                    enterKeyHint="next"
                    onChange={(event) => setWord(key, event.target.value)}
                    className={`${fieldInputClass('lg', line !== null)} disabled:opacity-50`}
                  />
                )}
                {line && (
                  <FieldMessage id={lineId} tone="error">
                    {line}
                  </FieldMessage>
                )}
              </FieldRow>
            )
          })}
        </SettingsGroup>
      ))}

      {Object.keys(page.words).some(
        (key) =>
          page.words[key as ReviewPageWordKey]?.trim() !==
          REVIEW_PAGE_WORDS[key as ReviewPageWordKey].standard,
      ) && (
        <div className="mt-2 px-1">
          <button
            type="button"
            disabled={!hydrated}
            onClick={() => {
              change({ words: {} })
              setLeft(new Set())
            }}
            className="tap-target relative py-2 text-body font-semibold text-blue disabled:opacity-50"
          >
            Use the standard words everywhere
          </button>
        </div>
      )}

      <SettingsGroup
        title="Email us about"
        footer={emailFooter(saved, page.emailAbout)}
      >
        <TickRows
          label="Email us about"
          options={EMAILS}
          value={page.emailAbout}
          disabled={!hydrated}
          onChange={(emailAbout) => change({ emailAbout })}
        />
      </SettingsGroup>

      {save.isError && (
        <FormAlert className="mt-3" error={save.error} copy={SAVE_ERROR_COPY} />
      )}
      {refusedOnce && !check.ok && (
        <FormAlert className="mt-3">
          {check.reason === 'colour'
            ? SAVE_ERROR_COPY.PAGE_COLOUR
            : 'Could not save: some words need a look. They’re marked above.'}
        </FormAlert>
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

function starsWords(n: number): string {
  return n === 1 ? '1 star' : `${n} stars`
}

function emailFooter(saved: Saved, about: ReviewPageEmail): string {
  if (about === 'none') return 'Ratings show on the job sheet and in Reviews.'
  if (!saved.canEmail) {
    return 'This copy of PestM8 can’t send email, so ratings show only on the job sheet and in Reviews.'
  }
  if (saved.alertsTo === null) {
    return 'Add your business email in Settings → Business to get these.'
  }
  return `Sent to ${saved.alertsTo} with their words, and whether they want a call or a return visit.`
}

/** A choice of one, as rows with a tick: Appearance's way, as a phone's
 * width would wrap these into a segmented control's two lines. */
function TickRows<T extends string>({
  label,
  options,
  value,
  disabled,
  onChange,
}: {
  label: string
  options: Array<{ value: T; label: string }>
  value: T
  disabled: boolean
  onChange: (value: T) => void
}) {
  return (
    <div role="radiogroup" aria-label={label}>
      {options.map((option) => {
        const selected = option.value === value
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={selected}
            disabled={disabled}
            onClick={() => onChange(option.value)}
            // The card's hairlines are drawn between its direct children,
            // and the radiogroup is its only one.
            className={`${ROW_CLASS} border-hairline disabled:opacity-50 [&:not(:first-child)]:border-t`}
          >
            <RowBody title={option.label} />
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
  )
}

const SWATCH =
  'group flex size-11 items-center justify-center rounded-full outline-none transition active:scale-[.95] focus-visible:ring-2 focus-visible:ring-blue'
// A hairline round each, so black still shows on the dark theme's card.
const CHIP =
  'flex size-8 items-center justify-center rounded-full border border-hairline ring-offset-2 ring-offset-surface group-data-[state=checked]:ring-2 group-data-[state=checked]:ring-ink'

/** A colour: one of the offered swatches, or the business's own code. */
function ColourRow({
  label,
  colours,
  value,
  disabled,
  onChange,
}: {
  label: string
  colours: ReadonlyArray<{ value: string; name: string }>
  value: string
  disabled: boolean
  onChange: (colour: string) => void
}) {
  const id = useId()
  const codeId = `${id}-code`
  const lineId = `${id}-line`
  const valid = normaliseColour(value)
  const [left, setLeft] = useState(false)
  return (
    <>
      <div className="px-2 py-2">
        <RadioGroup.Root
          aria-label={label}
          value={valid ?? ''}
          onValueChange={onChange}
          disabled={disabled}
          className="flex flex-wrap gap-0.5"
        >
          {colours.map((colour) => (
            <RadioGroup.Item
              key={colour.value}
              value={colour.value}
              aria-label={colour.name}
              className={SWATCH}
            >
              <span className={CHIP} style={{ backgroundColor: colour.value }}>
                <RadioGroup.Indicator>
                  <Check
                    size={16}
                    strokeWidth={2.2}
                    className="text-white"
                    aria-hidden
                  />
                </RadioGroup.Indicator>
              </span>
            </RadioGroup.Item>
          ))}
        </RadioGroup.Root>
      </div>
      <FieldRow id={codeId} label="Or your own colour code">
        <div className="flex items-center gap-3">
          <span
            aria-hidden
            className="size-8 shrink-0 rounded-full border border-hairline"
            style={{ backgroundColor: valid ?? 'transparent' }}
          />
          <input
            id={codeId}
            type="text"
            value={value}
            disabled={disabled}
            onChange={(event) => onChange(event.target.value)}
            onBlur={() => setLeft(true)}
            maxLength={7}
            autoCapitalize="characters"
            autoCorrect="off"
            spellCheck={false}
            placeholder="#1A73E8"
            aria-invalid={(left && valid === null) || undefined}
            aria-describedby={left && valid === null ? lineId : undefined}
            className={`${fieldInputClass('lg', left && valid === null)} disabled:opacity-50`}
          />
        </div>
        {left && valid === null && (
          <FieldMessage id={lineId} tone="error">
            Use # and six letters or numbers, like #1A73E8.
          </FieldMessage>
        )}
      </FieldRow>
    </>
  )
}
