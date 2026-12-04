// lcw-welcome's sign-up tables in DynamoDB Local, for the "Alpha sign-ups"
// tests: created if missing, in the shape lcw-welcome's signup/template.yaml
// gives them, and seeded with sign-ups of the tests' own
// (playwright-alpha-*@example.org). DynamoDB Local only: the credentials are
// made up.
import {
  CreateTableCommand,
  DeleteItemCommand,
  DynamoDBClient,
  GetItemCommand,
  PutItemCommand,
  QueryCommand,
  ScanCommand,
  type AttributeValue
} from '@aws-sdk/client-dynamodb'

export const SIGNUPS = process.env.SIGNUPS_TABLE ?? 'lcw-welcome-signups'
export const COUNTERS = process.env.COUNTERS_TABLE ?? 'lcw-welcome-counters'
export const SEED_PREFIX = 'playwright-alpha-'

export function dynamoClient(endpoint: string) {
  return new DynamoDBClient({
    region: 'us-east-1',
    endpoint,
    credentials: { accessKeyId: 'localtest', secretAccessKey: 'localtest' }
  })
}

export async function createTables(dynamo: DynamoDBClient) {
  for (const table of [
    {
      TableName: SIGNUPS,
      AttributeDefinitions: [
        { AttributeName: 'email', AttributeType: 'S' as const },
        { AttributeName: 'status', AttributeType: 'S' as const },
        { AttributeName: 'signedUpAt', AttributeType: 'S' as const }
      ],
      KeySchema: [{ AttributeName: 'email', KeyType: 'HASH' as const }],
      GlobalSecondaryIndexes: [
        {
          IndexName: 'status-index',
          KeySchema: [
            { AttributeName: 'status', KeyType: 'HASH' as const },
            { AttributeName: 'signedUpAt', KeyType: 'RANGE' as const }
          ],
          Projection: { ProjectionType: 'ALL' as const }
        }
      ],
      BillingMode: 'PAY_PER_REQUEST' as const
    },
    {
      TableName: COUNTERS,
      AttributeDefinitions: [{ AttributeName: 'key', AttributeType: 'S' as const }],
      KeySchema: [{ AttributeName: 'key', KeyType: 'HASH' as const }],
      BillingMode: 'PAY_PER_REQUEST' as const
    }
  ]) {
    try {
      await dynamo.send(new CreateTableCommand(table))
    } catch (error) {
      if ((error as Error).name !== 'ResourceInUseException') throw error
    }
  }
}

export const seededEmail = (n: number) => `${SEED_PREFIX}${String(n).padStart(2, '0')}@example.org`
export const seededName = (n: number) => `Playwright ${String(n).padStart(2, '0')}`

// Signed up in 1999, so they're first in line, ahead of anything else in the
// local table.
const signedUpAt = (n: number) => new Date(Date.UTC(1999, 0, 1, 0, 0, n)).toISOString()

export const QUEUED = 6
export const FAILED_N = 50

// Removes every earlier playwright-alpha-* sign-up, then seeds QUEUED queued
// ones (the first with an organization) and one failed one, which keeps the
// code its invite made, as lcw-welcome's rows do.
export async function seedSignups(dynamo: DynamoDBClient) {
  await removeSeeded(dynamo)
  for (let n = 1; n <= QUEUED; n++) {
    await dynamo.send(
      new PutItemCommand({
        TableName: SIGNUPS,
        Item: {
          email: { S: seededEmail(n) },
          name: { S: seededName(n) },
          signedUpAt: { S: signedUpAt(n) },
          status: { S: 'queued' },
          autoInvite: { N: '0' },
          ...(n === 1 ? { organization: { S: 'Playwright University' } } : {})
        }
      })
    )
  }
  await dynamo.send(
    new PutItemCommand({
      TableName: SIGNUPS,
      Item: {
        email: { S: seededEmail(FAILED_N) },
        name: { S: seededName(FAILED_N) },
        signedUpAt: { S: signedUpAt(FAILED_N) },
        status: { S: 'failed' },
        autoInvite: { N: '0' },
        failures: { N: '3' },
        code: { S: 'playwright-secret-code' },
        link: { S: 'https://example.org/#/register?code=playwright-secret-code' }
      }
    })
  )
}

export async function removeSeeded(dynamo: DynamoDBClient) {
  let start: Record<string, AttributeValue> | undefined
  do {
    const page = await dynamo.send(new ScanCommand({ TableName: SIGNUPS, ExclusiveStartKey: start }))
    for (const row of page.Items ?? []) {
      if (row.email?.S?.startsWith(SEED_PREFIX)) {
        await dynamo.send(new DeleteItemCommand({ TableName: SIGNUPS, Key: { email: row.email } }))
      }
    }
    start = page.LastEvaluatedKey
  } while (start)
}

export async function signupStatus(dynamo: DynamoDBClient, email: string) {
  const { Item } = await dynamo.send(
    new GetItemCommand({ TableName: SIGNUPS, Key: { email: { S: email } }, ConsistentRead: true })
  )
  return Item
}

// No last run, and today's email count started again, so repeat runs never
// reach the daily email limit.
export async function resetRuns(dynamo: DynamoDBClient) {
  await dynamo.send(new DeleteItemCommand({ TableName: COUNTERS, Key: { key: { S: 'invite-run' } } }))
  const today = new Date().toISOString().slice(0, 10)
  await dynamo.send(new DeleteItemCommand({ TableName: COUNTERS, Key: { key: { S: `emails#${today}` } } }))
}

const iso = (offsetMs: number) => new Date(Date.now() + offsetMs).toISOString()

// The invite-run row, as lcw-welcome's store writes it. `result` is kept as
// JSON text.
export async function putRunRow(
  dynamo: DynamoDBClient,
  row: {
    runId: string
    count: number
    startedBy?: string
    startedAgoMs?: number
    lockedForMs?: number
    finished?: { agoMs?: number; result: object }
  }
) {
  const item: Record<string, AttributeValue> = {
    key: { S: 'invite-run' },
    runId: { S: row.runId },
    startToken: { S: `token-${row.runId}` },
    startedAt: { S: iso(-(row.startedAgoMs ?? 1_000)) },
    count: { N: String(row.count) },
    ...(row.startedBy ? { startedBy: { S: row.startedBy } } : {})
  }
  if (row.lockedForMs !== undefined) item.lockedUntil = { S: iso(row.lockedForMs) }
  if (row.finished) {
    item.finishedAt = { S: iso(-(row.finished.agoMs ?? 0)) }
    item.result = { S: JSON.stringify(row.finished.result) }
  }
  await dynamo.send(new PutItemCommand({ TableName: COUNTERS, Item: item }))
}

export async function deleteRunRow(dynamo: DynamoDBClient) {
  await dynamo.send(new DeleteItemCommand({ TableName: COUNTERS, Key: { key: { S: 'invite-run' } } }))
}

// A console start's own record (invite-run#<runId>), finished.
export async function putRunRecord(
  dynamo: DynamoDBClient,
  runId: string,
  { count, startedBy, result }: { count: number; startedBy?: string; result: object }
) {
  await dynamo.send(
    new PutItemCommand({
      TableName: COUNTERS,
      Item: {
        key: { S: `invite-run#${runId}` },
        runId: { S: runId },
        startedAt: { S: iso(-2_000) },
        count: { N: String(count) },
        finishedAt: { S: iso(-1_000) },
        result: { S: JSON.stringify(result) },
        removeAt: { N: String(Math.floor(Date.now() / 1000) + 7 * 86_400) },
        ...(startedBy ? { startedBy: { S: startedBy } } : {})
      }
    })
  )
}

// A console start's own record, refused by the function: why, in its words.
export async function putRefusedRecord(dynamo: DynamoDBClient, runId: string, refused: string) {
  await dynamo.send(
    new PutItemCommand({
      TableName: COUNTERS,
      Item: {
        key: { S: `invite-run#${runId}` },
        runId: { S: runId },
        refusedAt: { S: iso(-1_000) },
        refused: { S: refused },
        removeAt: { N: String(Math.floor(Date.now() / 1000) + 7 * 86_400) }
      }
    })
  )
}

// How many sign-ups have a status, by the index the admin API counts with.
export async function countStatus(dynamo: DynamoDBClient, status: string) {
  let count = 0
  let start: Record<string, AttributeValue> | undefined
  do {
    const page = await dynamo.send(
      new QueryCommand({
        TableName: SIGNUPS,
        IndexName: 'status-index',
        KeyConditionExpression: '#status = :status',
        ExpressionAttributeNames: { '#status': 'status' },
        ExpressionAttributeValues: { ':status': { S: status } },
        Select: 'COUNT',
        ExclusiveStartKey: start
      })
    )
    count += page.Count ?? 0
    start = page.LastEvaluatedKey
  } while (start)
  return count
}

// A sign-up made just now whose first-100 place isn't decided yet (no
// autoInvite): counted as queued, but left out of "next" for 35 seconds.
export async function seedUndecided(dynamo: DynamoDBClient, n: number) {
  await dynamo.send(
    new PutItemCommand({
      TableName: SIGNUPS,
      Item: {
        email: { S: seededEmail(n) },
        name: { S: seededName(n) },
        signedUpAt: { S: new Date().toISOString() },
        status: { S: 'queued' }
      }
    })
  )
}

// A sign-up made just now whose first-100 place is decided (no place), so
// "next" lists it at once.
export async function seedDecidedJustNow(dynamo: DynamoDBClient, n: number) {
  await dynamo.send(
    new PutItemCommand({
      TableName: SIGNUPS,
      Item: {
        email: { S: seededEmail(n) },
        name: { S: seededName(n) },
        signedUpAt: { S: new Date().toISOString() },
        status: { S: 'queued' },
        autoInvite: { N: '0' }
      }
    })
  )
}

// A sign-up an invite claimed `claimedAgoMs` ago, counted as "inviting". A
// run picks it again once the claim is 15 minutes old (an invite cut off
// partway); until then, it's being sent and no run picks it.
export async function seedInviting(dynamo: DynamoDBClient, n: number, claimedAgoMs: number) {
  await dynamo.send(
    new PutItemCommand({
      TableName: SIGNUPS,
      Item: {
        email: { S: seededEmail(n) },
        name: { S: seededName(n) },
        signedUpAt: { S: signedUpAt(n) },
        status: { S: 'inviting' },
        claimedAt: { S: new Date(Date.now() - claimedAgoMs).toISOString() },
        autoInvite: { N: '0' }
      }
    })
  )
}
