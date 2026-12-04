# AGENTS.md

Notes for agents and developers working on the LCW Admin console.

**`README.md` is the authority on what this console is** — what an admin can
see and do, how the accounts table filters and exports, the three states it
deliberately refuses to report wrongly, how sign-in works, and why deleting an
account only stops it signing in. Read it first. This file covers only how to
get a working environment and what to run in it.

## What you need running

Three processes. The console talks to exactly one thing — the admin API, via
`VITE_ADMIN_API_BASE_URL`, the only environment variable it reads — and that API
talks to DynamoDB, and, for the Alpha sign-ups tab's starts, to lcw-welcome's
invite function (locally, the tests' stand-in for it; see "The Alpha sign-ups
tests"):

| Process | Port | From |
| --- | --- | --- |
| DynamoDB Local | 8000 | the one-liner in `lcw-admin-back-end/AGENTS.md` |
| the admin API | 3002 | `lcw-admin-back-end` |
| the admin console (this one) | 5174 | `npm run dev -- --port 5174` |

You do **not** need the wallet running — not `was-server-aws`, not
`lcw-back-end`, and not the wallet's own front end. Bring up
`lcw-admin-back-end` first, following its `AGENTS.md`, which includes
registering yourself as an admin with `scripts/add-admin.mjs`. Without that
there is no admin to sign in as, and the console is unusable.

## Bring it up

```bash
npm ci
cp .env.example .env
npm run dev -- --port 5174
```

Port `5174` rather than `5173` so this and the wallet's own front end can run
side by side; FreeWallet's dev server defaults to `5174` too, so pick another
port when it is running. `.env` is gitignored; `.env.example` already carries
the only value it needs:

```
VITE_ADMIN_API_BASE_URL=http://localhost:3002
```

That must match the `ExpectedHost` the admin API was started with, letter case
aside, or every request fails host pinning.

Sign in with the email and passphrase you passed to `add-admin.mjs`. A wallet
passphrase will not work: admins live in their own table, and no wallet account
can be escalated into one.

## Tests

```bash
npm run test:unit   # the Alpha sign-ups tab's rules; needs nothing running
ADMIN_EMAIL=you@example.org ADMIN_PASSPHRASE='a long passphrase' npm run test:e2e
# the console on another port:
BASE_URL=http://localhost:5184 ADMIN_EMAIL=... npm run test:e2e
```

`npm run test:unit` is `node --test` over `tests/unit`, and CI runs it. It
checks `src/lib/alpha.ts`, which imports nothing, so it runs in Node as it is.

`npm run test:e2e` is Playwright, against the local stack, so all three
processes above must be up. It runs everything but the Alpha sign-ups tests,
which have their own command (below).
The suite signs in, lists, searches and filters the accounts, checks that the
exported CSV is exactly the filtered rows, reads a contact choice and deletes an
account, checking that the table actually changed and that the removed row was
kept. It seeds two throwaway accounts of its own and removes them afterwards,
so it never touches anyone else's.

Two things the suite works around, both documented in `README.md` and both worth
knowing before you debug a failure:

- **A refused request can be unreadable.** `sam local` returns an authorizer
  denial without CORS headers, so the browser never lets the page see the 403 —
  it surfaces as a network error. Locally, "not an admin" and "API unreachable"
  are genuinely indistinguishable from inside the browser, which is why the
  sign-in error says both.
- **The activity log is append-only**, so a throwaway account's history
  accumulates across runs. Assertions name what the current run did rather than
  matching the log in general.

## The Alpha sign-ups tests

`npm run test:e2e:alpha` runs `tests/alpha.spec.ts`, one test at a time. It
needs the admin API started with `LambdaEndpointUrl` pointed at the tests'
stand-in for Lambda, which listens on `127.0.0.1:4620` (`STAND_IN_PORT`) while
the tests run. sam local reaches it as `host.docker.internal`:

```bash
# in lcw-admin-back-end, with the alpha routes
sam build
sam local start-api --port 3002 --region us-east-1 --docker-network lcw-local \
  --parameter-overrides DynamoEndpointUrl=http://lcw-dynamodb:8000 ExpectedHost=localhost:3002 \
    LambdaEndpointUrl=http://host.docker.internal:4620 \
  --warm-containers EAGER

# here
WELCOME_SIGNUP_DIR=/path/to/lcw-welcome/signup/src \
ADMIN_EMAIL=you@example.org ADMIN_PASSPHRASE='a long passphrase' npm run test:e2e:alpha
```

The tests that start a run for real run lcw-welcome's own invite
code, so the tab is tested against what the deployed function does, not a
copy. For those, use a separate worktree of lcw-welcome's main branch, run
`npm ci` in its `signup/src`, and pass that folder as `WELCOME_SIGNUP_DIR`.
Without it, those tests are skipped, the terminal says why, and the rest run.

The tests create lcw-welcome's two tables in DynamoDB Local if missing, seed
sign-ups of their own (`playwright-alpha-*@example.org`, signed up in 1999 so
they're first in line), and before each test clear the `invite-run` row and
today's email count. That row is shared, so never run them alongside
lcw-admin-back-end's smoke test on the same DynamoDB Local. The stand-in can
refuse a start, drop it, run it without answering, or hold it back, which is
how the tests reach "didn't start", "No sign it started", the 502 and the race
between two admins. States that only a crash, an operator or the function
makes (cut off, freed by hand, refused) are written into the table directly.

## CI

`.github/workflows/ci.yml` runs `npm ci`, `npm run lint` (oxlint),
`npm run build` (`tsc -b && vite build`) and `npm run test:unit` on every pull
request, whatever its base branch.

It does **not** run `npm run test:e2e` or `npm run test:e2e:alpha`: Playwright
needs all three processes above, and the API needs either AWS credentials or
the local DynamoDB substitute. So **CI here gates typechecking, linting and the
Alpha sign-ups tab's rules only** — a green check means the console compiles,
not that it works. The e2e suite is the thing that
actually exercises behaviour, and it currently runs locally only. Wiring it into
CI is worthwhile and is its own piece of work.

`npm run lint` is `oxlint --deny-warnings`, so a new warning fails the build.
Without that flag oxlint exits 0 on warnings and the lint step could not fail
at all, which in a CI that only lints and builds made half of it decorative.

One rule is turned off in `.oxlintrc.json`: `react/set-state-in-effect`. It
fires on `useEffect(() => { load() })` in `AccountsPage`, `AccountPage` and
`AuditPage`, each an async fetch on mount, which is the right shape for what it
does, so the rule is off rather than the code contorted around it. New
instances will not be caught, which is the trade.

`tsc -b` covers `tests/` and `playwright.config.ts` through
`tsconfig.test.json`, so the e2e suite cannot quietly stop compiling. It is
typechecked, not run.
