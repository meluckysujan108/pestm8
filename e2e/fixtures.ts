import { expect, test } from '@playwright/test'
import { ConvexHttpClient } from 'convex/browser'
import { api } from '../convex/_generated/api'
import { dayKeyOf } from '../convex/lib/dates'
import { EDIT_ROW, EDIT_TRIGGER } from '../src/lib/jobEditChoices'
import type { Locator, Page } from '@playwright/test'
import type { JobEditTarget } from '../src/lib/jobEditChoices'
import type { Id } from '../convex/_generated/dataModel'

/**
 * Fixture contract for the access-control matrix (ARCHITECTURE.md §6.5).
 *
 * Every negative case is asserted twice: once through the UI, and once by
 * calling the Convex function directly with that actor's token. The direct
 * call is the assertion that matters — a hidden button is not access control.
 *
 * These drive the Better Auth HTTP endpoints with raw fetch rather than the
 * React client: the client assumes a browser cookie jar, which a Node test
 * process does not have. Convex authenticates with the JWT minted by the
 * convex plugin at /api/auth/convex/token, not the Better Auth session token.
 */

export const FIXTURE_PASSWORD = 'fixture-password-8823'

const CONVEX_URL = process.env.VITE_CONVEX_URL!
const SITE_URL = process.env.E2E_BASE_URL ?? 'http://localhost:3000'
const AUTH_BASE = `${SITE_URL}/api/auth`

/**
 * A run creates about 150 real accounts and 100 businesses, and never cleans
 * up. Nothing stopped that being pointed at production: the target comes from
 * whichever .env.local happens to be present, and CLAUDE.md records that this
 * checkout has pointed at the wrong project before.
 *
 * Production deployment names are refused by name, and anything that isn't a
 * dev deployment is refused by shape.
 */
const FORBIDDEN_DEPLOYMENTS = ['rare-retriever-156', 'joyous-otter-223']

function assertSafeTarget() {
  const deployment = process.env.CONVEX_DEPLOYMENT ?? ''
  const target = `${deployment} ${CONVEX_URL}`

  for (const name of FORBIDDEN_DEPLOYMENTS) {
    if (target.includes(name)) {
      throw new Error(
        `Refusing to run the e2e suite against ${name}. This suite creates ` +
          `real accounts and businesses and never removes them.`,
      )
    }
  }
  // A local backend on this machine (`anonymous:` or `local:`, from
  // `CONVEX_AGENT_MODE=anonymous npx convex dev`) is further from production
  // than any dev deployment, and touches nothing another session is using —
  // the way to run the suite while the shared e2e deployment is busy.
  const local =
    deployment.startsWith('anonymous:') || deployment.startsWith('local:')
  if (deployment && !deployment.startsWith('dev:') && !local) {
    throw new Error(
      `Refusing to run the e2e suite against "${deployment}" — it is not a ` +
        `dev deployment. Point .env.local at the e2e deployment first.`,
    )
  }
  if (!CONVEX_URL) {
    throw new Error(
      'VITE_CONVEX_URL is not set — is the e2e deployment configured?',
    )
  }
}

assertSafeTarget()

export type Actor = {
  email: string
  /** Convex client authenticated as this actor — used for function-level checks. */
  client: ConvexHttpClient
}

/**
 * Convex authenticates with the JWT minted by the convex plugin, not the
 * Better Auth session token returned in the sign-up body. The session cookie
 * is what /convex/token trades for that JWT.
 */
async function convexJwtFor(cookie: string): Promise<string> {
  const res = await fetch(`${AUTH_BASE}/convex/token`, {
    headers: { cookie, origin: SITE_URL },
  })
  if (!res.ok) {
    throw new Error(`convex/token failed: ${res.status} ${await res.text()}`)
  }
  const body = (await res.json()) as { token?: string }
  if (!body.token) throw new Error('convex/token returned no token')
  return body.token
}

export async function signUpActor(
  email: string,
  password: string,
  name: string,
): Promise<Actor> {
  const res = await fetch(`${AUTH_BASE}/sign-up/email`, {
    method: 'POST',
    // Better Auth rejects origin-less requests as CSRF; fetch sends no Origin
    // header of its own, so the fixture supplies the app's own origin.
    headers: { 'content-type': 'application/json', origin: SITE_URL },
    body: JSON.stringify({ email, password, name }),
  })
  if (!res.ok) {
    throw new Error(
      `sign-up failed for ${email}: ${res.status} ${await res.text()}`,
    )
  }

  const cookie = res.headers
    .getSetCookie()
    .map((c) => c.split(';')[0])
    .join('; ')
  if (!cookie) throw new Error(`sign-up set no session cookie for ${email}`)

  const client = new ConvexHttpClient(CONVEX_URL)
  client.setAuth(await convexJwtFor(cookie))

  return { email, client }
}

export function anonClient() {
  return new ConvexHttpClient(CONVEX_URL)
}

/**
 * This sign-in in Overview for a business, as picking it from the view menu
 * leaves a device — for anyone who has the menu; nobody else has a view.
 *
 * Every device opens in My jobs (`findView` in convex/lib/actor.ts), which
 * narrows the lists of the owner, contractors and anyone allowed to see all
 * jobs to their own work. Most specs are about what someone may see and do,
 * and were written when the owner saw everything, so the fixtures start them
 * in Overview. viewMenu.spec.ts is about the default itself, and opts out.
 *
 * Works against a backend from before Overview for the whole team too: there,
 * only the owner has a view, and choosing 'everyone' leaves no row.
 */
export async function chooseOverview(
  client: ConvexHttpClient,
  businessId: Id<'businesses'>,
): Promise<boolean> {
  const me = await client.query(api.access.me, { businessId })
  if (!me.view) return false
  await client.mutation(api.views.set, {
    businessId,
    view: { kind: 'everyone' },
  })
  return true
}

/**
 * The sign-in a page holds, as a Convex client: the same Better Auth session,
 * so a view chosen through it is the page's view.
 */
async function clientForPage(page: Page): Promise<ConvexHttpClient> {
  const cookie = (await page.context().cookies(SITE_URL))
    .map((c) => `${c.name}=${c.value}`)
    .join('; ')
  const client = new ConvexHttpClient(CONVEX_URL)
  client.setAuth(await convexJwtFor(cookie))
  return client
}

/**
 * The real way someone joins: the owner mints a single-use link, the invitee
 * redeems it. Nothing else creates a membership any more.
 *
 * Tests used to call `inviteByEmail` and then `claimInvitations`, which is the
 * flow that let whoever registered an invited address walk in — so exercising
 * it here would have been testing the hole rather than the product.
 */
export async function inviteAndJoin(
  owner: Actor,
  invitee: Actor,
  businessId: Id<'businesses'>,
  role: 'subcontractor' = 'subcontractor',
) {
  const { url } = await owner.client.action(api.invitations.create, {
    businessId,
    email: invitee.email,
    role,
  })
  const token = url.split('/join/')[1]
  if (!token) throw new Error(`invite url had no token: ${url}`)
  return invitee.client.action(api.invitations.redeem, { token })
}

/**
 * "Other people's jobs" for one person, set the way the Team row sets it:
 * what they hold now (`team.roster`) with `otherSchedules` changed, through
 * `memberships.setGrants`. On is View only; edit is the owner's to add.
 */
export async function setOthersView(
  client: ConvexHttpClient,
  businessId: Id<'businesses'>,
  membershipId: Id<'memberships'>,
  otherSchedules = true,
) {
  const roster = await client.query(api.team.roster, { businessId })
  const member = roster.find((m) => m._id === membershipId)
  if (!member) throw new Error(`${membershipId} is not on the roster`)
  return client.mutation(api.memberships.setGrants, {
    businessId,
    membershipId,
    grants: { ...member.grants, otherSchedules },
  })
}

/**
 * A business with an owner and an active subcontractor, one property, and one
 * job assigned to the owner — the shape every job-visibility row in §6.5 needs.
 */
export async function setupBusinessWithSub(label: string) {
  const owner = await signUpActor(
    uniqueEmail(`owner-${label}`),
    FIXTURE_PASSWORD,
    'Terence',
  )
  const sub = await signUpActor(
    uniqueEmail(`sub-${label}`),
    FIXTURE_PASSWORD,
    'Kevin',
  )

  const { businessId, slug } = await owner.client.mutation(
    api.businesses.create,
    {
      name: `${label} ${Date.now()}`,
      state: 'WA',
      timezone: 'Australia/Perth',
    },
  )

  // Through the real link flow, so every spec that builds on this fixture is
  // standing on the path production actually uses.
  await inviteAndJoin(owner, sub, businessId)
  await chooseOverview(owner.client, businessId)

  const propertyId = await owner.client.mutation(api.properties.create, {
    businessId,
    clientName: 'J. Nguyen',
    addressLine: '12 Wattle Street',
    suburb: 'Bayswater',
    state: 'WA',
    postcode: '6053',
  })

  const members = await owner.client.query(api.memberships.listForBusiness, {
    businessId,
  })
  const ownerMembershipId = members.find((m) => m.role === 'owner')!._id
  const subMembershipId = members.find((m) => m.email === sub.email)!._id

  // Both licensed, because both are in a pest business and a regulated report
  // cannot be signed without a licence on file — the rule `canFinaliseReport`
  // enforces. `scripts/seed.mjs` has always set these; the fixtures did not,
  // which made them a less realistic business than the seed.
  await owner.client.mutation(api.memberships.setLicence, {
    businessId,
    membershipId: ownerMembershipId,
    licenceNumber: 'PMT-4471',
  })
  await owner.client.mutation(api.memberships.setLicence, {
    businessId,
    membershipId: subMembershipId,
    licenceNumber: 'TECH-8821',
  })

  const ownerJobAt = Date.now()
  const ownerJobId = await owner.client.mutation(api.jobs.create, {
    businessId,
    propertyId,
    assignedMembershipId: ownerMembershipId,
    jobType: 'Termite Inspection',
    price: 38000,
    scheduledAt: ownerJobAt,
    durationMinutes: 90,
  })

  return {
    owner,
    sub,
    businessId,
    // Every URL in the app is slug-addressed, so a fixture that omits it makes
    // each caller re-derive it — or, quietly, navigate to /undefined.
    slug,
    propertyId,
    ownerMembershipId,
    subMembershipId,
    ownerJobId,
    // When the owner's job is, and its day in Perth: the day to open the
    // Schedule on (`?date=`). A bare /schedule opens on the day it is when
    // the page loads, which past Perth's midnight is the day after the job's.
    ownerJobAt,
    ownerJobDay: dayKeyOf(ownerJobAt, 'Australia/Perth'),
  }
}

/**
 * Skips the running test if Perth's midnight could pass before it ends: for
 * a page that works out "today" from its own clock, which no `?date=` pins,
 * and so calls a job booked before midnight yesterday's after it. Called
 * before anything is booked; `aheadMs` is how far on the test moves the
 * page's clock, if it does.
 */
export function skipNearPerthMidnight(reason: string, aheadMs = 0) {
  const now = Date.now()
  const end = now + test.info().timeout + aheadMs
  test.skip(
    dayKeyOf(end, 'Australia/Perth') !== dayKeyOf(now, 'Australia/Perth'),
    reason,
  )
}

/**
 * Signs in through the real form. The submit button is disabled until the page
 * hydrates, so waiting for it to enable is the readiness signal — clicking
 * earlier lands on markup React is still replacing and is silently swallowed.
 *
 * With `next`, the form is opened as a link followed while signed out opens
 * it (`$businessSlug/route.tsx`), and the sign-in lands on that page: one
 * page rendered on the server, where a sign-in to `/` is two (its redirect,
 * then the Schedule) before the caller's own goto, which leaves the Schedule
 * half loaded.
 */
export async function signInViaUi(
  page: Page,
  email: string,
  password = FIXTURE_PASSWORD,
  next?: string,
  /** 'mine' leaves the device where it opens, in My jobs; by default the
   * sign-in is put in Overview in every business (`chooseOverview`). */
  view: 'overview' | 'mine' = 'overview',
) {
  await page.goto(
    next === undefined ? '/login' : `/login?next=${encodeURIComponent(next)}`,
  )
  const submit = page.getByRole('button', { name: 'Sign in' })
  await expect(submit).toBeEnabled()
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password').fill(password)
  await submit.click()

  // Returning before the redirect lands would let a caller's goto() race the
  // sign-in and bounce straight back to /login.
  await expect(page).not.toHaveURL(/\/login/)

  if (view === 'overview') {
    const client = await clientForPage(page)
    let chose = false
    for (const business of await client.query(api.businesses.listForUser, {})) {
      chose = (await chooseOverview(client, business.businessId)) || chose
    }
    // The page would follow by itself, over its socket, a moment later; a
    // check made meanwhile (`toBeHidden`, a count) would be answered by the
    // My jobs list it had drawn. Loaded again, it draws Overview from the
    // server's first answer.
    if (chose) {
      await page.reload()
      await expect(page).not.toHaveURL(/\/login/)
    }
  }
}

/**
 * Clicks something and waits for what the click should cause, retrying the
 * CLICK rather than just the assertion.
 *
 * Under a full-suite run a click can land after the server-rendered markup is
 * on screen but before React has attached its handler, and that click is
 * swallowed with no error. Waiting longer on the assertion never recovers it —
 * the click has to happen again. This is the same hydration race the sign-in
 * helper avoids by waiting for the submit button to enable; elsewhere there is
 * no such readiness signal to wait on.
 *
 * Once a click has landed, each retry looks again before clicking: on a loaded
 * machine the click may have worked and its result just been slow to show. A
 * second click then acts twice (closes the menu it opened, collapses the row it
 * expanded) or, with a sheet now open over it, finds its target hidden from the
 * accessibility tree and waits out its whole timeout. Not before the first
 * click, and not after one that failed: a predicate like `toHaveCount(0)` can
 * hold before anything has happened.
 */
export async function clickUntil(
  locator: Locator,
  settled: () => Promise<unknown>,
  timeout = 30_000,
) {
  let clicked = false
  await expect(async () => {
    if (clicked) {
      try {
        await settled()
        return
      } catch (error) {
        // Gone, behind a sheet the click opened or after a navigation it
        // started: the click worked, and another could only wait for a target
        // that isn't there. Keep looking instead.
        if ((await locator.count()) === 0) throw error
        // Still there and nothing came of it: the click was swallowed.
      }
    }
    await locator.click()
    clicked = true
    await settled()
  }).toPass({ timeout })
}

/**
 * Picks the client and address on an open New Job sheet. The form starts with
 * nothing chosen and will not book until something is, so every test that
 * books through it says who the job is for.
 */
export async function chooseProperty(
  page: Page,
  sheet: Locator,
  search: string,
  option: RegExp,
) {
  await sheet.getByLabel('Property').click()
  await page
    .getByRole('textbox', { name: 'Search by name, address, phone or email' })
    .fill(search)
  await page.getByRole('button', { name: option }).click()
  await expect(sheet.getByLabel('Property')).toContainText(option)
}

/**
 * Changes a status from its pill, as a person does: the pill opens the status
 * sheet, and a tap on a status chooses it. Waits for that sheet to go, so a
 * later `getByRole('dialog')` means the job's or client's sheet again.
 * `which` is the pill's own name: "Change job status", "Change client status".
 */
export async function chooseStatus(
  page: Page,
  status: string,
  which: 'job' | 'client' = 'job',
) {
  await page
    .getByRole('button', { name: `Change ${which} status` })
    .first()
    .click()
  const title = which === 'job' ? 'Job status' : 'Client status'
  await page
    .getByRole('dialog', { name: title })
    .getByRole('button', { name: new RegExp(`^${status}\\b`) })
    .click()
  // Gone from the page, not just hidden: a confirm opened by the choice
  // (Cancelled) hides the sheet from the accessibility tree while it slides
  // away, and a role query would call it gone too soon.
  await expect(
    page.locator('[role="dialog"]').filter({
      has: page.locator('h2', { hasText: new RegExp(`^${title}$`) }),
    }),
  ).toHaveCount(0)
}

/**
 * Opens one of a job sheet's edit forms, as a person does: Edit, then, with
 * more than the job to edit, its row in the Edit sheet. Waits for that sheet
 * to go, so a later `getByRole('dialog')` means the job's sheet again. With
 * only the job to edit, Edit opens its form at once.
 */
export async function openEdit(
  page: Page,
  sheet: Locator,
  what: JobEditTarget = 'job',
) {
  const edit = sheet.getByRole('button', { name: EDIT_TRIGGER })
  const asks = (await edit.getAttribute('aria-haspopup')) === 'dialog'
  await edit.click()
  if (!asks) {
    expect(what, 'Edit offers only the job here').toBe('job')
    return
  }
  await page
    .getByRole('dialog', { name: 'Edit', exact: true })
    .getByRole('button', { name: EDIT_ROW[what] })
    .click()
  await expect(
    page.locator('[role="dialog"]').filter({
      has: page.locator('h2', { hasText: /^Edit$/ }),
    }),
  ).toHaveCount(0)
}

/**
 * Sets an open New Job sheet's (or job edit form's) services to exactly these,
 * in this order. A job can be for several, and New Job starts on General Pest
 * Control, so whatever is ticked is unticked first. A service the list does
 * not have is typed in and added.
 */
export async function chooseJobTypes(
  page: Page,
  sheet: Locator,
  types: Array<string>,
) {
  await sheet.getByLabel('Job type').click()
  const picker = page.getByRole('dialog', { name: 'Job type' })
  await expect(picker).toBeVisible()
  const ticked = picker.getByRole('checkbox', { checked: true })
  while ((await ticked.count()) > 0) await ticked.first().click()
  for (const type of types) {
    const row = picker.getByRole('checkbox', { name: type, exact: true })
    if ((await row.count()) === 0) {
      await picker
        .getByRole('textbox', { name: 'Search or type a job type' })
        .fill(type)
      await picker
        .getByRole('button', { name: `Use “${type}” on this job only` })
        .click()
    } else {
      await row.click()
    }
    await expect(row).toBeChecked()
  }
  await picker.getByRole('button', { name: 'Done' }).click()
  await expect(picker).toBeHidden()
  await expect(sheet.getByLabel('Job type')).toHaveText(types.join(', '))
}

export function uniqueEmail(label: string) {
  return `${label}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@pestm8.test`
}

/** Asserts a Convex call is rejected server-side, not merely hidden in the UI. */
export type RejectionCode =
  | 'NO_ACCESS'
  | 'UNAUTHENTICATED'
  | 'NOT_FOUND'
  | 'REPORT_FINALISED'
  | 'REPORT_NOT_FINALISED'
  | 'REPORT_INCOMPLETE'
  | 'EMAIL_NOT_CONFIGURED'
  | 'LAST_OWNER'
  | 'ALREADY_MEMBER'
  | 'TEMPLATE_IN_USE'
  | 'TEMPLATE_ARCHIVED'
  | 'INVALID_TEMPLATE'
  | 'TEMPLATE_RETIRED'
  | 'TEMPLATE_VERSION_MISMATCH'
  | 'INVITE_ALREADY_USED'
  | 'INVITE_EXPIRED'
  | 'INVITE_REVOKED'
  | 'INVITE_INVALID'
  | 'INVITE_EMAIL_MISMATCH'
  | 'OWNER_INVITE_FORBIDDEN'
  | 'APP_UPDATE_REQUIRED'
  // A permanent delete that skipped Recently Deleted — the 30-day safety net
  // is not optional.
  | 'NOT_IN_TRASH'
  // Too many sends from one person in an hour.
  | 'SEND_RATE_LIMITED'
  // A word the form itself matches on — renaming it would change behaviour,
  // not wording.
  | 'OPTION_PINNED'
  | 'OPTION_EXISTS'
  | 'INVALID_OPTION'
  | 'TOO_MANY_SNIPPETS'
  | 'INVALID_SNIPPET'
  // The business asks for a finalised report before a job is complete.
  | 'REPORT_REQUIRED'
  // Publishing a form when nothing has changed since it was last issued.
  | 'NOTHING_TO_PUBLISH'
  // Amending a report that has already been superseded would fork its number.
  | 'ALREADY_SUPERSEDED'
  // A second correction of a document while the first is still a draft.
  | 'AMENDMENT_IN_PROGRESS'
  | 'AMENDMENT_REASON_REQUIRED'
  // Applying someone else's saved signature.
  | 'NOT_YOUR_SIGNATURE'
  // A custom form's wording could not be frozen with the report it locks.
  | 'TEMPLATE_NOT_FROZEN'
  // Products (Phase 7.1): a second product by the same name (case and spacing
  // ignored), one past the business's limit, a blank or over-long name or
  // description, and a link that is not http(s) to a real host.
  | 'PRODUCT_EXISTS'
  | 'TOO_MANY_PRODUCTS'
  | 'INVALID_PRODUCT'
  | 'INVALID_URL'
  // A product's photo or PDF: not a fresh upload, already on a product, over
  // the size limit, or not a PDF / not an image.
  | 'FILE_NOT_FOUND'
  | 'ALREADY_ATTACHED'
  | 'FILE_TOO_LARGE'
  | 'WRONG_FILE_TYPE'
  // A report mark nobody could have drawn (a page that is not a whole number
  // from 1, no points or too many, a coordinate that is not a real number —
  // one merely off the page is pulled in, not refused), one past the share of
  // a report's marks one person may hold, and one past what the whole report
  // may hold once several people have filled theirs.
  | 'INVALID_STROKE'
  | 'TOO_MANY_STROKES'
  | 'REPORT_FULL_OF_MARKS'

export async function expectRejected(
  call: () => Promise<unknown>,
  expected: RejectionCode,
) {
  let threw = false
  try {
    await call()
  } catch (error) {
    threw = true
    const message = error instanceof Error ? error.message : String(error)
    // The Better Auth component rejects an anonymous caller inside getAuthUser
    // before requireMembership can throw its own code, so match case-insensitively
    // — the guarantee under test is the rejection, not the exact literal.
    if (!message.toLowerCase().includes(expected.toLowerCase())) {
      throw new Error(`expected ${expected}, got: ${message}`)
    }
  }
  if (!threw) throw new Error(`expected ${expected}, but the call succeeded`)
}

export { api }

/** The job sheet's Edit, whichever rows it offers (lib/jobEditChoices.ts). */
export { EDIT_TRIGGER }

/**
 * Gives an actor a licence number on their own membership.
 *
 * A regulated report cannot be signed without one — `canFinaliseReport`
 * refuses `HOLDER_LICENCE_MISSING` — and a pest business's people all have
 * one. Specs that create a business inline start with an owner who does not,
 * which is a realistic first minute of the product and an unrealistic state
 * to be finalising an AS 4349.3 inspection from.
 */
export async function licenceSelf(
  actor: Actor,
  businessId: Id<'businesses'>,
  licenceNumber = 'PMT-4471',
): Promise<void> {
  const members = await actor.client.query(api.memberships.listForBusiness, {
    businessId,
  })
  const mine = members.find((m) => m.email === actor.email)
  if (!mine) throw new Error(`${actor.email} is not a member of ${businessId}`)
  await actor.client.mutation(api.memberships.setLicence, {
    businessId,
    membershipId: mine._id,
    licenceNumber,
  })
}

/**
 * A finger put down on `locator` — a real touch, sent through the Chrome
 * DevTools Protocol — and a way to lift it. The hold buttons (HoldButton)
 * hold only a touch or a pen: `page.mouse` would arrive as a mouse and act at
 * once, and Playwright's own touchscreen can only tap. Both projects are
 * Chromium. Split in two so a test can look at the page with the finger
 * still down.
 */
export async function touchDown(page: Page, locator: Locator) {
  const box = await locator.boundingBox()
  if (!box) throw new Error('touchDown: the element is not on screen')
  const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [point],
  })
  return {
    async up() {
      try {
        await cdp.send('Input.dispatchTouchEvent', {
          type: 'touchEnd',
          touchPoints: [],
        })
      } finally {
        await cdp.detach()
      }
    },
  }
}

/** A finger held on `locator` for `ms`, then lifted. */
export async function touchHold(page: Page, locator: Locator, ms: number) {
  const finger = await touchDown(page, locator)
  await page.waitForTimeout(ms)
  await finger.up()
}

/**
 * Stands in for `window.open` and records each call, with whether the
 * browser counted it as the user's own gesture at that moment. Playwright
 * runs Chromium with popups unblocked, so a blocked Map would pass here
 * unnoticed; `userActivation.isActive` is what a real phone decides by.
 * Read back with `openedTabs(page)`.
 */
export async function recordOpenedTabs(page: Page) {
  await page.addInitScript(() => {
    const record: Array<{ url: string; active: boolean | null }> = []
    Object.assign(window, { __openedTabs: record })
    window.open = (url?: string | URL) => {
      record.push({
        url: String(url),
        // The suite runs Chromium, which has userActivation.
        active: navigator.userActivation.isActive,
      })
      // A stand-in tab, so the card does not fall back to its link.
      return { opener: window } as unknown as Window
    }
  })
}

export function openedTabs(page: Page) {
  return page.evaluate(
    () =>
      (
        window as unknown as {
          __openedTabs?: Array<{ url: string; active: boolean | null }>
        }
      ).__openedTabs ?? [],
  )
}
