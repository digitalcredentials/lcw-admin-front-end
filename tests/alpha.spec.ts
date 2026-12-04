import { test, expect, type Browser, type Page } from '@playwright/test'
import {
  COUNTERS,
  FAILED_N,
  SIGNUPS,
  createTables,
  deleteRunRow,
  dynamoClient,
  putRefusedRecord,
  putRunRecord,
  putRunRow,
  removeSeeded,
  resetRuns,
  seedSignups,
  seedUndecided,
  seedDecidedJustNow,
  seededEmail,
  seededName,
  signupStatus,
  countStatus,
  seedInviting
} from './support/alphaTables.ts'
import { startStandIn, type StandIn } from './support/inviteStandIn.ts'

// The "Alpha sign-ups" tab, against the local stack: DynamoDB Local, and the
// admin API from lcw-admin-back-end (with the alpha routes) run by sam local
// with LambdaEndpointUrl pointed at this suite's stand-in for Lambda. The
// tests marked below also need lcw-welcome's real invite code behind it
// (WELCOME_SIGNUP_DIR); without it, they're skipped and the rest run. See
// AGENTS.md, "The Alpha sign-ups tests".
//
// These tests share one invite-run row and one stand-in, so they run one at
// a time (`npm run test:e2e:alpha` runs this file alone, in one worker). Each
// starts from no last run and its own seeded sign-ups, first in line.
const ADMIN_EMAIL = process.env.ADMIN_EMAIL ?? 'admin@example.org'
const ADMIN_PASSPHRASE = process.env.ADMIN_PASSPHRASE ?? 'admin-secret-seed-that-is-long-e'
const ENDPOINT = process.env.DYNAMO_ENDPOINT_URL ?? 'http://localhost:8000'
const WELCOME_SIGNUP_DIR = process.env.WELCOME_SIGNUP_DIR
const STAND_IN_PORT = Number(process.env.STAND_IN_PORT ?? '4620')

const dynamo = dynamoClient(ENDPOINT)
// A lock the tests write as held: long enough to outlast a slow browser's test
const HELD_MS = 10 * 60_000
let standIn: StandIn

const NO_INVITE_CODE = "Runs lcw-welcome's invite code: set WELCOME_SIGNUP_DIR to its signup/src (see AGENTS.md)"

// For a test whose start lcw-welcome's invite code must actually run.
function needsInviteCode() {
  test.skip(!WELCOME_SIGNUP_DIR, NO_INVITE_CODE)
}

test.beforeAll(async () => {
  // Said once in the terminal, as the reporters don't print skip reasons
  if (!WELCOME_SIGNUP_DIR) console.log(`Skipping the tests that need it. ${NO_INVITE_CODE}.`)
  await createTables(dynamo)
  standIn = await startStandIn({
    port: STAND_IN_PORT,
    welcomeDir: WELCOME_SIGNUP_DIR,
    dynamoEndpoint: ENDPOINT,
    signupsTable: SIGNUPS,
    countersTable: COUNTERS
  })
})

test.afterAll(async () => {
  await standIn?.idle()
  await standIn?.close()
  await removeSeeded(dynamo)
  await resetRuns(dynamo)
})

test.beforeEach(async () => {
  await standIn.idle()
  standIn.mode = 'run'
  standIn.holdMs = 0
  standIn.mintDelayMs = 0
  standIn.invokes.length = 0
  await resetRuns(dynamo)
  await seedSignups(dynamo)
})

async function signIn(page: Page) {
  await page.goto('/')
  await page.getByLabel('Email').fill(ADMIN_EMAIL)
  await page.getByLabel('Passphrase').fill(ADMIN_PASSPHRASE)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('heading', { name: 'Accounts' })).toBeVisible()
}

async function openTab(page: Page) {
  await page.getByRole('link', { name: 'Alpha sign-ups' }).click()
  await expect(page.getByRole('heading', { name: 'Alpha sign-ups' })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Last run' })).toBeVisible()
}

async function signedInTab(browser: Browser) {
  const page = await (await browser.newContext()).newPage()
  await signIn(page)
  await openTab(page)
  return page
}

// Opens the confirm screen for the next `count`.
async function review(page: Page, count: number) {
  await page.getByLabel('How many').fill(String(count))
  await page.getByRole('button', { name: `Invite the next ${count}…` }).click()
  await expect(page.getByRole('heading', { name: /^Invite these \d+\?$/ })).toBeVisible()
}

const sendButton = (page: Page) => page.getByRole('button', { name: /^Send (up to )?\d+ invites?$/ })
const runPanel = (page: Page) => page.getByRole('region', { name: 'This run' })
const lastRun = (page: Page) => page.getByRole('region', { name: 'Last run' })

// Answers one route from the page, as the deployed API would (with CORS
// headers, so the page can read it), preflight included.
async function answerWith(page: Page, url: string, status: number, body: string) {
  await page.route(url, (route) =>
    route.request().method() === 'OPTIONS'
      ? route.fulfill({
          status: 204,
          headers: {
            'access-control-allow-origin': '*',
            'access-control-allow-methods': 'GET, POST, OPTIONS',
            'access-control-allow-headers': 'authorization, capability-invocation, content-type, digest'
          }
        })
      : route.fulfill({ status, headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' }, body })
  )
}

// The runId of the start the stand-in was handed, once it has been.
async function handedOver(n = 0): Promise<string> {
  await expect.poll(() => standIn.invokes.length).toBeGreaterThan(n)
  return standIn.invokes[n].event.runId as string
}

test('shows the counts, who is next, and the failed sign-ups, without codes', async ({ page }) => {
  await signIn(page)
  await openTab(page)

  const next = page.getByRole('table', { name: 'Next in line' })
  const rows = next.getByRole('row')
  await expect(rows.nth(1)).toContainText(seededName(1))
  await expect(rows.nth(1)).toContainText('Playwright University')
  await expect(rows.nth(1)).toContainText(seededEmail(1))
  await expect(rows.nth(2)).toContainText(seededName(2))
  await expect(rows.nth(2)).toContainText('—')

  const failed = page.getByRole('table', { name: 'Failed sign-ups' })
  await expect(failed.getByRole('row', { name: new RegExp(seededEmail(FAILED_N)) })).toContainText('3 times')

  await expect(lastRun(page)).toContainText('No run yet.')
  // Each tile shows its own count, as the table holds it
  const counts = page.getByLabel('Sign-up counts')
  for (const status of ['queued', 'inviting', 'invited', 'failed']) {
    const label = status[0].toUpperCase() + status.slice(1)
    const tile = counts.locator('div').filter({ has: page.getByText(label, { exact: true }) })
    await expect(tile.locator('dd').first()).toHaveText(
      String(await countStatus(dynamo, status))
    )
  }
  await expect(page.locator('body')).not.toContainText('playwright-secret-code')
})

test('invites the next 2, following the run to the end, and sends the run it showed next time', async ({ page }) => {
  needsInviteCode()
  await signIn(page)
  await openTab(page)
  await review(page, 2)

  // The confirm screen lists exactly who the run would invite
  const who = page.getByRole('table', { name: 'Who this run would invite' })
  await expect(who.getByRole('row')).toHaveCount(3)
  await expect(who).toContainText(seededEmail(1))
  await expect(who).toContainText(seededEmail(2))

  // Used once: two clicks in the same moment, before the screen can
  // re-render, send one start
  await sendButton(page).evaluate((button: HTMLButtonElement) => {
    button.click()
    button.click()
  })
  await expect(runPanel(page)).toContainText('Invited 2 people of the 2 asked for.')
  await standIn.idle()
  expect(standIn.invokes).toHaveLength(1)
  expect(standIn.invokes[0]).toMatchObject({
    name: 'lcw-welcome-invite',
    type: 'Event',
    event: { count: 2, ifLastRun: null, startedBy: ADMIN_EMAIL }
  })
  const firstRun = standIn.invokes[0].event.runId

  // The table changed, and the page shows it once the admin looks again
  expect((await signupStatus(dynamo, seededEmail(1)))?.status?.S).toBe('invited')
  expect((await signupStatus(dynamo, seededEmail(2)))?.status?.S).toBe('invited')
  expect((await signupStatus(dynamo, seededEmail(3)))?.status?.S).toBe('queued')
  await page.getByRole('button', { name: 'Look again' }).click()
  await expect(page.getByRole('table', { name: 'Next in line' }).getByRole('row').nth(1)).toContainText(seededEmail(3))
  await expect(lastRun(page)).toContainText('Invited 2 people of the 2 asked for.')
  await expect(lastRun(page)).toContainText(ADMIN_EMAIL)

  // The next start sends the run that confirm screen showed
  await review(page, 1)
  await sendButton(page).click()
  await expect(runPanel(page)).toContainText('Invited 1 person of the 1 asked for.')
  expect(standIn.invokes[1].event).toMatchObject({ count: 1, ifLastRun: firstRun })

  // The Activity tab labels the start, and gives it no account link
  await page.getByRole('link', { name: 'Activity' }).click()
  const started = page.getByRole('row', { name: /Invite run requested/ }).first()
  await expect(started).toContainText('The next 1')
  await expect(started).toContainText('Alpha invites')
  await expect(started.getByRole('link')).toHaveCount(0)
})

test('a second admin is refused while a run is going', async ({ browser }) => {
  needsInviteCode()
  const first = await signedInTab(browser)
  const second = await signedInTab(browser)
  // The second admin looks before the first starts a run
  await review(second, 1)

  standIn.mintDelayMs = 3_000
  await review(first, 3)
  await sendButton(first).click()
  await expect(runPanel(first)).toContainText('Going: started')

  await sendButton(second).click()
  await expect(runPanel(second)).toContainText("This run didn't start")
  await expect(runPanel(second)).toContainText('A run is already going.')
  await expect(runPanel(second)).toContainText('Going.')
  expect(standIn.invokes).toHaveLength(1)

  // Looking again while it's going: the button is off, and says why
  await second.getByRole('button', { name: 'Look again' }).click()
  await expect(second.getByText('A run is going. No other run can start until it ends.')).toBeVisible()
  await expect(second.getByRole('button', { name: /^Invite the next/ })).toBeDisabled()

  await expect(runPanel(first)).toContainText('Invited 3 people of the 3 asked for.', { timeout: 30_000 })
})

test('a start is refused when another run has started since the admin looked', async ({ browser }) => {
  needsInviteCode()
  const first = await signedInTab(browser)
  const second = await signedInTab(browser)
  await review(first, 2)

  await review(second, 1)
  await sendButton(second).click()
  await expect(runPanel(second)).toContainText('Invited 1 person of the 1 asked for.')

  // Looking again, the confirm screen shows that run's result before anything is sent
  await second.getByRole('button', { name: 'Look again' }).click()
  await review(second, 1)
  const confirm = second.getByRole('region', { name: /^Invite these/ })
  await expect(confirm).toContainText('The last run')
  await expect(confirm).toContainText('Invited 1 person of the 1 asked for.')

  await sendButton(first).click()
  await expect(runPanel(first)).toContainText('Another run has started since you last looked')
  // That run's result, so the admin can decide
  await expect(runPanel(first)).toContainText('Invited 1 person of the 1 asked for.')
  await standIn.idle()
  expect(standIn.invokes).toHaveLength(1)
  expect((await signupStatus(dynamo, seededEmail(2)))?.status?.S).toBe('queued')
})

test('two starts at once: the one held back is refused by the function, and shown as not started', async ({ browser }) => {
  needsInviteCode()
  const first = await signedInTab(browser)
  const second = await signedInTab(browser)
  await review(first, 2)
  await review(second, 2)

  // Lambda holds each start back, so the admin API sees no run yet for either
  standIn.holdMs = 4_000
  await sendButton(first).click()
  await expect(runPanel(first)).toContainText('Following this run')
  await sendButton(second).click()
  await expect(runPanel(second)).toContainText('Following this run')

  await expect(runPanel(first)).toContainText('Invited 2 people of the 2 asked for.', { timeout: 30_000 })
  await expect(runPanel(second)).toContainText("Didn't start", { timeout: 30_000 })
  await expect(runPanel(second)).toContainText('The invite function refused it:')
  // And the run that went ahead in its place, read afresh
  await expect(runPanel(second)).toContainText('Invited 2 people of the 2 asked for.')
  // 2 people invited, not 4
  expect((await signupStatus(dynamo, seededEmail(2)))?.status?.S).toBe('invited')
  expect((await signupStatus(dynamo, seededEmail(3)))?.status?.S).toBe('queued')
})

test('a start Lambda refuses outright did not start, and the log says so', async ({ page }) => {
  standIn.mode = 'refuse'
  await signIn(page)
  await openTab(page)
  await review(page, 1)
  await sendButton(page).click()
  await expect(runPanel(page)).toContainText("Didn't start")
  await expect(runPanel(page)).toContainText("The run didn't start")
  await expect(runPanel(page)).toContainText('Nobody was invited by it.')
  expect((await signupStatus(dynamo, seededEmail(1)))?.status?.S).toBe('queued')

  await page.getByRole('link', { name: 'Activity' }).click()
  const aborted = page.getByRole('row', { name: /Invite run requested but not started/ }).first()
  await expect(aborted).toContainText('Alpha invites')
  await expect(aborted.getByRole('link')).toHaveCount(0)
})

test('a start that never runs shows "No sign it started" after 90 seconds', async ({ page }) => {
  await page.clock.install()
  standIn.mode = 'drop'
  await signIn(page)
  await openTab(page)
  await review(page, 1)
  await sendButton(page).click()
  await expect(runPanel(page)).toContainText('Waiting for the run to start…')
  // Not before about 90 seconds: the answer to the request sent at about 84
  // seconds still leaves it waiting. (The answer is awaited, then given a
  // moment to show, so this checks what that answer did.)
  await page.clock.fastForward('01:20')
  const answered = page.waitForResponse(
    (response) => response.url().includes('/alpha-invites/') && response.request().method() === 'GET'
  )
  await page.clock.runFor(4_000)
  await answered
  await page.waitForTimeout(500)
  await expect(runPanel(page)).toContainText('Waiting for the run to start…')
  await expect(runPanel(page)).not.toContainText('No sign it started')
  await page.clock.fastForward('00:11')
  await expect(runPanel(page)).toContainText('No sign it started')
  await expect(runPanel(page)).toContainText('Check the last run and the sign-ups before starting again.')
})

test('a start with no answer from Lambda is followed, not called "didn\'t start"', async ({ page }) => {
  needsInviteCode()
  standIn.mode = 'lose-answer'
  // Held back, so the note shows while it's followed
  standIn.holdMs = 5_000
  await signIn(page)
  await openTab(page)
  await review(page, 1)
  await sendButton(page).click()
  await expect(runPanel(page)).toContainText('may not have started. Following it will tell.')
  await expect(runPanel(page)).toContainText('Invited 1 person of the 1 asked for.')
  // Followed, never sent again
  expect(standIn.invokes).toHaveLength(1)
})

test('a run that is cut off shows as cut off', async ({ page }) => {
  standIn.mode = 'drop'
  await signIn(page)
  await openTab(page)
  await review(page, 1)
  await sendButton(page).click()
  const runId = await handedOver()
  // Its lock lapsed with no answer: a timeout or a crash
  await putRunRow(dynamo, { runId, count: 1, startedBy: ADMIN_EMAIL, lockedForMs: -10_000 })
  await expect(runPanel(page)).toContainText('Cut off')
  await expect(runPanel(page)).toContainText('Check the sign-ups before starting again.')
  await page.getByRole('button', { name: 'Look again' }).click()
  await expect(lastRun(page)).toContainText('Cut off.')
})

test('a run freed by hand stops following, with its result unknown', async ({ page }) => {
  standIn.mode = 'drop'
  await signIn(page)
  await openTab(page)
  await review(page, 1)
  await sendButton(page).click()
  const runId = await handedOver()
  await putRunRow(dynamo, { runId, count: 1, finished: { result: { error: 'freed by hand' } } })
  await expect(runPanel(page)).toContainText('Freed by hand.')
  await expect(runPanel(page)).toContainText("its result isn't known here")
})

test('a run whose record says it couldn\'t start shows as not started', async ({ page }) => {
  standIn.mode = 'drop'
  await signIn(page)
  await openTab(page)
  await review(page, 1)
  await sendButton(page).click()
  const runId = await handedOver()
  await putRunRecord(dynamo, runId, { count: 1, startedBy: ADMIN_EMAIL, result: { runId, error: "the run couldn't start" } })
  await expect(runPanel(page)).toContainText("Didn't start: the run couldn't start.")
})

test('a run seen going, then gone, is not called "didn\'t start"', async ({ page }) => {
  standIn.mode = 'drop'
  await signIn(page)
  await openTab(page)
  await review(page, 1)
  await sendButton(page).click()
  const runId = await handedOver()
  await putRunRow(dynamo, { runId, count: 1, startedBy: ADMIN_EMAIL, lockedForMs: HELD_MS })
  await expect(runPanel(page)).toContainText('Going: started')
  await deleteRunRow(dynamo)
  await expect(runPanel(page)).toContainText("Can't show this run's result")
  await expect(runPanel(page)).not.toContainText('No sign it started')
})

test('after about 2 minutes of nothing but errors, it stops: "Can\'t check the run"', async ({ page }) => {
  await page.clock.install()
  standIn.mode = 'drop'
  await signIn(page)
  await openTab(page)
  await review(page, 1)
  await sendButton(page).click()
  await handedOver()
  await page.route('**/alpha-invites/*', (route) => route.abort())
  await expect(runPanel(page)).toContainText("Can't get the run's status right now. Still trying.")
  // Not before about 2 minutes
  await page.clock.fastForward('01:45')
  await page.clock.runFor(4_000)
  await expect(runPanel(page)).toContainText('Still trying.')
  await page.clock.fastForward('00:16')
  await expect(runPanel(page)).toContainText("Can't check the run. It may have started.")
})

test('a 403 while following asks the admin to sign in again', async ({ page }) => {
  standIn.mode = 'drop'
  await signIn(page)
  await openTab(page)
  await review(page, 1)
  await sendButton(page).click()
  await handedOver()
  // As the deployed authorizer answers, with CORS headers, so the page can
  // read it. (sam local's has none, so there it reads as no answer.)
  await answerWith(page, '**/alpha-invites/*', 403, '{"message":"Forbidden"}')
  await expect(runPanel(page)).toContainText("Your sign-in has ended or wasn't accepted.")
  await page.getByRole('button', { name: 'Sign in again' }).click()
  await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible()
})

test('puts a failed sign-up back in the queue, and the log names it as a sign-up', async ({ page }) => {
  await signIn(page)
  await openTab(page)
  const email = seededEmail(FAILED_N)
  // Two clicks in the same moment, before the buttons can turn off, send one
  await page.getByRole('button', { name: `Put ${email} back in the queue` }).evaluate((button: HTMLButtonElement) => {
    button.click()
    button.click()
  })
  await expect(page.getByText(`${email} is back in the queue, in their original place.`)).toBeVisible()

  const row = await signupStatus(dynamo, email)
  expect(row?.status?.S).toBe('queued')
  expect(row?.failures).toBeUndefined()
  await expect(page.getByRole('table', { name: 'Next in line' })).toContainText(email)
  await expect(page.getByRole('button', { name: `Put ${email} back in the queue` })).toHaveCount(0)
  await expect(page.getByText(`${email} is back in the queue, in their original place.`)).toBeVisible()

  await page.getByRole('link', { name: 'Activity' }).click()
  const putBack = page.getByRole('row', { name: new RegExp(`Sign-up put back in the queue.*${email}`) }).first()
  await expect(putBack).toContainText('Sign-up')
  await expect(putBack.getByRole('link')).toHaveCount(0)
})

test('the last run says in plain words why it stopped early', async ({ page }) => {
  await putRunRow(dynamo, {
    runId: `playwright-early-stop-${Date.now()}`,
    count: 5,
    startedBy: ADMIN_EMAIL,
    finished: {
      result: { invited: 2, skipped: 1, failed: 1, capReached: true, stoppedEarly: true, stoppedOnFailures: true }
    }
  })
  await signIn(page)
  await openTab(page)
  const run = lastRun(page)
  await expect(run).toContainText('Invited 2 people of the 5 asked for.')
  await expect(run).toContainText('1 skipped: they were no longer waiting')
  await expect(run).toContainText('1 not invited this time')
  await expect(run).toContainText("today's email limit was reached")
  await expect(run).toContainText('it ran out of time')
  await expect(run).toContainText('3 invites failed in a row')
  await expect(run).toContainText('A run keeps counts, not names.')
})

test('a run going, or one whose answer didn\'t reach its lock, turns "Invite the next N" off', async ({ page }) => {
  // Its own runId each time: a record is kept for 7 days, and the record wins
  const runId = `playwright-going-${Date.now()}`
  await putRunRow(dynamo, { runId, count: 3, startedBy: ADMIN_EMAIL, lockedForMs: HELD_MS })
  await signIn(page)
  await openTab(page)
  await expect(lastRun(page)).toContainText('Going.')
  await expect(page.getByRole('button', { name: /^Invite the next/ })).toBeDisabled()
  await expect(page.getByText('A run is going. No other run can start until it ends.')).toBeVisible()

  // Finished, by its record, but the row still holds the lock
  await putRunRecord(dynamo, runId, {
    count: 3,
    startedBy: ADMIN_EMAIL,
    result: { invited: 3, skipped: 0, failed: 0, capReached: false, stoppedEarly: false, stoppedOnFailures: false }
  })
  await page.getByRole('button', { name: 'Reload' }).click()
  await expect(lastRun(page)).toContainText('Invited 3 people of the 3 asked for.')
  await expect(lastRun(page)).toContainText("Its answer didn't reach the lock, so no run can start until")
  await expect(page.getByRole('button', { name: /^Invite the next/ })).toBeDisabled()
})

test('asking for more than are waiting sends how many are waiting, not more', async ({ page }) => {
  standIn.mode = 'drop'
  // Someone being invited right now: counted, but no run picks them yet
  await seedInviting(dynamo, 0, 60_000)
  await signIn(page)
  await openTab(page)
  await page.getByLabel('How many').fill('100')
  await page.getByRole('button', { name: 'Invite the next 100…' }).click()
  await expect(page.getByRole('heading', { name: /^Invite these \d+\?$/ })).toBeVisible()
  const label = (await sendButton(page).textContent()) ?? ''
  const shown = Number(label.match(/\d+/)?.[0])
  expect(shown).toBeLessThan(100)
  // Everyone listed is in the run
  const listed = (await page.getByRole('table', { name: 'Who this run would invite' }).getByRole('row').count()) - 1
  expect(shown).toBeGreaterThanOrEqual(listed)
  expect(shown).toBe(Math.max(listed, Math.min(100, await countStatus(dynamo, 'queued'))))
  // While confirming, the queue and failed lists are hidden: no put-back can change who it invites
  await expect(page.getByRole('table', { name: 'Next in line' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: /back in the queue$/ })).toHaveCount(0)
  await sendButton(page).click()
  await handedOver()
  expect(standIn.invokes[0].event.count).toBe(shown)
})

test('a put-back refused for sign-in offers to sign in, once, and changes nothing', async ({ page }) => {
  await signIn(page)
  await openTab(page)
  const email = seededEmail(FAILED_N)
  await answerWith(page, '**/put-back', 403, '{"message":"Forbidden"}')
  await page.getByRole('button', { name: `Put ${email} back in the queue` }).click()
  await expect(page.getByText('Nothing changed.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Sign in again' })).toHaveCount(1)
  expect((await signupStatus(dynamo, email))?.status?.S).toBe('failed')
})

test('a follow that ends needing sign-in doesn\'t add a second prompt', async ({ page }) => {
  standIn.mode = 'drop'
  await signIn(page)
  await openTab(page)
  await review(page, 1)
  await sendButton(page).click()
  await handedOver()
  await answerWith(page, '**/alpha-invites/*', 403, '{"message":"Forbidden"}')
  await expect(runPanel(page)).toContainText("Your sign-in has ended or wasn't accepted.")
  await page.waitForTimeout(1_000)
  await expect(page.getByRole('button', { name: 'Sign in again' })).toHaveCount(1)
})

test('an answer the console can\'t read is an error, not a blank page', async ({ page }) => {
  await signIn(page)
  await answerWith(page, '**/alpha-signups?*', 200, '{"counts":{}}')
  await page.getByRole('link', { name: 'Alpha sign-ups' }).click()
  await expect(page.getByText('Could not load the alpha sign-ups.')).toBeVisible()
  await page.unroute('**/alpha-signups?*')
  await page.getByRole('button', { name: 'Retry' }).click()
  await expect(page.getByRole('table', { name: 'Next in line' })).toBeVisible()

  // A 202 without a runId it can read: it may have started, with nothing to follow
  await review(page, 1)
  await answerWith(page, '**/alpha-invites', 202, '{}')
  await sendButton(page).click()
  await expect(runPanel(page)).toContainText("The admin API answered, but its answer couldn't be read")
  await expect(runPanel(page)).toContainText('It may have started')

  // No answer at all to a start: it may have started, never "didn't start"
  await page.unroute('**/alpha-invites')
  await page.getByRole('button', { name: 'Look again' }).click()
  await review(page, 1)
  await page.route('**/alpha-invites', (route) => route.abort())
  await sendButton(page).click()
  await expect(runPanel(page)).toContainText('No answer came back from the admin API')
  await expect(runPanel(page)).toContainText('It may have started')
  await expect(runPanel(page)).not.toContainText("Didn't start")
})

test('a start with no session sends nothing, and offers to sign in once', async ({ page }) => {
  await signIn(page)
  await openTab(page)
  await review(page, 1)
  await page.evaluate(() => sessionStorage.clear())
  await sendButton(page).click()
  await expect(runPanel(page)).toContainText("Your sign-in has ended or wasn't accepted.")
  await expect(runPanel(page)).toContainText('nothing started')
  await expect(page.getByRole('button', { name: 'Sign in again' })).toHaveCount(1)
  await expect(page.getByRole('button', { name: 'Look again' })).toHaveCount(0)
  expect(standIn.invokes).toHaveLength(0)
})

test('a start that can\'t be signed says it wasn\'t sent, and offers no look that would fail the same way', async ({ page }) => {
  await signIn(page)
  await openTab(page)
  await review(page, 1)
  // A session whose key can't be read back into a signing key
  await page.evaluate(() => sessionStorage.setItem('lcw_admin_session_key', '{"type":"not a key"}'))
  await sendButton(page).click()
  await expect(runPanel(page)).toContainText("This request couldn't be signed, so it wasn't sent.")
  await expect(page.getByRole('button', { name: 'Sign in again' })).toHaveCount(1)
  await expect(page.getByRole('button', { name: 'Look again' })).toHaveCount(0)
  expect(standIn.invokes).toHaveLength(0)
})

test('a run the function refused shows why, then the last run, read afresh', async ({ page }) => {
  standIn.mode = 'drop'
  await signIn(page)
  await openTab(page)
  await review(page, 1)
  await sendButton(page).click()
  const runId = await handedOver()
  // Another admin's run went ahead, and the function refused this one
  await putRunRow(dynamo, {
    runId: `playwright-other-${Date.now()}`,
    count: 3,
    startedBy: 'other@example.org',
    finished: {
      result: { invited: 3, skipped: 0, failed: 0, capReached: false, stoppedEarly: false, stoppedOnFailures: false }
    }
  })
  await putRefusedRecord(dynamo, runId, 'another run has started since you looked')
  await expect(runPanel(page)).toContainText('The invite function refused it: another run has started since you looked')
  await expect(runPanel(page)).toContainText('Nobody was invited by it.')
  const last = runPanel(page).locator('div').filter({ has: page.getByRole('heading', { name: 'The last run' }) }).last()
  await expect(last).toContainText('Invited 3 people of the 3 asked for.')
  await expect(last).toContainText('other@example.org')
  await page.getByRole('button', { name: 'Look again' }).click()
  await expect(lastRun(page)).toContainText('other@example.org')
})

test('someone who signed up seconds ago is counted, not listed, and the screen says they may be invited too', async ({ page }) => {
  standIn.mode = 'drop'
  // Their first-100 place isn't decided yet, so "next" leaves them out
  await seedUndecided(dynamo, 8)
  await signIn(page)
  await openTab(page)
  await page.getByLabel('How many').fill('100')
  await page.getByRole('button', { name: 'Invite the next 100…' }).click()
  const who = page.getByRole('table', { name: 'Who this run would invite' })
  await expect(who).toContainText(seededEmail(1))
  await expect(who).not.toContainText(seededEmail(8))
  const listed = (await who.getByRole('row').count()) - 1
  const queued = await countStatus(dynamo, 'queued')
  const toSend = Math.min(100, queued)
  // The count covers them, so it reaches anyone listed behind them (next test)
  expect(toSend).toBeGreaterThan(listed)
  await expect(page.getByText('1 more person is queued but not listed')).toBeVisible()
  await expect(sendButton(page)).toHaveText(`Send up to ${toSend} invites`)
  await sendButton(page).click()
  await handedOver()
  expect(standIn.invokes[0].event.count).toBe(toSend)
})

test('someone listed behind a sign-up still deciding its place is invited too', async ({ page }) => {
  needsInviteCode()
  await signIn(page)
  await openTab(page)
  // 8 is still deciding its place, so "next" leaves it out; 9 signed up a
  // moment later and is decided, so it's listed. The run takes its count from
  // the queue before leaving 8 out, so a count of only those listed would
  // stop at 8 and never reach 9.
  await seedUndecided(dynamo, 8)
  await seedDecidedJustNow(dynamo, 9)
  await page.getByLabel('How many').fill('100')
  await page.getByRole('button', { name: 'Invite the next 100…' }).click()
  const who = page.getByRole('table', { name: 'Who this run would invite' })
  await expect(who).toContainText(seededEmail(9))
  await expect(who).not.toContainText(seededEmail(8))
  const listed = (await who.getByRole('row').count()) - 1
  await sendButton(page).click()
  await expect(runPanel(page)).toContainText(`Invited ${listed} people`)
  expect(standIn.invokes[0].event.count).toBe(listed + 1)
  expect((await signupStatus(dynamo, seededEmail(9)))?.status?.S).toBe('invited')
  expect((await signupStatus(dynamo, seededEmail(8)))?.status?.S).toBe('queued')
})

test('someone left halfway by a cut-off run is listed, and the run is sent everyone listed', async ({ page }) => {
  standIn.mode = 'drop'
  // Claimed 20 minutes ago and never finished: a run picks them again
  await seedInviting(dynamo, 7, 20 * 60_000)
  await signIn(page)
  await openTab(page)
  const queued = await countStatus(dynamo, 'queued')
  await page.getByLabel('How many').fill('100')
  await page.getByRole('button', { name: 'Invite the next 100…' }).click()
  const who = page.getByRole('table', { name: 'Who this run would invite' })
  await expect(who).toContainText(seededEmail(7))
  const listed = (await who.getByRole('row').count()) - 1
  // Everyone queued, and the one left halfway, up to the 100 a run can take.
  // (Exact on a test table: no one there signed up in the last few seconds.)
  expect(listed).toBe(Math.min(100, queued + 1))
  await sendButton(page).click()
  await handedOver()
  // Never fewer than listed, though more than are queued
  expect(standIn.invokes[0].event.count).toBe(listed)
})

test('no review starts while a put-back is in flight', async ({ page }) => {
  await signIn(page)
  await openTab(page)
  const email = seededEmail(FAILED_N)
  let release: () => void = () => {}
  const held = new Promise<void>((done) => {
    release = done
  })
  await page.route('**/put-back', async (route) => {
    if (route.request().method() !== 'OPTIONS') await held
    await route.continue()
  })
  await page.getByRole('button', { name: `Put ${email} back in the queue` }).click()
  await expect(page.getByRole('button', { name: /^Invite the next/ })).toBeDisabled()
  release()
  await expect(page.getByText(`${email} is back in the queue, in their original place.`)).toBeVisible()
  await expect(page.getByRole('button', { name: /^Invite the next/ })).toBeEnabled()

  // And from the review until the admin looks again, the page shows only the
  // invite panel: no lists, no put-back, nothing older than the panel
  const failedHeading = page.getByRole('heading', { name: 'Failed sign-ups' })
  await review(page, 1)
  await expect(failedHeading).toHaveCount(0)
  await expect(lastRun(page)).toHaveCount(0)
  standIn.mode = 'drop'
  await sendButton(page).click()
  await expect(runPanel(page)).toContainText('Waiting for the run to start…')
  await expect(failedHeading).toHaveCount(0)
  await expect(page.getByLabel('Sign-up counts')).toHaveCount(0)
})

test('looking again reads afresh: nothing from before shows while it loads', async ({ page }) => {
  await signIn(page)
  await openTab(page)
  await review(page, 1)
  let release: () => void = () => {}
  const held = new Promise<void>((done) => {
    release = done
  })
  await page.route('**/alpha-signups?*', async (route) => {
    if (route.request().method() !== 'OPTIONS') await held
    await route.continue()
  })
  await page.getByRole('button', { name: 'Back' }).click()
  await expect(page.getByText('Loading…')).toBeVisible()
  await expect(page.getByLabel('Sign-up counts')).toHaveCount(0)
  await expect(lastRun(page)).toHaveCount(0)
  release()
  await expect(lastRun(page)).toBeVisible()
})

test('when no run can start, the confirm screen shows that run in full', async ({ page }) => {
  await signIn(page)
  await openTab(page)
  // Another admin's run starts after this page was read
  await putRunRow(dynamo, { runId: `playwright-other-${Date.now()}`, count: 4, startedBy: 'other@example.org', lockedForMs: HELD_MS })
  await page.getByLabel('How many').fill('1')
  await page.getByRole('button', { name: 'Invite the next 1…' }).click()
  const screen = page.getByRole('region', { name: 'No run can start' })
  await expect(screen).toContainText('Going.')
  await expect(screen).toContainText('other@example.org')
  await expect(screen).not.toContainText("this one won't start")
  await expect(sendButton(page)).toHaveCount(0)
})

test('a failed read leaves nothing stale on screen', async ({ page }) => {
  await signIn(page)
  await openTab(page)
  await page.route('**/alpha-signups?next=1', (route) => route.abort())
  await page.getByLabel('How many').fill('1')
  await page.getByRole('button', { name: 'Invite the next 1…' }).click()
  const failed = page.getByText('Could not reach the admin API, so who would be invited could not be loaded.')
  await expect(failed).toBeVisible()
  await page.unroute('**/alpha-signups?next=1')
  await page.getByRole('button', { name: 'Reload' }).click()
  await expect(failed).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Invite the next 1…' })).toBeEnabled()

  // A reload that fails leaves nothing older than its error on screen
  await page.route('**/alpha-signups?next=*', (route) => route.abort())
  await page.getByRole('button', { name: 'Reload' }).click()
  await expect(page.getByText('Could not reach the admin API, so the alpha sign-ups could not be loaded.')).toBeVisible()
  await expect(page.getByLabel('Sign-up counts')).toHaveCount(0)
  await expect(page.getByRole('button', { name: /back in the queue$/ })).toHaveCount(0)
})

test('a put-back\'s result still shows when the reload after it fails', async ({ page }) => {
  await signIn(page)
  await openTab(page)
  const email = seededEmail(FAILED_N)
  await page.route('**/alpha-signups?next=*', (route) => route.abort())
  await page.getByRole('button', { name: `Put ${email} back in the queue` }).click()
  await expect(page.getByText('Could not reach the admin API, so the alpha sign-ups could not be loaded.')).toBeVisible()
  await expect(page.getByText(`${email} is back in the queue, in their original place.`)).toBeVisible()
})

test('a run that ends done but still holds its lock says until when', async ({ page }) => {
  standIn.mode = 'drop'
  await signIn(page)
  await openTab(page)
  await review(page, 1)
  await sendButton(page).click()
  const runId = await handedOver()
  await putRunRow(dynamo, { runId, count: 1, startedBy: ADMIN_EMAIL, lockedForMs: HELD_MS })
  await putRunRecord(dynamo, runId, {
    count: 1,
    startedBy: ADMIN_EMAIL,
    result: { invited: 1, skipped: 0, failed: 0, capReached: false, stoppedEarly: false, stoppedOnFailures: false }
  })
  await expect(runPanel(page)).toContainText('Invited 1 person of the 1 asked for.')
  await expect(runPanel(page)).toContainText("Its answer didn't reach the lock, so no run can start until")
})

test('a 409 shows whether that run\'s lock still holds', async ({ page }) => {
  await signIn(page)
  await openTab(page)
  const refusal = (lockedForMs: number) =>
    JSON.stringify({
      error: 'Another run has started since you last looked.',
      lastRun: {
        runId: 'playwright-409',
        state: 'done',
        startedAt: new Date(Date.now() - 60_000).toISOString(),
        count: 2,
        finishedAt: new Date(Date.now() - 30_000).toISOString(),
        lockedUntil: new Date(Date.now() + lockedForMs).toISOString(),
        result: { invited: 2, skipped: 0, failed: 0, capReached: false, stoppedEarly: false, stoppedOnFailures: false }
      }
    })
  const lockNote = "Its answer didn't reach the lock, so no run can start until"

  // Its row still holds the lock
  await review(page, 1)
  await answerWith(page, '**/alpha-invites', 409, refusal(60_000))
  await sendButton(page).click()
  await expect(runPanel(page)).toContainText('Invited 2 people of the 2 asked for.')
  await expect(runPanel(page)).toContainText(lockNote)

  // The lock had lapsed, slack included, by the time the 409 came
  await page.unroute('**/alpha-invites')
  await page.getByRole('button', { name: 'Look again' }).click()
  await review(page, 1)
  await answerWith(page, '**/alpha-invites', 409, refusal(-10_000))
  await sendButton(page).click()
  await expect(runPanel(page)).toContainText('Invited 2 people of the 2 asked for.')
  await expect(runPanel(page)).not.toContainText(lockNote)
  expect(standIn.invokes).toHaveLength(0)
})

test('fits a 390-pixel phone screen without scrolling sideways', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await signIn(page)
  await openTab(page)
  await expect(page.getByRole('table', { name: 'Failed sign-ups' })).toBeVisible()
  // The wide tables scroll inside their own boxes
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
})
