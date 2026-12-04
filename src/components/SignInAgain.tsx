import { useNavigate } from 'react-router-dom'
import type { SignIn } from '../lib/alpha'
import { clearSession } from '../lib/session'

// A request that was refused (a 401 or 403, or no session) and one that was
// never sent (it couldn't be signed) both need a new sign-in, but they aren't
// the same thing, so they say different things.
export default function SignInAgain({ signIn }: { signIn: SignIn }) {
  const navigate = useNavigate()
  return (
    <span>
      {signIn === 'not-sent'
        ? "This request couldn't be signed, so it wasn't sent."
        : "Your sign-in has ended or wasn't accepted."}{' '}
      <button
        type="button"
        onClick={() => {
          clearSession()
          navigate('/login', { replace: true })
        }}
        className="font-medium underline"
      >
        Sign in again
      </button>
    </span>
  )
}
