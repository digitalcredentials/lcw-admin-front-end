// The "Alpha sign-ups" tab's rules (src/lib/alpha.ts), each checked on its
// own with the time passed in: `npm run test:unit`. Nothing here needs a
// browser, the admin API or a dev server.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  countToSend,
  describeLastRun,
  describeResult,
  emptyQueue,
  isAlphaSignups,
  loadFailure,
  lockHeld,
  needsSignIn,
  onAnswer,
  onFailure,
  putBackFailure,
  startAccepted,
  startFailure,
  startFollowing,
  whyNoStart,
  type AlphaSignups,
  type Failure,
  type LastRun
} from '../../src/lib/alpha.ts'

const s = 1_000
const NOW = Date.parse('2026-12-02T10:00:00.000Z')
const iso = (ms: number) => new Date(ms).toISOString()

const answer = (status: number, data?: unknown): Failure => {
  const error = (data as { error?: unknown } | undefined)?.error
  return { kind: 'answer', status, data, ...(typeof error === 'string' ? { error } : {}) }
}
const NO_ANSWER: Failure = { kind: 'no-answer' }
const NOT_SENT: Failure = { kind: 'not-sent' }

// ---- Following a run

// Each case is a list of events after a start was handed over at time 0: an
// answer from GET /alpha-invites/{runId}, or a failure. The result is what
// following does after the last event: 'keep' asking, or how it ended.
type Event = { at: number; answer: unknown } | { at: number; failure: Failure }

const RUN = 'run-1'
const going = { runId: RUN, state: 'going', startedAt: '2026-12-02T10:00:00.000Z', count: 2 }
const nothing = { runId: RUN, state: 'nothing-yet' }
const done = {
  runId: RUN,
  state: 'done',
  startedAt: '2026-12-02T10:00:00.000Z',
  count: 2,
  finishedAt: '2026-12-02T10:01:00.000Z',
  result: { invited: 2, skipped: 0, failed: 0, capReached: false, stoppedEarly: false, stoppedOnFailures: false }
}
const refused = { runId: RUN, state: 'refused', refusedAt: '2026-12-02T10:00:00.000Z', refused: 'another run has started' }
const cutOff = { runId: RUN, state: 'cut-off', startedAt: '2026-12-02T10:00:00.000Z', count: 2 }

const cases: [string, Event[], string][] = [
  ['going keeps asking', [{ at: 1 * s, answer: going }], 'keep'],
  ['done ends it', [{ at: 1 * s, answer: going }, { at: 4 * s, answer: done }], 'done'],
  ['cut-off ends it', [{ at: 1 * s, answer: cutOff }], 'cut-off'],
  ['refused, never seen: refused', [{ at: 1 * s, answer: nothing }, { at: 4 * s, answer: refused }], 'refused'],
  ['refused after going: lost, not "didn\'t start"', [{ at: 1 * s, answer: going }, { at: 4 * s, answer: refused }], 'lost'],
  ['nothing-yet after going: lost', [{ at: 1 * s, answer: going }, { at: 4 * s, answer: nothing }], 'lost'],
  ['nothing-yet before 90 seconds keeps asking', [{ at: 89 * s, answer: nothing }], 'keep'],
  ['nothing-yet at 90 seconds: no sign', [{ at: 90 * s, answer: nothing }], 'no-sign'],
  ['going after a long wait is not "no sign"', [{ at: 95 * s, answer: going }], 'keep'],
  ['nothing-yet past 90 seconds after going: lost, not no sign', [{ at: 1 * s, answer: going }, { at: 95 * s, answer: nothing }], 'lost'],
  ['a 500 keeps asking', [{ at: 1 * s, failure: answer(500, { error: 'A table read failed.' }) }], 'keep'],
  ['no answer keeps asking', [{ at: 1 * s, failure: NO_ANSWER }], 'keep'],
  ['an answer with no error field keeps asking', [{ at: 1 * s, failure: answer(504, { message: 'Gateway timeout' }) }], 'keep'],
  ['a 400 with no error field keeps asking', [{ at: 1 * s, failure: answer(400, { message: 'Bad Request' }) }], 'keep'],
  ['errors for just under 2 minutes keep asking', [{ at: 1 * s, failure: NO_ANSWER }, { at: 120 * s, failure: NO_ANSWER }], 'keep'],
  ['errors for 2 minutes: can\'t check', [{ at: 1 * s, failure: NO_ANSWER }, { at: 121 * s, failure: answer(500) }], 'cant-check'],
  [
    'an answer between errors starts the 2 minutes again',
    [
      { at: 1 * s, failure: NO_ANSWER },
      { at: 100 * s, answer: going },
      { at: 103 * s, failure: NO_ANSWER },
      { at: 200 * s, failure: NO_ANSWER }
    ],
    'keep'
  ],
  ['a 401 asks to sign in again', [{ at: 1 * s, failure: answer(401) }], 'sign-in'],
  ['the authorizer\'s bare 403 asks to sign in again', [{ at: 1 * s, failure: answer(403, { message: 'Forbidden' }) }], 'sign-in'],
  ['a request never sent asks to sign in again', [{ at: 1 * s, failure: NOT_SENT }], 'sign-in'],
  ['a 400 from this API stops, with its words', [{ at: 1 * s, failure: answer(400, { error: 'Bad runId.' }) }], 'bad-request'],
  ['another run\'s answer is never taken as this one\'s', [{ at: 1 * s, answer: { ...done, runId: 'run-2' } }], 'keep'],
  ['an unknown state is not taken as one', [{ at: 1 * s, answer: { runId: RUN, state: 'finished' } }], 'keep'],
  [
    'another run\'s answers, for 2 minutes, count as errors',
    [{ at: 1 * s, answer: { ...done, runId: 'run-2' } }, { at: 121 * s, answer: { ...done, runId: 'run-2' } }],
    'cant-check'
  ],
  ['an empty answer counts as an error', [{ at: 1 * s, answer: {} }], 'keep'],
  ['no answer body counts as an error', [{ at: 1 * s, answer: undefined }], 'keep'],
  ['done without a result counts as an error', [{ at: 1 * s, answer: { ...done, result: undefined } }], 'keep'],
  ['done with an unreadable result counts as an error', [{ at: 1 * s, answer: { ...done, result: { error: null } } }], 'keep'],
  ['done with a result missing its counts counts as an error', [{ at: 1 * s, answer: { ...done, result: {} } }], 'keep'],
  ['refused with no reason counts as an error', [{ at: 1 * s, answer: { runId: RUN, state: 'refused' } }], 'keep'],
  ['done with no finishedAt counts as an error', [{ at: 1 * s, answer: { ...done, finishedAt: undefined } }], 'keep'],
  ['refused with no time counts as an error', [{ at: 1 * s, answer: { ...refused, refusedAt: undefined } }], 'keep'],
  ['going with no count counts as an error', [{ at: 1 * s, answer: { runId: RUN, state: 'going', startedAt: going.startedAt } }], 'keep']
]

for (const [name, events, expected] of cases) {
  test(`following: ${name}`, () => {
    let follow = startFollowing(RUN, 0)
    let outcome = 'keep'
    for (const event of events) {
      const step = 'answer' in event ? onAnswer(follow, event.answer, event.at) : onFailure(follow, event.failure, event.at)
      if ('end' in step) {
        outcome = step.end.kind
        break
      }
      follow = step.follow
    }
    assert.equal(outcome, expected)
  })
}

test('following: an error after an answer is counted from the error, not the answer', () => {
  let step = onAnswer(startFollowing(RUN, 0), going, 1 * s)
  assert.ok('follow' in step)
  step = onFailure(step.follow, NO_ANSWER, 50 * s)
  assert.ok('follow' in step)
  assert.equal(step.follow.errorsSince, 50 * s)
})

test('following: done says whether its lock was still held', () => {
  const step = onAnswer(startFollowing(RUN, 0), done, NOW)
  assert.ok('end' in step && step.end.kind === 'done' && step.end.canStart)
  const held = onAnswer(startFollowing(RUN, 0), { ...done, lockedUntil: iso(NOW + 60 * s) }, NOW)
  assert.ok('end' in held && held.end.kind === 'done' && !held.end.canStart)
})

test('following: going is kept on screen, and refused carries its reason', () => {
  const step = onAnswer(startFollowing(RUN, 0), going, 1 * s)
  assert.ok('follow' in step)
  assert.equal(step.follow.latest?.count, 2)
  assert.deepEqual(onAnswer(startFollowing(RUN, 0), refused, 1 * s), {
    end: { kind: 'refused', reason: 'another run has started' }
  })
})

test('following: a sign-in end says which kind', () => {
  assert.deepEqual(onFailure(startFollowing(RUN, 0), NOT_SENT, 1), { end: { kind: 'sign-in', signIn: 'not-sent' } })
  assert.deepEqual(onFailure(startFollowing(RUN, 0), answer(401), 1), { end: { kind: 'sign-in', signIn: 'refused' } })
})

// ---- A failed request

test('needsSignIn: 401, 403 and never sent; nothing else', () => {
  assert.equal(needsSignIn(answer(401)), 'refused')
  assert.equal(needsSignIn(answer(403, { error: 'Not an admin.' })), 'refused')
  assert.equal(needsSignIn(NOT_SENT), 'not-sent')
  for (const failure of [NO_ANSWER, { kind: 'unreadable' } as Failure, answer(500), answer(409, { error: 'x' })]) {
    assert.equal(needsSignIn(failure), undefined)
  }
})

test('loadFailure: says whether the API was reached', () => {
  assert.deepEqual(loadFailure(answer(403), 'it'), { signIn: 'refused' })
  assert.deepEqual(loadFailure(NO_ANSWER, 'it'), { message: 'Could not reach the admin API, so it could not be loaded.' })
  assert.deepEqual(loadFailure({ kind: 'unreadable' }, 'it'), { message: 'Could not load it.' })
  assert.deepEqual(loadFailure(answer(500, { error: 'A table read failed.' }), 'it'), {
    message: 'Could not load it: A table read failed.'
  })
  assert.deepEqual(loadFailure(answer(502, { message: 'Bad Gateway' }), 'it'), { message: 'Could not load it.' })
})

test('putBackFailure: the API\'s own words, or that it can\'t be told', () => {
  assert.deepEqual(putBackFailure(NOT_SENT), { signIn: 'not-sent' })
  assert.deepEqual(putBackFailure(answer(409, { error: 'Not failed.' })), { message: 'Not failed.' })
  assert.deepEqual(putBackFailure(NO_ANSWER), {
    message: "No answer from the admin API, so it can't be told whether this sign-up was put back. Reload to see."
  })
  assert.deepEqual(putBackFailure(answer(504, { message: 'Endpoint request timed out' })), {
    message:
      "The admin API answered 504 without saying why, so it can't be told whether this sign-up was put back. Reload to see."
  })
})

// ---- Starting a run

const person = (n: number) => ({ email: `p${n}@example.org`, name: `P${n}`, signedUpAt: iso(NOW - n * s) })
const view = (over: Partial<AlphaSignups> = {}): AlphaSignups => ({
  counts: { queued: 5, inviting: 0, invited: 0, failed: 0 },
  next: [1, 2, 3, 4, 5].map(person),
  failed: [],
  canStart: true,
  lastRun: null,
  ...over
})
const finished = (over: Partial<LastRun> = {}): LastRun =>
  ({
    runId: 'r1',
    state: 'done',
    startedAt: iso(NOW - 60 * s),
    count: 2,
    finishedAt: iso(NOW - 30 * s),
    result: done.result,
    ...over
  }) as LastRun

test('countToSend: the number asked for, capped at the queued count, never fewer than listed', () => {
  assert.equal(countToSend(view(), 2), 2)
  // Asked for more than are queued
  assert.equal(countToSend(view(), 100), 5)
  // Counted but not listed yet (signed up seconds ago): sent them too
  assert.equal(countToSend(view({ counts: { queued: 8, inviting: 0, invited: 0, failed: 0 } }), 100), 8)
  assert.equal(countToSend(view({ counts: { queued: 8, inviting: 0, invited: 0, failed: 0 } }), 6), 6)
  // Listed but not counted as queued (left halfway by a cut-off run)
  assert.equal(countToSend(view({ counts: { queued: 3, inviting: 2, invited: 0, failed: 0 } }), 100), 5)
  assert.equal(countToSend(view({ counts: { queued: 3, inviting: 2, invited: 0, failed: 0 } }), 4), 4)
})

test('lockHeld: until 5 seconds after lockedUntil', () => {
  assert.equal(lockHeld(undefined, NOW), false)
  assert.equal(lockHeld(iso(NOW + 1), NOW), true)
  assert.equal(lockHeld(iso(NOW - 4 * s), NOW), true)
  assert.equal(lockHeld(iso(NOW - 5 * s), NOW), false)
})

test('whyNoStart and emptyQueue: why "Invite the next N" is off, in one set of words', () => {
  assert.equal(whyNoStart(view()), null)
  assert.match(whyNoStart(view({ canStart: false, lastRun: finished({ state: 'going' }) })) ?? '', /^A run is going/)
  assert.match(
    whyNoStart(view({ canStart: false, lastRun: finished({ lockedUntil: iso(NOW) }) })) ?? '',
    /didn't reach its lock, so no run can start until .+\. Reload after then\.$/
  )
  assert.match(whyNoStart(view({ canStart: false })) ?? '', /holds the lock/)
  // Only a run that answered can have an answer that missed the lock
  assert.match(whyNoStart(view({ canStart: false, lastRun: finished({ state: 'cut-off', lockedUntil: iso(NOW) }) })) ?? '', /holds the lock/)
  const notReady = view({ next: [] })
  assert.equal(whyNoStart(notReady), emptyQueue(notReady))
  assert.match(emptyQueue(notReady), /^No one is ready to invite yet/)
  const empty = view({ next: [], counts: { queued: 0, inviting: 0, invited: 3, failed: 0 } })
  assert.equal(whyNoStart(empty), 'No one is waiting to be invited.')
  assert.equal(emptyQueue(empty), 'No one is waiting to be invited.')
})

test('startAccepted: a 202 is followed only by a runId this API makes', () => {
  assert.deepEqual(startAccepted({ runId: 'abc-123' }), { follow: 'abc-123', mayNotHaveStarted: false })
  for (const body of [{}, undefined, null, { runId: 7 }, { runId: 'has space' }, { runId: 'x'.repeat(101) }]) {
    assert.deepEqual(startAccepted(body), { outcome: { kind: 'unknown', answered: true } })
  }
})

test('startFailure: sign-in first, then this API\'s own answers, then "it may have started"', () => {
  assert.deepEqual(startFailure(answer(403, { message: 'Forbidden' }), NOW), { outcome: { kind: 'sign-in', signIn: 'refused' } })
  // A 403 with an error field is still the sign-in rule
  assert.deepEqual(startFailure(answer(403, { error: 'Not an admin.' }), NOW), {
    outcome: { kind: 'sign-in', signIn: 'refused' }
  })
  assert.deepEqual(startFailure(NOT_SENT, NOW), { outcome: { kind: 'sign-in', signIn: 'not-sent' } })
  assert.deepEqual(startFailure(answer(502, { error: 'The run may not have started.', runId: 'r2' }), NOW), {
    follow: 'r2',
    mayNotHaveStarted: true
  })
  assert.deepEqual(startFailure(answer(500, { error: "The run didn't start: x" }), NOW), {
    outcome: { kind: 'not-started', message: "The run didn't start: x" }
  })
  assert.deepEqual(startFailure(answer(400, { error: 'count must be 1 to 100.' }), NOW), {
    outcome: { kind: 'not-started', message: 'count must be 1 to 100.' }
  })
  // No error field, no answer, an unreadable runId: it may have started
  assert.deepEqual(startFailure(answer(502, { message: 'Bad Gateway' }), NOW), { outcome: { kind: 'unknown', answered: true } })
  assert.deepEqual(startFailure(answer(502, { error: 'x', runId: 'bad id' }), NOW), { outcome: { kind: 'unknown', answered: true } })
  assert.deepEqual(startFailure(answer(500), NOW), { outcome: { kind: 'unknown', answered: true } })
  assert.deepEqual(startFailure(NO_ANSWER, NOW), { outcome: { kind: 'unknown', answered: false } })
  assert.deepEqual(startFailure({ kind: 'unreadable' }, NOW), { outcome: { kind: 'unknown', answered: true } })
})

test('startFailure: a 409 shows the run it names, and whether its lock was free', () => {
  const conflict = (lastRun: unknown) => startFailure(answer(409, { error: 'A run is already going.', lastRun }), NOW)
  const holding = finished({ state: 'going', lockedUntil: iso(NOW + 60 * s) })
  assert.deepEqual(conflict(holding), {
    outcome: { kind: 'conflict', message: 'A run is already going.', lastRun: holding, canStart: false }
  })
  // A lock that has lapsed, slack included, no longer holds
  const lapsed = finished({ lockedUntil: iso(NOW - 6 * s) })
  assert.deepEqual(conflict(lapsed), {
    outcome: { kind: 'conflict', message: 'A run is already going.', lastRun: lapsed, canStart: true }
  })
  assert.deepEqual(conflict(finished()), {
    outcome: { kind: 'conflict', message: 'A run is already going.', lastRun: finished(), canStart: true }
  })
  assert.deepEqual(conflict(null), { outcome: { kind: 'conflict', message: 'A run is already going.', lastRun: null, canStart: true } })
  assert.deepEqual(conflict({ runId: 'r' }), {
    outcome: { kind: 'conflict', message: 'A run is already going.', lastRun: 'unreadable', canStart: true }
  })
})

// ---- The answers

test('isAlphaSignups: the shape the page reads, and nothing less', () => {
  const good = { ...view(), failed: [{ ...person(9), failures: 3 }], lastRun: finished() }
  assert.equal(isAlphaSignups(good), true)
  assert.equal(isAlphaSignups({ ...good, lastRun: null }), true)
  assert.equal(isAlphaSignups({ counts: {} }), false)
  // A failed sign-up whose refusals were never counted
  assert.equal(isAlphaSignups({ ...good, failed: [person(9)] }), true)
  assert.equal(isAlphaSignups({ ...good, failed: [{ ...person(9), failures: '3' }] }), false)
  assert.equal(isAlphaSignups({ ...good, next: [{ email: 'x@example.org' }] }), false)
  assert.equal(isAlphaSignups({ ...good, next: [{ ...person(1), organization: 7 }] }), false)
  assert.equal(isAlphaSignups({ ...good, canStart: 'yes' }), false)
  assert.equal(isAlphaSignups({ ...good, lastRun: { ...finished(), result: undefined } }), false)
  assert.equal(isAlphaSignups({ ...good, lastRun: { ...finished(), state: 'refused' } }), false)
})

// ---- Words

test('describeResult: each result in plain words', () => {
  const ok = done.result
  assert.equal(describeResult({ ...ok, invited: 1 }, 1).headline, 'Invited 1 person of the 1 asked for.')
  assert.equal(describeResult(ok, 2).notes.length, 0)
  assert.equal(describeResult({ error: "the run couldn't start" }, 1).headline, "Didn't start: the run couldn't start.")
  assert.equal(describeResult({ error: 'freed by hand' }, 1).headline, 'Freed by hand.')
  assert.equal(describeResult({ error: 'the run stopped: the table failed' }, 1).headline, 'Stopped partway: the table failed')
  // A text this console doesn't know is shown as it is
  assert.equal(describeResult({ error: 'something new' }, 1).headline, 'something new')
  const early = describeResult({ invited: 2, skipped: 1, failed: 1, capReached: true, stoppedEarly: true, stoppedOnFailures: true }, 5)
  assert.equal(early.headline, 'Invited 2 people of the 5 asked for.')
  assert.equal(early.notes.length, 5)
})

test('describeLastRun: a done run still holding the lock says until when', () => {
  const locked = finished({ lockedUntil: '2026-12-02T10:30:00.000Z' })
  assert.match(describeLastRun(locked, false).notes.join(' '), /Its answer didn't reach the lock, so no run can start until/)
  assert.deepEqual(describeLastRun(locked, true).notes, [])
  assert.equal(describeLastRun(finished({ state: 'going' }), false).headline, 'Going.')
  assert.equal(describeLastRun(finished({ state: 'cut-off' }), true).headline, 'Cut off.')
})
