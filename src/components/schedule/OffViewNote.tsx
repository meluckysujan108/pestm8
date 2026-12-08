import { useListOf } from '#/lib/access'
import { personLabel } from '#/lib/assignees'
import type { Role } from '../../../convex/lib/capabilities'

/**
 * Said before the job disappears, not after.
 *
 * In My jobs the schedule shows only the owner's own work, so booking
 * his subcontractor's next visit from there puts the job somewhere he is not
 * looking — and it vanishes from the screen the instant he saves. Nothing is
 * wrong, and without this it would look as though something was.
 *
 * Wherever the list on screen is one person's own work (`listOfIn`): My
 * jobs, someone who may see only their own, and inside someone else's
 * account (`listScope` in convex/lib/actor.ts). A job for anyone else, who
 * isn't going along, leaves the list there too. In Overview it stays on
 * screen, so nothing is said.
 */
export function OffViewNote({
  assignee,
  people,
  alsoGoing = [],
}: {
  assignee: string
  people: ReadonlyArray<{ _id: string; name: string; role: Role }>
  /** Everyone going beside the lead: someone also going still sees it. */
  alsoGoing?: ReadonlyArray<string>
}) {
  // Whose work the list on screen is, where it is one person's.
  const listOf = useListOf()?.membershipId ?? null

  if (
    listOf === null ||
    assignee === '' ||
    assignee === listOf ||
    alsoGoing.includes(listOf)
  ) {
    return null
  }

  const person = people.find((p) => p._id === assignee)
  if (!person) return null

  return (
    <p className="text-caption text-muted">
      This goes on {personLabel(person)}’s schedule, so it won’t show in your
      current view.
    </p>
  )
}
