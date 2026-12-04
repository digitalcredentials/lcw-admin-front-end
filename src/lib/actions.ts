// Every action the API records, including the corrections it appends when an
// action was recorded and then did not apply. Anything unrecognised shows its
// raw action rather than being labelled as one of these: mislabelling an
// aborted deletion as a completed one would be worse than saying nothing.
export const ACTION_LABELS: Record<string, string> = {
  'account.delete': 'Account deleted',
  'account.delete.aborted': 'Deletion recorded but not applied',
  'admin.add': 'Admin registered',
  'admin.rekey': 'Admin key changed',
  'admin.remove': 'Admin removed',
  // A run was asked for, not run: the invite function may still refuse or
  // drop it, which this log can't see.
  'alpha-invite.start': 'Invite run requested',
  'alpha-invite.start.aborted': 'Invite run requested but not started',
  'alpha-signup.put-back': 'Sign-up put back in the queue',
  'alpha-signup.put-back.aborted': 'Put-back recorded but not applied'
}

// The fixed target of an invite run: it has no single person, so it is not an
// account and gets no account link.
export const INVITE_RUNS_TARGET = 'alpha-invites'

// What an entry's target is: a wallet account, linked; an alpha sign-up,
// which usually has no wallet account; or the invite runs.
export function targetKind(action: string, targetEmail: string | undefined): 'account' | 'sign-up' | 'invite-runs' {
  if (action.startsWith('alpha-invite.') || targetEmail === INVITE_RUNS_TARGET) return 'invite-runs'
  if (action.startsWith('alpha-signup.')) return 'sign-up'
  return 'account'
}
