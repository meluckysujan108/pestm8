// node .harness/shoot.mjs <outDir> [specimen...]  — light + dark at 390x844 (iPhone 13).
import { chromium } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'

const [outDir = 'tools/ui-harness/shots', ...only] = process.argv.slice(2)
fs.mkdirSync(outDir, { recursive: true })

// name -> { path?, before?: async (page) => void, full?: bool }
/**
 * A signature across the pad, as the person signing sees it. A pad turned for
 * a phone held upright reads with the phone on its side, so "across" is down
 * the screen there.
 */
async function signAcross(p) {
  await p.waitForTimeout(600)
  const canvas = p.locator('canvas').first()
  const b = await canvas.boundingBox()
  if (!b) return
  const turned = await canvas.evaluate(
    (c) => Math.abs(c.clientWidth - c.getBoundingClientRect().width) > 1,
  )
  // (u, v): across and down the pad as signed, 0 to 1.
  const at = (u, v) =>
    turned
      ? { x: b.x + b.width * (1 - v), y: b.y + b.height * u }
      : { x: b.x + b.width * u, y: b.y + b.height * v }
  const strokes = [
    (t) => [0.12 + t * 0.3, 0.62 - 0.32 * Math.sin(t * Math.PI)],
    (t) => [
      0.36 + t * 0.5,
      0.6 - 0.18 * Math.sin(t * Math.PI * 3) * (1 - t * 0.4),
    ],
  ]
  for (const stroke of strokes) {
    const [u0, v0] = stroke(0)
    let point = at(u0, v0)
    await p.mouse.move(point.x, point.y)
    await p.mouse.down()
    // At a person's pace, about a pixel a millisecond: the pen's width
    // follows its speed, and a robot's speed draws a hairline.
    for (let i = 1; i <= 50; i++) {
      const [u, v] = stroke(i / 50)
      point = at(u, v)
      await p.mouse.move(point.x, point.y)
      await p.waitForTimeout(16)
    }
    await p.mouse.up()
  }
  await p.waitForTimeout(200)
}

/** New Job's Property picker opened, and `query` typed into its search. */
async function searchProperty(p, query, settle = 900) {
  await p.waitForTimeout(settle)
  await p.getByRole('button', { name: 'Property' }).click()
  await p
    .getByRole('textbox', { name: 'Search by name, address, phone or email' })
    .fill(query)
  await p.waitForTimeout(500)
}

/**
 * New Job's New client tab, filled in as a caller gives it (`caller`'s
 * fields, each by its label), focus left where the last one put it.
 */
async function typeCaller(p, caller) {
  await p.waitForTimeout(900)
  await p.getByRole('radio', { name: 'New client', exact: true }).click()
  await fillCaller(p, caller)
}

/** The fields of New client, by label, in the order the form asks. */
async function fillCaller(p, caller) {
  const name = caller.business ? 'Company name' : 'Client name'
  await p.getByLabel(name, { exact: true }).fill(caller.name)
  if (caller.phone) {
    await p
      .getByLabel(
        caller.business ? 'Main phone (optional)' : 'Phone (optional)',
        {
          exact: true,
        },
      )
      .fill(caller.phone)
  }
  if (caller.email) {
    await p
      .getByLabel(
        caller.business ? 'Main email (optional)' : 'Email (optional)',
        {
          exact: true,
        },
      )
      .fill(caller.email)
  }
  if (caller.street) {
    await p.getByLabel('Street address', { exact: true }).fill(caller.street)
    await p.getByLabel('Suburb', { exact: true }).fill(caller.suburb)
    await p.getByLabel('Postcode', { exact: true }).fill(caller.postcode)
  }
}

/** Phone left for Email, as the person moves on: the line under Phone. */
async function leavePhone(p, label = 'Email (optional)') {
  await p.getByLabel(label, { exact: true }).focus()
  await p.waitForTimeout(300)
}

/** A job type ticked, then Book: the rows at Book, scrolled to. `wait`
 * short of SUBMIT_ARM_MS catches Book while it takes no press. */
async function pressBook(p, wait = 700) {
  await p.getByRole('button', { name: 'Job type' }).click()
  const types = p.getByRole('dialog', { name: 'Job type' })
  await types.getByRole('checkbox', { name: 'General Pest Control' }).click()
  await types.getByRole('button', { name: 'Done' }).click()
  await p.waitForTimeout(500)
  await p.getByRole('button', { name: 'Book job' }).click()
  await p.waitForTimeout(wait)
  await p
    .getByRole('heading', { name: /to check before saving/ })
    .scrollIntoViewIfNeeded()
}

/** New Job's Property picker with `query` typed, and the site `option`
 * names chosen from its list. */
async function chooseSite(p, query, option) {
  await searchProperty(p, query)
  await p
    .getByRole('dialog')
    .filter({
      has: p.getByRole('textbox', {
        name: 'Search by name, address, phone or email',
      }),
    })
    .getByRole('button', { name: option })
    .first()
    .click()
  await p.waitForTimeout(500)
}

/** New Job made a Recurring Job, every `count` `unit`s. */
async function repeatEvery(p, count, unit) {
  await p.getByRole('radio', { name: 'Recurring Job', exact: true }).click()
  await p.getByLabel('Repeat every', { exact: true }).fill(count)
  await p.getByLabel('Repeat unit', { exact: true }).selectOption(unit)
  await p.waitForTimeout(300)
}

/** The job sheet's Edit, then its row (Job details, Client details or
 * Property details) when it asks which. Gone from the page before the next
 * step: its rows ("…property…") would otherwise answer to the form's names. */
async function openJobEdit(p, row = 'Job details') {
  const edit = p.getByRole('button', { name: /^Edit job/ })
  const asks = (await edit.getAttribute('aria-haspopup')) === 'dialog'
  await edit.click()
  if (asks) {
    const chooser = p.getByRole('dialog', { name: 'Edit', exact: true })
    await p.waitForTimeout(500)
    await chooser.getByRole('button', { name: new RegExp(`^${row}`) }).click()
    // By its markup, not its role: closing, it leaves the accessibility tree
    // before it leaves the page.
    await p
      .locator('[role="dialog"]')
      .filter({ has: p.locator('h2', { hasText: /^Edit$/ }) })
      .waitFor({ state: 'detached' })
  }
  await p.waitForTimeout(600)
}

const JANE_NEW_ADDRESS = {
  name: 'Jane Nguyen',
  phone: '0491 570 156',
  street: '40 Coode St',
  suburb: 'Bayswater',
  postcode: '6053',
}

/** The narrowest phone a page is checked at: an iPhone SE or mini. */
const PHONE_375 = { width: 375, height: 812 }

/** A flagged job's sheet, its "Booked on {client}" panel brought into
 * view once the sheet has read the phone's bookings. */
async function flagPanelInView(p) {
  await p.waitForTimeout(900)
  await p.getByRole('region', { name: /^Booked on/ }).scrollIntoViewIfNeeded()
  await p.waitForTimeout(300)
}

/** "Book as a new client instead" (2c-J J4) tapped on a flagged job's
 * sheet, once its panel is in view: its question, waited out past the hold
 * that keeps the tap that opened it off the question's buttons. */
async function askBookAsNew(p) {
  await flagPanelInView(p)
  await p.getByRole('button', { name: 'Book as a new client instead' }).click()
  await p.waitForTimeout(800)
}

/** The same, confirmed, and the answer waited for. */
async function bookAsNewConfirmed(p) {
  await askBookAsNew(p)
  await p
    .getByRole('alertdialog')
    .getByRole('button', { name: 'Book as a new client', exact: true })
    .click()
  await p.waitForTimeout(800)
}

const PLAN = {
  // Analytics: the overview in each state, its two sheets, and Awaiting
  // invoice. The chart is a chunk of its own, so each waits for it.
  analytics: { full: true, before: async (p) => p.waitForTimeout(1200) },
  'analytics-range': {
    spec: 'analytics',
    before: async (p) => {
      await p.waitForTimeout(800)
      await p.getByRole('button', { name: /Date range/ }).click()
      await p.waitForTimeout(600)
    },
  },
  'analytics-filters': {
    spec: 'analytics',
    before: async (p) => {
      await p.waitForTimeout(800)
      await p.getByRole('button', { name: 'Filters' }).click()
      await p.waitForTimeout(600)
    },
  },
  // The owner's Payments in My jobs, saying the figures are his own.
  'payments-mine': { before: async (p) => p.waitForTimeout(600) },
  // A job's Activity: the latest four, then every line once Show all is
  // pressed.
  activity: { before: async (p) => p.waitForTimeout(500) },
  'activity-all': {
    before: async (p) => {
      await p.waitForTimeout(500)
      await p.getByRole('button', { name: /^Show all/ }).click()
      await p.waitForTimeout(300)
    },
  },
  'activity-kevin': { before: async (p) => p.waitForTimeout(500) },
  // The owner's Settings → Activity: the business's changes by day, one
  // person's, the end of the list, nothing yet, a failed read, loading, and
  // the filter's sheet.
  'settings-activity': {
    viewport: PHONE_375,
    full: true,
    before: async (p) => p.waitForTimeout(500),
  },
  'settings-activity-kevin': {
    viewport: PHONE_375,
    before: async (p) => p.waitForTimeout(500),
  },
  'settings-activity-end': {
    viewport: PHONE_375,
    before: async (p) => p.waitForTimeout(500),
  },
  'settings-activity-empty': {
    viewport: PHONE_375,
    before: async (p) => p.waitForTimeout(500),
  },
  'settings-activity-you': {
    viewport: PHONE_375,
    before: async (p) => p.waitForTimeout(500),
  },
  'settings-activity-failed': {
    viewport: PHONE_375,
    before: async (p) => p.waitForTimeout(500),
  },
  'settings-activity-loading': {
    viewport: PHONE_375,
    before: async (p) => p.waitForTimeout(500),
  },
  'settings-activity-filter': {
    viewport: PHONE_375,
    spec: 'settings-activity',
    before: async (p) => {
      await p.waitForTimeout(500)
      await p.getByRole('button', { name: /^Filter and sort/ }).click()
      await p.waitForTimeout(500)
    },
  },
  // Filter and sort: Kevin's price and payment changes this week, the busy
  // business oldest first, nothing that matches, and the sheet as the
  // filtered page has it.
  'settings-activity-filtered': {
    viewport: PHONE_375,
    before: async (p) => p.waitForTimeout(500),
  },
  'settings-activity-oldest': {
    viewport: PHONE_375,
    full: true,
    before: async (p) => p.waitForTimeout(500),
  },
  'settings-activity-none': {
    viewport: PHONE_375,
    before: async (p) => p.waitForTimeout(500),
  },
  'settings-activity-filtered-sheet': {
    viewport: PHONE_375,
    spec: 'settings-activity-filtered',
    full: true,
    before: async (p) => {
      await p.waitForTimeout(500)
      await p.getByRole('button', { name: /^Filter and sort/ }).click()
      await p.waitForTimeout(500)
    },
  },
  'activity-older': { before: async (p) => p.waitForTimeout(500) },
  'activity-more': { before: async (p) => p.waitForTimeout(500) },
  // A booking put back with Book as a new client instead (2c-J's undo).
  'activity-unmatch': { before: async (p) => p.waitForTimeout(500) },
  // The view menu, opened: the owner's, then Kevin's (Overview and My jobs).
  'view-menu': {
    before: async (p) => {
      await p.waitForTimeout(400)
      await p.getByRole('button', { name: 'Whose jobs to show' }).click()
      await p.waitForTimeout(400)
    },
  },
  'view-menu-kevin': {
    before: async (p) => {
      await p.waitForTimeout(400)
      await p.getByRole('button', { name: 'Whose jobs to show' }).click()
      await p.waitForTimeout(400)
    },
  },
  // With no signal: Overview tapped and refused, the menu still open.
  'view-menu-no-signal': {
    before: async (p) => {
      await p.waitForTimeout(400)
      await p.getByRole('button', { name: 'Whose jobs to show' }).click()
      await p.waitForTimeout(400)
      await p.getByRole('menuitemradio', { name: /^Overview/ }).click()
      await p.waitForTimeout(400)
    },
  },
  'figures-scope-no-signal': {
    before: async (p) => {
      await p.waitForTimeout(400)
      await p.getByRole('button', { name: 'Switch to Overview' }).click()
      await p.waitForTimeout(400)
    },
  },
  'analytics-no-prices': {
    full: true,
    before: async (p) => p.waitForTimeout(1200),
  },
  'analytics-quiet': { full: true, before: async (p) => p.waitForTimeout(600) },
  'analytics-loading': { before: async (p) => p.waitForTimeout(300) },
  'analytics-failed': { before: async (p) => p.waitForTimeout(300) },
  // Settings → Phone contacts: the list, a link just made, a refusal, the
  // confirm a Remove opens, and the states with nothing to list.
  'phone-contacts': { full: true, before: async (p) => p.waitForTimeout(500) },
  'phone-contacts-empty': { before: async (p) => p.waitForTimeout(500) },
  'phone-contacts-link': {
    full: true,
    before: async (p) => {
      await p.waitForTimeout(500)
      await p.getByRole('button', { name: 'Add a phone' }).click()
      await p.getByRole('button', { name: 'Copy link' }).waitFor()
    },
  },
  'phone-contacts-full': {
    before: async (p) => {
      await p.waitForTimeout(500)
      await p.getByRole('button', { name: 'Add a phone' }).click()
      await p.getByRole('alert').waitFor()
    },
  },
  'phone-contacts-remove': {
    before: async (p) => {
      await p.waitForTimeout(500)
      await p.getByRole('button', { name: 'Remove' }).nth(2).click()
      await p.getByRole('alertdialog').waitFor()
      await p.waitForTimeout(300)
    },
  },
  'phone-contacts-unconfigured': {
    before: async (p) => p.waitForTimeout(500),
  },
  'phone-contacts-loading': { before: async (p) => p.waitForTimeout(300) },
  'phone-contacts-technician': {
    before: async (p) => p.waitForTimeout(500),
  },
  // Settings → Xero and My Xero (Release 1: connect), one state each.
  xero: { full: true, before: async (p) => p.waitForTimeout(500) },
  'xero-connected': { before: async (p) => p.waitForTimeout(500) },
  'xero-reconnect': { full: true, before: async (p) => p.waitForTimeout(500) },
  'xero-leftover': { full: true, before: async (p) => p.waitForTimeout(500) },
  'xero-unconfigured': { before: async (p) => p.waitForTimeout(500) },
  'xero-demo': { before: async (p) => p.waitForTimeout(500) },
  'xero-two-step': { before: async (p) => p.waitForTimeout(500) },
  'xero-two-step-suggested': { before: async (p) => p.waitForTimeout(500) },
  'my-xero-two-step-suggested': {
    before: async (p) => p.waitForTimeout(500),
  },
  'xero-loading': { before: async (p) => p.waitForTimeout(500) },
  'xero-finishing': { before: async (p) => p.waitForTimeout(700) },
  'xero-returned': { full: true, before: async (p) => p.waitForTimeout(500) },
  'xero-owners-only': { before: async (p) => p.waitForTimeout(500) },
  // The harness's actions answer nothing, so Connect fails: its alert.
  'xero-connect-failed': {
    spec: 'xero',
    full: true,
    before: async (p) => {
      await p.waitForTimeout(500)
      await p.getByRole('button', { name: 'Connect Xero' }).click()
      await p.waitForTimeout(400)
    },
  },
  'xero-disconnect': {
    spec: 'xero-connected',
    before: async (p) => {
      await p.waitForTimeout(500)
      await p.getByRole('button', { name: 'Disconnect Xero' }).click()
      await p.waitForTimeout(500)
    },
  },
  'my-xero': { full: true, before: async (p) => p.waitForTimeout(500) },
  'my-xero-connected': { before: async (p) => p.waitForTimeout(500) },
  'my-xero-reconnect': {
    full: true,
    before: async (p) => p.waitForTimeout(500),
  },
  'my-xero-returned': {
    full: true,
    before: async (p) => p.waitForTimeout(500),
  },
  'my-xero-owner': { before: async (p) => p.waitForTimeout(500) },
  'my-xero-switched': { before: async (p) => p.waitForTimeout(500) },
  // Team → a member: their Xero line, and the remove confirm that says it
  // goes with them.
  'team-member': { full: true, before: async (p) => p.waitForTimeout(700) },
  'team-member-remove': {
    spec: 'team-member',
    full: true,
    before: async (p) => {
      await p.waitForTimeout(700)
      await p.getByRole('button', { name: 'Remove from team' }).click()
      await p.waitForTimeout(500)
    },
  },
  'team-member-xero': { before: async (p) => p.waitForTimeout(500) },
  // Release 3: syncing. The Xero page as it sends — under way, all in, the
  // kill switch, Xero's daily limit — and a problem opened.
  'xero-syncing': { full: true, before: async (p) => p.waitForTimeout(500) },
  'xero-synced': { full: true, before: async (p) => p.waitForTimeout(500) },
  'xero-sync-paused': {
    full: true,
    before: async (p) => p.waitForTimeout(500),
  },
  'xero-sync-day-limit': {
    full: true,
    before: async (p) => p.waitForTimeout(500),
  },
  'my-xero-syncing': { full: true, before: async (p) => p.waitForTimeout(500) },
  'my-xero-sync-day-limit': {
    full: true,
    before: async (p) => p.waitForTimeout(500),
  },
  'my-xero-sync-server': {
    full: true,
    before: async (p) => p.waitForTimeout(500),
  },
  // A refused client, tapped: its sheet over the page, on Details.
  'xero-sync-problem-open': {
    spec: 'xero-syncing',
    before: async (p) => {
      await p.waitForTimeout(500)
      await p
        .getByRole('button', { name: /Could not add Subi Café Group/ })
        .click()
      await p.waitForTimeout(1200)
      await p.getByRole('tab', { name: 'Details' }).click()
      await p.waitForTimeout(500)
    },
  },
  // The match page's Start syncing: its confirm, a week-old match that
  // must be read again first, and the page once syncing.
  'xero-match-start-confirm': {
    spec: 'xero-match',
    before: async (p) => {
      await p.waitForTimeout(700)
      await p.getByRole('button', { name: 'Start syncing' }).click()
      await p.waitForTimeout(500)
    },
  },
  'xero-match-stale': { before: async (p) => p.waitForTimeout(700) },
  'xero-match-syncing': { before: async (p) => p.waitForTimeout(700) },
  'my-xero-match-syncing': { before: async (p) => p.waitForTimeout(700) },
  // A client's Xero row in every state, Send PestM8's details asked, and
  // the sample client's sheet on Details.
  'client-xero-lines': {
    full: true,
    before: async (p) => p.waitForTimeout(500),
  },
  'client-xero-overwrite': {
    spec: 'client-xero-lines',
    before: async (p) => {
      await p.waitForTimeout(500)
      await p
        .getByRole('button', { name: 'Send PestM8’s details' })
        .first()
        .click()
      await p.waitForTimeout(500)
    },
  },
  'client-xero-details': {
    spec: 'client',
    full: true,
    before: async (p) => {
      await p.waitForTimeout(700)
      await p.getByRole('tab', { name: 'Details' }).click()
      await p.waitForTimeout(500)
    },
  },
  // A client's Review texts switch, under their Details.
  'client-review-texts': {
    spec: 'client',
    before: async (p) => {
      await p.waitForTimeout(700)
      await p.getByRole('tab', { name: 'Details' }).click()
      await p.waitForTimeout(500)
      await p
        .getByRole('switch', { name: 'Review texts' })
        .scrollIntoViewIfNeeded()
      await p.waitForTimeout(200)
    },
  },
  // A done job's Google review: not yet asked, then asked three days ago.
  'jobdetail-review': {
    spec: 'jobdetail-completed',
    before: async (p) => {
      await p.waitForTimeout(900)
      await p
        .getByRole('heading', { name: 'Google review' })
        .scrollIntoViewIfNeeded()
      await p.waitForTimeout(200)
    },
  },
  'jobdetail-review-asked': {
    spec: 'jobdetail-paid',
    before: async (p) => {
      await p.waitForTimeout(900)
      await p
        .getByRole('heading', { name: 'Google review' })
        .scrollIntoViewIfNeeded()
      await p.waitForTimeout(200)
    },
  },
  'xero-hub-badges': { before: async (p) => p.waitForTimeout(500) },
  'import-undo-xero': { before: async (p) => p.waitForTimeout(700) },
  // Release 2: matching. The Xero page's group in each state, then the match
  // page's lists, an answered card and the Unlink confirm.
  'xero-match-reading': { before: async (p) => p.waitForTimeout(500) },
  'xero-match-ready': {
    full: true,
    before: async (p) => p.waitForTimeout(500),
  },
  'xero-match-failed': {
    full: true,
    before: async (p) => p.waitForTimeout(500),
  },
  'my-xero-match-reading': { before: async (p) => p.waitForTimeout(500) },
  'my-xero-match-ready': {
    full: true,
    before: async (p) => p.waitForTimeout(500),
  },
  'my-xero-match-failed': {
    full: true,
    before: async (p) => p.waitForTimeout(500),
  },
  'xero-match': { full: true, before: async (p) => p.waitForTimeout(700) },
  'xero-match-matched': { before: async (p) => p.waitForTimeout(700) },
  'xero-match-new': { before: async (p) => p.waitForTimeout(700) },
  'xero-match-different': { before: async (p) => p.waitForTimeout(700) },
  'xero-match-clean': { before: async (p) => p.waitForTimeout(700) },
  'xero-match-page-reading': { before: async (p) => p.waitForTimeout(500) },
  'xero-match-page-failed': { before: async (p) => p.waitForTimeout(500) },
  'xero-match-loading': { before: async (p) => p.waitForTimeout(500) },
  'xero-match-not-connected': { before: async (p) => p.waitForTimeout(500) },
  'xero-match-owners-only': { before: async (p) => p.waitForTimeout(500) },
  'my-xero-match': { before: async (p) => p.waitForTimeout(700) },
  // The harness's mutations answer nothing, so a choice saves: the card
  // stays where it was, answered.
  'xero-match-answered': {
    spec: 'xero-match',
    before: async (p) => {
      await p.waitForTimeout(700)
      await p.getByRole('radio', { name: 'Same client' }).first().click()
      await p.waitForTimeout(400)
    },
  },
  'xero-match-unlink': {
    spec: 'xero-match-matched',
    before: async (p) => {
      await p.waitForTimeout(700)
      await p.getByRole('button', { name: 'Unlink Harbour Café' }).click()
      await p.waitForTimeout(500)
    },
  },
  'xero-match-stopped': {
    full: true,
    before: async (p) => p.waitForTimeout(500),
  },
  'my-xero-match-not-read': {
    full: true,
    before: async (p) => p.waitForTimeout(500),
  },
  'xero-match-paused': {
    full: true,
    before: async (p) => p.waitForTimeout(500),
  },
  'my-xero-match-rate-limited': {
    full: true,
    before: async (p) => p.waitForTimeout(500),
  },
  'xero-match-page-reconnect': { before: async (p) => p.waitForTimeout(500) },
  'my-xero-match-page-reconnect': {
    before: async (p) => p.waitForTimeout(700),
  },
  'xero-match-paged': {
    full: true,
    before: async (p) => p.waitForTimeout(700),
  },
  // "Show 100 more", pressed: the second page under the first.
  'xero-match-paged-more': {
    spec: 'xero-match-paged',
    full: true,
    before: async (p) => {
      await p.waitForTimeout(700)
      await p.getByRole('button', { name: /Show .* more/ }).click()
      await p.waitForTimeout(500)
    },
  },
  'xero-match-load-failed': { before: async (p) => p.waitForTimeout(700) },
  // The same customer (2026-10-16): a card whose contact another client
  // has, its Same customer sheet, each of its confirms and what each saves,
  // its refusals, Edit, the Shared contact list and its Unlink, and a
  // subcontractor's sheet with no Merge.
  'xero-match-same-customer': {
    spec: 'xero-match',
    before: async (p) => {
      await p.waitForTimeout(700)
      await p.getByRole('button', { name: 'Same customer…' }).first().click()
      await p.waitForTimeout(700)
    },
  },
  'xero-match-merge-confirm': {
    spec: 'xero-match',
    before: async (p) => {
      await p.waitForTimeout(700)
      await p.getByRole('button', { name: 'Same customer…' }).first().click()
      await p.waitForTimeout(700)
      await p.getByRole('button', { name: /^Merge Coastal/ }).click()
      await p.waitForTimeout(500)
    },
  },
  'xero-match-give-confirm': {
    spec: 'xero-match',
    before: async (p) => {
      await p.waitForTimeout(700)
      await p.getByRole('button', { name: 'Same customer…' }).first().click()
      await p.waitForTimeout(700)
      await p.getByRole('button', { name: /is the wrong match/ }).click()
      await p.waitForTimeout(500)
    },
  },
  'xero-match-merged': {
    spec: 'xero-match',
    full: true,
    before: async (p) => {
      await p.waitForTimeout(700)
      await p.getByRole('button', { name: 'Same customer…' }).first().click()
      await p.waitForTimeout(700)
      await p.getByRole('button', { name: /^Merge Coastal/ }).click()
      await p.waitForTimeout(500)
      await p.getByRole('button', { name: 'Merge', exact: true }).click()
      await p.waitForTimeout(900)
    },
  },
  'xero-match-kept-both': {
    spec: 'xero-match',
    full: true,
    before: async (p) => {
      await p.waitForTimeout(700)
      await p.getByRole('button', { name: 'Same customer…' }).first().click()
      await p.waitForTimeout(700)
      await p.getByRole('button', { name: /^Keep both/ }).click()
      await p.waitForTimeout(900)
    },
  },
  'xero-match-given': {
    spec: 'xero-match',
    full: true,
    before: async (p) => {
      await p.waitForTimeout(700)
      await p.getByRole('button', { name: 'Same customer…' }).first().click()
      await p.waitForTimeout(700)
      await p.getByRole('button', { name: /is the wrong match/ }).click()
      await p.waitForTimeout(500)
      await p.getByRole('button', { name: 'Give it', exact: true }).click()
      await p.waitForTimeout(900)
    },
  },
  'xero-match-held-different': {
    spec: 'xero-match',
    full: true,
    before: async (p) => {
      await p.waitForTimeout(700)
      await p
        .getByRole('button', { name: 'Different customers' })
        .first()
        .click()
      await p.waitForTimeout(500)
    },
  },
  // The long-named card, whose holder has just let its contact go: Keep
  // both refused in the sheet, a merge too big refused in its confirm.
  'xero-match-share-failed': {
    spec: 'xero-match',
    before: async (p) => {
      await p.waitForTimeout(700)
      await p.getByRole('button', { name: 'Same customer…' }).nth(1).click()
      await p.waitForTimeout(700)
      await p.getByRole('button', { name: /^Keep both/ }).click()
      await p.waitForTimeout(600)
    },
  },
  'xero-match-merge-failed': {
    spec: 'xero-match',
    before: async (p) => {
      await p.waitForTimeout(700)
      await p.getByRole('button', { name: 'Same customer…' }).nth(1).click()
      await p.waitForTimeout(700)
      await p.getByRole('button', { name: /^Merge Leederville/ }).click()
      await p.waitForTimeout(500)
      await p.getByRole('button', { name: 'Merge', exact: true }).click()
      await p.waitForTimeout(600)
    },
  },
  'xero-match-held-edit': {
    spec: 'xero-match',
    before: async (p) => {
      await p.waitForTimeout(700)
      await p
        .getByRole('button', { name: 'Open Coastal Property Group' })
        .click()
      await p.waitForTimeout(1200)
    },
  },
  'xero-match-shared': { before: async (p) => p.waitForTimeout(700) },
  'xero-match-shared-unlink': {
    spec: 'xero-match-shared',
    before: async (p) => {
      await p.waitForTimeout(700)
      await p.getByRole('button', { name: 'Unlink Harbour Café Bar' }).click()
      await p.waitForTimeout(500)
    },
  },
  'my-xero-match-no-merge': {
    before: async (p) => {
      await p.waitForTimeout(700)
      await p.getByRole('button', { name: 'Same customer…' }).first().click()
      await p.waitForTimeout(700)
    },
  },
  'xero-match-unconfigured': { before: async (p) => p.waitForTimeout(500) },
  'xero-match-demo': { before: async (p) => p.waitForTimeout(500) },
  'my-xero-match-owner': { before: async (p) => p.waitForTimeout(500) },
  'my-xero-match-switched': { before: async (p) => p.waitForTimeout(500) },
  // Same on Bayview Strata, whose contact another client has: refused.
  'xero-match-taken': {
    spec: 'xero-match',
    full: true,
    before: async (p) => {
      await p.waitForTimeout(700)
      await p
        .getByRole('radiogroup', { name: /^Is Bayview Strata/ })
        .getByRole('radio', { name: 'Same client' })
        .click()
      await p.waitForTimeout(500)
    },
  },
  // The arrow keys move between the answers without choosing one.
  'xero-match-arrows': {
    spec: 'xero-match',
    before: async (p) => {
      await p.waitForTimeout(700)
      await p
        .getByRole('radiogroup', { name: /^Is Jan Morris/ })
        .getByRole('radio', { name: 'Same client' })
        .focus()
      await p.keyboard.press('ArrowRight')
      await p.waitForTimeout(300)
    },
  },
  // Unlink confirmed on a client matched to nothing by then: refused, in
  // the dialog.
  'xero-match-unlink-failed': {
    spec: 'xero-match-matched',
    before: async (p) => {
      await p.waitForTimeout(700)
      await p
        .getByRole('button', { name: 'Unlink St John’s Primary School' })
        .click()
      await p.waitForTimeout(400)
      await p
        .getByRole('alertdialog')
        .getByRole('button', { name: 'Unlink' })
        .click()
      await p.waitForTimeout(500)
    },
  },
  // Match again on a Different client: back under To check.
  'xero-match-again': {
    spec: 'xero-match-different',
    before: async (p) => {
      await p.waitForTimeout(700)
      await p.getByRole('button', { name: 'Match Rob Kelly again' }).click()
      await p.waitForTimeout(500)
    },
  },
  // A shared job: the edit form's "Also going", and its picker.
  'shared-edit': {
    spec: 'jobdetail-services',
    before: async (p) => {
      await p.waitForTimeout(900)
      await openJobEdit(p)
      await p
        .getByRole('button', { name: 'Also going' })
        .scrollIntoViewIfNeeded()
      await p.waitForTimeout(300)
    },
  },
  'shared-picker': {
    spec: 'jobdetail-services',
    before: async (p) => {
      await p.waitForTimeout(900)
      await openJobEdit(p)
      await p.getByRole('button', { name: 'Also going' }).click()
      await p.waitForTimeout(700)
    },
  },
  // Settings → Job types: the list, then what was typed into jobs.
  'settings-payments': {
    full: true,
    before: async (p) => p.waitForTimeout(500),
  },
  'settings-reviews': {
    full: true,
    before: async (p) => p.waitForTimeout(500),
  },
  // The owner's words, with no way to stop more, and a link that isn't
  // Google's: each warning shows once its field is left.
  'settings-reviews-custom': {
    full: true,
    before: async (p) => {
      await p.waitForTimeout(500)
      await p.getByLabel('Review link').focus()
      await p.getByLabel('Text to the client').focus()
      await p.getByLabel('Review link').focus()
      await p.getByLabel('Review link').blur()
      await p.waitForTimeout(200)
    },
  },
  // The feedback page's settings: the preview, then (gated) the warning
  // under who sees the Google button, and the preview on the sorry page.
  'settings-review-page': {
    full: true,
    before: async (p) => p.waitForTimeout(800),
  },
  'settings-review-page-gated': {
    full: true,
    before: async (p) => {
      await p.waitForTimeout(800)
      await p
        .frameLocator('iframe[title="Preview of the feedback page"]')
        .getByRole('button', { name: '2 stars' })
        .click()
      await p.waitForTimeout(300)
    },
  },
  'settings-payments-one': {
    full: true,
    before: async (p) => p.waitForTimeout(500),
  },
  // The job sheet's question as the owner set it: no cheques, the machine
  // named under Card, then Other opened.
  'payment-offered': { before: async (p) => p.waitForTimeout(600) },
  'payment-offered-other': { before: async (p) => p.waitForTimeout(900) },
  jobtypes: { full: true, before: async (p) => p.waitForTimeout(500) },
  // A service opened and renamed: the sheet says what the rename touches.
  'jobtypes-edit': {
    spec: 'jobtypes',
    before: async (p) => {
      await p.waitForTimeout(500)
      await p
        .getByRole('button', { name: /^General Pest Control Pest/ })
        .click()
      await p.waitForTimeout(600)
      await p.getByLabel('Name').fill('General Pest Treatment')
      await p.waitForTimeout(200)
    },
  },
  // A service with a usual treatment: what a new report for it starts with.
  'jobtypes-usual': {
    spec: 'jobtypes',
    before: async (p) => {
      await p.waitForTimeout(500)
      await p
        .getByRole('button', { name: /^General Pest Control Pest/ })
        .click()
      await p.waitForTimeout(700)
      await p
        .getByRole('button', { name: 'Edit usual treatment' })
        .scrollIntoViewIfNeeded()
      await p.waitForTimeout(200)
    },
  },
  // Its editor: the report's own rows, over the service's sheet.
  'jobtypes-usual-edit': {
    spec: 'jobtypes',
    before: async (p) => {
      await p.waitForTimeout(500)
      await p
        .getByRole('button', { name: /^General Pest Control Pest/ })
        .click()
      await p.waitForTimeout(700)
      await p.getByRole('button', { name: 'Edit usual treatment' }).click()
      await p.waitForTimeout(800)
    },
  },
  // A service with none yet, on a form with a treatment table.
  'jobtypes-usual-none': {
    spec: 'jobtypes',
    before: async (p) => {
      await p.waitForTimeout(500)
      await p.getByRole('button', { name: /^Spiders/ }).click()
      await p.waitForTimeout(700)
      await p
        .getByRole('button', { name: 'Set usual treatment' })
        .scrollIntoViewIfNeeded()
      await p.waitForTimeout(200)
    },
  },
  'jobtypes-new': {
    spec: 'jobtypes',
    before: async (p) => {
      await p.waitForTimeout(500)
      await p.getByRole('button', { name: 'Add a job type' }).click()
      await p.waitForTimeout(600)
      await p.getByLabel('Name').fill('Termite Barrier Top-Up')
      await p.waitForTimeout(200)
    },
  },
  'jobtypes-delete': {
    spec: 'jobtypes',
    before: async (p) => {
      await p.waitForTimeout(500)
      await p.getByRole('button', { name: /^Cockroaches/ }).click()
      await p.waitForTimeout(600)
      await p.getByRole('button', { name: 'Delete job type' }).click()
      await p.waitForTimeout(500)
    },
  },
  'jobtypes-merge': {
    spec: 'jobtypes',
    before: async (p) => {
      await p.waitForTimeout(500)
      await p.getByRole('button', { name: /^Spiders/ }).click()
      await p.waitForTimeout(600)
      await p.getByLabel('Name').fill('ants')
      await p.getByRole('button', { name: 'Save' }).click()
      await p.waitForTimeout(500)
    },
  },
  // A service on the business's own template: the Report choice lists
  // them first, then the standard forms.
  'jobtypes-custom': {
    spec: 'jobtypes',
    before: async (p) => {
      await p.waitForTimeout(500)
      await p.getByRole('button', { name: /^Bait Stations/ }).click()
      await p.waitForTimeout(700)
      await p
        .getByRole('radiogroup', { name: 'Report' })
        .scrollIntoViewIfNeeded()
      await p.waitForTimeout(200)
    },
  },
  // Archived since: the row says so, and the sheet keeps it with a caption.
  'jobtypes-archived': {
    spec: 'jobtypes',
    before: async (p) => {
      await p.waitForTimeout(500)
      await p.getByRole('button', { name: /^Possum Exclusion/ }).click()
      await p.waitForTimeout(700)
      await p
        .getByRole('radiogroup', { name: 'Report' })
        .scrollIntoViewIfNeeded()
      await p.waitForTimeout(200)
    },
  },
  'jobtypes-typed': {
    spec: 'jobtypes',
    before: async (p) => {
      await p.waitForTimeout(500)
      await p.getByRole('button', { name: /^Gpc & Tpi/ }).click()
      await p.waitForTimeout(600)
      await p.getByRole('checkbox', { name: 'General Pest Control' }).click()
      await p.getByRole('checkbox', { name: 'Termite Inspection' }).click()
      await p.waitForTimeout(200)
    },
  },
  dock: { path: '/demo/job' },
  'dock-more': {
    spec: 'dock',
    path: '/demo/job',
    before: async (p) => {
      await p.getByRole('button', { name: /^More/ }).click()
      await p.waitForTimeout(700)
    },
  },
  jobcards: { full: true },
  // A card's forecast on its way and landed: each the same height.
  'jobcard-weather': { full: true },
  jobdetail: { before: async (p) => p.waitForTimeout(900) },
  // The Repeats row: Stop repeating for its lead, and who may stop it for
  // someone going on a visit of it.
  'jobdetail-repeats': {
    before: async (p) => {
      await p.waitForTimeout(900)
      await p.getByText('Repeats', { exact: true }).scrollIntoViewIfNeeded()
      await p.waitForTimeout(300)
    },
  },
  'jobdetail-repeats-not-lead': {
    before: async (p) => {
      await p.waitForTimeout(900)
      await p.getByText('Repeats', { exact: true }).scrollIntoViewIfNeeded()
      await p.waitForTimeout(300)
    },
  },
  // Three services and a note: the title, the Notes section, and a report
  // shortcut for each form the job produces.
  'jobdetail-services': { before: async (p) => p.waitForTimeout(900) },
  'jobdetail-contact': { before: async (p) => p.waitForTimeout(900) },
  'jobdetail-services-reports': {
    spec: 'jobdetail-services',
    before: async (p) => {
      await p.waitForTimeout(900)
      await p
        .getByRole('heading', { name: 'Report & photos' })
        .scrollIntoViewIfNeeded()
      await p.waitForTimeout(300)
    },
  },
  // The Notes tab: the site's notes, then this visit's.
  'jobdetail-notes': {
    spec: 'jobdetailbusy',
    before: async (p) => {
      await p.waitForTimeout(1200)
      await p.getByRole('tab', { name: 'Notes' }).click()
      await p.waitForTimeout(400)
    },
  },
  // "See all notes" on the latest note's strip: the Notes tab, from the top.
  'jobdetail-all-notes': {
    spec: 'jobdetail-services',
    before: async (p) => {
      await p.waitForTimeout(1200)
      await p.getByRole('button', { name: 'See all notes' }).click()
      await p.waitForTimeout(400)
    },
  },
  // Details in rows, under Report & photos and Payment on the Visit tab.
  'jobdetail-details': {
    spec: 'jobdetailbusy',
    before: async (p) => {
      await p.waitForTimeout(1200)
      await p
        .getByRole('heading', { name: 'Details', exact: true })
        .scrollIntoViewIfNeeded()
      await p.waitForTimeout(300)
    },
  },
  // The History tab: past visits only, each with its report, the last one
  // for this service first; then the job's Activity.
  'jobdetail-history': {
    spec: 'jobdetailbusy',
    before: async (p) => {
      await p.waitForTimeout(1200)
      await p.getByRole('tab', { name: 'History' }).click()
      await p.waitForTimeout(400)
    },
  },
  'jobdetail-history-activity': {
    spec: 'jobdetailbusy',
    before: async (p) => {
      await p.waitForTimeout(1200)
      await p.getByRole('tab', { name: 'History' }).click()
      await p.waitForTimeout(400)
      await p
        .getByRole('heading', { name: 'Activity', exact: true })
        .scrollIntoViewIfNeeded()
      await p.waitForTimeout(300)
    },
  },
  // Every earlier visit, by year, from "See all".
  'jobdetail-history-all': {
    spec: 'jobdetailbusy',
    before: async (p) => {
      await p.waitForTimeout(1200)
      await p.getByRole('tab', { name: 'History' }).click()
      await p.waitForTimeout(400)
      await p.getByRole('button', { name: /^See all/ }).click()
      await p.waitForTimeout(700)
    },
  },
  // The client's row: their own sheet over the job's.
  'jobdetail-client': {
    spec: 'jobdetail-contact',
    before: async (p) => {
      await p.waitForTimeout(900)
      await p
        .getByRole('button', { name: /^Leederville Noodle House/ })
        .first()
        .click()
      await p.waitForTimeout(900)
    },
  },
  // The edit form, and its pickers — each a sheet of its own over it.
  'jobdetail-edit': {
    spec: 'jobdetail',
    before: async (p) => {
      await p.waitForTimeout(900)
      await openJobEdit(p)
    },
  },
  // Edit asks which: the job, its client or its property (4 Nov 2026).
  'jobdetail-edit-chooser': {
    spec: 'jobdetail',
    before: async (p) => {
      await p.waitForTimeout(900)
      await p.getByRole('button', { name: /^Edit job/ }).click()
      await p.waitForTimeout(700)
    },
  },
  'jobdetail-edit-chooser-person': {
    spec: 'jobdetail-services',
    before: async (p) => {
      await p.waitForTimeout(900)
      await p.getByRole('button', { name: /^Edit job/ }).click()
      await p.waitForTimeout(700)
    },
  },
  // The client's own form, from the job: a business, then a homeowner.
  'jobdetail-edit-client': {
    spec: 'jobdetail-contact',
    before: async (p) => {
      await p.waitForTimeout(900)
      await openJobEdit(p, 'Client details')
    },
  },
  'jobdetail-edit-client-person': {
    spec: 'jobdetail-services',
    before: async (p) => {
      await p.waitForTimeout(900)
      await openJobEdit(p, 'Client details')
    },
  },
  // The property's: a business site has a site contact, a home doesn't.
  'jobdetail-edit-property': {
    spec: 'jobdetail',
    before: async (p) => {
      await p.waitForTimeout(900)
      await openJobEdit(p, 'Property details')
    },
  },
  'jobdetail-edit-property-person': {
    spec: 'jobdetail-services',
    before: async (p) => {
      await p.waitForTimeout(900)
      await openJobEdit(p, 'Property details')
    },
  },
  // With no signal, the line above Save says the change waits.
  'jobdetail-edit-client-no-signal': {
    spec: 'jobdetail-no-signal',
    before: async (p) => {
      await p.waitForTimeout(900)
      await openJobEdit(p, 'Client details')
    },
  },
  // Its date, start and end, and the length said back under them.
  'jobdetail-edit-times': {
    spec: 'jobdetail',
    before: async (p) => {
      await p.waitForTimeout(900)
      await openJobEdit(p)
      await p.getByLabel('End', { exact: true }).fill('13:30')
      await p.getByLabel('Date', { exact: true }).scrollIntoViewIfNeeded()
      await p.waitForTimeout(300)
    },
  },
  // New Job's start and end (25 Oct 2026: they were Start and Minutes).
  'newjob-repeat-other': {
    spec: 'newjob',
    before: async (p) => {
      await p.waitForTimeout(900)
      await repeatEvery(p, '12', 'month')
      await p
        .getByRole('button', { name: 'Repeat visits are for another service' })
        .click()
      await p.waitForTimeout(300)
      await p.getByRole('button', { name: 'Repeat visits are for' }).click()
      const types = p.getByRole('dialog', { name: 'Repeat visits are for' })
      await types.getByRole('checkbox', { name: 'Termite Inspection' }).click()
      await types.getByRole('button', { name: 'Done' }).click()
      await p.waitForTimeout(500)
      await p.getByRole('group', { name: 'Repeat' }).scrollIntoViewIfNeeded()
      await p.waitForTimeout(300)
    },
  },
  'makerecurring-late': {
    before: async (p) => {
      await p.waitForTimeout(900)
      await p.getByLabel('Repeat every', { exact: true }).fill('12')
      await p.getByRole('button', { name: 'Repeat visits are for' }).click()
      const types = p.getByRole('dialog', { name: 'Repeat visits are for' })
      await types.getByRole('checkbox', { name: 'Termite Barrier' }).click()
      await types.getByRole('checkbox', { name: 'Termite Inspection' }).click()
      await types.getByRole('button', { name: 'Done' }).click()
      await p.waitForTimeout(600)
    },
  },
  'repeat-jobtype': { before: async (p) => p.waitForTimeout(900) },
  newjob: {
    before: async (p) => {
      await p.waitForTimeout(900)
      await p.getByLabel('Start', { exact: true }).scrollIntoViewIfNeeded()
      await p.waitForTimeout(300)
    },
  },
  'newjob-long': {
    spec: 'newjob',
    before: async (p) => {
      await p.waitForTimeout(900)
      await p.getByLabel('Start', { exact: true }).fill('08:00')
      await p.getByLabel('End', { exact: true }).fill('12:30')
      await p.getByLabel('Start', { exact: true }).scrollIntoViewIfNeeded()
      await p.waitForTimeout(300)
    },
  },
  'newjob-end-before-start': {
    spec: 'newjob',
    before: async (p) => {
      await p.waitForTimeout(900)
      await p.getByLabel('End', { exact: true }).fill('08:30')
      await p.getByLabel('End', { exact: true }).blur()
      await p.getByLabel('Start', { exact: true }).scrollIntoViewIfNeeded()
      await p.waitForTimeout(300)
    },
  },
  // The top of New Job: the Client choice under its caption, and New client's
  // Client type. Found by their own words (27 Oct 2026: the <label> around
  // the choice had named "Existing client" "Client Client").
  'newjob-client': {
    spec: 'newjob',
    before: async (p) => {
      await p.waitForTimeout(900)
      await p
        .getByRole('radio', { name: 'Existing client', exact: true })
        .waitFor()
    },
  },
  'newjob-new-client': {
    spec: 'newjob',
    before: async (p) => {
      await p.waitForTimeout(900)
      await p.getByRole('radio', { name: 'New client', exact: true }).click()
      await p.getByRole('radio', { name: 'Residential', exact: true }).waitFor()
      await p.waitForTimeout(300)
    },
  },
  // The client's edit form: Client type over its name.
  'client-edit': {
    spec: 'client',
    before: async (p) => {
      await p.waitForTimeout(900)
      await p.getByRole('button', { name: 'Edit client details' }).click()
      await p.getByRole('radio', { name: 'Commercial', exact: true }).waitFor()
      await p.waitForTimeout(400)
    },
  },
  // The foot of the form: the caption above Book job.
  'newjob-no-signal': {
    before: async (p) => {
      await p.waitForTimeout(900)
      await p.getByRole('button', { name: 'Book job' }).scrollIntoViewIfNeeded()
      await p.waitForTimeout(300)
    },
  },
  // Where the booking would be kept on the phone (lib/outbox/): its own
  // words above Book job, with no signal and with PestM8 not answering.
  'newjob-kept-no-signal': {
    before: async (p) => {
      await p.waitForTimeout(900)
      await p.getByRole('button', { name: 'Book job' }).scrollIntoViewIfNeeded()
      await p.waitForTimeout(300)
    },
  },
  'newjob-kept-unreachable': {
    before: async (p) => {
      await p.waitForTimeout(900)
      await p.getByRole('button', { name: 'Book job' }).scrollIntoViewIfNeeded()
      await p.waitForTimeout(300)
    },
  },
  // Nothing of New Job on the phone, with the line down.
  'newjob-not-on-phone': { before: async (p) => p.waitForTimeout(600) },
  // Search first (the matching plan's M2, 28 Oct 2026): the caller's email
  // finds her site, the list ending with New site for her.
  'newjob-picker-email-match': {
    before: (p) => searchProperty(p, 'jane.nguyen@example.com'),
  },
  // A contact person's mobile finds the agency's every site.
  'newjob-picker-contact-mobile': {
    spec: 'newjob-picker-email-match',
    before: (p) => searchProperty(p, '0491 570 110'),
  },
  // A number saved without its area code, found with it.
  'newjob-picker-landline-key': {
    spec: 'newjob-picker-email-match',
    before: (p) => searchProperty(p, '08 7010 1234'),
  },
  // Nothing matches: the way in to a new client, naming what it fills.
  'newjob-picker-no-match-add-phone': {
    spec: 'newjob-picker-no-match-add',
    before: (p) => searchProperty(p, '0491 570 158'),
  },
  'newjob-picker-no-match-add-email': {
    spec: 'newjob-picker-no-match-add',
    before: (p) => searchProperty(p, 'new.caller@example.com'),
  },
  'newjob-picker-no-match-add-address': {
    spec: 'newjob-picker-no-match-add',
    before: (p) => searchProperty(p, '9 Banksia Rd'),
  },
  'newjob-picker-no-match-add-name': {
    spec: 'newjob-picker-no-match-add',
    before: (p) => searchProperty(p, 'Kim Pham'),
  },
  'newjob-picker-no-match-add-other': {
    spec: 'newjob-picker-no-match-add',
    before: (p) => searchProperty(p, '6014'),
  },
  // A client with no site yet, found by name: a new site for him, not a
  // second Sam Wu.
  'newjob-picker-siteless-name': {
    spec: 'newjob-picker-no-match-add',
    before: (p) => searchProperty(p, 'Sam Wu'),
  },
  // …and tapped: the New client tab, the number in Phone, focus on it.
  'newjob-picker-no-match-added': {
    spec: 'newjob-picker-no-match-add',
    before: async (p) => {
      await searchProperty(p, '0491 570 158')
      await p
        .getByRole('button', { name: 'New client, phone “0491 570 158”' })
        .click()
      await p.waitForTimeout(700)
    },
  },
  'newjob-picker-no-match-offline': {
    before: (p) => searchProperty(p, '0491 570 158'),
  },
  'newjob-picker-detail-two': {
    before: async (p) => {
      await p.waitForTimeout(700)
      await p.getByRole('button', { name: 'Property' }).click()
      await p.waitForTimeout(700)
    },
  },
  'clients-search-phone': { before: async (p) => p.waitForTimeout(500) },
  // Clients filtered to commercial, A–Z: "x of N clients", and the sheet.
  'clients-filtered': { before: async (p) => p.waitForTimeout(600) },
  'clients-filtered-open': {
    spec: 'clients-filtered',
    before: async (p) => {
      await p.waitForTimeout(600)
      await p.getByRole('button', { name: /^Filter/ }).click()
      await p.waitForTimeout(700)
    },
  },
  'reports-filtered': { before: async (p) => p.waitForTimeout(600) },
  'reports-filtered-open': {
    spec: 'reports-filtered',
    before: async (p) => {
      await p.waitForTimeout(600)
      await p.getByRole('button', { name: /^Filter and sort/ }).click()
      await p.waitForTimeout(700)
    },
  },
  // The owner in My jobs: whose these are, and Switch to Overview.
  'reports-mine': { before: async (p) => p.waitForTimeout(600) },
  // New report's picker: over Reports, from a job, and with nobody chosen.
  'report-picker': { before: async (p) => p.waitForTimeout(900) },
  'report-picker-job': { before: async (p) => p.waitForTimeout(900) },
  'report-start-custom': { before: async (p) => p.waitForTimeout(900) },
  'report-picker-choose': { before: async (p) => p.waitForTimeout(900) },
  'jobs-filtered-open': {
    spec: 'jobs-filtered',
    before: async (p) => {
      await p.waitForTimeout(400)
      await p.getByRole('button', { name: /^Filter and sort/ }).click()
      await p.waitForTimeout(700)
    },
  },
  'clients-filter-open': {
    spec: 'clients',
    before: async (p) => {
      await p.waitForTimeout(600)
      await p.getByRole('button', { name: /^Filter/ }).click()
      await p.waitForTimeout(700)
    },
  },
  // Is the caller already a client? (the matching plan's M3, 1 Nov 2026).
  // At one of her sites: Book at 12 Wattle St.
  'newjob-match-same-site': {
    before: async (p) => {
      await typeCaller(p, {
        name: 'Jane Nguyen',
        street: '12 Wattle St',
        suburb: 'Bayswater',
        postcode: '6053',
      })
      await pressBook(p)
    },
  },
  // Her name and mobile at a new address: the line under Phone, then Use.
  'newjob-match-same-contact': {
    before: async (p) => {
      await typeCaller(p, JANE_NEW_ADDRESS)
      await pressBook(p)
    },
  },
  'newjob-match-similar-name': {
    before: async (p) => {
      await typeCaller(p, { name: 'J Nguyen', phone: '0491 570 156' })
      await leavePhone(p)
      await pressBook(p)
    },
  },
  // Her address under another name: Already a site, Book on Jane Nguyen.
  'newjob-match-other-name': {
    before: async (p) => {
      await typeCaller(p, {
        name: 'Tom Nguyen',
        phone: '0491 570 199',
        street: '12 Wattle St',
        suburb: 'Bayswater',
        postcode: '6053',
      })
      await pressBook(p)
    },
  },
  // The agency's property manager from her own mobile.
  'newjob-match-contact-person': {
    before: async (p) => {
      await typeCaller(p, { name: 'Sarah Lee', phone: '0491 570 110' })
      await leavePhone(p)
      await pressBook(p)
    },
  },
  // The agency's office line, on two clients: the line under Phone only.
  'newjob-match-shared-blur': {
    before: async (p) => {
      await typeCaller(p, { name: 'Kim Pham', phone: '08 7010 1234' })
      await leavePhone(p)
    },
  },
  // Mei Chen's own landline, another name: Show them, never Use.
  'newjob-match-landline-blur': {
    before: async (p) => {
      await typeCaller(p, { name: 'Kim Pham', phone: '08 7010 2222' })
      await leavePhone(p)
    },
  },
  // The name alone, nothing stronger: Same name.
  'newjob-match-name-only': {
    before: async (p) => {
      await typeCaller(p, {
        name: 'Lisa Tran',
        phone: '0491 570 199',
        street: '9 Banksia Rd',
        suburb: 'Morley',
        postcode: '6062',
      })
      await pressBook(p)
    },
  },
  // A new number and a street like hers: Book at 12 Wattle St, or Add.
  'newjob-match-near-address': {
    before: async (p) => {
      await typeCaller(p, {
        name: 'Jane Nguyen',
        phone: '0491 570 199',
        street: '12 Watle St',
        suburb: 'Bayswater',
        postcode: '6053',
      })
      await pressBook(p)
    },
  },
  // New site for Jane Nguyen at the address she has: Book at this site.
  'newjob-match-site-mode-own': {
    before: async (p) => {
      await p.waitForTimeout(900)
      await p
        .getByRole('button', { name: 'New site for an existing client' })
        .click()
      await p.getByRole('button', { name: 'New site for' }).click()
      await p
        .getByRole('textbox', {
          name: 'Search by name, phone, email or suburb',
        })
        .fill('Jane Nguyen')
      await p
        .getByRole('button', { name: /^Jane Nguyen/ })
        .first()
        .click()
      await p.waitForTimeout(500)
      await p.getByLabel('Street address', { exact: true }).fill('12 Wattle St')
      await p.getByLabel('Suburb', { exact: true }).fill('Bayswater')
      await p.getByLabel('Postcode', { exact: true }).fill('6053')
      await pressBook(p)
    },
  },
  // With no signal, from the copy on the phone: when it was last right.
  'newjob-match-offline-asof': {
    before: async (p) => {
      await typeCaller(p, JANE_NEW_ADDRESS)
      await pressBook(p)
    },
  },
  'newjob-match-capped': {
    before: async (p) => {
      await typeCaller(p, JANE_NEW_ADDRESS)
      await pressBook(p)
    },
  },
  // A field's warning and a match row: the field's first, the usual foot.
  'newjob-match-mixed': {
    before: async (p) => {
      await typeCaller(p, { ...JANE_NEW_ADDRESS, email: 'jane@gmial.com' })
      await pressBook(p)
    },
  },
  // A tenth of a second after the press: Book takes no press yet.
  'newjob-match-armed': {
    before: async (p) => {
      await typeCaller(p, JANE_NEW_ADDRESS)
      await pressBook(p, 100)
    },
  },
  // Her email under another name, at a new address: Same email, Show them
  // only, so the foot says to check who it is, not to use one.
  'newjob-match-show-only': {
    before: async (p) => {
      await typeCaller(p, {
        name: 'Tom Nguyen',
        phone: '0491 570 737',
        email: 'jane.nguyen@example.com',
        street: '40 Coode St',
        suburb: 'Bayswater',
        postcode: '6053',
      })
      await pressBook(p)
    },
  },
  // Name left before any address: Choose Jane Nguyen’s site.
  'newjob-match-name-line': {
    before: async (p) => {
      await typeCaller(p, { name: 'Jane Nguyen' })
      await leavePhone(p, 'Phone (optional)')
    },
  },
  // Is this site already booked? (the matching plan's M5).
  // Jane Nguyen's 12 Wattle St, booked tomorrow: Open #123.
  'newjob-already-booked': {
    before: async (p) => {
      await chooseSite(p, 'Jane Nguyen', /12 Wattle St/)
      await pressBook(p)
    },
  },
  // Tom Lee's 7 Rose Ave, a visit of his monthly Recurring Job in two
  // days: Open the visit.
  'newjob-already-booked-series': {
    before: async (p) => {
      await chooseSite(p, 'Rose Ave', /7 Rose Ave/)
      await pressBook(p)
    },
  },
  // Someone else's job there: its date, and nothing to open.
  'newjob-already-booked-other-member': {
    before: async (p) => {
      await chooseSite(p, 'Jane Nguyen', /12 Wattle St/)
      await pressBook(p)
    },
  },
  // Her address under another name: the match row names her job (FW13).
  'newjob-already-booked-by-address': {
    before: async (p) => {
      await typeCaller(p, {
        name: 'Tom Nguyen',
        phone: '0491 570 199',
        street: '12 Wattle St',
        suburb: 'Bayswater',
        postcode: '6053',
      })
      await pressBook(p)
    },
  },
  // A new client typed on the street of Ray White Bayswater's 3/12 Ocean
  // Pde, Cottesloe (booked tomorrow, #123), in Peppermint Grove: no match
  // row names it, so the site's own row carries both fixes, Book at
  // 3/12 Ocean Pde, Cottesloe and Open #123, over "Book there, or …".
  'newjob-already-booked-street': {
    before: async (p) => {
      await typeCaller(p, {
        name: 'Arthur Wellard',
        phone: '0491 570 199',
        street: '3/12 Ocean Pde',
        suburb: 'Peppermint Grove',
        postcode: '6011',
      })
      await pressBook(p)
    },
  },
  // A second quarterly Recurring Job where one runs: Already repeats.
  'newjob-already-repeats': {
    before: async (p) => {
      await chooseSite(p, 'Ocean Pde', /3\/12 Ocean Pde/)
      await repeatEvery(p, '3', 'month')
      await pressBook(p)
    },
  },
  // Her site chosen, and nothing of what is booked on the phone to check
  // it by: a row of its own, so the first press says so. With signal, Book
  // waits OPEN_WORK_WAIT_MS (2 s, "Checking…") for an answer that never
  // comes here, first.
  'newjob-sitework-unchecked': {
    before: async (p) => {
      await chooseSite(p, 'Jane Nguyen', /12 Wattle St/)
      await pressBook(p, 2700)
    },
  },
  // The Property picker's rows say what each site has.
  'newjob-picker-detail-booked': {
    before: async (p) => {
      await p.waitForTimeout(900)
      await p.getByRole('button', { name: 'Property' }).click()
      await p.waitForTimeout(700)
    },
  },
  // What the server found as the booking went (the matching plan's M7):
  // Nadia Hussain, added on another phone. Book waits 3 s for the list to hold
  // her, then the row says where to find her, "And 2 more", and "PestM8
  // found this when saving."
  'newjob-sheet-refused-match': {
    before: async (p) => {
      await typeCaller(p, {
        name: 'Nadia Hussain',
        phone: '0491 570 177',
        street: '40 Coode St',
        suburb: 'Bayswater',
        postcode: '6053',
      })
      await pressBook(p, 3800)
    },
  },
  // 12 Wattle St booked since the phone's copy: the person's own job with
  // Open #124, and someone else's by its date alone.
  'newjob-sheet-refused-site': {
    before: async (p) => {
      await chooseSite(p, 'Jane Nguyen', /12 Wattle St/)
      await pressBook(p, 1200)
    },
  },
  // Clients → New client, refused for Nadia Hussain: Open Nadia Hussain.
  'newproperty-sheet-refused': {
    before: async (p) => {
      await p.waitForTimeout(900)
      await fillCaller(p, {
        name: 'Nadia Hussain',
        phone: '0491 570 177',
        street: '40 Coode St',
        suburb: 'Bayswater',
        postcode: '6053',
      })
      await p.getByRole('button', { name: 'Save client' }).click()
      await p.waitForTimeout(3800)
      await p
        .getByRole('heading', { name: /to check before saving/ })
        .scrollIntoViewIfNeeded()
    },
  },
  // Clients → New client: the line under Phone, then Open Jane Nguyen.
  'newproperty-match-open-client': {
    before: async (p) => {
      await p.waitForTimeout(900)
      await fillCaller(p, { name: 'Jane Nguyen', phone: '0491 570 156' })
      await leavePhone(p)
      await p.getByLabel('Street address', { exact: true }).fill('40 Coode St')
      await p.getByLabel('Suburb', { exact: true }).fill('Bayswater')
      await p.getByLabel('Postcode', { exact: true }).fill('6053')
      await p.getByRole('button', { name: 'Save client' }).click()
      await p.waitForTimeout(700)
      await p
        .getByRole('heading', { name: /to check before saving/ })
        .scrollIntoViewIfNeeded()
    },
  },
  // Add property on an address the client has: Already has this site.
  'clientsheet-addsite-own-dup': {
    before: async (p) => {
      await p.waitForTimeout(900)
      await p.getByRole('button', { name: 'Add property' }).click()
      await p.waitForTimeout(700)
      await p
        .getByRole('heading', { name: /to check before saving/ })
        .scrollIntoViewIfNeeded()
    },
  },
  // A client booked past her own record: the possible-duplicate lines.
  'clientsheet-maybe-same': { before: async (p) => p.waitForTimeout(900) },
  // A line's Merge…: the pair, the client there first kept.
  'clientsheet-maybe-same-pair': {
    spec: 'clientsheet-maybe-same',
    before: async (p) => {
      await p.waitForTimeout(900)
      await p.getByRole('button', { name: 'Merge…' }).first().click()
      await p.waitForTimeout(900)
    },
  },
  // Details → Merge into…: the list, the ones alike first.
  'clientsheet-merge-into': {
    before: async (p) => {
      await p.waitForTimeout(900)
      await p.getByRole('tab', { name: 'Details' }).click()
      await p.getByRole('button', { name: 'Merge into…' }).click()
      await p.waitForTimeout(900)
    },
  },
  // Its list still loading: bones shaped as its rows.
  'clientsheet-merge-loading': {
    before: async (p) => {
      await p.waitForTimeout(900)
      await p.getByRole('tab', { name: 'Details' }).click()
      await p.getByRole('button', { name: 'Merge into…' }).click()
      await p.waitForTimeout(900)
    },
  },
  // A row of it: the pair, and what the merge does.
  'clientsheet-merge-pair': {
    spec: 'clientsheet-merge-into',
    before: async (p) => {
      await p.waitForTimeout(900)
      await p.getByRole('tab', { name: 'Details' }).click()
      await p.getByRole('button', { name: 'Merge into…' }).click()
      await p.waitForTimeout(900)
      await p.getByRole('button', { name: /^Jane Nguyen — Morley/ }).click()
      await p.waitForTimeout(900)
    },
  },
  // Not the same on the first line: it asks first, its answer for good.
  'clientsheet-maybe-same-confirm': {
    spec: 'clientsheet-maybe-same',
    before: async (p) => {
      await p.waitForTimeout(900)
      await p.getByRole('button', { name: 'Not the same' }).first().click()
      await p.waitForTimeout(600)
    },
  },
  // Answered: the line kept where it was, saying so.
  'clientsheet-maybe-same-saved': {
    spec: 'clientsheet-maybe-same',
    before: async (p) => {
      await p.waitForTimeout(900)
      await p.getByRole('button', { name: 'Not the same' }).first().click()
      // Past the question's hold (FIX_ARM_MS), as a person's next tap is.
      await p.waitForTimeout(600)
      await p
        .getByRole('alertdialog')
        .getByRole('button', { name: 'Not the same' })
        .click()
      await p.waitForTimeout(600)
    },
  },
  // A line whose other client is archived: Merge… greyed out, and why.
  'clientsheet-maybe-same-archived': {
    before: async (p) => p.waitForTimeout(900),
  },
  // A line's Merge… with no signal: said in the line.
  'clientsheet-maybe-same-offline': {
    spec: 'clientsheet-merge-no-signal',
    before: async (p) => {
      await p.waitForTimeout(900)
      await p.getByRole('button', { name: 'Merge…' }).first().click()
      await p.waitForTimeout(400)
    },
  },
  // A row of the list with no signal: said in the footer, above Done.
  'clientsheet-merge-row-offline': {
    spec: 'clientsheet-merge-no-signal',
    before: async (p) => {
      await p.waitForTimeout(900)
      await p.getByRole('tab', { name: 'Details' }).click()
      await p.getByRole('button', { name: 'Merge into…' }).click()
      await p.waitForTimeout(900)
      await p.getByRole('button', { name: /^Amy Lo/ }).click()
      await p.waitForTimeout(400)
    },
  },
  // A search with nothing to keep in it.
  'clientsheet-merge-no-matches': {
    spec: 'clientsheet-merge-into',
    before: async (p) => {
      await p.waitForTimeout(900)
      await p.getByRole('tab', { name: 'Details' }).click()
      await p.getByRole('button', { name: 'Merge into…' }).click()
      await p.waitForTimeout(900)
      await p.getByRole('searchbox', { name: 'Search clients' }).fill('Zed')
      await p.waitForTimeout(700)
    },
  },
  // A business kept as a person would be: refused, Merge… greyed out.
  'clientsheet-merge-refused': {
    spec: 'clientsheet-merge-into',
    before: async (p) => {
      await p.waitForTimeout(900)
      await p.getByRole('tab', { name: 'Details' }).click()
      await p.getByRole('button', { name: 'Merge into…' }).click()
      await p.waitForTimeout(900)
      // The row puts up Jane into Harbourside: its way round keeps Jane.
      await p.getByRole('button', { name: /^Harbourside Strata/ }).click()
      await p.waitForTimeout(700)
      await p.getByRole('button', { name: 'Keep Jane Nguyen instead' }).click()
      await p.waitForTimeout(700)
    },
  },
  // Merged: the kept client's sheet, saying what was merged.
  'clientsheet-merge-merged': {
    spec: 'clientsheet-merge-into',
    before: async (p) => {
      await p.waitForTimeout(900)
      await p.getByRole('tab', { name: 'Details' }).click()
      await p.getByRole('button', { name: 'Merge into…' }).click()
      await p.waitForTimeout(900)
      await p.getByRole('button', { name: /^Jane Nguyen — Morley/ }).click()
      await p.waitForTimeout(900)
      await p
        .getByRole('dialog', { name: /^Merge Jane Nguyen/ })
        .getByRole('button', { name: 'Merge…' })
        .click()
      await p.waitForTimeout(500)
      await p.getByRole('button', { name: 'Merge', exact: true }).click()
      await p.waitForTimeout(1200)
    },
  },
  // Its Merge…: the confirm.
  'clientsheet-merge-confirm': {
    spec: 'clientsheet-merge-into',
    before: async (p) => {
      await p.waitForTimeout(900)
      await p.getByRole('tab', { name: 'Details' }).click()
      await p.getByRole('button', { name: 'Merge into…' }).click()
      await p.waitForTimeout(900)
      await p.getByRole('button', { name: /^Jane Nguyen — Morley/ }).click()
      await p.waitForTimeout(900)
      await p
        .getByRole('dialog', { name: /^Merge Jane Nguyen/ })
        .getByRole('button', { name: 'Merge…' })
        .click()
      await p.waitForTimeout(600)
    },
  },
  // New client in the order a caller gives it: phone and email first.
  'newclient-order': {
    before: async (p) => {
      await p.waitForTimeout(900)
      await p.getByRole('radio', { name: 'Commercial', exact: true }).click()
      await p.waitForTimeout(300)
    },
  },
  // Timing only: the picker over 10,000 clients, searched by a number. The
  // console has each commit's time (`TenKTimings`).
  'newjob-picker-10k': {
    before: (p) => searchProperty(p, '0491 005 000', 1500),
  },
  'business-switch-no-signal': {
    before: async (p) => {
      await p.waitForTimeout(500)
      await p.getByRole('button', { name: /Swan River Pest Co/ }).click()
      await p.getByRole('link', { name: /Hills Pest & Termite/ }).click()
      await p.waitForTimeout(300)
    },
  },
  jobtimes: { before: async (p) => p.waitForTimeout(500) },
  'jobtype-picker': {
    spec: 'jobdetail',
    before: async (p) => {
      await p.waitForTimeout(900)
      await openJobEdit(p)
      await p.getByRole('button', { name: 'Job type' }).click()
      await p.getByRole('checkbox', { name: 'Rodents' }).click()
      await p.waitForTimeout(700)
    },
  },
  'property-picker': {
    spec: 'jobdetail',
    before: async (p) => {
      await p.waitForTimeout(900)
      await openJobEdit(p)
      await p.getByRole('button', { name: 'Property', exact: true }).click()
      await p.waitForTimeout(700)
    },
  },
  'jobdetail-loading': {
    spec: 'jobdetail-loading',
    before: async (p) => p.waitForTimeout(700),
  },
  client: { before: async (p) => p.waitForTimeout(900) },
  'client-owing': { before: async (p) => p.waitForTimeout(900) },
  'client-scrolled': {
    spec: 'client',
    before: async (p) => {
      await p.waitForTimeout(900)
      await p.evaluate(() => {
        const el = [
          ...document.querySelectorAll('[data-vaul-drawer] div'),
        ].find(
          (d) =>
            d.scrollHeight > d.clientHeight + 20 &&
            getComputedStyle(d).overflowY === 'auto',
        )
        if (el) el.scrollTop = el.scrollHeight
      })
      await p.waitForTimeout(300)
    },
  },
  // The Recurring Job page by service, the weekly service opened.
  recurringservices: {
    before: async (p) => {
      await p.waitForTimeout(600)
      await p.getByRole('button', { name: /General Pest Control/ }).click()
      await p.waitForTimeout(300)
    },
  },
  // A technician's day: the filters' icon at the end of the View switch's
  // row, and its sheet.
  'schedule-day-filters': { before: async (p) => p.waitForTimeout(500) },
  'schedule-day-filters-open': {
    spec: 'schedule-day-filters',
    before: async (p) => {
      await p.waitForTimeout(500)
      await p.getByRole('button', { name: /^Filter/ }).click()
      await p.waitForTimeout(700)
    },
  },
  // Everyone's Termite Inspections, by suburb, and the sheet that says so.
  'schedule-day-sorted': { before: async (p) => p.waitForTimeout(500) },
  'schedule-day-sorted-open': {
    spec: 'schedule-day-sorted',
    before: async (p) => {
      await p.waitForTimeout(500)
      await p.getByRole('button', { name: /^Filter/ }).click()
      await p.waitForTimeout(700)
    },
  },
  // A job Terence leads with Kevin going too: Kevin's My jobs, and Overview
  // with Kevin chosen, and that filter's sheet.
  'schedule-day-going-along': { before: async (p) => p.waitForTimeout(500) },
  'schedule-day-chosen': { before: async (p) => p.waitForTimeout(500) },
  'schedule-day-chosen-open': {
    spec: 'schedule-day-chosen',
    before: async (p) => {
      await p.waitForTimeout(500)
      await p.getByRole('button', { name: /^Filter/ }).click()
      await p.waitForTimeout(700)
    },
  },
  // Kevin's week, and its filter.
  'schedule-week-filters': { before: async (p) => p.waitForTimeout(800) },
  'schedule-week-filters-open': {
    spec: 'schedule-week-filters',
    before: async (p) => {
      await p.waitForTimeout(800)
      await p.getByRole('button', { name: /^Filter/ }).click()
      await p.waitForTimeout(700)
    },
  },
  // The Schedule's Recurring view, by service and by date, and its sort.
  'schedule-recurring': { before: async (p) => p.waitForTimeout(800) },
  'schedule-recurring-filters-open': {
    spec: 'schedule-recurring',
    before: async (p) => {
      await p.waitForTimeout(800)
      await p.getByRole('button', { name: /^Filter/ }).click()
      await p.waitForTimeout(700)
    },
  },
  'schedule-recurring-date': { before: async (p) => p.waitForTimeout(1200) },
  // The busy client: a summary under the name, then Jobs, Notes, Details.
  clientbusy: { before: async (p) => p.waitForTimeout(1200) },
  'clientbusy-jobs': {
    spec: 'clientbusy',
    before: async (p) => {
      await p.waitForTimeout(1200)
      await p.getByRole('button', { name: /^General Pest Control/ }).click()
      await p.waitForTimeout(300)
      await p
        .getByRole('heading', { name: /^Recurring services/ })
        .scrollIntoViewIfNeeded()
      await p.waitForTimeout(300)
    },
  },
  'clientbusy-notes': {
    spec: 'clientbusy',
    before: async (p) => {
      await p.waitForTimeout(1200)
      await p.getByRole('tab', { name: 'Notes' }).click()
      await p.waitForTimeout(400)
      await p
        .getByRole('heading', { name: 'Before you arrive' })
        .scrollIntoViewIfNeeded()
      await p.waitForTimeout(300)
    },
  },
  'clientbusy-details': {
    spec: 'clientbusy',
    before: async (p) => {
      await p.waitForTimeout(1200)
      await p.getByRole('tab', { name: 'Details' }).click()
      await p.waitForTimeout(400)
      await p
        .getByRole('heading', { name: 'Details', exact: true })
        .scrollIntoViewIfNeeded()
      await p.waitForTimeout(300)
    },
  },
  'client-property-edit': {
    spec: 'client',
    before: async (p) => {
      await p.waitForTimeout(900)
      await p.getByRole('tab', { name: 'Details' }).click()
      await p.getByRole('button', { name: 'Edit 9 Rokeby Rd' }).click()
      await p.waitForTimeout(400)
      await p
        .getByRole('button', { name: 'Delete this property' })
        .scrollIntoViewIfNeeded()
      await p.waitForTimeout(300)
    },
  },
  'client-contact-remove': {
    spec: 'client',
    before: async (p) => {
      await p.waitForTimeout(900)
      await p.getByRole('tab', { name: 'Details' }).click()
      await p.getByRole('button', { name: 'Remove Tom Hale' }).click()
      await p.waitForTimeout(500)
    },
  },
  'client-delete-confirm': {
    spec: 'client',
    before: async (p) => {
      await p.waitForTimeout(900)
      await p.getByRole('tab', { name: 'Details' }).click()
      await p.getByRole('button', { name: 'Delete client' }).click()
      await p.waitForTimeout(500)
    },
  },
  bin: { full: true, before: async (p) => p.waitForTimeout(600) },
  'bin-delete-confirm': {
    spec: 'bin',
    before: async (p) => {
      await p.waitForTimeout(600)
      await p.getByRole('button', { name: 'Delete now' }).first().click()
      await p.waitForTimeout(500)
    },
  },
  'bin-empty-confirm': {
    spec: 'bin',
    before: async (p) => {
      await p.waitForTimeout(600)
      await p.getByRole('button', { name: 'Empty Recycle bin' }).click()
      await p.waitForTimeout(500)
    },
  },
  schedule: { full: false },
  'jobdetail-scrolled': {
    spec: 'jobdetail',
    before: async (p) => {
      await p.waitForTimeout(900)
      await p.evaluate(() => {
        const el = [
          ...document.querySelectorAll('[data-vaul-drawer] div'),
        ].find(
          (d) =>
            d.scrollHeight > d.clientHeight + 20 &&
            getComputedStyle(d).overflowY === 'auto',
        )
        if (el) el.scrollTop = el.scrollHeight
      })
      await p.waitForTimeout(300)
    },
  },
  sign: { before: async (p) => signAcross(p) },
  // The photo annotator: a photo marked up, and a photo that did not load
  // on either try.
  annotate: { before: async (p) => signAcross(p) },
  'annotate-load-failed': { before: async (p) => p.waitForTimeout(800) },
  // A client's pad: upright, asking their name.
  'sign-client': { before: async (p) => signAcross(p) },
  // The form's own slot with a saved signature, and a drawing kept on the
  // phone because it could not be saved.
  'sign-row-saved': { before: async (p) => p.waitForTimeout(500) },
  'sign-row-waiting': { before: async (p) => p.waitForTimeout(800) },
  'my-signature': { before: async (p) => p.waitForTimeout(500) },
  // A phone already on its side: laid out as it is, not turned.
  'sign-landscape': {
    spec: 'sign',
    viewport: { width: 844, height: 390 },
    before: async (p) => signAcross(p),
  },

  sheet: { before: async (p) => p.waitForTimeout(600) },
  warnings: {},
  filters: {},
  'filters-focus': {
    spec: 'filters',
    before: async (p) => {
      await p.keyboard.press('Tab')
      await p.keyboard.press('Tab')
    },
  },
  settings: { full: true },
  licenceadd: { full: true },
  error: {},
  reach: {},
  'reach-reload': {},
  'reach-offline': {},
  'reach-confirm': {},
  'reach-sheet': {},
  'connection-notice-updated': {},
  // With a booking on the phone: its own line, and Reload's one tap.
  'connection-notice-outbox': {},
  'connection-notice-outbox-offline': {},
  // The copy kept on the phone (lib/offline): the note under the strip, a
  // day and a week drawn from it, a day it doesn't keep, and none at all.
  'schedule-kept-day': { full: true },
  'schedule-kept-week': {
    full: true,
    before: async (p) => p.waitForTimeout(500),
  },
  'schedule-not-kept-day': {},
  // A day's bookings on the phone, not sent yet: one waiting and one
  // sending under the cards; one sent and drawn as its job in its slot; a
  // day with nothing but them; and a desktop's agenda, drawn from the
  // outbox itself. Check the chips and the heading don't wrap.
  'schedule-outbox-day': { full: true },
  'schedule-outbox-latched': { full: true },
  'schedule-outbox-only': { full: true },
  // Today's group with another day's booking needing a look (its date on
  // the card) and one saved by a newer PestM8: its own one-line card.
  'schedule-outbox-today-foreign': { full: true },
  'agenda-outbox': {
    full: true,
    viewport: { width: 760, height: 900 },
    before: async (p) => p.waitForTimeout(900),
  },
  // A booking on the phone opened from its card (plan part 2c §9.5), in
  // each state its sheet words: check the inset and the footer's fix and
  // Discard fit one line at 390, and the dialog over the sheet.
  'outbox-sheet-waiting': {},
  'outbox-sheet-sending': {},
  'outbox-sheet-sending-dead-line': {},
  'outbox-sheet-locked': {},
  'outbox-sheet-other-tab': {},
  'outbox-sheet-storage': {},
  'outbox-sheet-needs-look-assignee': {},
  'outbox-sheet-site-gone': {},
  'outbox-sheet-first-visit-past': {},
  'outbox-sheet-server': {},
  'outbox-sheet-stale': {},
  'outbox-sheet-foreign': {},
  // Part 2c-J. Refused by its checks: the server's words for work at the
  // site (one job, several, a Recurring Job) over Send and Edit, and for a
  // client the caller may be over Book on her and Book as a new client.
  // Check the words wrap clean at 390 and the choices sit above the footer.
  'outbox-sheet-double-booked': {},
  'outbox-sheet-double-booked-several': {},
  'outbox-sheet-repeats': {},
  'outbox-sheet-matched-needs-look': {},
  // Refused again after a Send ("More at"), refused for three clients and
  // more, and a new site its client has already. Check the tallest footer
  // (three Book on, one of them a long agency name, above Book as a new
  // client, Discard and Edit) fits at 375, and that the agency's Book on
  // grows to its two lines inside the button, never spilling over the one
  // under it (also by hand at 320). Then on an iPhone SE, with the words
  // brought into view as the sheet brings them once it has slid up
  // (`OutboxItemBody`, which the specimen doesn't run): check the words
  // sit whole above the choices.
  'outbox-sheet-double-booked-more-at': {},
  'outbox-sheet-matched-several': { viewport: PHONE_375 },
  'outbox-sheet-matched-several-se': {
    spec: 'outbox-sheet-matched-several',
    viewport: { width: 375, height: 667 },
    before: async (p) => {
      await p
        .getByRole('alert')
        .first()
        .evaluate((alert) =>
          alert.parentElement?.scrollIntoView({ block: 'nearest' }),
        )
      await p.waitForTimeout(300)
    },
  },
  'outbox-sheet-matched-new-site': {},
  'outbox-discard-confirm': {},
  // Part 2c-I. A second job held behind the first, which needs a look: its
  // inset says whose; and the first's Discard asking once for both. Check
  // the dialog's title wraps to two lines at most at 390.
  'outbox-sheet-held-parent': {},
  // Part 2c-J. Held beside another booked on that client, sent and never
  // answered: check its longer line wraps under who to call at 375.
  'outbox-sheet-held-sibling': {},
  'outbox-discard-cascade': {},
  // Part 2c-J J3. A second job held behind a first the server's rule moved
  // onto a client the business had, its card hers now; and that first
  // one's own sheet, held for work at her site.
  'outbox-sheet-held-parent-moved': {},
  'outbox-sheet-moved-parent-held': {},
  // "Booked on {client}": today's cards drawn afresh, the line under the
  // suburb (check the Map stays level with the name and the line doesn't
  // wrap), and the same under a Week View block; then the job's sheet, its
  // panel under the Property card brought into view: at her own site, at a
  // new site of his, on a booking that was moved (the longest Open
  // {client}: check it wraps inside its button), and a Recurring Job's.
  'outbox-flag-booked-on': { full: true },
  'outbox-flag-week': { full: true },
  'outbox-flag-booked-on-sheet': { before: flagPanelInView },
  'outbox-flag-new-site': { before: flagPanelInView },
  'outbox-flag-dependant': { before: flagPanelInView },
  'outbox-flag-series': { before: flagPanelInView },
  // Part 2c-J J4, Book as a new client instead, at 375: the button in its
  // own row under Got it and Open Daniel Price, full width and grey; its
  // question for both jobs (check the title and Keep it on Daniel Price fit
  // their two lines); confirmed and put back (both buttons greyed, the ✓
  // words in focus, nothing under the panel moved); with no answer, the
  // reason in the question, then under the panel with the button kept;
  // the lines in the button's place (a second job not sent yet, refused
  // before, and the copy kept on the phone with no signal): check each is
  // no shorter than the button and wraps inside the panel; and a Recurring
  // Job booked on it: no row at all.
  'outbox-flag-book-as-new': { viewport: PHONE_375, before: flagPanelInView },
  'outbox-flag-book-as-new-confirm': {
    spec: 'outbox-flag-book-as-new',
    viewport: PHONE_375,
    before: askBookAsNew,
  },
  'outbox-flag-book-as-new-done': {
    viewport: PHONE_375,
    before: async (p) => {
      await bookAsNewConfirmed(p)
      await flagPanelInView(p)
    },
  },
  'outbox-flag-book-as-new-failed': {
    viewport: PHONE_375,
    before: bookAsNewConfirmed,
  },
  'outbox-flag-book-as-new-failed-line': {
    spec: 'outbox-flag-book-as-new-failed',
    viewport: PHONE_375,
    before: async (p) => {
      await bookAsNewConfirmed(p)
      await p
        .getByRole('alertdialog')
        .getByRole('button', { name: 'Keep it on Harriet Cole' })
        .click()
      await p.waitForTimeout(500)
      await flagPanelInView(p)
    },
  },
  'outbox-flag-chain-waiting': { viewport: PHONE_375, before: flagPanelInView },
  'outbox-flag-refused': { viewport: PHONE_375, before: flagPanelInView },
  'outbox-flag-series-chain': { viewport: PHONE_375, before: flagPanelInView },
  'outbox-flag-kept-no-signal': {
    viewport: PHONE_375,
    before: flagPanelInView,
  },
  // New Job's Property picker with no signal and a new client's booking on
  // the phone: that client at the top of "Added recently", "Not sent yet"
  // under them. Check the row's two lines and the group heading.
  'newjob-picker-unsent-client': {
    before: async (p) => {
      await p.waitForTimeout(900)
      await p.getByRole('button', { name: 'Property' }).click()
      await p.waitForTimeout(700)
    },
  },
  // Part 2c-F. The Week View with bookings on the phone: today's under its
  // jobs, and a clear day with one and no "No jobs" (drawn from the
  // outbox); then today after a send, its slot the real job. Check the
  // chip fits the pill's place and the group's heading doesn't wrap.
  'week-outbox': { full: true, before: async (p) => p.waitForTimeout(900) },
  'week-outbox-latched': { full: true },
  // Part 2c-H. The Job tab with no signal: the bookings on the phone in a
  // group above the list's placeholder, each dated, and the chip in the
  // pill's place. Check the heading doesn't wrap.
  'jobtab-outbox': { full: true },
  // A client's Jobs tab with two of their bookings on the phone, at the end
  // of "Coming up" in "Nothing booked."'s place, with their sites: drawn
  // from the outbox itself. Check the chip fits the pill's place at 390.
  'clientjobs-outbox': {
    before: async (p) => {
      await p.waitForTimeout(900)
      await p
        .getByRole('heading', { name: 'Coming up' })
        .first()
        .scrollIntoViewIfNeeded()
      await p.waitForTimeout(300)
    },
  },
  // What leaving asks: a sign-out with one maybe gone, one of another
  // business's, a switch of business, and the phone not read in time.
  'leave-confirm-signout': {},
  'leave-confirm-signout-other-business': {},
  'leave-confirm-switch': {},
  // A long business name: its way out two lines inside its 44px, "…".
  'leave-confirm-switch-long-name': {},
  'leave-confirm-unreadable': {},
  // A sign-out with no signal (it says so and does nothing else), and one
  // whose request failed after its confirm discarded two.
  'signout-offline-nobusiness': {
    before: async (p) => {
      await p.waitForTimeout(400)
      await p.getByRole('button', { name: 'Sign out' }).click()
      await p.waitForTimeout(300)
    },
  },
  'signout-failed-discarded': {},
  // The sign-in screen's line under the title, whose they are; Kevin's
  // banner with Terence's own held; the switcher's row for the other
  // business with one waiting.
  'login-outbox-line': { before: async (p) => p.waitForTimeout(900) },
  'switch-banner-outbox': { before: async (p) => p.waitForTimeout(900) },
  'switcher-outbox-row': {
    before: async (p) => {
      await p.waitForTimeout(900)
      await p.getByRole('button', { name: /Swan River Pest Co/ }).click()
      await p.waitForTimeout(300)
    },
  },
  // Edit of one: New Job opened on it, its date a field.
  'newjob-edit-item': { before: async (p) => p.waitForTimeout(500) },
  'schedule-not-kept-page': { before: async (p) => p.waitForTimeout(300) },
  // A job opened with no signal, from its day, and one no day lists; the
  // Clients page from the copy, with the note under the search box; and a
  // client opened from it, and one the phone's client list doesn't have.
  // Each `-notice` adds the no-signal notice as a phone shows it once the
  // line has been down a while with a change waiting to save: the band over
  // the Clients page's note, and the copy at the top of each sheet. Each
  // `-notice-held` has only reads waiting, so the notice gives way to the
  // kept line and the shot matches the one without it; scrolled until the
  // note is out of sight (`-scrolled`), the band is back a moment later.
  'jobsheet-kept': { before: async (p) => p.waitForTimeout(900) },
  'jobsheet-kept-notice': { before: async (p) => p.waitForTimeout(900) },
  'jobsheet-kept-notice-held': { before: async (p) => p.waitForTimeout(900) },
  'jobsheet-not-kept': { before: async (p) => p.waitForTimeout(900) },
  'clients-kept': { full: true, before: async (p) => p.waitForTimeout(600) },
  'clients-kept-notice': { before: async (p) => p.waitForTimeout(600) },
  'clients-kept-notice-held': { before: async (p) => p.waitForTimeout(600) },
  'clients-kept-notice-held-scrolled': {
    spec: 'clients-kept-notice-held',
    before: async (p) => {
      await p.waitForTimeout(600)
      await p.evaluate(() => window.scrollTo(0, 600))
      // Past the 1.5 s a note that has gone still counts for.
      await p.waitForTimeout(2_000)
    },
  },
  'clientsheet-kept': { before: async (p) => p.waitForTimeout(900) },
  'clientsheet-kept-notice': { before: async (p) => p.waitForTimeout(900) },
  'clientsheet-kept-scrolled': {
    spec: 'clientsheet-kept',
    before: async (p) => {
      await p.waitForTimeout(900)
      await p.evaluate(() => {
        const el = [
          ...document.querySelectorAll('[data-vaul-drawer] div'),
        ].find(
          (d) =>
            d.scrollHeight > d.clientHeight + 20 &&
            getComputedStyle(d).overflowY === 'auto',
        )
        if (el) el.scrollTop = el.scrollHeight
      })
      await p.waitForTimeout(300)
    },
  },
  'clientsheet-not-kept': { before: async (p) => p.waitForTimeout(900) },
  // The sheet kept on the phone with two of the client's bookings on it:
  // Book a job under the line saying why, and the bookings under the
  // Details card's Jobs row (part 2c-H).
  'clientsheet-kept-outbox': { before: async (p) => p.waitForTimeout(900) },
  'clientsheet-kept-outbox-scrolled': {
    spec: 'clientsheet-kept-outbox',
    before: async (p) => {
      await p.waitForTimeout(900)
      await p.evaluate(() => {
        const el = [
          ...document.querySelectorAll('[data-vaul-drawer] div'),
        ].find(
          (d) =>
            d.scrollHeight > d.clientHeight + 20 &&
            getComputedStyle(d).overflowY === 'auto',
        )
        if (el) el.scrollTop = el.scrollHeight
      })
      await p.waitForTimeout(300)
    },
  },
  guide: { before: async (p) => p.waitForTimeout(500) },
  confirm: { before: async (p) => p.waitForTimeout(500) },
  inputs: { before: async (p) => p.waitForTimeout(600) },
  empty: {},
  nomatch: {},
  lock: { before: async (p) => p.waitForTimeout(700) },
  'lock-off': {
    spec: 'lock',
    before: async (p) => {
      await p.waitForTimeout(700)
      await p.getByRole('button', { name: /Email the client/ }).click()
      await p.waitForTimeout(300)
    },
  },
  'lock-new': { before: async (p) => p.waitForTimeout(700) },
  'lock-noemail': { before: async (p) => p.waitForTimeout(700) },
  // More photos than an email carries: said before the lock sends it.
  'lock-big': { before: async (p) => p.waitForTimeout(700) },
  'send-big': { before: async (p) => p.waitForTimeout(700) },
  // A finished report: the page, and each state of its Email list.
  finished: { full: true, before: async (p) => p.waitForTimeout(600) },
  'finished-menu': {
    spec: 'finished',
    before: async (p) => {
      await p.waitForTimeout(600)
      await p
        .getByRole('button', { name: 'More actions for this report' })
        .click()
      await p.waitForTimeout(400)
    },
  },
  'finished-sending': {
    full: true,
    before: async (p) => p.waitForTimeout(600),
  },
  'finished-noemail': {
    full: true,
    before: async (p) => p.waitForTimeout(900),
  },
  'finished-legacy': { full: true, before: async (p) => p.waitForTimeout(600) },
  'finished-big': { full: true, before: async (p) => p.waitForTimeout(600) },
  'finished-replaced': {
    full: true,
    before: async (p) => p.waitForTimeout(600),
  },
  'finished-answers': {
    full: true,
    before: async (p) => p.waitForTimeout(600),
  },
  // A replaced version's answers still say it was replaced.
  'finished-answers-replaced': {
    before: async (p) => p.waitForTimeout(600),
  },
  emails: { full: true, before: async (p) => p.waitForTimeout(600) },
  // Nobody on file: the field is there, and an address typed into it can be
  // kept on the client's record.
  'finished-notsent': { before: async (p) => p.waitForTimeout(600) },
  'send-noclientmail': {
    before: async (p) => {
      await p.waitForTimeout(700)
      await p.getByLabel('Email address').fill('jane.nguyen@outlook.com')
      await p.getByRole('button', { name: 'Add', exact: true }).click()
      await p.waitForTimeout(300)
    },
  },
  // A send's whole story, from its row.
  'finished-email-detail': {
    spec: 'finished',
    before: async (p) => {
      await p.waitForTimeout(600)
      await p.getByRole('button', { name: /^acounts@ridgeline/ }).click()
      await p.waitForTimeout(700)
    },
  },
  // "Send again" on the failed send: the sheet opens with it ticked.
  'finished-again': {
    spec: 'finished',
    before: async (p) => {
      await p.waitForTimeout(600)
      await p.getByRole('button', { name: 'Send again' }).click()
      await p.waitForTimeout(700)
    },
  },
  'report-settings': { full: true },
  // Whole page: the Letterhead card sits below the Business one.
  letterhead: { full: true },
  'letterhead-nodark': { full: true },
  'letterhead-nologo': { full: true },
  'report-preview': {},
  // Yes/No by meaning: green, red whichever word, ink with no problem answer.
  'yes-no': {},
  'usual-suggested': { full: true },
  'leave-board': { full: true, before: async (p) => p.waitForTimeout(500) },
  'job-card-on-leave': { before: async (p) => p.waitForTimeout(600) },
  // Kevin chosen as the lead, on a day of his leave.
  'newjob-on-leave': {
    before: async (p) => {
      await p.waitForTimeout(800)
      const select = p.locator('select:has(option:has-text("Kevin"))').first()
      const option = await select
        .locator('option', { hasText: 'Kevin' })
        .first()
        .getAttribute('value')
      await select.selectOption(option ?? '')
      await select.scrollIntoViewIfNeeded()
      await p.waitForTimeout(400)
    },
  },
  'settings-leave': { before: async (p) => p.waitForTimeout(500) },
  'settings-leave-add': {
    spec: 'settings-leave',
    before: async (p) => {
      await p.waitForTimeout(500)
      await p.getByRole('button', { name: 'Add leave' }).click()
      await p.waitForTimeout(800)
    },
  },
  'report-technicians': { full: true },
  'report-technicians-inspector': { full: true },
  send: { before: async (p) => p.waitForTimeout(700) },
  // Someone the client's record does not have: marked new, and sent like
  // anyone else.
  'send-new': {
    spec: 'send',
    before: async (p) => {
      await p.waitForTimeout(700)
      await p.getByRole('button', { name: 'Send to someone else' }).click()
      await p.getByLabel('Email address').fill('strata@harbourside.com.au')
      await p.getByRole('button', { name: 'Add', exact: true }).click()
      await p.waitForTimeout(300)
    },
  },
  // Typed and not added: Send counts it, and the box says what its chip
  // would.
  'send-typed': {
    spec: 'send',
    before: async (p) => {
      await p.waitForTimeout(700)
      await p.getByRole('button', { name: 'Send to someone else' }).click()
      await p.getByLabel('Email address').fill('strata@harbourside.com.au')
      await p.waitForTimeout(300)
    },
  },
  // A near miss, held by Send: the box says why, and Send now says "anyway".
  'send-held': {
    spec: 'send',
    before: async (p) => {
      await p.waitForTimeout(700)
      await p.getByRole('button', { name: 'Send to someone else' }).click()
      await p.getByLabel('Email address').fill('bob@gmial.com')
      await p.getByRole('button', { name: /^Send to/ }).click()
      await p.waitForTimeout(300)
    },
  },
  // Nobody on file: what is typed is offered for the record before Send.
  'send-save-offer': {
    spec: 'send-noclientmail',
    before: async (p) => {
      await p.waitForTimeout(700)
      await p.getByLabel('Email address').fill('jane@harbourside.com.au')
      await p.waitForTimeout(300)
    },
  },
  'form-settings': { before: async (p) => p.waitForTimeout(700) },
  install: { full: true },
  'install-settings': { full: true },
  'install-card': {},
  'install-sheet': { before: async (p) => p.waitForTimeout(600) },
  'install-link': {},
  // The Clients page's first page: "50+ properties", no site yet, Show more.
  clients: { full: true, before: async (p) => p.waitForTimeout(600) },
  loadmore: { full: true, before: async (p) => p.waitForTimeout(600) },
  reports: { before: async (p) => p.waitForTimeout(600) },
  'reports-deleted': { before: async (p) => p.waitForTimeout(600) },
  'reports-deleted-purge': {
    spec: 'reports-deleted',
    before: async (p) => {
      await p.waitForTimeout(600)
      await p.getByRole('button', { name: 'Delete now' }).first().click()
      await p.waitForTimeout(500)
    },
  },
  // A technician: their deleted draft is theirs, a signed report the owner's.
  'reports-deleted-tech': { before: async (p) => p.waitForTimeout(600) },
  // The owner's Delete report, from the header's "⋯".
  'finished-delete': {
    spec: 'finished',
    before: async (p) => {
      await p.waitForTimeout(600)
      await p
        .getByRole('button', { name: 'More actions for this report' })
        .click()
      await p.waitForTimeout(300)
      await p.getByRole('menuitem', { name: 'Delete report' }).click()
      await p.waitForTimeout(500)
    },
  },
  'send-off': {
    spec: 'send',
    before: async (p) => {
      await p.waitForTimeout(700)
      await p.getByRole('button', { name: /jane@gmail\.com/ }).click()
      await p.waitForTimeout(300)
    },
  },
}

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || undefined,
})
const names = only.length ? only : Object.keys(PLAN)
for (const theme of ['light', 'dark']) {
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    colorScheme: theme,
    hasTouch: false,
  })
  const page = await ctx.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  for (const name of names) {
    const plan = PLAN[name]
    if (!plan) continue
    errors.length = 0
    const spec = plan.spec ?? name
    const url = `http://localhost:${process.env.PORT || 5200}/?s=${spec}&theme=${theme}${process.env.DEBUG ? '&debug=1' : ''}${plan.path ? `&path=${encodeURIComponent(plan.path)}` : ''}`
    await page.setViewportSize(plan.viewport ?? { width: 390, height: 844 })
    await page.goto(url, { waitUntil: 'networkidle' })
    await page.waitForTimeout(400)
    if (plan.before) await plan.before(page)
    const file = path.join(outDir, `${name}-${theme}.png`)
    await page.screenshot({ path: file, fullPage: !!plan.full })
    const errs = errors.filter(
      (e) =>
        !/harness\.invalid|Failed to load resource|get-session|ERR_/.test(e),
    )
    console.log(
      file,
      errs.length ? `ERRORS: ${errs.slice(0, 3).join(' | ')}` : '',
    )
  }
  await ctx.close()
}
await browser.close()
