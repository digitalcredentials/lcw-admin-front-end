import { useRef } from 'react'
import SignInAgain from '../../components/SignInAgain'
import { failureOf, putBackSignup } from '../../lib/api'
import { formatTime, putBackFailure, type AlphaSignups, type SignIn } from '../../lib/alpha'

// What came of the last put-back. The page keeps it, so it still shows if
// the reload after it fails.
export type PutBackMessage = { text: string; ok: boolean; signIn?: SignIn }

export function PutBackResult({ message }: { message: PutBackMessage }) {
  return (
    <p role={message.ok ? 'status' : 'alert'} className={`mt-2 text-sm ${message.ok ? 'text-green-700' : 'text-red-600'}`}>
      {message.signIn && (
        <>
          <SignInAgain signIn={message.signIn} />{' '}
        </>
      )}
      {message.text}
    </p>
  )
}

// The failed sign-ups, each with a button to put it back in the queue.
// `busy` is the put-back in flight, shared with the page so no review starts
// until it, and the reload after it, have settled; `locked` turns the
// buttons off while a review is being read.
export default function FailedSection({
  view,
  onChanged,
  busy,
  setBusy,
  locked,
  message,
  setMessage
}: {
  view: AlphaSignups
  onChanged: () => Promise<void>
  busy: string | null
  setBusy: (email: string | null) => void
  locked: boolean
  message: PutBackMessage | null
  setMessage: (message: PutBackMessage | null) => void
}) {
  // Stops a second click that lands before the buttons have turned off
  const inFlight = useRef(false)

  async function putBack(email: string) {
    if (inFlight.current) return
    inFlight.current = true
    setBusy(email)
    setMessage(null)
    let reload = true
    try {
      await putBackSignup(email)
      setMessage({ text: `${email} is back in the queue, in their original place.`, ok: true })
    } catch (error) {
      const failed = putBackFailure(failureOf(error))
      if ('signIn' in failed) {
        setMessage({ text: 'Nothing changed.', ok: false, signIn: failed.signIn })
        // A reload would only fail the same way
        reload = false
      } else {
        setMessage({ text: failed.message, ok: false })
      }
    }
    if (reload) await onChanged()
    setBusy(null)
    inFlight.current = false
  }

  return (
    <section className="mt-6" aria-labelledby="failed-heading">
      <h2 id="failed-heading" className="font-semibold text-gray-900">
        Failed sign-ups
      </h2>
      <p className="mt-1 text-sm text-gray-500">
        Set aside because the email service refused their address 3 times. Fix
        the cause first, then put them back: they go back to their original
        place in sign-up order, so usually near the front.
        {view.counts.failed > view.failed.length && ` The oldest ${view.failed.length} of ${view.counts.failed} are shown.`}
      </p>
      {message && <PutBackResult message={message} />}
      {view.failed.length > 0 ? (
        <div className="relative mt-3 overflow-x-auto rounded-xl border border-gray-200 bg-white">
          {/* `relative` keeps the hidden "Action" header inside this scroll box, not past the page's edge */}
          <table className="w-full text-left text-sm" aria-label="Failed sign-ups">
            <thead className="border-b border-gray-200 bg-gray-50 text-xs tracking-wide text-gray-500 uppercase">
              <tr>
                <th scope="col" className="px-4 py-2 font-medium">Name</th>
                <th scope="col" className="px-4 py-2 font-medium">Email</th>
                <th scope="col" className="px-4 py-2 font-medium">Signed up</th>
                <th scope="col" className="px-4 py-2 font-medium">Refused</th>
                <th scope="col" className="px-4 py-2 font-medium"><span className="sr-only">Action</span></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {view.failed.map((person) => (
                <tr key={person.email}>
                  <td className="px-4 py-2 text-gray-800">{person.name}</td>
                  <td className="px-4 py-2 whitespace-nowrap text-gray-800">{person.email}</td>
                  <td className="px-4 py-2 text-xs whitespace-nowrap text-gray-500">{formatTime(person.signedUpAt)}</td>
                  <td className="px-4 py-2 text-gray-600">{person.failures === undefined ? '—' : `${person.failures} times`}</td>
                  <td className="px-4 py-2 text-right">
                    <button
                      type="button"
                      onClick={() => putBack(person.email)}
                      disabled={busy !== null || locked}
                      aria-label={`Put ${person.email} back in the queue`}
                      className="rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-xs text-gray-700 hover:bg-gray-50 disabled:opacity-50"
                    >
                      {busy === person.email ? 'Putting back…' : 'Put back in the queue'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="mt-3 text-sm text-gray-600">None.</p>
      )}
    </section>
  )
}
