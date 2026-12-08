/**
 * Everyone on a job as the app draws them: its lead ("Assigned to") first,
 * then the people also going (convex/lib/jobPeople.ts), each with their own
 * colour. Pure, and light enough for the job card.
 */

export type PersonOnJob = { name: string; colour: string }

export function everyoneOnJob(job: {
  assigneeName?: string
  assigneeColour: string
  /** Absent from a backend older than shared jobs: then just the lead. */
  alsoGoing?: ReadonlyArray<{ name: string; colour: string }>
}): Array<PersonOnJob> {
  return [
    ...(job.assigneeName
      ? [{ name: job.assigneeName, colour: job.assigneeColour }]
      : []),
    ...(job.alsoGoing ?? []).filter((person) => person.name !== ''),
  ]
}

/** "Terence", "Terence and Kevin", "Terence, Kevin and Sam". */
export function namesOf(people: ReadonlyArray<{ name: string }>): string {
  const names = people.map((person) => person.name)
  if (names.length <= 1) return names[0] ?? ''
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
}

/** A person's first name, for a card row where space is short. */
export function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] ?? name
}

/**
 * What the "Also going" picker says once as many are ticked as a job can take
 * (the edit form and New Job alike): why a tap on anyone else does nothing,
 * and how to make room. `leadName` is "you" on the lead's own job.
 */
export function alsoGoingFullLabel(leadName: string, max: number): string {
  return `That’s ${max}, the most who can go with ${leadName}. Untick someone to choose someone else.`
}

/**
 * Whose work a list is, where it is one person's: yours in My jobs, or where
 * you may see only your own work (`listsOwnOnly`, with no view to choose),
 * theirs inside someone else's account, and the technician chosen in
 * Overview's filter. `name` is how a card names them, a first name, or null
 * for the person looking ("you").
 */
export type ListOf = { membershipId: string; name: string | null }

export function listOfIn(
  access: {
    membershipId: string
    actingAs: { membershipId: string; name: string } | null
    view?: { mode: 'everyone' | 'mine' | 'account' } | null
    listsOwnOnly?: boolean
  },
  /** The person chosen in the list's filter, if any. */
  chosen?: { membershipId: string; name: string } | null,
): ListOf | null {
  if (access.actingAs) {
    return {
      membershipId: access.actingAs.membershipId,
      name: firstName(access.actingAs.name),
    }
  }
  if (access.view?.mode === 'mine' || access.listsOwnOnly === true) {
    return { membershipId: access.membershipId, name: null }
  }
  if (!chosen) return null
  return chosen.membershipId === access.membershipId
    ? { membershipId: chosen.membershipId, name: null }
    : { membershipId: chosen.membershipId, name: firstName(chosen.name) }
}

type SharedJob = {
  assignedMembershipId: string
  assigneeName?: string
  assigneeColour?: string
  alsoGoing?: ReadonlyArray<{ _id: string; name: string; colour: string }>
}

/**
 * A job someone else leads that the list's person is going on: on their
 * list because they go, and theirs to work, but not theirs to run. The card
 * says so ("Terence leads · you’re going too") and its stripe carries both
 * colours, the lead's first. Null on the person's own jobs, on jobs they
 * aren't on, and where no list is one person's.
 */
export function goingAlong(
  job: SharedJob,
  list: ListOf | null,
): {
  line: string
  /** The line's two halves, "Terence leads" and "you’re going too", so a
   * card too narrow for it breaks it between them. */
  parts: [string, string]
  leadColour: string
  ownColour: string
} | null {
  if (!list || job.assignedMembershipId === list.membershipId) return null
  const own = (job.alsoGoing ?? []).find((p) => p._id === list.membershipId)
  if (!own) return null
  // A lead with no name to hand (someone since removed) is still not you.
  const leads = job.assigneeName
    ? `${firstName(job.assigneeName)} leads`
    : 'Someone else leads'
  const going = `${list.name === null ? 'you’re' : `${list.name}’s`} going too`
  return {
    line: `${leads} · ${going}`,
    parts: [leads, going],
    leadColour: job.assigneeColour ?? own.colour,
    ownColour: own.colour,
  }
}

/**
 * The day's line counts them: "· 1 with Terence", or "· 2 with others"
 * where more than one person leads them. Null where there are none.
 */
export function goingAlongCount(
  jobs: ReadonlyArray<SharedJob>,
  list: ListOf | null,
): string | null {
  const leads = new Map<string, string | undefined>()
  let count = 0
  for (const job of jobs) {
    if (!goingAlong(job, list)) continue
    count += 1
    leads.set(job.assignedMembershipId, job.assigneeName)
  }
  if (count === 0) return null
  return `${count} with ${withWhom(leads)}`
}

/** "Terence", one person by first name; "someone else", one with no name to
 * hand; "others", more than one. */
function withWhom(people: ReadonlyMap<string, string | undefined>): string {
  if (people.size !== 1) return 'others'
  const [name] = people.values()
  return name ? firstName(name) : 'someone else'
}

/**
 * Under a person in a Technician filter: how many of their jobs they share,
 * and with whom ("1 with Kevin", "3 with others"), so counts that add up to
 * more than Everyone say why. Null where they share none.
 */
export function sharedWithNote(
  jobs: ReadonlyArray<SharedJob>,
  membershipId: string,
): string | null {
  const others = new Map<string, string | undefined>()
  let count = 0
  for (const job of jobs) {
    const people = [
      { _id: job.assignedMembershipId, name: job.assigneeName },
      ...(job.alsoGoing ?? []),
    ]
    if (people.length < 2 || !people.some((p) => p._id === membershipId)) {
      continue
    }
    count += 1
    for (const person of people) {
      if (person._id !== membershipId) {
        others.set(person._id, person.name || others.get(person._id))
      }
    }
  }
  if (count === 0) return null
  return `${count} with ${withWhom(others)}`
}

/**
 * A person as the rows name them: the lead's name on a job they lead, else
 * theirs among those going. For a filter whose person isn't otherwise to
 * hand by name; null when no row has them.
 */
export function personOnRows(
  rows: ReadonlyArray<SharedJob>,
  membershipId: string,
): { membershipId: string; name: string } | null {
  for (const job of rows) {
    if (job.assignedMembershipId === membershipId && job.assigneeName) {
      return { membershipId, name: job.assigneeName }
    }
    const going = job.alsoGoing?.find((p) => p._id === membershipId)
    if (going?.name) return { membershipId, name: going.name }
  }
  return null
}
