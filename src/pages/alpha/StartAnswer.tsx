import SignInAgain from '../../components/SignInAgain'
import type { StartOutcome } from '../../lib/alpha'
import { LookAgainButton, Panel } from './Panel'
import { RunFacts } from './sections'

// What came of POST /alpha-invites, when there's no run to follow.
export default function StartAnswer({ outcome, onLookAgain }: { outcome: StartOutcome; onLookAgain: () => void }) {
  if (outcome.kind === 'conflict') {
    return (
      <Panel tone="warn" title="This run didn't start">
        <p role="alert">{outcome.message}</p>
        {outcome.lastRun === 'unreadable' ? (
          <p>That run&apos;s details couldn&apos;t be read. Look again to see it.</p>
        ) : outcome.lastRun ? (
          <div className="rounded-xl border border-amber-200 bg-white p-4">
            <h3 className="font-medium text-gray-900">That run</h3>
            <RunFacts run={outcome.lastRun} canStart={outcome.canStart} />
          </div>
        ) : (
          <p>No run is recorded now.</p>
        )}
        <LookAgainButton onClick={onLookAgain} />
      </Panel>
    )
  }
  if (outcome.kind === 'not-started') {
    return (
      <Panel tone="bad" title="Didn't start">
        <p role="alert">{outcome.message}</p>
        <p>Nobody was invited by it.</p>
        <LookAgainButton onClick={onLookAgain} />
      </Panel>
    )
  }
  if (outcome.kind === 'sign-in') {
    return (
      <Panel tone="bad" title="Didn't start">
        <p role="alert">
          <SignInAgain signIn={outcome.signIn} />
        </p>
        {/* No "Look again": it would fail the same way until signed in */}
        <p>The request never reached the run, so nothing started.</p>
      </Panel>
    )
  }
  return (
    <Panel tone="warn" title="It may have started">
      <p role="alert">
        {outcome.answered
          ? "The admin API answered, but its answer couldn't be read"
          : 'No answer came back from the admin API'}
        , so it can&apos;t be told whether the run started, and there&apos;s no
        run to follow. Look again to see the last run before starting again.
      </p>
      <LookAgainButton onClick={onLookAgain} />
    </Panel>
  )
}
