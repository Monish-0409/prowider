# Prowider: lead generation and automatic distribution

**Live demo:** https://prowider-six-rosy.vercel.app

A customer sends one enquiry. The system picks exactly three eligible providers, delivers the lead to them, and shows it on their dashboards within about two seconds. Built with Next.js 16, TypeScript and PostgreSQL.

| Page | Purpose |
| --- | --- |
| `/request-service` | Public enquiry form |
| `/dashboard` | All eight providers, with live leads, quotas, search, filter and pagination |
| `/test-tools` | Password-protected panel for every test in the brief |

**Contents:** [Test it in five minutes](#test-it-in-five-minutes) · [Run it locally](#run-it-locally) · [Deploy](#deploy) · [API](#api) · [Database design](#database-design) · [Lead distribution](#lead-distribution) · [Concurrency](#concurrency) · [Webhook security](#webhook-security-and-duplicate-events) · [Failed notifications](#failed-notifications) · [Assumptions and limits](#assumptions-and-limits)

## Test it in five minutes

The `/test-tools` password is supplied with the submission, not stored in this repository.

1. Open `/dashboard` in one tab and `/request-service` in another. Send an enquiry. It appears on three provider sections without a refresh.
2. Send the same mobile number and service again: rejected. Change the service: accepted.
3. In `/test-tools`, choose **Service 1** and press **Generate 20 at once**. On a clean database, 10 are assigned and 10 are pending, because Provider 1 must receive every Service 1 lead and has a quota of 10.
4. Under Payments, try **Successful payment**, **Duplicate webhooks** and **Invalid signature** for Provider 1. Each result states how many times the quota was reset.
5. Press **Start email outage**, generate a Service 2 lead, press **End email outage**, then **Retry notifications**. The assignment count does not change.

**Clear test data** restores every quota.

## Run it locally

You need Node.js 20.9 or later, and PostgreSQL 13 or later (or Docker).

```bash
npm install
cp .env.example .env.local     # then replace the placeholder secrets
docker compose up -d           # skip if you already have PostgreSQL
npm run db:migrate             # creates the tables, services, providers and rules
npm run dev                    # http://localhost:3000
```

| Variable | Required | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | Yes | PostgreSQL connection string |
| `PAYMENT_WEBHOOK_SECRET` | Yes | Signs and verifies webhooks, 16 characters or more |
| `TEST_TOOLS_PASSWORD` | Yes | Opens `/test-tools`, 8 characters or more |
| `SESSION_SECRET` | Yes | Signs the test panel's session cookie, 16 characters or more |
| `CRON_SECRET` | No | Lets the scheduled retry job run |
| `DATABASE_URL_UNPOOLED` | No | Direct connection, used only for migrations |

### Tests

The tests run against a real PostgreSQL database whose name must end in `_test`. It is wiped on every run.

```bash
docker compose exec db createdb -U postgres prowider_test
npm test
```

They cover the rotation order for each service, 20 and 60 simultaneous leads, 20 identical enquiries at once, parallel retries, month rollover, 10 simultaneous copies of one webhook, and the database constraints themselves.

## Deploy

The app is set up for Vercel with a Neon PostgreSQL database.

1. Create a Neon project in **AWS Singapore** (`vercel.json` runs the functions in Singapore, so queries stay fast). Copy the pooled connection string.
2. Import this repository into Vercel.
3. Add the variables from the table above, then deploy.

`npm run vercel-build` applies any new migrations before building, so there is no separate database step. Migrations run in one transaction under an advisory lock, and each file is applied once.

## API

All bodies are JSON. Errors have one shape: `{ "error": { "code", "message", "fields"? } }`.

### `POST /api/leads`

```json
{ "customerName": "Asha Raman", "mobile": "9999999999", "city": "Chennai", "serviceId": 1, "description": "Need help moving" }
```

| Status | Meaning |
| --- | --- |
| 201 | Saved. `allocation.status` is `assigned` (with `providers`) or `pending` (with `reason`) |
| 400 | `validation_failed`, with a message per field |
| 409 | `duplicate_enquiry`: this mobile already enquired about this service |

### `GET /api/dashboard?q=&service=0&pages=1:2,5:3`

Returns totals and all eight providers with their quota and leads. `service=0` means all services. `pages` sets the page per provider. Supports `If-None-Match`, and answers `304` when nothing changed.

### `POST /api/subscribe`

Body: `{ "providerId": 1 }`. Creates a **pending** payment (201), or returns the one already pending (200). It never activates anything.

### `POST /api/webhook/payment-success`

The gateway callback, for both successful and failed payments.

```json
{ "eventId": "evt_12345678", "type": "payment.succeeded", "paymentId": "<uuid>", "amountPaise": 99900, "currency": "INR" }
```

`type` is `payment.succeeded` or `payment.failed`. The header `x-prowider-signature: t=<unix seconds>,v1=<hex>` is required, where `<hex>` is the HMAC-SHA256 of `<t>.<raw body>`:

```bash
BODY='{"eventId":"evt_12345678","type":"payment.succeeded","paymentId":"<uuid>","amountPaise":99900,"currency":"INR"}'
T=$(date +%s)
SIG=$(printf '%s.%s' "$T" "$BODY" | openssl dgst -sha256 -hmac "$PAYMENT_WEBHOOK_SECRET" | awk '{print $NF}')
curl -X POST "$APP_URL/api/webhook/payment-success" -H "x-prowider-signature: t=$T,v1=$SIG" -d "$BODY"
```

| Status | Meaning |
| --- | --- |
| 200 | `outcome` is `activated`, `marked_failed`, `ignored` (payment already settled) or `duplicate` |
| 400 / 404 / 422 | Malformed event / unknown payment / amount does not match |
| 401 | Missing, forged or expired signature |

### Protected routes

| Route | Protection |
| --- | --- |
| `POST`, `DELETE /api/test/session` | Password to sign in |
| `GET /api/test/overview`, `POST /api/test/actions` | Test panel session cookie |
| `GET /api/cron/retry` | `Authorization: Bearer <CRON_SECRET>` |

## Database design

The full schema is in [`db/migrations/001_schema.sql`](db/migrations/001_schema.sql).

| Table | Holds | Rule enforced by the database |
| --- | --- | --- |
| `services`, `providers`, `provider_services` | The 3 services, 8 providers and who offers what | |
| `allocation_rules` | Mandatory and rotation providers for each service | A provider must offer the service it has a rule for |
| `rotation_state` | The last rotation position used for each service | One row per service |
| `leads` | Enquiries, with status and pending reason | `UNIQUE (mobile, service_id)`; a pending lead must have a reason |
| `lead_assignments` | Which provider received which lead | `UNIQUE (lead_id, provider_id)`; only slots 1 to 3 |
| `quota_cycles` | Leads used per provider per period | `CHECK (used BETWEEN 0 AND quota)`; `UNIQUE (payment_id)` |
| `notifications` | One email per assignment, with attempts and last error | `UNIQUE (assignment_id)` |
| `subscriptions`, `payments` | Subscription state and payment records | One active subscription and one pending payment per provider |
| `payment_events` | Every genuine gateway event | `event_id` is the primary key |
| `webhook_deliveries` | Every webhook call, including rejected ones | |

A deferred constraint trigger runs at `COMMIT` and rejects any transaction that leaves an assigned lead without exactly three assignments. A partial allocation cannot be saved, even by faulty code.

## Lead distribution

The rules live in `allocation_rules`, not in code. For each lead, [`allocation.ts`](src/lib/allocation.ts):

1. Loads the service's rules and this month's quotas.
2. Checks the mandatory providers. If one is inactive or full, the lead stays **pending** with the reason, and nothing else changes.
3. Fills the remaining places by round robin, starting after the last position used and skipping providers that are inactive or full. If too few are available, the lead stays pending.
4. Saves the three assignments, quota counts, rotation position and notification records together.

For Service 1 the order is (2, 3), (4, 2), (3, 4), then it repeats, so every three leads give Providers 2, 3 and 4 two leads each. The position is stored, so a restart does not affect it.

Pending leads are retried, oldest first, from the test panel or by the daily job.

## Concurrency

- **One transaction.** Saving the enquiry and allocating it commit together or not at all.
- **Row locks.** An allocation locks its lead, then the service's rotation row, then the provider rows in id order, using `SELECT ... FOR UPDATE`. Simultaneous leads for one service queue up, and each sees the quotas left by the one before. The fixed order prevents deadlocks between services that share providers. If the database still reports one, the transaction is retried up to three times in total.
- **Constraints as the last word.** Duplicates are decided by the unique constraint through `INSERT ... ON CONFLICT`, not by checking first, so there is no gap between check and insert.
- **Atomic counters.** `used = used + 1` under a `CHECK` constraint cannot pass the quota.

A failed insert still uses up an id in PostgreSQL, so lead numbers can skip after a rejected duplicate.

## Webhook security and duplicate events

- The signature is an HMAC-SHA256 over the timestamp and **raw** body, compared in constant time before the body is parsed. Signatures over five minutes old are rejected, which limits replays.
- The amount and currency must match the stored payment.
- The event id is inserted in the **same transaction** as its effects. A repeat hits the primary key and changes nothing. If two copies arrive together, the second waits for the first and is then seen as a duplicate.
- A payment settles only once, so a different event for the same payment is recorded as `ignored`.
- `quota_cycles.payment_id` is unique, so the database also refuses a second reset for one payment.
- Duplicates are answered with `200` and `"duplicate": true`. Their effects are rejected, but an error status would make a real gateway keep resending.

The test panel's payment buttons pass signed requests directly to the same handler function that serves the public URL.

## Failed notifications

Notification records are written in the same transaction as the assignments (the outbox pattern) and sent after it commits, so a mail failure cannot undo a lead. Failures are stored with the error and attempt count. A retry only touches `notifications`, so it cannot create assignments, and `FOR UPDATE SKIP LOCKED` stops two workers from sending the same one. A notification left half-sent by a crash can be claimed again after a minute, so in that rare case an email could go out twice.

## Live updates

The dashboard polls every two seconds while visible, every ten in the background, and at once when you return to the tab. I chose polling over WebSockets because serverless functions cannot hold connections open for long. An unchanged dashboard costs an empty `304`.

## Project structure

```
db/migrations/     Schema and seed data, in plain SQL
scripts/           Migration runner
src/app/           Pages and API routes (thin: validate, call lib, respond)
src/components/    React components
src/lib/           Business logic: allocation, leads, payments, notifications
tests/             Unit tests, and integration tests against PostgreSQL
```

## Assumptions and limits

- **Quota after payment.** "Reset to 10" starts a new quota period, so a provider who pays can receive 10 more leads in the same month. Months follow Indian time.
- **Subscriptions and eligibility.** The brief does not make a subscription a condition for receiving leads, so only active status and quota decide.
- **Pending leads after payment.** They are not assigned automatically, so the reset to 10 is easy to see. Use **Retry pending allocations**.
- **Email is simulated.** `sendLeadEmail` in `src/lib/notifications.ts` is the one function to replace with a real provider.
- **The dashboard has no login**, as the brief allows. A real version would need one, because it shows customers' mobile numbers. Use made-up details when testing.
- **No rate limiting** on public endpoints. A real version would add it.
