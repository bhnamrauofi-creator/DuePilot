# DuePilot — Liara deployment guide (prepared, not executed)

Checked against official Liara documentation, the Liara CLI npm package, the Liara OpenAPI repository, and the Liara pricing page on 26 December 2026. Nothing in this guide was executed against a Liara account. No account, app, database, domain, or paid resource exists yet.

## 1. Eligibility and account registration (verified)

Liara is an Iran-based cloud provider. Its console signs in with an email address or phone number registered on the account. The personal account registration endpoint (`POST https://api.liara.ir/v1/register`) requires:

- email and password
- `fullname` (Persian letters and spaces only)
- `nationalCode` (10 to 12 digits)
- `phone` (Iranian mobile, `09XXXXXXXXX`)

The account must be verified (email and phone) before services or API tokens can be created. Source: <https://developers.liara.ir/platform-auth/registration/create-an-account.md>, <https://docs.liara.ir/dbaas/postgresql/quick-setup/>.

Result: an individual residing and operating in Iran is eligible in principle, but registration **requires Iranian identity details and Iranian mobile verification**. The owner must create and verify the account in the Liara console. The Agent must not create the account, invent details, or request the owner's national code or phone in chat. If the owner cannot satisfy the national code or mobile requirement, Liara registration is blocked; tell the Agent before deployment.

API tokens: created in the Liara console (or via API). The docs say tokens expire after 30 days by default and stop working after a password change or reset. Use a dedicated token for deployment and rotate it when needed.

## 2. Technical compatibility (verified)

| Requirement | Liara support | Decision |
| --- | --- | --- |
| Next.js App Router + TypeScript | Liara has a NextJS platform; docs require projects made with `create-next-app`. Node versions offered: 20, 22 (default), 24. | Runtime is Next.js 16.5.3 App Router with TypeScript. The NextJS platform lacks Node 26, so use the **Docker platform**. |
| Node.js Active LTS | Official Node.js schedule: Node 26.15.1 "Lithium" is Active LTS; Node 24 is Maintenance LTS since 20 October 2026. Liara's NextJS platform does not offer 26. | `Dockerfile` uses `node:26.15.1-alpine` (Docker Hub tag exists, HTTP 200 checked). Liara Docker platform builds a project Dockerfile automatically. |
| PostgreSQL + Drizzle ORM | Liara PostgreSQL DBaaS offers versions 18.4, 17.10, 16.14, 15.18, 14.23, 13.23 and older. Version is fixed at creation. Connection uses `pg` / connection URI; Liara documents `pg` with Next.js. | Create PostgreSQL **16.14** (or 17.10). Use `DATABASE_URL` from the private-network connection page. Drizzle migrations run over `pg`. |
| Runtime and database location | Build location can be `iran` or `germany`. The docs describe build location as the place where packages are downloaded and the image is built/pushed. The app runs on Liara servers. Pricing page: all plans are located in Iran. | **Production runtime is in Iran. Database is in Iran.** `build.location: germany` affects only the image build. It does not move the app, the database, or customer data out of Iran. |
| Database network | DBaaS databases live in a private network. Apps in the same network use the DB hostname without internet exposure. | Create one private network (for example `duepilot-net`) and put both app and database in it. Use the private-network URI from the DB connection page. |
| Docker build | Liara Docker platform builds the `Dockerfile` in the project root and stores the image in the private registry. | `Dockerfile` + `liara.json` provided. Image not built in this workspace (no Docker). |

## 3. Cost (checked 26 December 2026, prices in Iranian toman)

From <https://liara.ir/pricing/>:

- Platform (PaaS) minimum plan "Earth" (زمین): **750,000 toman/month**; hourly **1,041 toman**; 0.512 GB RAM, 0.5 vCPU, 5 GB SSD.
- Database (DBaaS) minimum plan "Earth" (زمین): **750,000 toman/month**; hourly **1,041 toman**; 0.512 GB RAM, 0.5 vCPU, 5 GB SSD.
- **Minimum for a continuously running app + database: 1,500,000 toman/month** (about 50,000 toman/day; hourly 2,082 toman total). That is roughly the minimum for always-on service; 0.5 GB RAM is tight for a Next.js build/runtime, and "Mars" (1 GB RAM, 1 vCPU; 1,300,000 toman/month) may be needed for the app. Budget 1,500,000–2,050,000 toman/month before backups.
- Database backups: **Bronze bundle has no automatic or manual backups**. **Silver** adds daily automatic backup (7 days), up to 2 manual backups per hour, and 45 GB backup space. Gold adds hourly, weekly, and monthly backups. The public pricing page does not show the Silver/Gold bundle price; check it in the Liara console before provisioning. A backup-capable database means the real minimum is above 1,500,000 toman/month.
- App bundle: Bronze allows 20 deploys/day and no backup space. Silver/Gold add more deploys, backup space, logs, etc. Rollback requires bundle plan support (see below); confirm the plan in the console.
- Traffic: download bandwidth is billed (2,500 toman per GB on IaaS; check PaaS pricing notes), upload is free. No traffic charge is expected at MVP volume, but it is not zero-cost by contract.
- No free tier is confirmed. The Liara homepage mentions 500,000 toman initial credit for new users; do not depend on it.
- A custom domain is optional. The default `<app-name>.liara.run` address needs no domain purchase. If a domain is bought later, it is an extra cost and needs owner approval.

Prices can change. Confirm in the console before purchase.

## 4. Operations and features (verified)

- **Environment variables**: CLI `liara env set KEY=value ... --app=<app> --api-token=<token>` or API "Set environment variables" (`PUT`). Liara docs state setting env vars replaces the full list and redeploys a successful release. Send all variables together each time. Values are stored in Liara, never in git.
- **Health check**: `GET /api/health` checks `select 1` on PostgreSQL and returns 200 `{status:"ok"}` or 503. The Dockerfile declares a HEALTHCHECK. Configure the same path in any Liara health check if available.
- **SSL / custom domain**: Liara gives free one-click SSL for custom domains with automatic renewal, after DNS records (ALIAS/CNAME, TXT, CNAME for DNS-01) are added. Default `liara.run` subdomain is provided. Not configured in Phase 1; no domain purchased.
- **Backups / restore**: Automated and manual DB backups per bundle plan (see cost). Manual backup: console or `liara db backup create -n <db> --api-token=...`; list/download via CLI or API. Restore via `pg_restore` per Liara docs, or create a new database from a backup using the DBaaS API (`backupSourceId`). No backup was taken in Phase 1.
- **Monitoring**: console shows resource usage and events; API exposes current resource usage, background operations, and app logs. No external uptime monitor is configured.
- **Deployment / rollback**: Liara docs and API support zero-downtime deployment and rollback by redeploying an earlier successful release (API: "Roll back to a release", within the last 6 months, with the environment variables it had). Rollback needs bundle-plan support. The CLI v9.7.0 help lists no rollback command (there is no `liara release` command); use the console or REST API for rollback. The API/CLI capabilities were verified from docs and `--help` output, not executed.
- **CLI in Freebuff**: `npx --yes @liara/cli` runs in the workspace on Node 24.22.1 and reports `@liara/cli/9.7.0`. Verified commands by `--help`: `liara app create`, `liara db create`, `liara env set`, `liara deploy`, `liara db backup create`. Options include `--api-token`, `--build-location=iran|germany`, `--platform`, `--port`, `--app`.
- **REST API**: base `https://api.liara.ir`, `Authorization: Bearer <api-token>`. The OpenAPI repo and docs list endpoints for account, apps, env vars, source upload, releases, rollback, domains, logs, metrics, databases, and backups. Use the API for rollback and any operation the CLI lacks.

## 5. Files prepared in the repository

- `Dockerfile`: Node 26.15.1 Active LTS, installs dependencies with `npm ci`, builds, runs `npm run start` (migrate, then `next start` on port 3000). Uses Alpine; installs `libc6-compat`.
- `.dockerignore`: keeps `node_modules`, `.next`, `.git`, `.env*`, tests, and docs out of the image build.
- `liara.json`: app name `duepilot`, platform `docker`, port `3000`, build location `germany`, no disks.
- `scripts/migrate.mjs`: Drizzle migration runner using `DATABASE_URL`. Also exposed as `npm run db:migrate`.
- `.env.example`: list of required variables (no real secrets).

`liara.json` uses `"platform": "docker"`, `"app": "duepilot"`. `duepilot` may already be taken as a Liara app name; if so, change the app name in `liara.json` and the commands. App names must be unique across Liara.

## 6. Deployment steps (after explicit owner approval and secret setup)

The Agent must not run these until the owner approves and provides the secret. Do not paste tokens into chat or commit them.

1. Owner: create and verify the Liara account in the console (needs email, password, Persian full name, national code, Iranian mobile).
2. Owner: create an API token in the Liara console. Save it in Freebuff **Project settings → Secrets** as `LIARA_API_TOKEN`. The Agent will use the secret environment variable, never a chat value.
3. Agent (with approval): verify the token and list options:
   ```bash
   npx --yes @liara/cli account ls --api-token="$LIARA_API_TOKEN"
   npx --yes @liara/cli plan ls --api-token="$LIARA_API_TOKEN"
   npx --yes @liara/cli network list --api-token="$LIARA_API_TOKEN"
   ```
   Record plan IDs and create or choose a private network.
4. Agent (with approval): create the database (PostgreSQL 16.14, Earth plan, Bronze or Silver bundle; Silver+ if backups are approved):
   ```bash
   npx --yes @liara/cli db create -t postgres -v 16.14 -n duepilot-db \
     --plan <db-plan-id> --feature-plan <bronze|silver> --network <network-name> \
     --api-token="$LIARA_API_TOKEN"
   ```
   Read the private-network connection details from the console/API. Use `DATABASE_URL=postgresql://root:<password>@<host>:<port>/postgres` (exact values from Liara). Never commit or echo the password.
5. Agent (with approval): create the app on the Docker platform (Earth or Mars plan, same private network):
   ```bash
   npx --yes @liara/cli app create -a duepilot --platform docker \
     --plan <app-plan-id> --feature-plan <bundle> --network <network-name> \
     --api-token="$LIARA_API_TOKEN"
   ```
6. Agent: set environment variables (all at once; replaces the list):
   ```bash
   npx --yes @liara/cli env set --app=duepilot \
     DATABASE_URL="<private-network-uri>" \
     BETTER_AUTH_SECRET="<random-32+-bytes>" \
     BETTER_AUTH_URL="https://duepilot.liara.run" \
     NODE_ENV="production" \
     --api-token="$LIARA_API_TOKEN"
   ```
   Generate `BETTER_AUTH_SECRET` with `openssl rand -base64 32`. Do not print it after saving.
7. Agent: deploy (build runs in Germany; runtime runs in Iran):
   ```bash
   npx --yes @liara/cli deploy --app=duepilot --platform=docker \
     --build-location=germany --port=3000 \
     --api-token="$LIARA_API_TOKEN"
   ```
   `npm run start` runs `node scripts/migrate.mjs` before Next.js starts. If the migration fails, the release does not start. Check build logs and release state.
8. Verify: `curl -fsS https://duepilot.liara.run/api/health` must return `{"status":"ok","database":"up"}`. Then create a test account in the browser and check customers, invoices, payments, tasks, templates, and export. These checks have not been done yet.
9. Optional: attach a custom domain, add DNS records, and enable SSL in the console.

## 7. Rollback procedure

- Application: use the Liara console or API to roll back to an earlier successful release. The API redeploys that release with its previous environment variables; bundle plan must support rollback.
- Database: keep migrations additive/backwards compatible. Before a risky release, take a manual backup. Restore with Liara's documented restore procedure or create a new database from the backup and point `DATABASE_URL` to it.
- Because `invoice_payments` is append-only, no migration may rewrite or delete ledger rows. Do not run destructive SQL against production.

## 8. Credentials needed later

- `LIARA_API_TOKEN` in Freebuff Project settings → Secrets (owner action).
- Database password and connection URI will come from Liara after the database exists; store them as app environment variables in Liara and in Freebuff secrets if local commands need them. Never put them in git or chat.
- No email provider credentials yet; email delivery remains a launch blocker.

## 9. Not verified in Phase 1

- Liara account registration with the owner's real details.
- Any Liara API/CLI call against an account.
- Docker image build and container run.
- Real PostgreSQL 16 on Liara, private-network connection, migrations on Liara.
- Application reachability and latency from target customer markets.
- Browser rendering and interaction of the UI.
- Backup/restore, rollback, SSL, custom domain, and monitoring in the console.
