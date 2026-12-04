// A stand-in for Lambda's Invoke API, so the admin API (run with sam local,
// LambdaEndpointUrl pointed here) can start "invite the next N" on this
// computer. It runs lcw-welcome's own invite code (service.mjs and store.mjs,
// from a checkout given as `welcomeDir`) against the DynamoDB Local tables,
// with made-up codes and no emails sent. Without `welcomeDir` it can still
// refuse, drop or record a start, but a start it would run fails loudly.
//
// It behaves as the deployed function is set up to (lcw-welcome's
// signup/template.yaml): a background start answers 202 at once, and starts
// run one at a time (ReservedConcurrentExecutions: 1), each held back until
// the one before has finished. Like lcw-admin-back-end's
// scripts/smoke-alpha.mjs, which it follows.
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

export type StandInMode =
  // Hand the start to lcw-welcome's code, and answer 202.
  | 'run'
  // Refuse the invoke outright, as Lambda does when access is denied.
  | 'refuse'
  // Answer 202 but never run it, as Lambda drops a start it held back too long.
  | 'drop'
  // Run it, but never answer, so the admin API's call times out.
  | 'lose-answer'

export interface Invoke {
  name: string
  type: string | undefined
  event: { count?: number; runId?: string; startedBy?: string; ifLastRun?: string | null }
}

export interface StandIn {
  mode: StandInMode
  // How long each start waits before it runs, as Lambda can hold one back.
  holdMs: number
  // How long making each code takes, so a run stays "going" for a while.
  mintDelayMs: number
  invokes: Invoke[]
  // Resolves once every start handed over so far has run.
  idle(): Promise<void>
  close(): Promise<void>
}

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms))

export async function startStandIn({
  port,
  welcomeDir,
  dynamoEndpoint,
  signupsTable,
  countersTable
}: {
  port: number
  welcomeDir?: string
  dynamoEndpoint: string
  signupsTable: string
  countersTable: string
}): Promise<StandIn> {
  const service = welcomeDir ? await inviteService(welcomeDir, dynamoEndpoint, signupsTable, countersTable, () => standIn.mintDelayMs) : null

  const standIn: StandIn = {
    mode: 'run',
    holdMs: 0,
    mintDelayMs: 0,
    invokes: [],
    idle: () => queue,
    close: () =>
      new Promise((done) => {
        server.closeAllConnections()
        server.close(() => done())
      })
  }

  let queue: Promise<void> = Promise.resolve()
  const server = createServer((request: IncomingMessage, response: ServerResponse) => {
    let body = ''
    request.on('data', (chunk) => {
      body += chunk
    })
    request.on('end', () => {
      const match = request.url?.match(/^\/2015-03-31\/functions\/([^/]+)\/invocations/)
      if (!match || request.method !== 'POST') {
        response.writeHead(404).end()
        return
      }
      const event = JSON.parse(body || '{}')
      const type = request.headers['x-amz-invocation-type']
      standIn.invokes.push({ name: decodeURIComponent(match[1]), type: Array.isArray(type) ? type[0] : type, event })
      const mode = standIn.mode
      if (mode === 'refuse') {
        response.writeHead(403, { 'content-type': 'application/json', 'x-amzn-errortype': 'AccessDeniedException' })
        response.end(JSON.stringify({ Message: 'stand-in: refused' }))
        return
      }
      if (mode !== 'drop' && !service) {
        console.log('[invite stand-in] a start needs WELCOME_SIGNUP_DIR to run; answering 500')
        response.writeHead(500, { 'content-type': 'application/json' })
        response.end(JSON.stringify({ Message: 'stand-in: no WELCOME_SIGNUP_DIR' }))
        return
      }
      if (mode !== 'drop' && service) {
        // One at a time, each held back until the one before has finished
        const held = sleep(standIn.holdMs)
        queue = queue
          .then(async () => {
            await held
            await service.inviteNext({ ...event, timeLeft: () => 900_000 })
          })
          .catch((error: Error) => console.log('[invite stand-in] threw:', error.message))
      }
      if (mode === 'lose-answer') return // taken, but the caller never hears
      response.writeHead(202).end()
    })
  })
  // Fails, rather than hangs, when the port is taken
  await new Promise<void>((done, fail) => {
    server.once('error', fail)
    server.listen(port, '127.0.0.1', done)
  })
  return standIn
}

// lcw-welcome's invite code, from its checkout, with made-up codes and no
// emails.
async function inviteService(
  welcomeDir: string,
  dynamoEndpoint: string,
  signupsTable: string,
  countersTable: string,
  mintDelayMs: () => number
): Promise<{ inviteNext(event: object): Promise<unknown> }> {
  const dir = resolve(welcomeDir)
  if (!existsSync(join(dir, 'service.mjs')) || !existsSync(join(dir, 'node_modules'))) {
    throw new Error(
      `WELCOME_SIGNUP_DIR (${dir}) must be lcw-welcome's signup/src, with its packages installed (npm ci there)`
    )
  }
  const { makeService, configFromEnv } = await import(pathToFileURL(join(dir, 'service.mjs')).href)
  const { dynamoStore, tableClient } = await import(pathToFileURL(join(dir, 'store.mjs')).href)
  return makeService({
    store: dynamoStore({
      client: tableClient({
        endpoint: dynamoEndpoint,
        region: 'us-east-1',
        credentials: { accessKeyId: 'localtest', secretAccessKey: 'localtest' }
      }),
      signupsTable,
      countersTable
    }),
    mintCode: async (email: string) => {
      const delay = mintDelayMs()
      if (delay) await sleep(delay)
      return {
        code: `stand-in-${email}`,
        link: 'https://example.org/#/register?code=stand-in',
        expiresAt: new Date(Date.now() + 90 * 86_400_000).toISOString()
      }
    },
    sendEmail: async () => {},
    config: configFromEnv({}),
    log: { log() {}, warn() {}, error: (...parts: unknown[]) => console.log('[invite stand-in]', ...parts) }
  })
}
