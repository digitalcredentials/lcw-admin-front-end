import { useCallback, useEffect, useRef, useState } from 'react'
import Layout from '../components/Layout'
import SignInAgain from '../components/SignInAgain'
import { failureOf, getAlphaSignups } from '../lib/api'
import { loadFailure, type AlphaSignups, type LoadFailure } from '../lib/alpha'
import FailedSection, { PutBackResult, type PutBackMessage } from './alpha/FailedSection'
import InvitePanel, { type Flow } from './alpha/InvitePanel'
import { Counts, LISTED, LastRunSection, QueueSection } from './alpha/sections'

// The "Alpha sign-ups" tab: who's waiting, inviting the next N, following a
// run to its end, the last run, and putting failed sign-ups back. Its rules
// are in lib/alpha.ts.
export default function AlphaSignupsPage() {
  const [view, setView] = useState<AlphaSignups | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<LoadFailure | null>(null)
  const [flow, setFlow] = useState<Flow>({ step: 'idle' })

  // A reload started while another is still loading must win.
  const latestLoad = useRef(0)
  const load = useCallback(async () => {
    const run = ++latestLoad.current
    setLoading(true)
    setLoadError(null)
    // A failed review's message is about a read this one replaces
    setFlow((flow) => (flow.step === 'review-failed' ? { step: 'idle' } : flow))
    try {
      // One more than shown, to tell "the first 25" from "all 25"
      const result = await getAlphaSignups(LISTED + 1)
      if (run === latestLoad.current) setView(result)
    } catch (error) {
      if (run === latestLoad.current) {
        // Nothing older than the error stays on screen
        setView(null)
        setLoadError(loadFailure(failureOf(error), 'the alpha sign-ups'))
      }
    } finally {
      if (run === latestLoad.current) setLoading(false)
    }
  }, [])

  useEffect(() => {
    load()
  }, [load])

  // From the review until the admin looks again, the page shows only the
  // invite panel, which shows what matters at each step: who, the last run in
  // full, a refusing run's result, this run. Nothing under it can then be
  // older or newer than the panel, and no put-back from this page can land
  // before the function reads the queue (a put-back goes near the front, so
  // it would change who the run invites). "Look again" reads the page afresh.
  // Another admin's put-back can't be stopped from here, nor one of this
  // page's that got no answer and lands within the route's 20 seconds; the
  // confirm screen says a run may differ a little.
  const open = flow.step === 'idle' || flow.step === 'reviewing' || flow.step === 'review-failed'
  // A put-back in flight: no review starts until it has settled.
  const [puttingBack, setPuttingBack] = useState<string | null>(null)
  const [putBackMessage, setPutBackMessage] = useState<PutBackMessage | null>(null)

  // Reload and Retry: an older put-back's result goes with the read it was about.
  const reload = useCallback(() => {
    setPutBackMessage(null)
    load()
  }, [load])

  // A fresh read: nothing from before the review shows while it loads.
  const lookAgain = useCallback(() => {
    setFlow({ step: 'idle' })
    setView(null)
    setPutBackMessage(null)
    load()
  }, [load])

  return (
    <Layout>
      <h1 className="text-xl font-semibold text-gray-900">Alpha sign-ups</h1>
      <p className="mt-1 text-sm text-gray-500">
        People who signed up for the alpha on the welcome page. The first 100
        were invited straight away; the rest wait here, in sign-up order, until
        an admin invites the next group.
      </p>

      {open && loadError && (
        <div role="alert" className="mt-4 text-sm text-red-600">
          {'signIn' in loadError ? (
            <SignInAgain signIn={loadError.signIn} />
          ) : (
            <>
              {loadError.message}{' '}
              <button type="button" onClick={reload} className="font-medium underline">
                Retry
              </button>
            </>
          )}
        </div>
      )}
      {open && loading && !view && <p className="mt-4 text-sm text-gray-500">Loading…</p>}
      {/* A put-back's result, when the reload after it failed */}
      {open && !view && putBackMessage && <PutBackResult message={putBackMessage} />}

      {open && view && <Counts counts={view.counts} />}

      <InvitePanel
        view={view}
        flow={flow}
        setFlow={setFlow}
        puttingBack={puttingBack !== null}
        lookAgain={lookAgain}
      />

      {open && view && (
        <>
          <LastRunSection lastRun={view.lastRun} canStart={view.canStart} />
          <QueueSection view={view} />
          <FailedSection
            view={view}
            onChanged={load}
            busy={puttingBack}
            setBusy={setPuttingBack}
            locked={flow.step === 'reviewing'}
            message={putBackMessage}
            setMessage={setPutBackMessage}
          />
        </>
      )}

      {open && view && (
        <div className="mt-6">
          <button
            type="button"
            onClick={reload}
            disabled={loading}
            className="rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-sm text-gray-700 hover:bg-gray-50 disabled:opacity-60"
          >
            {loading ? 'Reloading…' : 'Reload'}
          </button>
        </div>
      )}
    </Layout>
  )
}
