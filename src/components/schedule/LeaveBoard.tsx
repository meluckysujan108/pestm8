import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query'
import { useConvexMutation } from '@convex-dev/react-query'
import { CalendarOff } from 'lucide-react'
import { api } from '../../../convex/_generated/api'
import type { Id } from '../../../convex/_generated/dataModel'
import {
  LINK_BUTTON_COMPACT,
  SECONDARY_BUTTON_COMPACT,
} from '#/components/primitives/buttons'
import {
  leaveDetail,
  leaveHeadline,
  leaveNewsJobs,
  leaveNewsTitle,
  leaveRange,
} from '#/lib/leaveWords'
import { LEAVE_KIND_LABEL } from '../../../convex/lib/leave'
import { rq } from '#/lib/routeQueries'
import { useHydrated } from '#/lib/useHydrated'

/**
 * Who is away, on the Schedule (six changes plan, R6a), in Overview and in
 * My jobs alike.
 *
 * A leave this person hasn't seen yet comes as a notice, once — "Kevin will
 * be on leave" with the days and how many of his jobs fall in them — until
 * OK puts it away on every device (`leave.dismiss`), as "joined the team"
 * does. Anyone away today, or from within the next fortnight, has a line on
 * the strip under it for as long as that holds.
 */
export function LeaveBoard({
  businessId,
  today,
  onSeeJobs,
}: {
  businessId: Id<'businesses'>
  /** The business's day (`useToday`). */
  today: string
  /** The person's jobs in those days: the week of the leave's first day
   * still to come, filtered to them. */
  onSeeJobs: (membershipId: Id<'memberships'>, fromDay: string) => void
}) {
  const hydrated = useHydrated()
  const { data } = useQuery({
    // Warmed by the schedule's loader with the same day, so it is there
    // with the page rather than pushing the day down after it.
    ...rq.leaveBoard(businessId, today),
    placeholderData: keepPreviousData,
  })
  const dismiss = useConvexMutation(api.leave.dismiss)
  const putAway = useMutation({
    mutationFn: (leaveId: Id<'leave'>) => dismiss({ businessId, leaveId }),
  })

  if (!data) return null
  const news = data.news.filter((leave) => leave.leaveId !== putAway.variables)
  const newsIds = new Set(news.map((leave) => leave.leaveId))
  // A leave still being told as news isn't said twice.
  const strip = data.ahead.filter((leave) => !newsIds.has(leave.leaveId))
  if (news.length === 0 && strip.length === 0) return null

  return (
    <div className="flex flex-col gap-2 px-4 pt-3 lg:pt-4">
      {news.map((leave) => {
        const jobsLine = leaveNewsJobs(leave)
        const fromDay = leave.firstDay > today ? leave.firstDay : today
        return (
          <section
            key={leave.leaveId}
            aria-label={leaveNewsTitle(leave, today)}
            className="rounded-2xl border border-hairline bg-surface p-3 shadow-elevation"
          >
            <div className="flex items-start gap-3">
              <Initial name={leave.name} colour={leave.colour} />
              <span className="min-w-0 flex-1">
                <span className="block text-[16px] font-semibold text-ink">
                  {leaveNewsTitle(leave, today)}
                </span>
                <span className="block text-caption text-ink-2">
                  {leaveRange(leave, today)}
                  {leave.kind && ` · ${LEAVE_KIND_LABEL[leave.kind]}`}
                </span>
                {jobsLine && (
                  <span className="mt-0.5 block text-caption text-muted">
                    {jobsLine}
                  </span>
                )}
              </span>
            </div>
            <div className="ml-[52px] mt-2 flex flex-wrap gap-2">
              {leave.jobs !== null && leave.jobs > 0 && (
                <button
                  type="button"
                  disabled={!hydrated}
                  onClick={() => {
                    putAway.mutate(leave.leaveId)
                    onSeeJobs(leave.membershipId, fromDay)
                  }}
                  className={`${LINK_BUTTON_COMPACT} px-3.5`}
                >
                  See the jobs
                </button>
              )}
              <button
                type="button"
                disabled={!hydrated || putAway.isPending}
                onClick={() => putAway.mutate(leave.leaveId)}
                aria-label={`OK: ${leaveNewsTitle(leave, today)}`}
                className={`${SECONDARY_BUTTON_COMPACT} px-5`}
              >
                OK
              </button>
            </div>
          </section>
        )
      })}

      {strip.length > 0 && (
        <ul
          aria-label="Who’s away"
          className="flex flex-col divide-y divide-hairline rounded-2xl border border-hairline bg-surface shadow-elevation"
        >
          {strip.map((leave) => (
            <li
              key={leave.leaveId}
              className="flex min-h-12 items-center gap-3 px-3 py-2"
            >
              <CalendarOff
                size={18}
                strokeWidth={2}
                aria-hidden
                className="shrink-0 text-muted"
              />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-body font-semibold text-ink">
                  {leaveHeadline(leave, today)}
                </span>
                <span className="block truncate text-caption text-muted">
                  {leaveDetail(leave, today)}
                </span>
              </span>
              <span
                aria-hidden
                className="size-2.5 shrink-0 rounded-full"
                style={{ backgroundColor: leave.colour }}
              />
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function Initial({ name, colour }: { name: string; colour: string }) {
  return (
    <span
      aria-hidden
      className="flex size-10 shrink-0 items-center justify-center rounded-full text-[16px] font-semibold text-white"
      style={{ backgroundColor: colour }}
    >
      {name.trim().charAt(0).toUpperCase()}
    </span>
  )
}
