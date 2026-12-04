import { useRef, useState } from 'react'
import SignInAgain from '../../components/SignInAgain'
import { failureOf, getAlphaSignups, startInvites } from '../../lib/api'
import {
  MAX_COUNT,
  loadFailure,
  startAccepted,
  startFailure,
  startFollowing,
  whyNoStart,
  type AlphaSignups,
  type FollowEnd,
  type Following,
  type LoadFailure,
  type StartOutcome,
  type StartStep
} from '../../lib/alpha'
import ConfirmScreen from './ConfirmScreen'
import RunEnd from './RunEnd'
import RunFollower from './RunFollower'
import StartAnswer from './StartAnswer'
import { Panel } from './Panel'

export type Flow =
  | { step: 'idle' }
  | { step: 'reviewing' }
  | { step: 'review-failed'; failure: LoadFailure }
  // `view` is the answer the confirm screen shows, and its lastRun is what
  // the start sends as ifLastRun: never read again at the click.
  | { step: 'confirm'; asked: number; view: AlphaSignups }
  | { step: 'sending'; count: number }
  | { step: 'answered'; outcome: StartOutcome }
  | { step: 'following'; follow: Following; mayNotHaveStarted: boolean }
  | { step: 'ended'; end: FollowEnd }

// "Invite the next N", from picking the number to the run's end.
export default function InvitePanel({
  view,
  flow,
  setFlow,
  puttingBack,
  lookAgain
}: {
  view: AlphaSignups | null
  flow: Flow
  setFlow: (flow: Flow) => void
  puttingBack: boolean
  lookAgain: () => void
}) {
  const [countText, setCountText] = useState('10')
  const count = Number(countText)
  const countOk = Number.isInteger(count) && count >= 1 && count <= MAX_COUNT

  // A review that lands after the admin has gone back is dropped.
  const reviewToken = useRef(0)
  // The confirm screen is used once: this stops a second click that lands
  // before the screen has re-rendered.
  const sent = useRef(false)

  async function review() {
    const token = ++reviewToken.current
    setFlow({ step: 'reviewing' })
    try {
      const fresh = await getAlphaSignups(count)
      if (token !== reviewToken.current) return
      sent.current = false
      setFlow({ step: 'confirm', asked: count, view: fresh })
    } catch (error) {
      if (token !== reviewToken.current) return
      setFlow({ step: 'review-failed', failure: loadFailure(failureOf(error), 'who would be invited') })
    }
  }

  async function confirm(shown: AlphaSignups, toSend: number) {
    if (sent.current) return
    sent.current = true
    setFlow({ step: 'sending', count: toSend })
    let step: StartStep
    try {
      step = startAccepted(await startInvites(toSend, shown.lastRun?.runId ?? null))
    } catch (error) {
      step = startFailure(failureOf(error), Date.now())
    }
    setFlow(
      'follow' in step
        ? { step: 'following', follow: startFollowing(step.follow, Date.now()), mayNotHaveStarted: step.mayNotHaveStarted }
        : { step: 'answered', outcome: step.outcome }
    )
  }

  const back = () => {
    reviewToken.current++
    lookAgain()
  }

  switch (flow.step) {
    case 'idle':
    case 'reviewing':
    case 'review-failed': {
      const off = view ? whyNoStart(view) : null
      return (
        <section className="mt-6 rounded-2xl border border-gray-200 bg-white p-6" aria-labelledby="invite-heading">
          <h2 id="invite-heading" className="font-semibold text-gray-900">
            Invite the next group
          </h2>
          <p className="mt-1 text-sm text-gray-600">
            Pick how many to invite, from 1 to {MAX_COUNT}. You&apos;ll see exactly who
            that would be before anything is sent.
          </p>
          <div className="mt-4 flex flex-wrap items-end gap-3">
            <div>
              <label htmlFor="invite-count" className="block text-sm text-gray-700">
                How many
              </label>
              <input
                id="invite-count"
                type="number"
                min={1}
                max={MAX_COUNT}
                step={1}
                value={countText}
                onChange={(e) => setCountText(e.target.value)}
                className="mt-1 w-28 rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-800 focus:border-transparent focus:ring-2 focus:ring-indigo-500 focus:outline-none"
              />
            </div>
            <button
              type="button"
              onClick={review}
              disabled={!view || puttingBack || !countOk || off !== null || flow.step === 'reviewing'}
              className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
            >
              {flow.step === 'reviewing' ? 'Looking…' : `Invite the next ${countOk ? count : 'N'}…`}
            </button>
          </div>
          {!countOk && <p className="mt-2 text-sm text-red-600">Pick a whole number from 1 to {MAX_COUNT}.</p>}
          {off && <p className="mt-2 text-sm text-gray-600">{off}</p>}
          {flow.step === 'review-failed' && (
            <div role="alert" className="mt-2 text-sm text-red-600">
              {'signIn' in flow.failure ? <SignInAgain signIn={flow.failure.signIn} /> : flow.failure.message}
            </div>
          )}
        </section>
      )
    }
    case 'confirm':
      return <ConfirmScreen asked={flow.asked} view={flow.view} onConfirm={confirm} onBack={back} />
    case 'sending':
      return (
        <Panel tone="neutral" title="Starting the run…">
          <p role="status">Asking the admin API to start inviting {flow.count}. This can take up to 20 seconds.</p>
        </Panel>
      )
    case 'answered':
      return <StartAnswer outcome={flow.outcome} onLookAgain={back} />
    case 'following':
      return (
        <RunFollower
          key={flow.follow.runId}
          initial={flow.follow}
          mayNotHaveStarted={flow.mayNotHaveStarted}
          onEnd={(end) => setFlow({ step: 'ended', end })}
        />
      )
    case 'ended':
      return <RunEnd end={flow.end} onLookAgain={back} />
  }
}
