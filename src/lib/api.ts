import { Ed25519VerificationKey } from '@interop/ed25519-verification-key'
import { Ed25519Signature2020 } from '@interop/ed25519-signature'
import { ZcapClient, generateZcapUri } from '@interop/ezcap'
import { signCapabilityInvocation } from '@interop/http-signature-zcap-invoke'
import { getSession } from './session'
import { isAlphaSignups, type Failure } from './alpha'

export interface Account {
  email: string
  did: string
  createdAt?: string
  // The tester's answer to "Contact me with news and updates"; false for an
  // account registered before the question was asked
  contactOptIn: boolean
  contactOptInUpdatedAt?: string
}

// What a deletion records: the account as an admin reads it, and the row
// exactly as it was stored, which is what a restore puts back
export interface RemovedRow {
  email?: string
  did?: string
  createdAt?: string
  item?: Record<string, unknown>
}

export interface AuditEntry {
  targetEmail?: string
  createdAt: string
  action: string
  adminDid: string
  adminEmail: string
  detail?: {
    removed?: RemovedRow
    // On a correction: the timestamp of the record it retracts.
    corrects?: string
    // Present on the corrections the API appends when an action was recorded
    // and then did not apply.
    why?: string
    // Set on the records add-admin.mjs writes, which are not signed requests.
    unauthenticated?: boolean
    // On an alpha-invite.start: the run it asked for.
    runId?: string
    count?: number
  }
}

export interface AdminIdentity {
  verified: boolean
  did: string
  email: string
  name?: string
}

export class ApiError extends Error {
  status: number
  // The parsed JSON body, when the response had one. A refused request that the
  // browser could not read at all (see below) has neither status nor data.
  data?: unknown
  constructor(status: number, message: string, data?: unknown) {
    super(message)
    this.status = status
    this.data = data
  }
}

// An answer that arrived but isn't in a shape this console reads.
export class UnreadableAnswerError extends ApiError {
  constructor(status: number) {
    super(status, 'An answer this console cannot read.')
  }
}

// What came of a request that failed (lib/alpha.ts, Failure). The same rule
// as AccountPage's actionFailureMessage: anything but an ApiError never
// reached the network (a session key that couldn't be rehydrated, a request
// that couldn't be signed), so it is certain nothing happened; an ApiError
// with status 0 is the opposite, where it can't be told. No session is an
// ApiError 401, as the API would answer.
export function failureOf(error: unknown): Failure {
  if (!(error instanceof ApiError)) return { kind: 'not-sent' }
  if (error instanceof UnreadableAnswerError) return { kind: 'unreadable' }
  if (error.status === 0) return { kind: 'no-answer' }
  const words = (error.data as { error?: unknown } | undefined)?.error
  return { kind: 'answer', status: error.status, data: error.data, ...(typeof words === 'string' ? { error: words } : {}) }
}

const base = (import.meta.env.VITE_ADMIN_API_BASE_URL ?? '').replace(/\/+$/, '')

// The admin key pair is derived from the passphrase: SHA-256(passphrase) as the
// 32-byte Ed25519 seed, so the same passphrase always yields the same did:key.
// The DID registered in the admin table must have been derived the same way
// (scripts/add-admin.mjs --passphrase does). It has nothing to do with any
// wallet account's keys.
export async function deriveKeyPair(passphrase: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(passphrase))
  const keyPair = await Ed25519VerificationKey.generate({ seed: new Uint8Array(digest) })
  keyPair.controller = `did:key:${keyPair.fingerprint()}`
  keyPair.id = `${keyPair.controller}#${keyPair.fingerprint()}`
  return keyPair
}

// An account's email goes into the URL path as it is, with only genuinely
// unsafe characters encoded. '@' and '+' are legal in a path segment, and both
// ends must agree on the exact bytes because the signature covers the request
// target: API Gateway passes the path through untouched while sam local
// decodes it first, so an encoded '@' would verify against the deployed API
// and fail against the local one.
export function pathSegment(email: string): string {
  return encodeURIComponent(email).replace(/%40/g, '@').replace(/%2B/gi, '+')
}

// The signed-in admin's key. No session answers as the API would, with a
// 401, before anything is sent.
async function currentKeyPair() {
  const session = getSession()
  if (!session) {
    throw new ApiError(401, 'Not signed in.')
  }
  return Ed25519VerificationKey.from(session.exportedKeyPair)
}

function clientFor(keyPair: Ed25519VerificationKey) {
  return new ZcapClient({
    SuiteClass: Ed25519Signature2020,
    invocationSigner: keyPair.signer()
  })
}

// Signs one request. Every call to the admin API is signed this way - there is
// no token to send and no session on the server - so the key is needed for
// each one, and a request the caller is not entitled to make is refused by the
// API rather than merely hidden by this console.
async function request<T>(
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  path: string,
  json?: object,
  keyPairOverride?: Ed25519VerificationKey
): Promise<T> {
  const keyPair = keyPairOverride ?? (await currentKeyPair())
  try {
    const response = await clientFor(keyPair).request({
      url: `${base}${path}`,
      method,
      ...(json === undefined ? {} : { json })
    })
    return response.data as T
  } catch (error) {
    // A refused request arrives here as a network error rather than a status
    // when the response carries no CORS headers, which is what `sam local`
    // does with an authorizer denial - the browser will not let the page read
    // the 403 at all. So status 0 means "refused or unreachable, cannot tell",
    // and callers have to phrase themselves accordingly.
    const status = (error as { status?: number }).status ?? 0
    const data = (error as { data?: unknown }).data
    const message =
      (data as { error?: string } | undefined)?.error ??
      (error as Error).message ??
      'Request failed.'
    throw new ApiError(status, message, data)
  }
}

// Confirms who the caller is. The API has no login in the usual sense: this
// route returns the identity the signature proved, and nothing is issued.
export function whoami(keyPair: Ed25519VerificationKey): Promise<AdminIdentity> {
  return request<AdminIdentity>('POST', '/login', {}, keyPair)
}

export function listAccounts(options: { query?: string; cursor?: string; limit?: number } = {}) {
  const params = new URLSearchParams()
  if (options.query) params.set('q', options.query)
  if (options.limit) params.set('limit', String(options.limit))
  if (options.cursor) params.set('cursor', options.cursor)
  const suffix = params.toString() ? `?${params}` : ''
  return request<{ accounts: Account[]; nextCursor?: string }>('GET', `/accounts${suffix}`)
}

// The largest page the API hands out
const ALL_PAGE = 200

// Every account, page by page until the API has no more, so the Accounts page
// can filter, search and export all of them in the browser. `onPage` reports
// how many have arrived so far.
export async function listAllAccounts(onPage?: (loaded: number) => void): Promise<Account[]> {
  const accounts: Account[] = []
  let cursor: string | undefined
  do {
    const page = await listAccounts({ limit: ALL_PAGE, cursor })
    accounts.push(...page.accounts)
    onPage?.(accounts.length)
    cursor = page.nextCursor
  } while (cursor)
  return accounts
}

export type AccountDetail = { account: Account | null; history: AuditEntry[] }

// A deleted account answers 404, but with its history - which holds the row
// that was removed, and so the means of restoring it. That body is the point
// of the request, not an error to discard.
export async function getAccount(email: string): Promise<AccountDetail> {
  try {
    return await request<AccountDetail>('GET', `/accounts/${pathSegment(email)}`)
  } catch (error) {
    // Only this API's own 404 carries an account detail. A gateway's 404 (a
    // wrong base URL, an undeployed route) is JSON too, so the body's shape is
    // what decides - unwrapping one of those would put `undefined` into the
    // page's state and blank the console with no error shown.
    if (error instanceof ApiError && error.status === 404) {
      const data = error.data as Partial<AccountDetail> | undefined
      if (data && 'account' in data && Array.isArray(data.history)) {
        return data as AccountDetail
      }
    }
    throw error
  }
}

export function deleteAccount(email: string) {
  return request<{ deleted: RemovedRow; note: string }>(
    'DELETE',
    `/accounts/${pathSegment(email)}`
  )
}

export function listAudit(cursor?: string) {
  const suffix = cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''
  return request<{ entries: AuditEntry[]; nextCursor?: string }>('GET', `/audit${suffix}`)
}

// ---- Alpha sign-ups (lcw-admin-back-end#5). The JSON these routes answer is
// pinned in the comment on that issue; lib/alpha.ts holds its shapes and what
// the tab does with each answer.

// Signs and sends one request, as `request` does, but with a time limit of
// its own and never retried. The alpha routes need both, and the client
// `request` uses has neither: it gives up after 10 seconds, which would lose
// a slow but successful start (POST /alpha-invites can take up to 20), and it
// retries a GET on a 5xx by itself, which would break "one request at a time"
// while following a run. Giving up on a request is not cancelling it on the
// server: an answer that arrives after the time limit reads as no answer.
async function signedFetch(
  method: 'GET' | 'POST',
  path: string,
  { json, timeoutMs, signal }: { json?: object; timeoutMs: number; signal?: AbortSignal }
): Promise<unknown> {
  const url = `${base}${path}`
  const keyPair = await currentKeyPair()
  // A request that can't be signed throws here, before anything is sent
  const signed = await signCapabilityInvocation({
    url,
    method,
    headers: { accept: 'application/json' },
    ...(json === undefined ? {} : { json }),
    invocationSigner: keyPair.signer(),
    capability: await generateZcapUri({ url }),
    capabilityAction: method
  })
  const headers = Object.fromEntries(
    Object.entries(signed).filter((entry): entry is [string, string] => typeof entry[1] === 'string')
  )

  // Aborted when the time is up, or when the caller stops waiting (`signal`).
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  const stop = () => controller.abort()
  signal?.addEventListener('abort', stop)
  if (signal?.aborted) controller.abort()
  let status: number
  let text: string
  try {
    // The body is the same JSON.stringify the digest was computed over.
    const response = await fetch(url, {
      method,
      headers,
      ...(json === undefined ? {} : { body: JSON.stringify(json) }),
      signal: controller.signal
    })
    status = response.status
    text = await response.text()
  } catch {
    // Refused without CORS headers (an authorizer denial under sam local),
    // unreachable, or given up on: from here, these can't be told apart.
    throw new ApiError(0, 'No answer from the admin API.')
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', stop)
  }

  let data: unknown
  try {
    data = text ? JSON.parse(text) : undefined
  } catch {
    data = undefined
  }
  if (status >= 200 && status < 300) {
    return data
  }
  const message = (data as { error?: unknown } | undefined)?.error
  throw new ApiError(status, typeof message === 'string' ? message : `The admin API answered ${status}.`, data)
}

// Over the routes' own time limits (10 seconds for the GETs, 20 for the
// POSTs), so a slow answer still arrives.
const GET_TIMEOUT_MS = 15_000
const POST_TIMEOUT_MS = 30_000

export async function getAlphaSignups(next: number) {
  const data = await signedFetch('GET', `/alpha-signups?next=${next}`, { timeoutMs: GET_TIMEOUT_MS })
  if (!isAlphaSignups(data)) throw new UnreadableAnswerError(200)
  return data
}

// Its answer is checked by lib/alpha.ts, startAccepted.
export function startInvites(count: number, ifLastRun: string | null) {
  return signedFetch('POST', '/alpha-invites', { json: { count, ifLastRun }, timeoutMs: POST_TIMEOUT_MS })
}

// Its answer is checked by lib/alpha.ts, onAnswer.
export function getInviteRun(runId: string, signal?: AbortSignal) {
  return signedFetch('GET', `/alpha-invites/${encodeURIComponent(runId)}`, { timeoutMs: GET_TIMEOUT_MS, signal })
}

export function putBackSignup(email: string) {
  return signedFetch('POST', `/alpha-signups/${pathSegment(email)}/put-back`, {
    json: {},
    timeoutMs: POST_TIMEOUT_MS
  })
}
