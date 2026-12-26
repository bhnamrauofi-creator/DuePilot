# DuePilot

DuePilot is a lightweight receivables follow-up workspace for freelancers, small service businesses, and small agencies. It helps you track already-issued invoices, record payments, see what is still owed, and prepare follow-up messages.

This repository contains the Phase 1 MVP. The product scope is limited to receivables follow-up. It is not a quote tool, an accounting system, or a payment processor.

## What is implemented

- Email/password accounts with Better Auth (scrypt password hashing and database-backed sessions).
- One workspace per owner. All reads and writes are scoped to the signed-in owner's workspace on the server.
- Customer management: create, list, update, and remove customers that have no invoices.
- Manual invoices: customer, invoice number, currency, total, issue date, due date, notes. Edit and delete are limited by payment history.
- Payment ledger (`invoice_payments`), append-only:
  - `receipt` (positive), `reversal` (negative, linked to a receipt), `reversal_correction` (positive, linked to a reversal).
  - Database triggers reject `UPDATE`, `DELETE`, and `TRUNCATE` on the ledger.
  - Server-side transactional checks with a row lock on the invoice. Partial and full payments, partial and full reversals, and partial or full corrections are validated against the outstanding balance.
  - Idempotency key per workspace prevents duplicate submissions. A repeated key returns the original entry; a reused key with different data returns 409.
- Balances are always derived from ledger rows. Monetary values are integer minor units (for example, USD 12.34 is stored as `1234`). Different currencies are never added together.
- Overdue tracking with days late.
- Follow-up tasks with due dates, done/reopen, and optional invoice link.
- Reminder templates (friendly, overdue, final) rendered deterministically on the server, with copy support and a `mailto:` draft link. DuePilot never sends email.
- Manual follow-up notes and automatic activity history.
- Workspace JSON export (customers, invoices with balances, ledger, tasks, templates, activity; no auth data).
- Health check at `GET /api/health`.

## Not included in the MVP

Quotes or proposals, full accounting, online payments, bank feeds, automatic email delivery or marketing, AI text, CSV import, subscription billing, cryptocurrency, schedulers, push notifications, multi-user/team access, and non-English UI.

## Stack and runtime

- Next.js 16.5.3 (App Router), React 19, TypeScript 5.9.
- Node.js: the container image uses **Node.js 26.15.1 (Active LTS, "Lithium")**. The local workspace runs Node.js 24.22.1 (Maintenance LTS). Liara's NextJS platform currently offers Node 20, 22, and 24 only, so deployment uses Liara's **Docker platform** with the official `node:26.15.1-alpine` image. The image tag exists on Docker Hub (checked 26 December 2026). The Docker image was not built locally because Docker is not available in this workspace.
- PostgreSQL 16/17-compatible SQL. Verified against **real PostgreSQL 17.10** (via `embedded-postgres`) and against PGlite. Liara supports PostgreSQL 13–18. Use PostgreSQL 16.14 or 17.10 on Liara.
- Drizzle ORM 0.45.4 with versioned SQL migrations in `drizzle/`.
- Better Auth 1.7.32 with the Drizzle adapter and `pg`.
- Vitest 5.1.2 for unit and API integration tests.

## Local setup

Requirements: Node.js 24 or newer (Node 26.15.1 preferred), npm 11, and a PostgreSQL database.

```bash
npm ci
cp .env.example .env
# Edit .env with a real DATABASE_URL and a random BETTER_AUTH_SECRET
npm run db:migrate
npm run dev
```

Open `http://localhost:3000`.

Generate a secret with `openssl rand -base64 32`.

No Docker is needed for local testing. `npm run dev` and `npm run db:migrate` work with any local PostgreSQL 16/17. For a local server without Docker, `node scripts/local-postgres.mjs` starts PostgreSQL 17.10 on `127.0.0.1:55432` with data in `.local/pgdata` and prints a `DATABASE_URL`. The `embedded-postgres` package is a devDependency for this purpose; if npm blocks its postinstall script, run `node node_modules/@embedded-postgres/linux-x64/scripts/hydrate-symlinks.js` once.

### Environment variables

| Name | Required | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | Yes | PostgreSQL connection string. On Liara, use the private-network connection string for the database. |
| `BETTER_AUTH_SECRET` | Yes in production | Secret for signing sessions/cookies. At least 32 random bytes. The app refuses to start auth in production without it. |
| `BETTER_AUTH_URL` | Yes in production | Public base URL of the app, for example `https://duepilot.liara.run`. |
| `DATABASE_SSL` | No | Set to `true` if the database needs SSL. Liara private network does not require it. |
| `DATABASE_POOL_MAX` | No | Maximum `pg` pool size. Default `5`. |
| `PORT` | No | Listen port. Default `3000`. |
| `MIGRATIONS_FOLDER` | No | Folder with SQL migrations. Default `./drizzle`. |

No email provider variables exist yet. See "Launch blockers".

### Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | Next.js development server on `0.0.0.0:3000`. |
| `npm run build` | Production build. Does not need a database connection. |
| `npm run start` | Applies pending migrations with `scripts/migrate.mjs`, then starts Next.js. |
| `npm run lint` | ESLint (Next.js core-web-vitals + TypeScript rules). |
| `npm run typecheck` | TypeScript check with `tsc --noEmit`. |
| `npm test` | Vitest unit tests, PGlite API tests, and real PostgreSQL integration tests. |
| `npm run db:migrate` | Applies pending SQL migrations from `drizzle/`. |
| `npm run db:generate` | Generates a new SQL migration from `src/db/schema.ts` after a schema change. |

## Database, migrations, and ledger rules

Schema: `src/db/schema.ts`. Initial migration: `drizzle/0000_init.sql` (generated with Drizzle Kit, then extended with the append-only triggers).

Tables:

- Better Auth: `user`, `session`, `account`, `verification`.
- Workspace: `workspaces` (one per owner, unique `owner_id`), `customers`, `invoices`, `invoice_payments`, `follow_up_tasks`, `reminder_templates`, `activities`.

Important constraints:

- `invoices.total_minor` is `bigint` in JS-safe integer range, positive; currency must match `^[A-Z]{3}$`; due date cannot be before issue date; invoice number is unique per workspace.
- `invoice_payments` checks the sign of `amount_minor` by kind and requires links for reversals/corrections. Triggers `invoice_payments_no_update_delete` and `invoice_payments_no_truncate` block mutation. There is no edit or delete endpoint for payments.
- Invoices with payment history cannot be deleted. Customers with invoices cannot be deleted. The currency cannot change after a payment exists. The invoice total cannot drop below the recorded paid amount.
- Draft invoice edits are logged as activity. Payments, reversals, and corrections are logged as activity inside the same transaction.
- `summarizeInvoice` computes paid, outstanding, status, and days overdue. Dashboard groups only within the same currency.

### Running migrations safely

1. Take a database backup before any migration on production (requires Liara's Silver bundle or higher; see below).
2. Apply migrations as a separate release step, or let `npm run start` do it before the server starts. The runner uses Drizzle's `migrate`, records applied migrations, and skips them on later starts.
3. On Liara, a failed migration exits the start command. The release does not serve traffic. Keep migrations additive and backwards compatible so the previous release can still run if you roll back.
4. Never edit a migration that has already been applied. Add a new migration.
5. Run `npm run db:generate -- --name=<change>` after schema edits, then review the generated SQL before committing.

`npm run start` runs migrations on every start by design (single-instance MVP). If you later run several instances, move migrations to a one-off release job instead.

## Authentication and email

Better Auth is configured with email/password only (`/api/auth/[...all]`). Passwords are hashed with Better Auth's default scrypt. Sessions are stored in the `session` table and sent as HTTP-only, SameSite=Lax cookies (Secure in production).

**No email provider is connected.** Sign-up, sign-in, and sign-out work locally and in tests. Email verification is switched off (`requireEmailVerification: false`) because there is no way to deliver a verification message. Password reset and verification email delivery are **not implemented or tested** and are a launch blocker. They must be added with an eligible email provider and tested with real delivery before launch.

## API routes

All data routes require a signed-in session and scope every query to the owner's workspace. Unauthorized requests return 401. Resources from another workspace return 404.

| Route | Methods |
| --- | --- |
| `/api/auth/[...all]` | Better Auth (sign-up, sign-in, sign-out, session) |
| `/api/health` | GET |
| `/api/me` | GET (creates the workspace and seed templates on first use) |
| `/api/dashboard` | GET |
| `/api/customers` | GET, POST |
| `/api/customers/[id]` | GET, PATCH, DELETE |
| `/api/invoices` | GET, POST |
| `/api/invoices/[id]` | GET, PATCH, DELETE |
| `/api/invoices/[id]/payments` | GET, POST (ledger entry) |
| `/api/tasks` | GET (`?due=today` or `?due=overdue`), POST |
| `/api/tasks/[id]` | PATCH, DELETE |
| `/api/templates?invoiceId=...` | GET (raw templates, or rendered for one invoice with `mailto:`) |
| `/api/activities` | GET (`?invoiceId=...`), POST (manual note) |
| `/api/export` | GET (JSON attachment) |

Payment POST body: `{ "kind": "receipt" | "reversal" | "reversal_correction", "amountMinor": <positive integer>, "idempotencyKey": "<8-100 chars>", "reversesPaymentId": "<uuid, for reversal/correction>", "note": "..." }`.

## Tests

```bash
npm test
```

Test files:

- `tests/ledger.test.ts`: balance and overdue calculations, currency separation, template rendering, mailto building, append-only validation rules.
- `tests/api.test.ts`: auth sign-up/sign-in/401, customer and invoice CRUD and validation, full/partial payments, reversals and corrections, duplicate idempotency keys, concurrent duplicate requests, concurrent different payments that would overdraw, database triggers blocking updates/deletes, overdue tracking, follow-up tasks, activity history, templates, workspace isolation, dashboard currency separation, export, health check, malformed IDs, and oversized/malformed JSON.
- `tests/postgres.integration.test.ts`: starts a real PostgreSQL 17.10 server, runs the Drizzle migrations (and runs them again to prove idempotency), starts the production Next.js server with a real `DATABASE_URL`, and tests auth/sessions/cookies, customer/invoice flows, partial/full payments, reversals/corrections, idempotency, true concurrent overdraw and duplicate requests, append-only triggers, workspace isolation, templates, tasks, activity, currency separation, export, malformed IDs, and restart without data duplication.

The API tests use an in-process **PGlite** database (PostgreSQL compiled to WebAssembly) with the same migration SQL. The PostgreSQL integration test uses the real `pg` driver and a real PostgreSQL 17.10 server (not PGlite). Neither test uses Liara. The test databases are not production databases.

### Phase 1.5 validation (26 December 2026)

- `npm test`: **44 tests passed** (22 API/PGlite, 15 ledger unit, 7 real PostgreSQL 17.10 integration).
- `npm run lint`, `npm run typecheck`, `npm run build`: passed.
- Browser audit with Playwright (Chromium) against a local production server and real PostgreSQL: landing, sign-up, login, logout, invalid login, session persistence, unauthorized redirect, dashboard empty/populated, customers (create/edit/delete blocked with invoices), invoices (create, overdue, partial/full payments, reversals, corrections), follow-ups (create/done/reopen/filter), activity, templates (copy + mailto), export, desktop and mobile layouts. Screenshots are in `screenshots/`.
- Bugs fixed from the audit: fast sign-up/login submits before hydration could send the password in the query string (fixed by disabling the submit button until hydrated and using `method="post"`); the mobile dashboard overflowed horizontally by 5 px (fixed with `minmax(0, 1fr)` grid tracks); pluralization (`1 invoice`, `1 customer`); malformed non-UUID IDs returned 500 on PostgreSQL (now 404/400); oversized JSON returned 400 on some routes (now 413); malformed JSON returns 400.
- Security hardening: production CSP and HSTS headers, sanitized error logging, 64 KB JSON body limit, pool error listener, generic invalid-login error. Live checks: cross-origin auth POST returns 403 `INVALID_ORIGIN`; unauthenticated APIs return 401; 70 KB body returns 413. `npm audit` reports 4 moderate advisories from `esbuild` through the dev-only `drizzle-kit` toolchain; no production runtime advisory was found. Better Auth's built-in rate limiter returned 429 during repeated sign-ups.
- Production artifact check: the standalone output (`.next/standalone`, static files, migrations, `drizzle-orm`) ran with real PostgreSQL on a pruned, non-root filesystem layout (47 MB), served `/api/health` and sign-in, and exited cleanly on SIGTERM. `scripts/perf-bench.mjs` measured, on a local production server with 100 customers, 500 invoices and 1,000 ledger entries: dashboard median 10.5 ms, invoice list 17.7 ms, invoice ledger 5.3 ms, export 67 ms.
- **Docker is not installed in this workspace**, so the Dockerfile was not built or run as a container. Docker Hub has the `node:26.15.1-alpine` tag (HTTP 200).

## Liara deployment preparation

See [docs/liara-deployment.md](docs/liara-deployment.md) for verified Liara facts, costs, eligibility, deployment steps, health checks, backups, rollback, and credentials.

Summary:

- Liara account registration requires email, password, a Persian-letters full name, an Iranian national code (10–12 digits), and an Iranian mobile number. Verification is required before creating services. This fits an Iran-resident individual, but **the account must be created and verified by the owner**. No account or resource was created in Phase 1.
- Docker platform with `Dockerfile` (Node 26.15.1 Active LTS) and `liara.json` (app `duepilot`, platform `docker`, port 3000, build location `germany`).
- Build location `germany` affects only the image build (package downloads and image push). Production runtime and database run in Iran.
- Minimum cost: app "Earth" plan 750,000 toman/month plus PostgreSQL "Earth" plan 750,000 toman/month = **1,500,000 toman/month**, billed hourly (1,041 + 1,041 toman/hour). A backup-capable database bundle (Silver or higher) costs extra; the public pricing page does not show its price.
- No deployment was run and no paid resource was created.

## Launch blockers

1. Liara account, verification, app, database, and API token do not exist yet. Deployment needs owner approval and secrets.
2. No email provider. Email verification and password reset delivery do not work.
3. Database backups need a paid Liara Silver (or higher) database bundle. Bronze has no backup.
4. The Docker image has not been built or run as a container, and nothing has run on Liara. The standalone production bundle was run locally against real PostgreSQL 17.10.
5. Custom domain and SSL were not configured. The default `liara.run` address does not need a purchased domain.
6. Performance and reachability of an Iran-hosted app for customers in the United States, United Kingdom, Canada, and Australia are untested. This is a product risk, not a code issue.
7. Custom-domain email deliverability and the chosen email provider must be tested before launch. See `docs/liara-deployment.md` for options (Liara Email free tier: 100 emails/month, 10/day; paid plans; third-party providers were not confirmed eligible for an Iran-based operator).
