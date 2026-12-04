import { useEffect, useState } from 'react'
import SignInAgain from '../../components/SignInAgain'
import { failureOf, getAlphaSignups } from '../../lib/api'
import { describeLastRun, formatTime, loadFailure, type FollowEnd, type LastRun, type LoadFailure } from '../../lib/alpha'
import { LookAgainButton, Panel } from './Panel'
import { RunFacts } from './sections'

// Why following a run stopped, and what to do next.
export default function RunEnd({ end, onLookAgain }: { end: FollowEnd; onLookAgain: () => void }) {
  switch (end.kind) {
    case 'done': {
      const { headline, notes } = describeLastRun(end.run, end.canStart)
      const error = end.run.result.error
      const tone = error === undefined ? 'good' : error === "the run couldn't start" ? 'bad' : 'warn'
      return (
        <Panel tone={tone} title={error === undefined ? 'Done' : error === 'freed by hand' ? 'Stopped following' : 'Ended'}>
          <p role="status" className="font-medium text-gray-900">{headline}</p>
          {notes.map((note) => (
            <p key={note}>{note}</p>
          ))}
          <p className="text-xs text-gray-500">
            Started {formatTime(end.run.startedAt)}, finished {formatTime(end.run.finishedAt)}.
          </p>
          <LookAgainButton onClick={onLookAgain} />
        </Panel>
      )
    }
    case 'refused':
      return <Refused reason={end.reason} onLookAgain={onLookAgain} />
    case 'cut-off':
      return (
        <Panel tone="warn" title="Cut off">
          <p role="status" className="font-medium text-gray-900">
            It may have started, then stopped without finishing: a timeout or a crash.
          </p>
          <p>
            Anyone it was partway through is invited by a later run. Check the
            sign-ups before starting again.
          </p>
          <LookAgainButton onClick={onLookAgain} />
        </Panel>
      )
    case 'no-sign':
      return (
        <Panel tone="warn" title="No sign it started">
          <p role="status" className="font-medium text-gray-900">
            After 90 seconds there&apos;s still no sign of this run.
          </p>
          <p>
            Usually that means it didn&apos;t start. Check the last run and the
            sign-ups before starting again.
          </p>
          <LookAgainButton onClick={onLookAgain} />
        </Panel>
      )
    case 'lost':
      return (
        <Panel tone="warn" title="Can't show this run's result">
          <p role="status" className="font-medium text-gray-900">
            This run was seen, but its result can&apos;t be shown now.
          </p>
          <p>It may have gone. Check the sign-ups before starting again.</p>
          <LookAgainButton onClick={onLookAgain} />
        </Panel>
      )
    case 'cant-check':
      return (
        <Panel tone="warn" title="Can't check the run">
          <p role="status" className="font-medium text-gray-900">
            Can&apos;t check the run. It may have started.
          </p>
          <p>Look at the last run and the sign-ups before starting again.</p>
          <LookAgainButton onClick={onLookAgain} />
        </Panel>
      )
    case 'sign-in':
      return (
        <Panel tone="bad" title="Stopped following">
          <p role="alert">
            <SignInAgain signIn={end.signIn} />
          </p>
          {/* No "Look again": it would fail the same way until signed in */}
          <p>The run may still be going. After signing in, look at the last run.</p>
        </Panel>
      )
    case 'bad-request':
      return (
        <Panel tone="bad" title="Stopped following">
          <p role="alert">{end.message}</p>
          <LookAgainButton onClick={onLookAgain} />
        </Panel>
      )
  }
}

type Latest =
  | { step: 'reading' }
  | { step: 'read'; lastRun: LastRun | null; canStart: boolean }
  | { step: 'failed'; failure: LoadFailure }

// The function refused the run, so it didn't start. The contract has the
// tab read GET /alpha-signups again and show its last run: usually the run
// that went ahead in its place.
function Refused({ reason, onLookAgain }: { reason: string; onLookAgain: () => void }) {
  const [latest, setLatest] = useState<Latest>({ step: 'reading' })
  useEffect(() => {
    let current = true
    getAlphaSignups(1).then(
      (view) => {
        if (current) setLatest({ step: 'read', lastRun: view.lastRun, canStart: view.canStart })
      },
      (error: unknown) => {
        if (current) setLatest({ step: 'failed', failure: loadFailure(failureOf(error), 'the last run') })
      }
    )
    return () => {
      current = false
    }
  }, [])

  return (
    <Panel tone="bad" title="Didn't start">
      <p role="status" className="font-medium text-gray-900">
        The invite function refused it: {reason}
      </p>
      <p>Nobody was invited by it.</p>
      <div className="rounded-xl border border-red-200 bg-white p-4">
        <h3 className="font-medium text-gray-900">The last run</h3>
        {latest.step === 'reading' ? (
          <p className="mt-1">Loading…</p>
        ) : latest.step === 'failed' ? (
          <p role="alert" className="mt-1 text-red-600">
            {'signIn' in latest.failure ? <SignInAgain signIn={latest.failure.signIn} /> : latest.failure.message}
          </p>
        ) : latest.lastRun ? (
          <RunFacts run={latest.lastRun} canStart={latest.canStart} />
        ) : (
          <p className="mt-1">No run is recorded now.</p>
        )}
      </div>
      <LookAgainButton onClick={onLookAgain} />
    </Panel>
  )
}
