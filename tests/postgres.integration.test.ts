/**
 * Real PostgreSQL integration test.
 *
 * This test starts an actual PostgreSQL 17.10 server (embedded-postgres),
 * applies the real SQL migrations with scripts/migrate.mjs, starts the built
 * Next.js production server with DATABASE_URL, and talks to it over HTTP using
 * the production pg driver. It is not PGlite and not a mock.
 */
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import EmbeddedPostgres from "embedded-postgres";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const ROOT = process.cwd();
const MIGRATION_SCRIPT = join(ROOT, "scripts/migrate.mjs");

type ServerHandle = { child: ChildProcess; output: string[] };

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        server.close();
        reject(new Error("Could not get a free port."));
        return;
      }
      const { port } = address;
      server.close(() => resolve(port));
    });
  });
}

function startNextServer(port: number, env: Record<string, string>): ServerHandle {
  const output: string[] = [];
  const child = spawn(process.execPath, [join(ROOT, "node_modules/next/dist/bin/next"), "start", "-H", "127.0.0.1", "-p", String(port)], {
    cwd: ROOT,
    env: { ...process.env, ...env, NODE_ENV: "production", NEXT_TELEMETRY_DISABLED: "1" } as NodeJS.ProcessEnv,
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout?.on("data", (chunk: Buffer) => output.push(chunk.toString()));
  child.stderr?.on("data", (chunk: Buffer) => output.push(chunk.toString()));
  return { child, output };
}

async function waitForHealth(baseUrl: string, server: ServerHandle, timeoutMs = 30000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (server.child.exitCode !== null) {
      throw new Error(`Next server exited early (${server.child.exitCode}):\n${server.output.join("")}`);
    }
    try {
      const response = await fetch(`${baseUrl}/api/health`);
      if (response.ok) return;
    } catch {
      // Server not ready yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`Next server did not become healthy:\n${server.output.join("")}`);
}

function runMigrations(databaseUrl: string): string {
  return execFileSync(process.execPath, [MIGRATION_SCRIPT], {
    cwd: ROOT,
    env: { ...process.env, DATABASE_URL: databaseUrl, NODE_ENV: "production", DATABASE_SSL: "false" },
    encoding: "utf8",
    timeout: 30000,
  });
}

let postgres: EmbeddedPostgres;
let dataDir: string;
let pgPort: number;
let appPort: number;
let server: ServerHandle;
let databaseUrl: string;
let baseUrl: string;
let adminClient: pg.Client;
let userCounter = 0;

async function stopServer(handle: ServerHandle): Promise<void> {
  if (handle.child.exitCode !== null) return;
  handle.child.kill("SIGTERM");
  await new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      handle.child.kill("SIGKILL");
      resolve();
    }, 5000);
    handle.child.once("exit", () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

beforeAll(async () => {
  if (!existsSync(join(ROOT, ".next", "BUILD_ID"))) {
    execFileSync("npm", ["run", "build"], { cwd: ROOT, stdio: "ignore", timeout: 180000 });
  }
  dataDir = mkdtempSync(join(tmpdir(), "duepilot-pg-"));
  pgPort = await freePort();
  postgres = new EmbeddedPostgres({
    databaseDir: dataDir,
    port: pgPort,
    user: "duepilot",
    password: "duepilot_test_only",
    persistent: false,
    onLog: () => {},
    onError: () => {},
  });
  await postgres.initialise();
  await postgres.start();
  await postgres.createDatabase("duepilot");
  databaseUrl = `postgresql://duepilot:duepilot_test_only@127.0.0.1:${pgPort}/duepilot`;

  // Apply migrations twice to prove idempotency on an empty real database.
  const firstRun = runMigrations(databaseUrl);
  const secondRun = runMigrations(databaseUrl);
  expect(firstRun).toContain("Database migrations are up to date.");
  expect(secondRun).toContain("Database migrations are up to date.");

  adminClient = new pg.Client({ connectionString: databaseUrl });
  await adminClient.connect();

  appPort = await freePort();
  baseUrl = `http://127.0.0.1:${appPort}`;
  server = startNextServer(appPort, {
    DATABASE_URL: databaseUrl,
    BETTER_AUTH_SECRET: "integration-test-secret-please-change-32-chars",
    BETTER_AUTH_URL: baseUrl,
    DATABASE_SSL: "false",
  });
  await waitForHealth(baseUrl, server);
}, 120000);

afterAll(async () => {
  if (server) await stopServer(server);
  if (adminClient) await adminClient.end().catch(() => undefined);
  if (postgres) await postgres.stop().catch(() => undefined);
  if (dataDir) rmSync(dataDir, { recursive: true, force: true });
});

type RequestOptions = { method?: string; cookie?: string; body?: unknown; headers?: Record<string, string> };

function request(path: string, options: RequestOptions = {}): Promise<Response> {
  const headers = new Headers(options.headers ?? {});
  if (options.cookie) headers.set("cookie", options.cookie);
  if (options.body !== undefined) headers.set("content-type", "application/json");
  headers.set("origin", baseUrl);
  return fetch(`${baseUrl}${path}`, {
    method: options.method ?? "GET",
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
    redirect: "manual",
  });
}

function getCookie(response: Response): string {
  const cookies = typeof response.headers.getSetCookie === "function" ? response.headers.getSetCookie() : [];
  return cookies
    .filter(Boolean)
    .map((c) => c.split(";")[0])
    .join("; ");
}

async function signUp(name = "Real PG Owner"): Promise<{ cookie: string; email: string; setCookies: string[] }> {
  userCounter += 1;
  const email = `pg-owner-${userCounter}-${Date.now()}@duepilot.test`;
  // Better Auth's built-in production rate limit is keyed by IP.
  // Use a unique client IP per test account so the suite can create several users.
  const response = await request("/api/auth/sign-up/email", {
    method: "POST",
    headers: { "x-forwarded-for": `198.51.100.${userCounter}` },
    body: { name, email, password: "correct-horse-battery" },
  });
  expect(response.status, await response.clone().text()).toBe(200);
  const setCookies = typeof response.headers.getSetCookie === "function" ? response.headers.getSetCookie() : [];
  const cookie = getCookie(response);
  expect(cookie).toContain("better-auth");
  const me = await request("/api/me", { cookie });
  expect(me.status).toBe(200);
  return { cookie, email, setCookies };
}

async function createCustomer(cookie: string, name = "Acme Studio", email = "billing@acme.test"): Promise<{ id: string }> {
  const response = await request("/api/customers", {
    method: "POST",
    cookie,
    body: { name, email, company: "Acme", phone: "555-0100", notes: "Net 30" },
  });
  expect(response.status, await response.clone().text()).toBe(201);
  return ((await response.json()) as { customer: { id: string } }).customer;
}

async function createInvoice(
  cookie: string,
  customerId: string,
  overrides: Partial<{ invoiceNumber: string; currency: string; totalMinor: number; issueDate: string; dueDate: string }> = {},
): Promise<{ id: string; invoiceNumber: string }> {
  const today = new Date().toISOString().slice(0, 10);
  const response = await request("/api/invoices", {
    method: "POST",
    cookie,
    body: {
      customerId,
      invoiceNumber: overrides.invoiceNumber ?? `INV-${Math.floor(Math.random() * 1_000_000)}`,
      currency: overrides.currency ?? "USD",
      totalMinor: overrides.totalMinor ?? 10000,
      issueDate: overrides.issueDate ?? today,
      dueDate: overrides.dueDate ?? today,
      notes: "Integration invoice",
    },
  });
  expect(response.status, await response.clone().text()).toBe(201);
  return ((await response.json()) as { invoice: { id: string; invoiceNumber: string } }).invoice;
}

function pay(cookie: string, invoiceId: string, body: Record<string, unknown>): Promise<Response> {
  return request(`/api/invoices/${invoiceId}/payments`, { method: "POST", cookie, body });
}

describe("real PostgreSQL integration", () => {
  it("reports PostgreSQL 17 and applies migrations once", async () => {
    const version = await adminClient.query<{ version: string }>("select version()");
    expect(version.rows[0].version).toContain("PostgreSQL 17.10");
    const migrations = await adminClient.query<{ count: string }>('select count(*)::text as count from drizzle.__drizzle_migrations');
    expect(migrations.rows[0].count).toBe("1");
    const tables = await adminClient.query<{ table_name: string }>(
      "select table_name from information_schema.tables where table_schema = 'public' order by table_name",
    );
    const names = tables.rows.map((r) => r.table_name);
    for (const expected of ["user", "session", "account", "verification", "workspaces", "customers", "invoices", "invoice_payments", "follow_up_tasks", "reminder_templates", "activities"]) {
      expect(names).toContain(expected);
    }
    const health = await request("/api/health");
    expect(health.status).toBe(200);
    expect(await health.json()).toEqual({ status: "ok", database: "up" });
  });

  it("registers, logs in, validates sessions, signs out, and sets safe cookies", async () => {
    const { email, setCookies, cookie } = await signUp("Ada Real");
    const sessionCookie = setCookies.find((c) => c.includes("better-auth"));
    expect(sessionCookie).toBeTruthy();
    expect(sessionCookie?.toLowerCase()).toContain("httponly");
    expect(sessionCookie?.toLowerCase()).toContain("samesite=lax");
    expect(sessionCookie?.toLowerCase()).toContain("secure");

    // Stored password is a hash, not plaintext.
    const accounts = await adminClient.query<{ password: string }>("select password from account where user_id = (select id from \"user\" where email = $1)", [email]);
    expect(accounts.rows[0].password).toBeTruthy();
    expect(accounts.rows[0].password).not.toContain("correct-horse-battery");
    expect(accounts.rows[0].password.length).toBeGreaterThan(32);

    // Session row exists.
    const sessions = await adminClient.query<{ token: string }>("select token from session where user_id = (select id from \"user\" where email = $1)", [email]);
    expect(sessions.rows).toHaveLength(1);

    // Unauth access is blocked.
    expect((await request("/api/me")).status).toBe(401);
    expect((await request("/api/customers")).status).toBe(401);

    // Wrong password fails; right password creates a new session.
    const wrong = await request("/api/auth/sign-in/email", { method: "POST", body: { email, password: "wrong-password-123" } });
    expect(wrong.ok).toBe(false);
    const signIn = await request("/api/auth/sign-in/email", { method: "POST", body: { email, password: "correct-horse-battery" } });
    expect(signIn.status).toBe(200);
    const freshCookie = getCookie(signIn);
    expect(freshCookie).toContain("better-auth");
    expect((await request("/api/me", { cookie: freshCookie })).status).toBe(200);

    // Session invalidation on sign-out.
    const signOut = await request("/api/auth/sign-out", { method: "POST", cookie: freshCookie, body: {} });
    expect(signOut.status).toBe(200);
    expect((await request("/api/me", { cookie: freshCookie })).status).toBe(401);

    // The original signup cookie is still valid because it is a different session.
    expect((await request("/api/me", { cookie })).status).toBe(200);

    // Expired session is rejected.
    await adminClient.query("update session set expires_at = now() - interval '1 day' where user_id = (select id from \"user\" where email = $1)", [email]);
    expect((await request("/api/me", { cookie })).status).toBe(401);
  });

  it("handles customers, invoices, partial and full payments, overdue state, and validation", async () => {
    const { cookie } = await signUp();
    const customer = await createCustomer(cookie);
    const patch = await request(`/api/customers/${customer.id}`, { method: "PATCH", cookie, body: { company: "Acme Group" } });
    expect(patch.status).toBe(200);
    expect(((await patch.json()) as { customer: { company: string } }).customer.company).toBe("Acme Group");

    const tenDaysAgo = new Date(Date.now() - 10 * 86_400_000).toISOString().slice(0, 10);
    const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
    const invoice = await createInvoice(cookie, customer.id, { totalMinor: 10000, issueDate: tenDaysAgo, dueDate: yesterday });

    const detail = await request(`/api/invoices/${invoice.id}`, { cookie });
    expect(detail.status).toBe(200);
    const detailBody = (await detail.json()) as { invoice: { status: string; daysOverdue: number; outstandingMinor: number } };
    expect(detailBody.invoice.status).toBe("overdue");
    expect(detailBody.invoice.daysOverdue).toBeGreaterThanOrEqual(1);
    expect(detailBody.invoice.outstandingMinor).toBe(10000);

    // Invalid input is rejected with 400, not a database error.
    const badAmount = await request("/api/invoices", {
      method: "POST",
      cookie,
      body: { customerId: customer.id, invoiceNumber: "BAD-1", currency: "USD", totalMinor: -5, issueDate: tenDaysAgo, dueDate: yesterday },
    });
    expect(badAmount.status).toBe(400);
    const badCurrency = await request("/api/invoices", {
      method: "POST",
      cookie,
      body: { customerId: customer.id, invoiceNumber: "BAD-2", currency: "usd!", totalMinor: 100, issueDate: tenDaysAgo, dueDate: yesterday },
    });
    expect(badCurrency.status).toBe(400);
    const badDate = await request("/api/invoices", {
      method: "POST",
      cookie,
      body: { customerId: customer.id, invoiceNumber: "BAD-3", currency: "USD", totalMinor: 100, issueDate: "2026-02-31", dueDate: yesterday },
    });
    expect(badDate.status).toBe(400);

    const receipt1 = await pay(cookie, invoice.id, { kind: "receipt", amountMinor: 4000, idempotencyKey: `pg-receipt-1-${Date.now()}` });
    expect(receipt1.status).toBe(201);
    const body1 = (await receipt1.json()) as { invoice: { paidMinor: number; outstandingMinor: number; status: string } };
    expect(body1.invoice).toMatchObject({ paidMinor: 4000, outstandingMinor: 6000, status: "overdue" });

    const overpay = await pay(cookie, invoice.id, { kind: "receipt", amountMinor: 6001, idempotencyKey: `pg-over-${Date.now()}` });
    expect(overpay.status).toBe(400);

    const receipt2 = await pay(cookie, invoice.id, { kind: "receipt", amountMinor: 6000, idempotencyKey: `pg-receipt-2-${Date.now()}` });
    expect(receipt2.status).toBe(201);
    const body2 = (await receipt2.json()) as { invoice: { paidMinor: number; outstandingMinor: number; status: string; daysOverdue: number } };
    expect(body2.invoice).toMatchObject({ paidMinor: 10000, outstandingMinor: 0, status: "paid", daysOverdue: 0 });
  });

  it("handles reversals, corrections, duplicate prevention, and true concurrent payments", async () => {
    const { cookie } = await signUp();
    const customer = await createCustomer(cookie);
    const invoice = await createInvoice(cookie, customer.id, { totalMinor: 10000 });
    const receipt = await pay(cookie, invoice.id, { kind: "receipt", amountMinor: 6000, idempotencyKey: `pg-r-${Date.now()}` });
    const receiptId = ((await receipt.json()) as { payment: { id: string } }).payment.id;

    // Duplicate idempotency key.
    const key = `pg-dup-${Date.now()}`;
    const first = await pay(cookie, invoice.id, { kind: "receipt", amountMinor: 1000, idempotencyKey: key });
    expect(first.status).toBe(201);
    const firstId = ((await first.json()) as { payment: { id: string } }).payment.id;
    const duplicate = await pay(cookie, invoice.id, { kind: "receipt", amountMinor: 1000, idempotencyKey: key });
    expect(duplicate.status).toBe(200);
    const duplicateBody = (await duplicate.json()) as { replayed: boolean; payment: { id: string }; invoice: { paidMinor: number } };
    expect(duplicateBody.replayed).toBe(true);
    expect(duplicateBody.payment.id).toBe(firstId);
    expect(duplicateBody.invoice.paidMinor).toBe(7000);

    // Reversal and correction.
    const reversal = await pay(cookie, invoice.id, { kind: "reversal", amountMinor: 2000, reversesPaymentId: receiptId, idempotencyKey: `pg-rev-${Date.now()}` });
    expect(reversal.status).toBe(201);
    const reversalBody = (await reversal.json()) as { payment: { id: string; amountMinor: number }; invoice: { paidMinor: number; outstandingMinor: number } };
    expect(reversalBody.payment.amountMinor).toBe(-2000);
    expect(reversalBody.invoice).toMatchObject({ paidMinor: 5000, outstandingMinor: 5000 });
    const overReverse = await pay(cookie, invoice.id, { kind: "reversal", amountMinor: 4001, reversesPaymentId: receiptId, idempotencyKey: `pg-rev-over-${Date.now()}` });
    expect(overReverse.status).toBe(400);
    const correction = await pay(cookie, invoice.id, { kind: "reversal_correction", amountMinor: 500, reversesPaymentId: reversalBody.payment.id, idempotencyKey: `pg-corr-${Date.now()}` });
    expect(correction.status).toBe(201);
    expect(((await correction.json()) as { invoice: { paidMinor: number; outstandingMinor: number } }).invoice).toMatchObject({ paidMinor: 5500, outstandingMinor: 4500 });
    const overCorrect = await pay(cookie, invoice.id, { kind: "reversal_correction", amountMinor: 1501, reversesPaymentId: reversalBody.payment.id, idempotencyKey: `pg-corr-over-${Date.now()}` });
    expect(overCorrect.status).toBe(400);

    // Two different concurrent payments that together exceed the balance: only one may succeed.
    const raceInvoice = await createInvoice(cookie, customer.id, { totalMinor: 10000 });
    const [a, b] = await Promise.all([
      pay(cookie, raceInvoice.id, { kind: "receipt", amountMinor: 6000, idempotencyKey: `pg-race-a-${Date.now()}` }),
      pay(cookie, raceInvoice.id, { kind: "receipt", amountMinor: 6000, idempotencyKey: `pg-race-b-${Date.now()}` }),
    ]);
    const statuses = [a.status, b.status].sort((x, y) => x - y);
    expect(statuses[0]).toBe(201);
    expect(statuses[1]).toBe(400);
    const ledger = (await (await request(`/api/invoices/${raceInvoice.id}/payments`, { cookie })).json()) as { invoice: { paidMinor: number; outstandingMinor: number }; payments: unknown[] };
    expect(ledger.payments).toHaveLength(1);
    expect(ledger.invoice).toMatchObject({ paidMinor: 6000, outstandingMinor: 4000 });

    // Two concurrent identical payments with the same key: one entry, both succeed.
    const key2 = `pg-race-dup-${Date.now()}`;
    const [c, d] = await Promise.all([
      pay(cookie, raceInvoice.id, { kind: "receipt", amountMinor: 4000, idempotencyKey: key2 }),
      pay(cookie, raceInvoice.id, { kind: "receipt", amountMinor: 4000, idempotencyKey: key2 }),
    ]);
    expect([c.status, d.status].sort()).toEqual([200, 201]);
    const raceLedger = (await (await request(`/api/invoices/${raceInvoice.id}/payments`, { cookie })).json()) as { invoice: { paidMinor: number; outstandingMinor: number }; payments: unknown[] };
    expect(raceLedger.payments).toHaveLength(2);
    expect(raceLedger.invoice).toMatchObject({ paidMinor: 10000, outstandingMinor: 0 });
  });

  it("enforces constraints and append-only triggers directly in PostgreSQL", async () => {
    const { cookie } = await signUp();
    const customer = await createCustomer(cookie);
    const invoice = await createInvoice(cookie, customer.id, { totalMinor: 5000 });
    const receipt = await pay(cookie, invoice.id, { kind: "receipt", amountMinor: 1000, idempotencyKey: `pg-trigger-${Date.now()}` });
    const paymentId = ((await receipt.json()) as { payment: { id: string } }).payment.id;

    await expect(adminClient.query("update invoice_payments set amount_minor = 1 where id = $1", [paymentId])).rejects.toThrow(/append-only/);
    await expect(adminClient.query("delete from invoice_payments where id = $1", [paymentId])).rejects.toThrow(/append-only/);
    await expect(adminClient.query("truncate invoice_payments")).rejects.toThrow(/append-only/);
    await expect(
      adminClient.query(
        "insert into invoice_payments (workspace_id, invoice_id, kind, amount_minor, idempotency_key, created_by) values ((select workspace_id from invoices where id = $1), $1, 'reversal', 5, $2, (select created_by from invoice_payments where id = $3))",
        [invoice.id, `bad-${Date.now()}`, paymentId],
      ),
    ).rejects.toThrow(/check constraint/);
    const row = await adminClient.query<{ amount_minor: string; kind: string }>("select amount_minor::text, kind from invoice_payments where id = $1", [paymentId]);
    expect(row.rows[0]).toEqual({ amount_minor: "1000", kind: "receipt" });
  });

  it("isolates workspaces, keeps history/tasks/templates, exports, and separates currencies", async () => {
    const ownerA = await signUp("Owner A");
    const ownerB = await signUp("Owner B");
    const customerA = await createCustomer(ownerA.cookie, "Secret Customer", "ap@secret.test");
    await createCustomer(ownerB.cookie, "Other Customer", "ap@other.test");

    const tenDaysAgo = new Date(Date.now() - 10 * 86_400_000).toISOString().slice(0, 10);
    const threeDaysAgo = new Date(Date.now() - 3 * 86_400_000).toISOString().slice(0, 10);
    const usd = await createInvoice(ownerA.cookie, customerA.id, { invoiceNumber: "USD-1", currency: "USD", totalMinor: 125000, issueDate: tenDaysAgo, dueDate: threeDaysAgo });
    await createInvoice(ownerA.cookie, customerA.id, { invoiceNumber: "EUR-1", currency: "EUR", totalMinor: 5000 });
    const receipt = await pay(ownerA.cookie, usd.id, { kind: "receipt", amountMinor: 25000, idempotencyKey: `pg-iso-${Date.now()}` });
    expect(receipt.status).toBe(201);
    const paymentId = ((await receipt.json()) as { payment: { id: string } }).payment.id;

    // Cross-workspace access with real IDs must fail.
    expect((await request(`/api/customers/${customerA.id}`, { cookie: ownerB.cookie })).status).toBe(404);
    expect((await request(`/api/invoices/${usd.id}`, { cookie: ownerB.cookie })).status).toBe(404);
    expect((await request(`/api/invoices/${usd.id}/payments`, { cookie: ownerB.cookie })).status).toBe(404);
    expect((await request(`/api/invoices/${usd.id}`, { method: "PATCH", cookie: ownerB.cookie, body: { notes: "hijack" } })).status).toBe(404);
    expect((await pay(ownerB.cookie, usd.id, { kind: "receipt", amountMinor: 100, idempotencyKey: `pg-iso-b-${Date.now()}` })).status).toBe(404);
    expect((await request(`/api/templates?invoiceId=${usd.id}`, { cookie: ownerB.cookie })).status).toBe(404);

    // Malformed IDs must not produce 500 errors.
    const badId = await request("/api/invoices/not-a-uuid", { cookie: ownerA.cookie });
    expect([400, 404]).toContain(badId.status);
    const badCustomerId = await request("/api/customers/not-a-uuid", { cookie: ownerA.cookie });
    expect([400, 404]).toContain(badCustomerId.status);
    const badTemplateId = await request("/api/templates?invoiceId=not-a-uuid", { cookie: ownerA.cookie });
    expect([400, 404]).toContain(badTemplateId.status);
    const badActivityId = await request("/api/activities?invoiceId=not-a-uuid", { cookie: ownerA.cookie });
    expect(badActivityId.status).toBeLessThan(500);

    // Templates render deterministically with a mailto draft.
    const templates = await request(`/api/templates?invoiceId=${usd.id}`, { cookie: ownerA.cookie });
    expect(templates.status).toBe(200);
    const templatesBody = (await templates.json()) as { templates: { key: string; subject: string; body: string; mailto: string | null }[] };
    expect(templatesBody.templates).toHaveLength(3);
    const friendly = templatesBody.templates.find((t) => t.key === "friendly");
    expect(friendly?.body).toContain("USD 1,000.00");
    expect(friendly?.body).toContain("Secret Customer");
    expect(friendly?.mailto?.startsWith("mailto:ap%40secret.test?subject=")).toBe(true);

    // Tasks and activity history.
    const today = new Date().toISOString().slice(0, 10);
    const task = await request("/api/tasks", { method: "POST", cookie: ownerA.cookie, body: { title: "Call about USD-1", dueDate: today, invoiceId: usd.id } });
    expect(task.status).toBe(201);
    const taskId = ((await task.json()) as { task: { id: string } }).task.id;
    expect((await request("/api/tasks?due=today", { cookie: ownerA.cookie }).then((r) => r.json()) as { tasks: { id: string }[] }).tasks.map((t) => t.id)).toContain(taskId);
    expect((await request(`/api/tasks/${taskId}`, { method: "PATCH", cookie: ownerA.cookie, body: { status: "done" } })).status).toBe(200);
    const note = await request("/api/activities", { method: "POST", cookie: ownerA.cookie, body: { invoiceId: usd.id, message: "Called customer. Promised payment on Friday." } });
    expect(note.status).toBe(201);
    const history = (await (await request(`/api/activities?invoiceId=${usd.id}`, { cookie: ownerA.cookie })).json()) as { activities: { message: string }[] };
    expect(history.activities.map((a) => a.message)).toContain("Called customer. Promised payment on Friday.");
    expect(history.activities.some((a) => a.message.includes("Payment of USD 250.00"))).toBe(true);

    // Dashboard currency separation.
    const dashboard = (await (await request("/api/dashboard", { cookie: ownerA.cookie })).json()) as {
      outstandingByCurrency: { currency: string; outstandingMinor: number; overdueOutstandingMinor: number }[];
      invoiceCount: number;
    };
    expect(dashboard.invoiceCount).toBe(2);
    expect(dashboard.outstandingByCurrency.find((r) => r.currency === "USD")?.outstandingMinor).toBe(100000);
    expect(dashboard.outstandingByCurrency.find((r) => r.currency === "EUR")?.outstandingMinor).toBe(5000);
    expect(dashboard.outstandingByCurrency.find((r) => r.currency === "USD")?.overdueOutstandingMinor).toBe(100000);

    // Export contains own data only.
    const exportB = (await (await request("/api/export", { cookie: ownerB.cookie })).json()) as { customers: { name: string }[]; invoices: unknown[] };
    expect(exportB.customers.map((c) => c.name)).toEqual(["Other Customer"]);
    expect(JSON.stringify(exportB)).not.toContain("Secret Customer");
    const exportResponse = await request("/api/export", { cookie: ownerA.cookie });
    expect(exportResponse.status).toBe(200);
    expect(exportResponse.headers.get("content-disposition")).toContain("attachment;");
    const exportA = (await exportResponse.json()) as { customers: { name: string }[]; invoices: { id: string; outstandingMinor: number }[]; invoicePayments: { id: string }[] };
    expect(exportA.customers.map((c) => c.name)).toContain("Secret Customer");
    expect(exportA.invoices.find((i) => i.id === usd.id)?.outstandingMinor).toBe(100000);
    expect(exportA.invoicePayments.map((p) => p.id)).toContain(paymentId);

    // Ledger row count must equal one for the receipt (no duplicates).
    const count = await adminClient.query<{ count: string }>("select count(*)::text as count from invoice_payments where invoice_id = $1", [usd.id]);
    expect(count.rows[0].count).toBe("1");
  });

  it("can restart the production server and re-run migrations without duplicating data", async () => {
    const health = await request("/api/health");
    expect(health.status).toBe(200);

    // Re-run migrations on the populated database.
    const rerun = runMigrations(databaseUrl);
    expect(rerun).toContain("Database migrations are up to date.");
    const countsBefore = await adminClient.query<{ invoices: string; payments: string; users: string }>(
      "select (select count(*) from invoices)::text as invoices, (select count(*) from invoice_payments)::text as payments, (select count(*) from \"user\")::text as users",
    );

    // Restart the built Next.js server on the same database.
    await stopServer(server);
    server = startNextServer(appPort, {
      DATABASE_URL: databaseUrl,
      BETTER_AUTH_SECRET: "integration-test-secret-please-change-32-chars",
      BETTER_AUTH_URL: baseUrl,
      DATABASE_SSL: "false",
    });
    await waitForHealth(baseUrl, server);
    const after = await request("/api/health");
    expect(after.status).toBe(200);

    const countsAfter = await adminClient.query<{ invoices: string; payments: string; users: string }>(
      "select (select count(*) from invoices)::text as invoices, (select count(*) from invoice_payments)::text as payments, (select count(*) from \"user\")::text as users",
    );
    expect(countsAfter.rows[0]).toEqual(countsBefore.rows[0]);
    expect(Number(countsAfter.rows[0].invoices)).toBeGreaterThan(0);
    expect(Number(countsAfter.rows[0].payments)).toBeGreaterThan(0);
  });
});
