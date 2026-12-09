import { useQuery } from '@tanstack/react-query'
import { convexQuery } from '@convex-dev/react-query'
import { Link } from '@tanstack/react-router'
import { DropdownMenu } from 'radix-ui'
import { BadgeCheck, Check, ChevronDown, Users } from 'lucide-react'
import { api } from '../../../convex/_generated/api'
import { useAccess, useActing, useViewMode } from '#/lib/access'
import { roleLabel } from '#/lib/assignees'
import { lineDown as lineDownNow, useLineDown } from '#/lib/offline/useLineDown'
import { useHydrated } from '#/lib/useHydrated'
import { NeedsSignal, VIEW_NEEDS_SIGNAL, useSetView } from '#/lib/useSetView'
import type { ReactNode } from 'react'
import type { Id } from '../../../convex/_generated/dataModel'

/**
 * "Whose work am I looking at": Overview (everything this person may see),
 * My jobs (only the jobs they are on), or — for the owner — somebody else's
 * account. Beside the + in the header, on every screen that has one.
 *
 * Everyone whose lists can show more than their own work gets it: the owner,
 * a contractor with a team, a subcontractor allowed to see all jobs. Each
 * device opens in My jobs and remembers what was picked on it.
 *
 * Rendered only when `access.me` says this person gets it, so the rule
 * (`canChooseView`) lives on the server and nowhere here. A Radix
 * DropdownMenu, not a Popover: this is a single choice among options, which
 * is what a menu of radio items says to a screen reader — and a Popover's
 * `role=dialog` would collide with the unscoped dialog locators all over e2e.
 * Everyone else who may work in another account does it from Settings.
 *
 * The trigger stays the 36px of its neighbours, so the header never grows. On a phone it
 * is a glyph alone; readable at a glance from the ladder, which is the point:
 * a group for Overview, their own initial for My jobs, an amber ring when
 * they are working in someone else's account.
 *
 * With the line down a choice is refused at once (`NeedsSignal`), and the
 * menu stays open to say so under the list, as the business switcher does,
 * for as long as the line is down: never held for signal, to switch the
 * view whenever it came.
 */
export function ViewMenu({
  businessId,
  businessSlug,
}: {
  businessId: Id<'businesses'>
  businessSlug: string
}) {
  const mode = useViewMode()
  const acting = useActing()
  const access = useAccess()
  // Per src/lib/useHydrated.ts: before hydration this would open nothing.
  const hydrated = useHydrated()
  // Not suspense: the header must never wait on a list of names. The trigger's
  // shape comes from `access.me`, already loaded; details fill in after.
  // And only for someone who gets the menu: everyone else would be holding a
  // subscription open on every page to be told `null` — hence 'skip': a
  // query switched off with `enabled` keeps its subscription all the same.
  const { data: options, isError } = useQuery(
    convexQuery(api.views.options, mode !== null ? { businessId } : 'skip'),
  )
  const setView = useSetView(businessId)
  const down = useLineDown()
  const refused = setView.error instanceof NeedsSignal && down !== null

  if (mode === null) return null

  const me = options?.me
  const accounts = options?.accounts ?? []
  const inside =
    mode === 'account'
      ? accounts.find((a) => a.membershipId === acting.membershipId)
      : undefined

  const label =
    mode === 'everyone'
      ? 'Overview'
      : mode === 'mine'
        ? 'My jobs'
        : inside?.name || acting.name || 'Their account'

  // What Overview holds. Until the menu's details land, a contractor's is
  // more likely their team; it is settled long before the menu is opened.
  const overview =
    options?.overview ?? (access.role === 'contractor' ? 'team' : 'everyone')

  // One value across all the radio items: a view's own name, or the id of the
  // account being worked in.
  const current = mode === 'account' ? acting.membershipId : mode

  // A choice the line will refuse leaves the menu open, to say so in it.
  const keepOpen = (next: string) => next !== current && lineDownNow() !== null

  const choose = (next: string) => {
    if (next === current || setView.isPending) return
    if (next === 'everyone' || next === 'mine') {
      setView.mutate({ kind: next })
      return
    }
    const account = accounts.find((a) => a.membershipId === next)
    if (account) {
      setView.mutate({ kind: 'account', membershipId: account.membershipId })
    }
  }

  return (
    <DropdownMenu.Root
      // A refusal said is cleared as the menu opens again; never a switch
      // under way, whose pending state is what holds the trigger.
      onOpenChange={(open) => {
        if (open && !setView.isPending) setView.reset()
      }}
    >
      <DropdownMenu.Trigger
        type="button"
        // Also while a choice is saving, so a second tap cannot land in the
        // middle of the first and be silently dropped.
        disabled={!hydrated || setView.isPending}
        aria-label="Whose jobs to show"
        className="relative tap-target flex h-9 shrink-0 items-center gap-1.5 rounded-full bg-surface-2 text-ink-2 transition active:scale-[.95] disabled:opacity-50 md:pr-3"
      >
        {mode === 'everyone' ? (
          <Glyph>
            <Users size={18} strokeWidth={1.7} />
          </Glyph>
        ) : mode === 'mine' ? (
          <Initial name={me?.name ?? ''} colour={me?.colour} />
        ) : (
          <Initial
            name={inside?.name ?? acting.name ?? ''}
            colour={inside?.colour}
            ring
          />
        )}
        <span className="hidden max-w-28 truncate text-caption font-semibold md:inline">
          {label}
        </span>
        <ChevronDown
          size={14}
          strokeWidth={2.2}
          className="hidden text-muted md:block"
        />
      </DropdownMenu.Trigger>

      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="end"
          sideOffset={6}
          className="z-50 max-h-[70vh] w-64 overflow-y-auto rounded-2xl border border-hairline bg-surface p-1.5 shadow-elevation"
        >
          <DropdownMenu.RadioGroup value={current} onValueChange={choose}>
            <Choice
              keepOpen={keepOpen}
              value="everyone"
              glyph={
                <Glyph>
                  <Users size={16} strokeWidth={2} />
                </Glyph>
              }
              title="Overview"
              caption={
                overview === 'team' ? 'Your team’s jobs' : 'Everyone’s jobs'
              }
            />
            <Choice
              keepOpen={keepOpen}
              value="mine"
              glyph={<Initial name={me?.name ?? ''} colour={me?.colour} />}
              title="My jobs"
              caption="Only jobs you’re on"
            />

            {/* The first open on a slow phone can beat the names here; an
                empty section would read as "nobody to switch to". Refused
                by the server, it says so rather than loading for good; a
                refusal isn't signal, and a refetch would only be refused
                again. Out of reach, ConnectionNotice says that. Only the
                owner has accounts to list here; everyone else's menu is
                whole without them. */}
            {options === undefined &&
              access.role === 'owner' &&
              (isError ? (
                <p
                  role="alert"
                  className="px-2.5 py-2 text-caption text-amber-ink"
                >
                  Could not load the team. Reload PestM8 to try again.
                </p>
              ) : (
                <p className="px-2.5 py-2 text-caption text-muted">
                  Loading the team…
                </p>
              ))}
            {accounts.length > 0 && (
              <>
                <DropdownMenu.Separator className="my-1 border-t border-hairline" />
                {/* "Work in" rather than "view as", as on the Settings hub:
                    what follows is writing under their name. */}
                <DropdownMenu.Label className="section-label px-2.5 pb-1 pt-2">
                  Work in another account
                </DropdownMenu.Label>
                {accounts.map((a) => (
                  <Choice
                    key={a.membershipId}
                    keepOpen={keepOpen}
                    value={a.membershipId}
                    glyph={<Initial name={a.name} colour={a.colour} />}
                    title={a.name || roleLabel(a.role)}
                    caption={roleLabel(a.role)}
                  />
                ))}
              </>
            )}
          </DropdownMenu.RadioGroup>

          {/* After the list, so nothing in it moves. */}
          {refused && (
            <p
              role="alert"
              className="px-2.5 pb-1.5 pt-1 text-caption text-amber-ink"
            >
              {VIEW_NEEDS_SIGNAL}
            </p>
          )}

          {/* Working his own jobs means signing his own certificates, which a
              blank licence number refuses — better said here than at the end
              of an inspection. */}
          {me?.licenceMissing && (
            <>
              <DropdownMenu.Separator className="my-1 border-t border-hairline" />
              <DropdownMenu.Item asChild>
                <Link
                  to="/$businessSlug/settings/licence"
                  params={{ businessSlug }}
                  className="flex items-start gap-2 rounded-xl px-2.5 py-2 text-caption text-muted outline-none transition data-[highlighted]:bg-surface-2"
                >
                  <BadgeCheck
                    size={16}
                    strokeWidth={2}
                    className="mt-px shrink-0 text-blue"
                  />
                  Add your licence number in Settings so you can sign
                  certificates.
                </Link>
              </DropdownMenu.Item>
            </>
          )}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}

function Choice({
  value,
  glyph,
  title,
  caption,
  keepOpen,
}: {
  value: string
  glyph: ReactNode
  title: string
  caption: string
  keepOpen: (value: string) => boolean
}) {
  return (
    <DropdownMenu.RadioItem
      value={value}
      onSelect={(event) => {
        if (keepOpen(value)) event.preventDefault()
      }}
      className="flex cursor-pointer items-center gap-2.5 rounded-xl px-2 py-1.5 outline-none transition data-[highlighted]:bg-surface-2"
    >
      {glyph}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-row-title text-ink">{title}</span>
        <span className="block truncate text-caption text-muted">
          {caption}
        </span>
      </span>
      <DropdownMenu.ItemIndicator>
        <Check size={16} strokeWidth={2.2} className="text-blue" />
      </DropdownMenu.ItemIndicator>
    </DropdownMenu.RadioItem>
  )
}

function Glyph({ children }: { children: ReactNode }) {
  return (
    <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-surface-2 text-ink-2">
      {children}
    </span>
  )
}

/** A person as a coloured initial — theirs, in their schedule colour. */
function Initial({
  name,
  colour,
  ring = false,
}: {
  name: string
  colour?: string
  ring?: boolean
}) {
  return (
    <span
      aria-hidden
      className={[
        'flex size-9 shrink-0 items-center justify-center rounded-full text-body font-semibold text-white',
        ring ? 'ring-2 ring-amber ring-offset-2 ring-offset-canvas' : '',
      ].join(' ')}
      style={{ backgroundColor: colour ?? 'var(--color-muted)' }}
    >
      {name.trim().charAt(0).toUpperCase()}
    </span>
  )
}
