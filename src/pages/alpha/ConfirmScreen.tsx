import { countToSend, whyNoStart, type AlphaSignups } from '../../lib/alpha'
import { PeopleTable, RunFacts } from './sections'

// Who a run would invite, from a read taken at the review, and the last run
// in full: the admin decides having seen its result, not just that it
// happened. Its button sends the start once; the panel replaces this screen
// on the click.
export default function ConfirmScreen({
  asked,
  view,
  onConfirm,
  onBack
}: {
  asked: number
  view: AlphaSignups
  onConfirm: (shown: AlphaSignups, toSend: number) => void
  onBack: () => void
}) {
  const off = whyNoStart(view)
  const listed = view.next.slice(0, asked)
  const toSend = countToSend(view, asked)
  // The last run below explains a held lock when it's going, or done with
  // the lock still on its row
  const run = view.lastRun
  const lockExplainedBelow =
    !view.canStart && (run?.state === 'going' || (run?.state === 'done' && run.lockedUntil !== undefined))

  return (
    <section className="mt-6 rounded-2xl border border-indigo-200 bg-white p-6" aria-labelledby="confirm-heading">
      <h2 id="confirm-heading" className="font-semibold text-gray-900">
        {off ? 'No run can start' : `Invite these ${listed.length}?`}
      </h2>
      {off ? (
        // A held lock is explained by the last run below; anything else, here
        lockExplainedBelow ? null : <p className="mt-1 text-sm text-gray-600">{off}</p>
      ) : (
        <>
          <p className="mt-1 text-sm text-gray-600">
            Each gets an email from support@lcw.app with their own link to
            register. A run may still differ a little: someone may sign up, or
            be invited, in between.
            {listed.length < toSend &&
              ` ${toSend - listed.length} more ${toSend - listed.length === 1 ? 'person is' : 'people are'} queued but not listed, most likely because they signed up in the last few seconds. This run invites up to ${toSend}, so they may be invited too.`}
          </p>
          <PeopleTable people={listed} label="Who this run would invite" />
        </>
      )}
      <div className="mt-4 rounded-xl border border-gray-200 p-4">
        <h3 className="text-sm font-medium text-gray-900">The last run</h3>
        {view.lastRun ? (
          <RunFacts run={view.lastRun} canStart={view.canStart} />
        ) : (
          <p className="mt-1 text-sm text-gray-700">No run yet.</p>
        )}
        {!off && (
          <p className="mt-2 text-xs text-gray-500">
            If another run has started since this was read, this one won&apos;t start.
          </p>
        )}
      </div>
      <div className="mt-4 flex flex-wrap gap-3">
        {!off && (
          <button
            type="button"
            onClick={() => onConfirm(view, toSend)}
            className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700"
          >
            Send {listed.length < toSend ? 'up to ' : ''}
            {toSend} {toSend === 1 ? 'invite' : 'invites'}
          </button>
        )}
        <button
          type="button"
          onClick={onBack}
          className="rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm text-gray-700 hover:bg-gray-50"
        >
          Back
        </button>
      </div>
    </section>
  )
}
