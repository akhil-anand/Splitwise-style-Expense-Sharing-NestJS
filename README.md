# Expense Sharing

A NestJS backend for trips, households and shared bills. Group members record what they paid, split costs and see who owes whom. The API suggests repayments and records money the signed-in member has received. It does not transfer funds.

[Swagger UI](http://localhost:3700/api) · [OpenAPI](http://localhost:3700/api-json) · [Health](http://localhost:3700/health) · [Backend flow](BACKEND_FLOW.md)

## Run locally

Install Node.js 24+, npm and Docker with Compose v2. Start Docker Desktop on Windows. Choose one setup from the project folder.

### Windows PowerShell

```powershell
Set-Location C:\coding\Backend\Splitwise-style-Expense-Sharing-NestJS
npm.cmd ci
if (-not (Test-Path .env)) { npm.cmd run setup }
npm.cmd run docker:up
npm.cmd run generate
npm.cmd run seed
Invoke-RestMethod http://localhost:3700/health
```

### Bash

```bash
npm ci
test -f .env || npm run setup
npm run docker:up
npm run generate
npm run seed
curl -fsS http://localhost:3700/health
```

Setup creates private local credentials once. Compose starts PostgreSQL, applies migrations and waits for the API. The optional local seed creates the Weekend trip group in INR with Alice as owner and Bob and Cara as members. It skips creation if any sample email is already registered. Never run the demo seed on a production system.

## Log in and authorize

1. Open [Swagger UI](http://localhost:3700/api). Select **POST /auth/login**, then **Try it out**.
2. Use `alice@example.test` and replace the placeholder below with DEMO_PASSWORD from the project's private .env file. The other local logins are `bob@example.test` and `cara@example.test` with the same generated demo password.
3. Execute the request. Copy only the returned token into **Authorize**. Swagger adds the Bearer prefix. In Postman choose Bearer Token.
4. Execute **GET /groups**. Copy the group's id into the id path field. Run **GET /groups/{id}/members** to obtain user UUIDs.

```json
{ "email": "alice@example.test", "password": "REPLACE_WITH_DEMO_PASSWORD" }
```

For your own account use POST /auth/register with an email and a 12–128 character password, then log in. Tokens last 24 hours. DELETE /auth/session revokes the current token. Keep passwords and tokens out of logs, screenshots and source control.

## First expense

While logged in as Alice, submit POST /groups/{id}/expenses after replacing the three user IDs. Amounts are integers in the smallest currency unit. For example, 120000 paise represents ₹1,200.

```json
{
  "requestId": "25c70821-7ebf-465c-846d-c7c6578a70f3",
  "description": "Dinner",
  "amount": 120000,
  "method": "equal",
  "participants": [
    { "userId": "ALICE_UUID" },
    { "userId": "BOB_UUID" },
    { "userId": "CARA_UUID" }
  ]
}
```

On an empty ledger, GET /groups/{id}/balances now shows Alice at +80000 and Bob and Cara at -40000 each. Positive means the member should receive money. Negative means they owe money. Include the payer in participants only when they share the cost.

After Bob pays Alice ₹400 outside the app, Alice records the receipt with POST /groups/{id}/settlements.

```json
{
  "requestId": "af402235-f0d1-42ca-8bc1-6087b533270a",
  "fromId": "BOB_UUID",
  "amount": 40000
}
```

Bob's net becomes zero. Cara still owes ₹400. Partial payments are allowed. Only the receiving member records the settlement. The server rejects self-payments and amounts exceeding either party's outstanding net.

**Retry rule.** Generate a fresh UUID per operation with `node -p "crypto.randomUUID()"`. If the response is lost, repeat the same request with the original UUID and account. Expense and settlement IDs are scoped separately within a group. Changed data with an already used ID returns 409. The X-Request-ID response header identifies one HTTP attempt independently.

### Split methods

| Method  | Participant value     | Rule                                        |
| ------- | --------------------- | ------------------------------------------- |
| equal   | Omit value            | Divide evenly                               |
| exact   | Positive minor units  | Values must sum to amount                   |
| percent | Positive basis points | Values must total 10000. Use 6250 for 62.5% |

Each expense accepts 1–100 distinct group members. Amounts range from 1 to 2,147,483,647 minor units. Equal and percentage splits allocate leftover units by largest remainder, breaking ties by user UUID. A small expense can give some participants a zero share. Currency is fixed per group with INR as the default. USD, EUR, GBP, CAD and AUD are also supported. No exchange rates are applied.

## Bash walkthrough

Use jq and curl 7.82+ with a fresh demo seed. Each execution creates a new expense. Save the body if retrying.

```bash
base=http://localhost:3700
credentials=$(node --env-file=.env -p 'JSON.stringify({email:"alice@example.test",password:process.env.DEMO_PASSWORD})')
token=$(curl -fsS "$base/auth/login" --json "$credentials" | jq -er .token)
auth="Authorization: Bearer $token"
group=$(curl -fsS "$base/groups" -H "$auth" | jq -er '.[] | select(.name=="Weekend trip") | .id' | head -1)
url="$base/groups/$group"
members=$(curl -fsS "$url/members" -H "$auth" | jq 'map({userId:.id})')
body=$(jq -n --arg id "$(node -p 'crypto.randomUUID()')" --argjson people "$members" \
  '{requestId:$id,description:"Dinner",amount:120000,method:"equal",participants:$people}')
curl -fsS "$url/expenses" -H "$auth" --json "$body"
curl -fsS "$url/balances" -H "$auth"
curl -fsS -X DELETE "$base/auth/session" -H "$auth"
unset token auth credentials
```

## Endpoints and access

| Method and path               | Access    | Purpose                                        |
| ----------------------------- | --------- | ---------------------------------------------- |
| GET /health                   | Public    | Database readiness                             |
| POST /auth/register           | Public    | Register email and password                    |
| POST /auth/login              | Public    | Issue session token                            |
| DELETE /auth/session          | Signed in | Log out                                        |
| GET /groups                   | Signed in | List own groups                                |
| POST /groups                  | Signed in | Create a group with name and optional currency |
| GET /groups/{id}/members      | Member    | List IDs and emails                            |
| POST /groups/{id}/members     | Owner     | Add an existing account by email               |
| POST /groups/{id}/expenses    | Member    | Record an expense paid by yourself             |
| GET /groups/{id}/expenses     | Member    | List expenses with shares                      |
| GET /groups/{id}/balances     | Member    | Read net positions and repayment suggestions   |
| POST /groups/{id}/settlements | Member    | Confirm money received                         |
| GET /groups/{id}/settlements  | Member    | List recorded receipts                         |

Groups, expenses and settlements accept limit (1–100, default 50) and offset (0–1,000,000). Membership gives access to all group history. Anyone in the group can attribute costs to members. This is a shared ledger for trusted participants. Entries are append-only through the API. There is no dispute or approval workflow.

## Configuration and operations

| Variable          | Purpose                                                                        |
| ----------------- | ------------------------------------------------------------------------------ |
| DATABASE_URL      | Host Prisma and Node connection string. Compose uses the db service internally |
| POSTGRES_PASSWORD | Generated password for the local database                                      |
| DB_PORT           | Local database port 55450. Update DATABASE_URL if changed                      |
| PORT              | Host API port, default 3700                                                    |
| PUBLIC_PORT       | Compose supplies the published port for logs. The container listens on 3000    |
| ORIGIN            | Allowed browser origin, default http://localhost:5173                          |
| LOG_LEVEL         | Pino verbosity, default info                                                   |
| DEMO_PASSWORD     | Initial local seed password. Editing it later does not update saved accounts   |

Run `docker compose ps` and `docker compose logs -f app` for diagnostics. Check X-Request-ID against structured logs. A 400 indicates invalid fields or splits, 401 an invalid session, 403 a membership or ownership failure, 404 an unregistered invitee, 409 a duplicate or conflicting operation, and 503 a service failure. HTTP 429 indicates the process-local limits of 180 requests per IP per minute or 20 per minute on auth routes.

Use TLS, individual credentials, a secret manager and database backups in production. Configure proxy trust and shared throttling for multiple replicas. Budget memory for concurrent scrypt operations, about 128 MiB each. Stop Compose with `npm run docker:down` to preserve the database volume.

## Development and delivery

To run native ESM on the host after setup, stop the containerized app and keep the database running.

```bash
docker compose stop app
docker compose up -d --wait db
npm run build
npm run migrate
npm run seed
npm run dev
```

Use npm start without watch mode or npm run db:studio to inspect the database. The stack uses NestJS with Express, Prisma, Zod, Helmet, express-rate-limit, Pino and Swagger. Run the following on a development database with schema creation permissions.

```bash
npm run lint
npm run format:check
npm test
npm run coverage
npm audit
```

Tests use node:test, strict assertions and Supertest with an isolated temporary schema. Coverage requires 90% lines, branches and functions under src excluding the process launcher. Use npm run format to apply formatting. Husky runs lint-staged before commits and coverage before pushes.

GitHub Actions checks code quality and migrations, uploads coverage and verifies container health. Successful main pushes publish the tested runtime image to GHCR tagged with the commit SHA and latest. If the default push fails, the workflow retries the tested platform without index attestations. For registry denials, check Manage Actions access on the package and grant this repository Write access. The workflow requires contents read and packages write. Apply the matching migrations before deploying a published runtime image.
