// The tab's read-only parts: the counts, a run's facts, the last run, and
// who's next in line.
import { describeLastRun, emptyQueue, formatTime, type AlphaSignups, type LastRun, type QueuedSignup } from '../../lib/alpha'

// How many queued people the page lists when it isn't reviewing a run.
export const LISTED = 25

export function Counts({ counts }: { counts: AlphaSignups['counts'] }) {
  const tile = (label: string, value: number, hint: string) => (
    <div className="rounded-2xl border border-gray-200 bg-white p-4">
      <dt className="text-xs font-medium tracking-wide text-gray-500 uppercase">{label}</dt>
      <dd className="mt-1 text-2xl font-semibold text-gray-900">{value}</dd>
      <dd className="mt-1 text-xs text-gray-500">{hint}</dd>
    </div>
  )
  return (
    <dl className="mt-6 grid gap-3 sm:grid-cols-4" aria-label="Sign-up counts">
      {tile('Queued', counts.queued, 'Waiting for an invite')}
      {tile('Inviting', counts.inviting, 'Being invited now, or left halfway by a run that was cut off')}
      {tile('Invited', counts.invited, 'Sent their invite')}
      {tile('Failed', counts.failed, 'Set aside: their address was refused 3 times')}
    </dl>
  )
}

// A run in words, then when, who and how many. `canStart` is whether the
// lock was free when the run was read.
export function RunFacts({ run, canStart }: { run: LastRun; canStart: boolean }) {
  const { headline, notes } = describeLastRun(run, canStart)
  return (
    <div className="mt-1 space-y-1 text-sm text-gray-700">
      <p className="font-medium text-gray-900">{headline}</p>
      {notes.map((note) => (
        <p key={note}>{note}</p>
      ))}
      <dl className="mt-2 grid gap-x-6 gap-y-1 text-xs text-gray-600 sm:grid-cols-2">
        <div>
          <dt className="inline">Started: </dt>
          <dd className="inline">{formatTime(run.startedAt)}</dd>
        </div>
        <div>
          <dt className="inline">Finished: </dt>
          <dd className="inline">{run.state === 'done' ? formatTime(run.finishedAt) : '—'}</dd>
        </div>
        <div>
          <dt className="inline">Started by: </dt>
          <dd className="inline break-all">{run.startedBy ?? 'not recorded (a run from a terminal may have none)'}</dd>
        </div>
        <div>
          <dt className="inline">Asked to invite: </dt>
          <dd className="inline">{run.count}</dd>
        </div>
      </dl>
    </div>
  )
}

export function LastRunSection({ lastRun, canStart }: { lastRun: LastRun | null; canStart: boolean }) {
  return (
    <section className="mt-6 rounded-2xl border border-gray-200 bg-white p-6" aria-labelledby="last-run-heading">
      <h2 id="last-run-heading" className="font-semibold text-gray-900">
        Last run
      </h2>
      {lastRun ? (
        <RunFacts run={lastRun} canStart={canStart} />
      ) : (
        <p className="mt-1 text-sm text-gray-600">No run yet.</p>
      )}
      <p className="mt-3 text-xs text-gray-500">
        A run keeps counts, not names. Who was invited, and when, is kept with
        each sign-up in the sign-ups table, not here.
      </p>
    </section>
  )
}

export function PeopleTable({ people, label }: { people: QueuedSignup[]; label: string }) {
  return (
    <div className="mt-3 overflow-x-auto rounded-xl border border-gray-200">
      <table className="w-full text-left text-sm" aria-label={label}>
        <thead className="border-b border-gray-200 bg-gray-50 text-xs tracking-wide text-gray-500 uppercase">
          <tr>
            <th scope="col" className="px-4 py-2 font-medium">Name</th>
            <th scope="col" className="px-4 py-2 font-medium">Organization</th>
            <th scope="col" className="px-4 py-2 font-medium">Email</th>
            <th scope="col" className="px-4 py-2 font-medium">Signed up</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-gray-100">
          {people.map((person) => (
            <tr key={person.email}>
              <td className="px-4 py-2 text-gray-800">{person.name}</td>
              <td className="px-4 py-2 text-gray-600">{person.organization ?? '—'}</td>
              <td className="px-4 py-2 whitespace-nowrap text-gray-800">{person.email}</td>
              <td className="px-4 py-2 text-xs whitespace-nowrap text-gray-500">{formatTime(person.signedUpAt)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export function QueueSection({ view }: { view: AlphaSignups }) {
  return (
    <section className="mt-6" aria-labelledby="queue-heading">
      <h2 id="queue-heading" className="font-semibold text-gray-900">
        Next in line
      </h2>
      <p className="mt-1 text-sm text-gray-500">
        Who a run would invite now, oldest sign-up first
        {view.next.length > LISTED ? ` (the first ${LISTED} shown)` : ''}.
        Someone who signed up in the last few seconds may not be listed yet.
      </p>
      {view.next.length > 0 ? (
        <PeopleTable people={view.next.slice(0, LISTED)} label="Next in line" />
      ) : (
        <p className="mt-3 text-sm text-gray-600">{emptyQueue(view)}</p>
      )}
    </section>
  )
}
