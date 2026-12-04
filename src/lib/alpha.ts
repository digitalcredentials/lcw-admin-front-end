// The "Alpha sign-ups" tab's rules: the shapes of the alpha routes' answers,
// how a run is followed, what a failed request means, how many a run is sent,
// and how a run is put in words. The routes' contract is the comment pinned on
// lcw-admin-back-end#5.
//
// Pure: no React, no requests, no imports, and the time is passed in, so
// every rule here is checked on its own by `npm run test:unit`
// (tests/unit/alpha.test.ts). A failed request reaches these rules as a
// Failure, which lib/api.ts makes from what it caught.

// ---- The answers

export interface QueuedSignup {
  email: string
  name: string
  organization?: string
  signedUpAt: string
}

export interface FailedSignup extends QueuedSignup {
  // How many times the address was refused; absent if never counted
  failures?: number
}

// A run's answer: counts, never names. Check for `error` first.
export type RunResult =
  | { error: string; runId?: string }
  | {
      runId?: string
      invited: number
      skipped: number
      failed: number
      capReached: boolean
      stoppedEarly: boolean
      stoppedOnFailures: boolean
      error?: undefined
    }

interface RunFields {
  runId: string
  startedAt: string
  startedBy?: string
  count: number
  // There whenever the row holds a lock for this run
  lockedUntil?: string
}

// The run on the invite-run row: going now, or the last one.
export type LastRun =
  | (RunFields & { state: 'going' })
  | (RunFields & { state: 'cut-off' })
  | (RunFields & { state: 'done'; finishedAt: string; result: RunResult })

export interface AlphaSignups {
  counts: { queued: number; inviting: number; invited: number; failed: number }
  next: QueuedSignup[]
  failed: FailedSignup[]
  canStart: boolean
  lastRun: LastRun | null
}

// GET /alpha-invites/{runId}: one run, by the runId this console started it
// with. Never another run's details.
export type RunStatus =
  | LastRun
  | { runId: string; state: 'refused'; refusedAt: string; refused: string }
  | { runId: string; state: 'nothing-yet' }

// Whether answers have the shapes the tab reads, so one it can't read is an
// error rather than a blank or broken page.
const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

// Optional fields the page shows: absent, or a string.
const optionalStrings = (value: Record<string, unknown>, keys: string[]) =>
  keys.every((key) => value[key] === undefined || typeof value[key] === 'string')

const optionalNumber = (value: object, key: string) => {
  const field = (value as Record<string, unknown>)[key]
  return field === undefined || typeof field === 'number'
}

export function isRunResult(value: unknown): value is RunResult {
  if (!isObject(value)) return false
  if ('error' in value) return typeof value.error === 'string'
  return (
    ['invited', 'skipped', 'failed'].every((key) => typeof value[key] === 'number') &&
    ['capReached', 'stoppedEarly', 'stoppedOnFailures'].every((key) => typeof value[key] === 'boolean')
  )
}

function isRunFields(value: Record<string, unknown>): boolean {
  return (
    typeof value.runId === 'string' &&
    typeof value.startedAt === 'string' &&
    typeof value.count === 'number' &&
    optionalStrings(value, ['startedBy', 'lockedUntil'])
  )
}

export function isLastRun(value: unknown): value is LastRun {
  if (!isObject(value) || !isRunFields(value)) return false
  if (value.state === 'going' || value.state === 'cut-off') return true
  return value.state === 'done' && typeof value.finishedAt === 'string' && isRunResult(value.result)
}

export function isRunStatus(value: unknown): value is RunStatus {
  if (!isObject(value) || typeof value.runId !== 'string') return false
  if (value.state === 'nothing-yet') return true
  if (value.state === 'refused') return typeof value.refused === 'string' && typeof value.refusedAt === 'string'
  return isLastRun(value)
}

function isPerson(value: unknown): value is QueuedSignup {
  return (
    isObject(value) &&
    typeof value.email === 'string' &&
    typeof value.name === 'string' &&
    typeof value.signedUpAt === 'string' &&
    optionalStrings(value, ['organization'])
  )
}

export function isAlphaSignups(value: unknown): value is AlphaSignups {
  if (!isObject(value) || !isObject(value.counts)) return false
  const counts = value.counts
  return (
    ['queued', 'inviting', 'invited', 'failed'].every((key) => typeof counts[key] === 'number') &&
    Array.isArray(value.next) &&
    value.next.every(isPerson) &&
    Array.isArray(value.failed) &&
    value.failed.every((person) => isPerson(person) && optionalNumber(person, 'failures')) &&
    typeof value.canStart === 'boolean' &&
    (value.lastRun === null || isLastRun(value.lastRun))
  )
}

// ---- A failed request

// What came of a request that didn't succeed, as lib/api.ts sorts it:
//   not-sent    it never left this browser (it couldn't be signed): certain
//               the API did nothing
//   no-answer   no answer could be read: refused without CORS headers (an
//               authorizer denial under sam local), unreachable, or given up
//               on. The API may have acted.
//   unreadable  an answer this console can't read
//   answer      an answer with this status; `error` is the API's own words,
//               which every error it gives carries. The authorizer's refusal
//               and API Gateway's own errors have none.
export type Failure =
  | { kind: 'not-sent' }
  | { kind: 'no-answer' }
  | { kind: 'unreadable' }
  | { kind: 'answer'; status: number; error?: string; data?: unknown }

// A request that needs a new sign-in: refused by the authorizer (401 or 403,
// with no `error` field) or with no session (lib/api.ts answers that as a
// 401, before sending anything); or one that couldn't be signed.
export type SignIn = 'refused' | 'not-sent'

export function needsSignIn(failure: Failure): SignIn | undefined {
  if (failure.kind === 'not-sent') return 'not-sent'
  if (failure.kind === 'answer' && (failure.status === 401 || failure.status === 403)) return 'refused'
  return undefined
}

// A failed read of the page (GET /alpha-signups), in words.
export type LoadFailure = { signIn: SignIn } | { message: string }

export function loadFailure(failure: Failure, what: string): LoadFailure {
  const signIn = needsSignIn(failure)
  if (signIn) return { signIn }
  if (failure.kind === 'no-answer') return { message: `Could not reach the admin API, so ${what} could not be loaded.` }
  if (failure.kind === 'answer' && failure.error !== undefined) return { message: `Could not load ${what}: ${failure.error}` }
  return { message: `Could not load ${what}.` }
}

// A failed put-back, in words. One without this API's own answer may have
// changed the sign-up.
export type PutBackFailure = { signIn: SignIn } | { message: string }

export function putBackFailure(failure: Failure): PutBackFailure {
  const signIn = needsSignIn(failure)
  if (signIn) return { signIn }
  if (failure.kind === 'answer' && failure.error !== undefined) return { message: failure.error }
  const what =
    failure.kind === 'answer' ? `The admin API answered ${failure.status} without saying why` : 'No answer from the admin API'
  return { message: `${what}, so it can't be told whether this sign-up was put back. Reload to see.` }
}

// ---- Starting a run

// What the function accepts (lcw-welcome's MAX_BATCH)
export const MAX_COUNT = 100
// The runIds this API makes and accepts
export const RUN_ID = /^[A-Za-z0-9-]{1,100}$/

// The function compares a lock with Lambda's clock, not the API's, so the
// API treats a lock as held until 5 seconds after `lockedUntil`.
export const SLACK_MS = 5_000

export function lockHeld(lockedUntil: string | undefined, now: number): boolean {
  return lockedUntil !== undefined && Date.parse(lockedUntil) + SLACK_MS > now
}

const NOT_READY =
  'No one is ready to invite yet: anyone queued signed up in the last few seconds, or was just invited. Try again in a moment.'
const NO_ONE = 'No one is waiting to be invited.'

// When no one is listed: why, in words.
export function emptyQueue(view: AlphaSignups): string {
  return view.counts.queued > 0 ? NOT_READY : NO_ONE
}

// Why "Invite the next N" is off, or null when it's on.
export function whyNoStart(view: AlphaSignups): string | null {
  if (!view.canStart) {
    if (view.lastRun?.state === 'going') return 'A run is going. No other run can start until it ends.'
    if (view.lastRun?.state === 'done' && view.lastRun.lockedUntil) {
      return `The last run's answer didn't reach its lock, so no run can start until ${lockFreesAt(view.lastRun.lockedUntil)}. Reload after then.`
    }
    return 'A run holds the lock, so no run can start yet. Try again in a moment.'
  }
  return view.next.length === 0 ? emptyQueue(view) : null
}

// How many a run is sent, for `asked` and the read the confirm screen shows:
// the number asked for, capped at how many that read counts as queued, and
// never fewer than are listed.
//
// The list can be short of the queued count: someone who signed up seconds
// ago is counted but not listed until their first-100 place is decided. A run
// takes its count from the queue first and leaves them out after, as the list
// does, so they still use a place in its count. Sent only the number listed, a
// run would stop short of anyone listed behind them: someone who signed up a
// moment later and was decided first. Sent the queued count, it reaches
// everyone listed, and may invite them too once decided; the confirm screen
// says so. The list can also be longer: anyone stuck being invited long
// enough for a run to pick is listed but not counted as queued. People who
// sign up while the screen is open join the end of the queue, behind everyone
// counted.
export function countToSend(view: AlphaSignups, asked: number): number {
  const listed = Math.min(view.next.length, asked)
  return Math.max(listed, Math.min(asked, view.counts.queued))
}

// What came of POST /alpha-invites, when it didn't hand back a run to follow.
export type StartOutcome =
  // Refused here (409): a run is going, or another started since the admin
  // looked. `canStart` is whether that run's lock was free when the 409 came.
  | { kind: 'conflict'; message: string; lastRun: LastRun | null | 'unreadable'; canStart: boolean }
  // Certainly didn't start: this API said so (a 500 or 400 with an error).
  | { kind: 'not-started'; message: string }
  // Refused for sign-in, or never sent: either way, nothing started.
  | { kind: 'sign-in'; signIn: SignIn }
  // No answer, or one that isn't this API's, or a 202 this console couldn't
  // read: it may have started, and there's no runId to follow it by.
  | { kind: 'unknown'; answered: boolean }

// What to do after POST /alpha-invites: follow a run, or show an outcome.
// `mayNotHaveStarted` is the 502: the function didn't answer the API.
export type StartStep = { follow: string; mayNotHaveStarted: boolean } | { outcome: StartOutcome }

// A 202's answer.
export function startAccepted(answer: unknown): StartStep {
  const runId = isObject(answer) ? answer.runId : undefined
  return typeof runId === 'string' && RUN_ID.test(runId)
    ? { follow: runId, mayNotHaveStarted: false }
    : { outcome: { kind: 'unknown', answered: true } }
}

// A failed start. The sign-in rule comes first: the authorizer's 403 has no
// `error` field.
export function startFailure(failure: Failure, now: number): StartStep {
  const signIn = needsSignIn(failure)
  if (signIn) return { outcome: { kind: 'sign-in', signIn } }
  if (failure.kind === 'answer' && failure.error !== undefined) {
    const data = isObject(failure.data) ? failure.data : {}
    if (failure.status === 502 && typeof data.runId === 'string' && RUN_ID.test(data.runId)) {
      // It may have started: follow it, and never send the start again.
      return { follow: data.runId, mayNotHaveStarted: true }
    }
    if (failure.status === 409) {
      const lastRun =
        data.lastRun === null || data.lastRun === undefined ? null : isLastRun(data.lastRun) ? data.lastRun : 'unreadable'
      const canStart = lastRun === null || lastRun === 'unreadable' || !lockHeld(lastRun.lockedUntil, now)
      return { outcome: { kind: 'conflict', message: failure.error, lastRun, canStart } }
    }
    if (failure.status === 500 || failure.status === 400) {
      return { outcome: { kind: 'not-started', message: failure.error } }
    }
  }
  return { outcome: { kind: 'unknown', answered: failure.kind !== 'no-answer' } }
}

// ---- Following a run (the contract's "How the tab follows a run")

// Ask again this long after the last answer, or after giving up on a request.
export const POLL_MS = 3_000
// Only `nothing-yet` this long after the start was handed over: no sign it
// started.
export const NO_SIGN_MS = 90_000
// Nothing but errors for this long: stop asking.
export const ERRORS_GIVE_UP_MS = 120_000

// What following has seen so far.
export interface Following {
  runId: string
  // When the 202 or 502 arrived: the 90 seconds count from here.
  handedOverAt: number
  // Some state other than `nothing-yet` has been seen for this run.
  seenSign: boolean
  // When the current run of errors began; null after any answer.
  errorsSince: number | null
  // The last answer that showed the run going, to keep on screen.
  latest?: Extract<RunStatus, { state: 'going' }>
}

// Why following stopped.
export type FollowEnd =
  // `canStart`: whether its lock was free then (its answer can miss the lock)
  | { kind: 'done'; run: Extract<RunStatus, { state: 'done' }>; canStart: boolean }
  // The function refused it. The run that went ahead is the last run.
  | { kind: 'refused'; reason: string }
  | { kind: 'cut-off' }
  // Only ever nothing-yet, for 90 seconds.
  | { kind: 'no-sign' }
  // Seen going, then nothing-yet or refused.
  | { kind: 'lost' }
  // About 2 minutes of nothing but errors.
  | { kind: 'cant-check' }
  | { kind: 'sign-in'; signIn: SignIn }
  // This API said the request itself was wrong (a 400).
  | { kind: 'bad-request'; message: string }

export type FollowStep = { follow: Following } | { end: FollowEnd }

export function startFollowing(runId: string, now: number): Following {
  return { runId, handedOverAt: now, seenSign: false, errorsSince: null }
}

// One answer to GET /alpha-invites/{runId}.
export function onAnswer(follow: Following, answer: unknown, now: number): FollowStep {
  // An answer for some other run, or one this console can't read, is not an
  // answer about this run. It counts as an error, never as this run's state.
  if (!isRunStatus(answer) || answer.runId !== follow.runId) {
    return onFailure(follow, { kind: 'unreadable' }, now)
  }
  const answered = { ...follow, errorsSince: null }
  switch (answer.state) {
    case 'going':
      return { follow: { ...answered, seenSign: true, latest: answer } }
    case 'done':
      return { end: { kind: 'done', run: answer, canStart: !lockHeld(answer.lockedUntil, now) } }
    case 'cut-off':
      return { end: { kind: 'cut-off' } }
    case 'refused':
      // Once the run has been seen, a refusal can't mean it didn't start.
      return { end: follow.seenSign ? { kind: 'lost' } : { kind: 'refused', reason: answer.refused } }
    case 'nothing-yet':
      if (follow.seenSign) return { end: { kind: 'lost' } }
      if (now - follow.handedOverAt >= NO_SIGN_MS) return { end: { kind: 'no-sign' } }
      return { follow: answered }
  }
}

// A request that failed, or was given up on.
export function onFailure(follow: Following, failure: Failure, now: number): FollowStep {
  // Checked first: the authorizer's 403 has no `error` field.
  const signIn = needsSignIn(failure)
  if (signIn) return { end: { kind: 'sign-in', signIn } }
  if (failure.kind === 'answer' && failure.status === 400 && failure.error !== undefined) {
    return { end: { kind: 'bad-request', message: failure.error } }
  }
  // A 500, an answer with no `error` field, no answer at all: keep asking.
  const errorsSince = follow.errorsSince ?? now
  if (now - errorsSince >= ERRORS_GIVE_UP_MS) return { end: { kind: 'cant-check' } }
  return { follow: { ...follow, errorsSince } }
}

// ---- Words

export function formatTime(iso: string | undefined): string {
  return iso ? new Date(iso).toLocaleString() : '—'
}

export function lockFreesAt(lockedUntil: string): string {
  return new Date(Date.parse(lockedUntil) + SLACK_MS).toLocaleString()
}

// What a run's result says, in plain words: a headline, then any notes.
export function describeResult(result: RunResult, count: number): { headline: string; notes: string[] } {
  if (result.error !== undefined) {
    if (result.error === "the run couldn't start") {
      return {
        headline: "Didn't start: the run couldn't start.",
        notes: ['Nobody was invited by it. Everyone is still queued.']
      }
    }
    if (result.error === 'freed by hand') {
      return {
        headline: 'Freed by hand.',
        notes: [
          "Someone freed this run's lock, so its result isn't known here. Check the sign-ups before starting again."
        ]
      }
    }
    if (result.error.startsWith('the run stopped:')) {
      return {
        headline: `Stopped partway: ${result.error.slice('the run stopped:'.length).trim()}`,
        notes: [
          "It started, then broke partway. Whoever it didn't reach stays queued. Check the sign-ups before starting again."
        ]
      }
    }
    // Shown as it is.
    return { headline: result.error, notes: ["Whoever it didn't reach stays queued."] }
  }

  const notes: string[] = []
  if (result.skipped > 0) {
    notes.push(
      `${result.skipped} skipped: they were no longer waiting when their turn came, or were being invited at that moment by something else.`
    )
  }
  if (result.failed > 0) {
    notes.push(
      `${result.failed} not invited this time: making their code or sending their email failed. They stay queued, unless their address was refused 3 times; then they're under "Failed sign-ups".`
    )
  }
  if (result.capReached) {
    notes.push("Stopped early: today's email limit was reached. The rest stay queued; run again tomorrow (UTC).")
  }
  if (result.stoppedEarly) {
    notes.push('Stopped early: it ran out of time. The rest stay queued; run again to invite more.')
  }
  if (result.stoppedOnFailures) {
    notes.push(
      'Stopped early: 3 invites failed in a row, so lcw-back-end or the email service is probably down or set up wrong. The team has been alerted. Check before running again.'
    )
  }
  const people = (n: number) => `${n} ${n === 1 ? 'person' : 'people'}`
  return { headline: `Invited ${people(result.invited)} of the ${count} asked for.`, notes }
}

// A run, as the tab words it wherever it shows one. `canStart` is whether
// the lock was free when the run was read.
export function describeLastRun(run: LastRun, canStart: boolean): { headline: string; notes: string[] } {
  if (run.state === 'going') {
    return {
      headline: 'Going.',
      notes: [
        `No other run can start until it ends${run.lockedUntil ? `, at ${lockFreesAt(run.lockedUntil)} at the latest` : ''}.`
      ]
    }
  }
  if (run.state === 'cut-off') {
    return {
      headline: 'Cut off.',
      notes: [
        'It may have started, then stopped without finishing: a timeout or a crash. Anyone it was partway through is invited by a later run. Check the sign-ups before starting again.'
      ]
    }
  }
  const described = describeResult(run.result, run.count)
  if (!canStart && run.lockedUntil) {
    described.notes.push(
      `Its answer didn't reach the lock, so no run can start until ${lockFreesAt(run.lockedUntil)}.`
    )
  }
  return described
}
