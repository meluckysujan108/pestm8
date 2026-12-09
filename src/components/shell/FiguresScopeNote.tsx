import { useAccess, useViewMode } from '#/lib/access'
import { firstName } from '#/lib/jobPeople'
import { useLineDown } from '#/lib/offline/useLineDown'
import { useHydrated } from '#/lib/useHydrated'
import { NeedsSignal, VIEW_NEEDS_SIGNAL, useSetView } from '#/lib/useSetView'
import type { Id } from '../../../convex/_generated/dataModel'

/**
 * Said under totals that cover less than the whole business, so nobody takes
 * their own figures for everyone's: Analytics and Payments.
 *
 * In My jobs it carries the way out, "Switch to Overview", where the figures
 * are — everyone opens in My jobs, and an owner reading his own unpaid work
 * as the business's would miss everyone else's. In a contractor's Overview
 * the figures are their team's, still not the whole business's. Inside
 * someone else's account they are that person's own (`listScope` in
 * convex/lib/actor.ts), and named as theirs. Anyone else whose figures are
 * their own has no Overview to go to.
 *
 * `scope` is the server's answer for these figures (`wireScope` in
 * convex/lib/jobScope.ts), so it is never ahead of or behind the view.
 *
 * With the line down, Switch to Overview is refused at once and says so
 * under it, while the line stays down (`NeedsSignal`).
 */
export function FiguresScopeNote({
  businessId,
  scope,
  className = '',
}: {
  businessId: Id<'businesses'>
  scope: 'business' | 'assignee' | undefined
  className?: string
}) {
  const mode = useViewMode()
  const { actingAs } = useAccess()
  const hydrated = useHydrated()
  const setView = useSetView(businessId)
  const down = useLineDown()
  const refused = setView.error instanceof NeedsSignal && down !== null

  if (scope !== 'assignee') return null

  return (
    <p className={`text-caption text-muted ${className}`}>
      {actingAs
        ? `These figures cover ${firstName(actingAs.name)}’s own jobs.`
        : mode === 'everyone'
          ? 'These figures cover your team’s jobs.'
          : 'These figures cover your own jobs.'}
      {mode === 'mine' && (
        <>
          {' '}
          <button
            type="button"
            disabled={!hydrated || setView.isPending}
            onClick={() => setView.mutate({ kind: 'everyone' })}
            className="relative tap-target font-semibold text-blue disabled:opacity-50"
          >
            Switch to Overview
          </button>
          {refused && (
            <span role="alert" className="block text-amber-ink">
              {VIEW_NEEDS_SIGNAL}
            </span>
          )}
        </>
      )}
    </p>
  )
}
