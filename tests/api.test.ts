import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import { configureDbForTests, type Database } from "@/db";
import { configureAuthForTests, getAuth } from "@/lib/auth";

// Route handlers under test.
import * as meRoute from "@/app/api/me/route";
import * as customersRoute from "@/app/api/customers/route";
import * as customerRoute from "@/app/api/customers/[id]/route";
import * as invoicesRoute from "@/app/api/invoices/route";
import * as invoiceRoute from "@/app/api/invoices/[id]/route";
import * as paymentsRoute from "@/app/api/invoices/[id]/payments/route";
import * as tasksRoute from "@/app/api/tasks/route";
import * as taskRoute from "@/app/api/tasks/[id]/route";
import * as templatesRoute from "@/app/api/templates/route";
import * as activitiesRoute from "@/app/api/activities/route";
import * as dashboardRoute from "@/app/api/dashboard/route";
import * as exportRoute from "@/app/api/export/route";
import * as healthRoute from "@/app/api/health/route";

type Handler = (request: Request, context?: { params: Promise<Record<string, string>> }) => Promise<Response>;

const BASE = "http://localhost:3000";
let testDb: Database;
let client: PGlite;
let userCounter = 0;

async function applyMigrations() {
  const file = readFileSync(resolve(process.cwd(), "drizzle/0000_init.sql"), "utf8");
  const statements = file
    .split("--> statement-breakpoint")
    .map((s) => s.trim())
    .filter(Boolean);
  for (const statement of statements) {
    await client.exec(statement);
  }
}

beforeAll(async () => {
  client = new PGlite();
  testDb = drizzle(client, { schema }) as unknown as Database;
  await applyMigrations();
  configureDbForTests(testDb);
  configureAuthForTests(testDb);
});

function invoke(handler: Handler, request: Request, params?: Record<string, string>): Promise<Response> {
  return params ? handler(request, { params: Promise.resolve(params) }) : handler(request);
}

function req(url: string, options: { method?: string; cookie?: string; body?: unknown } = {}): Request {
  const headers = new Headers();
  if (options.cookie) headers.set("cookie", options.cookie);
  if (options.body !== undefined) headers.set("content-type", "application/json");
  headers.set("origin", BASE);
  return new Request(`${BASE}${url}`, {
    method: options.method ?? "GET",
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
}

function cookieFrom(response: Response): string {
  const cookies = typeof response.headers.getSetCookie === "function" ? response.headers.getSetCookie() : [response.headers.get("set-cookie") ?? ""];
  return cookies
    .filter(Boolean)
    .map((c) => c.split(";")[0])
    .join("; ");
}

async function signUp(name = "Test Owner"): Promise<{ cookie: string; email: string; userId: string }> {
  userCounter += 1;
  const email = `owner${userCounter}-${Date.now()}@duepilot.test`;
  const response = await getAuth().handler(
    req("/api/auth/sign-up/email", {
      method: "POST",
      body: { name, email, password: "correct-horse-battery" },
    }),
  );
  expect(response.ok, `sign-up failed: ${await response.text()}`).toBe(true);
  const cookie = cookieFrom(response);
  expect(cookie).toContain("better-auth");
  const me = await invoke(meRoute.GET as unknown as Handler, req("/api/me", { cookie }));
  expect(me.status).toBe(200);
  const data = (await me.json()) as { user: { id: string }; workspace: { id: string } };
  return { cookie, email, userId: data.user.id };
}

async function createCustomer(cookie: string, name = "Acme Studio", email = "billing@acme.test") {
  const response = await invoke(customersRoute.POST as unknown as Handler, req("/api/customers", { method: "POST", cookie, body: { name, email, company: "Acme", phone: "555-0100", notes: "Net 30" } }));
  expect(response.status).toBe(201);
  return ((await response.json()) as { customer: { id: string; name: string } }).customer;
}

async function createInvoice(
  cookie: string,
  customerId: string,
  overrides: Partial<{ invoiceNumber: string; currency: string; totalMinor: number; issueDate: string; dueDate: string }> = {},
) {
  const today = new Date().toISOString().slice(0, 10);
  const response = await invoke(
    invoicesRoute.POST as unknown as Handler,
    req("/api/invoices", {
      method: "POST",
      cookie,
      body: {
        customerId,
        invoiceNumber: overrides.invoiceNumber ?? `INV-${Math.floor(Math.random() * 1_000_000)}`,
        currency: overrides.currency ?? "USD",
        totalMinor: overrides.totalMinor ?? 10000,
        issueDate: overrides.issueDate ?? today,
        dueDate: overrides.dueDate ?? today,
        notes: "Test invoice",
      },
    }),
  );
  expect(response.status, await response.clone().text()).toBe(201);
  return ((await response.json()) as { invoice: { id: string; invoiceNumber: string; outstandingMinor: number } }).invoice;
}

async function pay(cookie: string, invoiceId: string, body: Record<string, unknown>) {
  return invoke(
    paymentsRoute.POST as unknown as Handler,
    req(`/api/invoices/${invoiceId}/payments`, { method: "POST", cookie, body }),
    { id: invoiceId },
  );
}

describe("auth and authorization", () => {
  it("health check reports database up", async () => {
    const response = await invoke(healthRoute.GET as unknown as Handler, req("/api/health"));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "ok", database: "up" });
  });

  it("creates an account, rejects duplicates, and blocks unauthenticated access", async () => {
    const { email } = await signUp("Ada Owner");
    const duplicate = await getAuth().handler(
      req("/api/auth/sign-up/email", { method: "POST", body: { name: "Ada Again", email, password: "correct-horse-battery" } }),
    );
    expect(duplicate.ok).toBe(false);

    const unauth = await invoke(meRoute.GET as unknown as Handler, req("/api/me"));
    expect(unauth.status).toBe(401);
    const unauthCustomers = await invoke(customersRoute.GET as unknown as Handler, req("/api/customers"));
    expect(unauthCustomers.status).toBe(401);
    const unauthExport = await invoke(exportRoute.GET as unknown as Handler, req("/api/export"));
    expect(unauthExport.status).toBe(401);
  });

  it("signs in with the right password and rejects a wrong one", async () => {
    const { email } = await signUp("Grace Owner");
    const wrong = await getAuth().handler(
      req("/api/auth/sign-in/email", { method: "POST", body: { email, password: "not-the-right-password" } }),
    );
    expect(wrong.ok).toBe(false);
    const right = await getAuth().handler(
      req("/api/auth/sign-in/email", { method: "POST", body: { email, password: "correct-horse-battery" } }),
    );
    expect(right.ok).toBe(true);
    const cookie = cookieFrom(right);
    expect(cookie).toContain("better-auth");
    const me = await invoke(meRoute.GET as unknown as Handler, req("/api/me", { cookie }));
    expect(me.status).toBe(200);
    const body = (await me.json()) as { user: { email: string }; workspace: { id: string } };
    expect(body.user.email).toBe(email);
    expect(body.workspace.id).toBeTruthy();
  });

  it("rejects short passwords", async () => {
    const response = await getAuth().handler(
      req("/api/auth/sign-up/email", { method: "POST", body: { name: "Short", email: `short-${Date.now()}@duepilot.test`, password: "short" } }),
    );
    expect(response.ok).toBe(false);
  });
});

describe("customers and invoices", () => {
  it("creates, lists, updates, and deletes an unused customer", async () => {
    const { cookie } = await signUp();
    const customer = await createCustomer(cookie);
    const list = (await (await invoke(customersRoute.GET as unknown as Handler, req("/api/customers", { cookie }))).json()) as {
      customers: { id: string }[];
    };
    expect(list.customers.map((c) => c.id)).toContain(customer.id);

    const patched = await invoke(
      customerRoute.PATCH as unknown as Handler,
      req(`/api/customers/${customer.id}`, { method: "PATCH", cookie, body: { name: "Acme Studio Ltd", company: "Acme Group" } }),
      { id: customer.id },
    );
    expect(patched.status).toBe(200);
    expect(((await patched.json()) as { customer: { name: string } }).customer.name).toBe("Acme Studio Ltd");

    const removed = await invoke(customerRoute.DELETE as unknown as Handler, req(`/api/customers/${customer.id}`, { method: "DELETE", cookie }), { id: customer.id });
    expect(removed.status).toBe(200);
    const missing = await invoke(customerRoute.GET as unknown as Handler, req(`/api/customers/${customer.id}`, { cookie }), { id: customer.id });
    expect(missing.status).toBe(404);
  });

  it("validates customers and invoice fields", async () => {
    const { cookie } = await signUp();
    const badCustomer = await invoke(customersRoute.POST as unknown as Handler, req("/api/customers", { method: "POST", cookie, body: { name: "" } }));
    expect(badCustomer.status).toBe(400);
    const badEmail = await invoke(customersRoute.POST as unknown as Handler, req("/api/customers", { method: "POST", cookie, body: { name: "X", email: "nope" } }));
    expect(badEmail.status).toBe(400);

    const customer = await createCustomer(cookie);
    const badCurrency = await invoke(
      invoicesRoute.POST as unknown as Handler,
      req("/api/invoices", {
        method: "POST",
        cookie,
        body: { customerId: customer.id, invoiceNumber: "INV-X", currency: "US", totalMinor: 1000, issueDate: "2026-12-01", dueDate: "2026-12-02" },
      }),
    );
    expect(badCurrency.status).toBe(400);
    const badDates = await invoke(
      invoicesRoute.POST as unknown as Handler,
      req("/api/invoices", {
        method: "POST",
        cookie,
        body: { customerId: customer.id, invoiceNumber: "INV-Y", currency: "USD", totalMinor: 1000, issueDate: "2026-12-10", dueDate: "2026-12-01" },
      }),
    );
    expect(badDates.status).toBe(400);
    const fractional = await invoke(
      invoicesRoute.POST as unknown as Handler,
      req("/api/invoices", {
        method: "POST",
        cookie,
        body: { customerId: customer.id, invoiceNumber: "INV-Z", currency: "USD", totalMinor: 10.5, issueDate: "2026-12-01", dueDate: "2026-12-02" },
      }),
    );
    expect(fractional.status).toBe(400);
  });

  it("creates an invoice, blocks customer deletion, and locks currency or total after payments", async () => {
    const { cookie } = await signUp();
    const customer = await createCustomer(cookie);
    const invoice = await createInvoice(cookie, customer.id, { totalMinor: 10000, currency: "USD" });

    const blockedCustomerDelete = await invoke(
      customerRoute.DELETE as unknown as Handler,
      req(`/api/customers/${customer.id}`, { method: "DELETE", cookie }),
      { id: customer.id },
    );
    expect(blockedCustomerDelete.status).toBe(409);

    const receipt = await pay(cookie, invoice.id, { kind: "receipt", amountMinor: 2500, idempotencyKey: `key-${Date.now()}-a` });
    expect(receipt.status).toBe(201);

    const currencyChange = await invoke(
      invoiceRoute.PATCH as unknown as Handler,
      req(`/api/invoices/${invoice.id}`, { method: "PATCH", cookie, body: { currency: "EUR" } }),
      { id: invoice.id },
    );
    expect(currencyChange.status).toBe(409);

    const totalTooLow = await invoke(
      invoiceRoute.PATCH as unknown as Handler,
      req(`/api/invoices/${invoice.id}`, { method: "PATCH", cookie, body: { totalMinor: 2000 } }),
      { id: invoice.id },
    );
    expect(totalTooLow.status).toBe(409);

    const blockedInvoiceDelete = await invoke(invoiceRoute.DELETE as unknown as Handler, req(`/api/invoices/${invoice.id}`, { method: "DELETE", cookie }), { id: invoice.id });
    expect(blockedInvoiceDelete.status).toBe(409);

    const patch = await invoke(
      invoiceRoute.PATCH as unknown as Handler,
      req(`/api/invoices/${invoice.id}`, { method: "PATCH", cookie, body: { totalMinor: 12000, notes: "Adjusted" } }),
      { id: invoice.id },
    );
    expect(patch.status).toBe(200);
    const view = (await patch.json()) as { invoice: { totalMinor: number; paidMinor: number; outstandingMinor: number } };
    expect(view.invoice).toMatchObject({ totalMinor: 12000, paidMinor: 2500, outstandingMinor: 9500 });
  });

  it("deletes an invoice that has no payment history", async () => {
    const { cookie } = await signUp();
    const customer = await createCustomer(cookie);
    const invoice = await createInvoice(cookie, customer.id);
    const response = await invoke(invoiceRoute.DELETE as unknown as Handler, req(`/api/invoices/${invoice.id}`, { method: "DELETE", cookie }), { id: invoice.id });
    expect(response.status).toBe(200);
    const gone = await invoke(invoiceRoute.GET as unknown as Handler, req(`/api/invoices/${invoice.id}`, { cookie }), { id: invoice.id });
    expect(gone.status).toBe(404);
  });
});

describe("payments, reversals, corrections, and idempotency", () => {
  it("records partial and full payments and derives balances", async () => {
    const { cookie } = await signUp();
    const customer = await createCustomer(cookie);
    const invoice = await createInvoice(cookie, customer.id, { totalMinor: 10000 });

    const first = await pay(cookie, invoice.id, { kind: "receipt", amountMinor: 4000, idempotencyKey: `pay-${invoice.id}-1` });
    expect(first.status).toBe(201);
    const firstBody = (await first.json()) as { payment: { amountMinor: number }; invoice: { paidMinor: number; outstandingMinor: number; status: string } };
    expect(firstBody.payment.amountMinor).toBe(4000);
    expect(firstBody.invoice).toMatchObject({ paidMinor: 4000, outstandingMinor: 6000 });

    const overpay = await pay(cookie, invoice.id, { kind: "receipt", amountMinor: 6001, idempotencyKey: `pay-${invoice.id}-2` });
    expect(overpay.status).toBe(400);

    const second = await pay(cookie, invoice.id, { kind: "receipt", amountMinor: 6000, idempotencyKey: `pay-${invoice.id}-3` });
    expect(second.status).toBe(201);
    const secondBody = (await second.json()) as { invoice: { paidMinor: number; outstandingMinor: number; status: string } };
    expect(secondBody.invoice).toMatchObject({ paidMinor: 10000, outstandingMinor: 0, status: "paid" });

    const extra = await pay(cookie, invoice.id, { kind: "receipt", amountMinor: 1, idempotencyKey: `pay-${invoice.id}-4` });
    expect(extra.status).toBe(400);
  });

  it("prevents duplicate submissions with the same request key", async () => {
    const { cookie } = await signUp();
    const customer = await createCustomer(cookie);
    const invoice = await createInvoice(cookie, customer.id, { totalMinor: 10000 });
    const key = `dup-key-${Date.now()}`;
    const first = await pay(cookie, invoice.id, { kind: "receipt", amountMinor: 3000, idempotencyKey: key });
    expect(first.status).toBe(201);
    const firstBody = (await first.json()) as { payment: { id: string }; replayed: boolean };
    expect(firstBody.replayed).toBe(false);

    const second = await pay(cookie, invoice.id, { kind: "receipt", amountMinor: 3000, idempotencyKey: key });
    expect(second.status).toBe(200);
    const secondBody = (await second.json()) as { payment: { id: string }; replayed: boolean; invoice: { paidMinor: number } };
    expect(secondBody.replayed).toBe(true);
    expect(secondBody.payment.id).toBe(firstBody.payment.id);
    expect(secondBody.invoice.paidMinor).toBe(3000);

    const conflict = await pay(cookie, invoice.id, { kind: "receipt", amountMinor: 3001, idempotencyKey: key });
    expect(conflict.status).toBe(409);
  });

  it("handles two identical concurrent submissions with one ledger entry", async () => {
    const { cookie } = await signUp();
    const customer = await createCustomer(cookie);
    const invoice = await createInvoice(cookie, customer.id, { totalMinor: 10000 });
    const key = `concurrent-dup-${Date.now()}`;
    const [a, b] = await Promise.all([
      pay(cookie, invoice.id, { kind: "receipt", amountMinor: 2500, idempotencyKey: key }),
      pay(cookie, invoice.id, { kind: "receipt", amountMinor: 2500, idempotencyKey: key }),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 201]);
    const bodies = ([await a.json(), await b.json()] as { payment: { id: string } }[]);
    expect(bodies[0].payment.id).toBe(bodies[1].payment.id);
    const ledger = (await (await invoke(paymentsRoute.GET as unknown as Handler, req(`/api/invoices/${invoice.id}/payments`, { cookie }), { id: invoice.id })).json()) as {
      invoice: { paidMinor: number };
      payments: unknown[];
    };
    expect(ledger.payments).toHaveLength(1);
    expect(ledger.invoice.paidMinor).toBe(2500);
  });

  it("does not overdraw an invoice when two different payments arrive at the same time", async () => {
    const { cookie } = await signUp();
    const customer = await createCustomer(cookie);
    const invoice = await createInvoice(cookie, customer.id, { totalMinor: 10000 });
    const [a, b] = await Promise.all([
      pay(cookie, invoice.id, { kind: "receipt", amountMinor: 6000, idempotencyKey: `race-a-${Date.now()}` }),
      pay(cookie, invoice.id, { kind: "receipt", amountMinor: 6000, idempotencyKey: `race-b-${Date.now()}` }),
    ]);
    const statuses = [a.status, b.status].sort((x, y) => x - y);
    expect(statuses[0]).toBe(201);
    expect(statuses[1]).toBeGreaterThanOrEqual(400);
    const ledger = (await (
      await invoke(paymentsRoute.GET as unknown as Handler, req(`/api/invoices/${invoice.id}/payments`, { cookie }), { id: invoice.id })
    ).json()) as { invoice: { paidMinor: number; outstandingMinor: number }; payments: unknown[] };
    expect(ledger.payments).toHaveLength(1);
    expect(ledger.invoice.paidMinor).toBe(6000);
    expect(ledger.invoice.outstandingMinor).toBe(4000);
  });

  it("records partial and full reversals, then corrections", async () => {
    const { cookie } = await signUp();
    const customer = await createCustomer(cookie);
    const invoice = await createInvoice(cookie, customer.id, { totalMinor: 10000 });
    const receipt = await pay(cookie, invoice.id, { kind: "receipt", amountMinor: 6000, idempotencyKey: `rev-r-${Date.now()}` });
    const receiptId = ((await receipt.json()) as { payment: { id: string } }).payment.id;

    const reverse1 = await pay(cookie, invoice.id, {
      kind: "reversal",
      amountMinor: 2000,
      reversesPaymentId: receiptId,
      idempotencyKey: `rev-1-${Date.now()}`,
      note: "Bank return",
    });
    expect(reverse1.status).toBe(201);
    const reverse1Body = (await reverse1.json()) as { payment: { id: string; amountMinor: number }; invoice: { paidMinor: number; outstandingMinor: number } };
    expect(reverse1Body.payment.amountMinor).toBe(-2000);
    expect(reverse1Body.invoice).toMatchObject({ paidMinor: 4000, outstandingMinor: 6000 });

    const overReverse = await pay(cookie, invoice.id, { kind: "reversal", amountMinor: 4001, reversesPaymentId: receiptId, idempotencyKey: `rev-over-${Date.now()}` });
    expect(overReverse.status).toBe(400);

    const correction = await pay(cookie, invoice.id, {
      kind: "reversal_correction",
      amountMinor: 500,
      reversesPaymentId: reverse1Body.payment.id,
      idempotencyKey: `corr-1-${Date.now()}`,
    });
    expect(correction.status).toBe(201);
    const correctionBody = (await correction.json()) as { payment: { amountMinor: number }; invoice: { paidMinor: number; outstandingMinor: number } };
    expect(correctionBody.payment.amountMinor).toBe(500);
    expect(correctionBody.invoice).toMatchObject({ paidMinor: 4500, outstandingMinor: 5500 });

    const overCorrect = await pay(cookie, invoice.id, {
      kind: "reversal_correction",
      amountMinor: 1501,
      reversesPaymentId: reverse1Body.payment.id,
      idempotencyKey: `corr-over-${Date.now()}`,
    });
    expect(overCorrect.status).toBe(400);

    const wrongTarget = await pay(cookie, invoice.id, {
      kind: "reversal",
      amountMinor: 100,
      reversesPaymentId: reverse1Body.payment.id,
      idempotencyKey: `rev-wrong-${Date.now()}`,
    });
    expect(wrongTarget.status).toBe(400);
  });

  it("keeps the payment ledger append-only at the database level", async () => {
    const { cookie } = await signUp();
    const customer = await createCustomer(cookie);
    const invoice = await createInvoice(cookie, customer.id, { totalMinor: 5000 });
    const receipt = await pay(cookie, invoice.id, { kind: "receipt", amountMinor: 1000, idempotencyKey: `append-${Date.now()}` });
    expect(receipt.status).toBe(201);
    const paymentId = ((await receipt.json()) as { payment: { id: string } }).payment.id;

    async function expectBlocked(query: Promise<unknown>) {
      let failed = false;
      try {
        await query;
      } catch (error) {
        failed = true;
        const detail = `${(error as Error).message} ${(error as { cause?: Error }).cause?.message ?? ""}`;
        expect(detail).toMatch(/append-only/);
      }
      expect(failed, "database mutation must be rejected").toBe(true);
    }
    await expectBlocked(testDb.execute(sql`update invoice_payments set amount_minor = 1 where id = ${paymentId}`));
    await expectBlocked(testDb.execute(sql`delete from invoice_payments where id = ${paymentId}`));

    const ledger = (await (await invoke(paymentsRoute.GET as unknown as Handler, req(`/api/invoices/${invoice.id}/payments`, { cookie }), { id: invoice.id })).json()) as {
      payments: { id: string; amountMinor: number }[];
    };
    expect(ledger.payments).toHaveLength(1);
    expect(ledger.payments[0].amountMinor).toBe(1000);
  });
});

describe("overdue tracking, follow-ups, templates, and history", () => {
  it("marks overdue invoices and counts days late", async () => {
    const { cookie } = await signUp();
    const customer = await createCustomer(cookie);
    const now = Date.now();
    const yesterday = new Date(now - 86_400_000).toISOString().slice(0, 10);
    const tenDaysAgo = new Date(now - 10 * 86_400_000).toISOString().slice(0, 10);
    const invoice = await createInvoice(cookie, customer.id, { totalMinor: 5000, issueDate: tenDaysAgo, dueDate: yesterday });
    const list = (await (await invoke(invoicesRoute.GET as unknown as Handler, req("/api/invoices", { cookie }))).json()) as {
      invoices: { id: string; status: string; daysOverdue: number }[];
    };
    const row = list.invoices.find((i) => i.id === invoice.id);
    expect(row?.status).toBe("overdue");
    expect(row?.daysOverdue).toBeGreaterThanOrEqual(1);

    const paid = await pay(cookie, invoice.id, { kind: "receipt", amountMinor: 5000, idempotencyKey: `overdue-pay-${Date.now()}` });
    expect(paid.status).toBe(201);
    const after = (await paid.json()) as { invoice: { status: string; daysOverdue: number } };
    expect(after.invoice.status).toBe("paid");
    expect(after.invoice.daysOverdue).toBe(0);
  });

  it("creates tasks, filters due tasks, and keeps manual notes in history", async () => {
    const { cookie } = await signUp();
    const customer = await createCustomer(cookie);
    const invoice = await createInvoice(cookie, customer.id, { totalMinor: 7000 });
    const today = new Date().toISOString().slice(0, 10);
    const created = await invoke(
      tasksRoute.POST as unknown as Handler,
      req("/api/tasks", { method: "POST", cookie, body: { title: "Call about INV", dueDate: today, invoiceId: invoice.id } }),
    );
    expect(created.status).toBe(201);
    const taskId = ((await created.json()) as { task: { id: string } }).task.id;

    const dueToday = (await (await invoke(tasksRoute.GET as unknown as Handler, req("/api/tasks?due=today", { cookie }))).json()) as {
      tasks: { id: string; status: string }[];
    };
    expect(dueToday.tasks.map((t) => t.id)).toContain(taskId);

    const done = await invoke(taskRoute.PATCH as unknown as Handler, req(`/api/tasks/${taskId}`, { method: "PATCH", cookie, body: { status: "done" } }), { id: taskId });
    expect(done.status).toBe(200);
    expect(((await done.json()) as { task: { status: string } }).task.status).toBe("done");

    const reopen = await invoke(taskRoute.PATCH as unknown as Handler, req(`/api/tasks/${taskId}`, { method: "PATCH", cookie, body: { status: "open" } }), { id: taskId });
    expect(((await reopen.json()) as { task: { status: string } }).task.status).toBe("open");

    const note = await invoke(
      activitiesRoute.POST as unknown as Handler,
      req("/api/activities", { method: "POST", cookie, body: { invoiceId: invoice.id, message: "Called customer. Promised payment on Friday." } }),
    );
    expect(note.status).toBe(201);

    const history = (await (await invoke(activitiesRoute.GET as unknown as Handler, req(`/api/activities?invoiceId=${invoice.id}`, { cookie }))).json()) as {
      activities: { message: string; type: string }[];
    };
    const messages = history.activities.map((a) => a.message);
    expect(messages).toContain("Called customer. Promised payment on Friday.");
    expect(messages.some((m) => m.includes("Follow-up task completed"))).toBe(true);

    const removed = await invoke(taskRoute.DELETE as unknown as Handler, req(`/api/tasks/${taskId}`, { method: "DELETE", cookie }), { id: taskId });
    expect(removed.status).toBe(200);
  });

  it("renders deterministic reminder templates and a mailto draft", async () => {
    const { cookie } = await signUp();
    const customer = await createCustomer(cookie, "Northwind Co.", "ap@northwind.test");
    const tenDaysAgo = new Date(Date.now() - 10 * 86_400_000).toISOString().slice(0, 10);
    const threeDaysAgo = new Date(Date.now() - 3 * 86_400_000).toISOString().slice(0, 10);
    const invoice = await createInvoice(cookie, customer.id, { totalMinor: 125000, issueDate: tenDaysAgo, dueDate: threeDaysAgo });
    const receipt = await pay(cookie, invoice.id, { kind: "receipt", amountMinor: 25000, idempotencyKey: `tpl-${Date.now()}` });
    expect(receipt.status).toBe(201);

    const response = await invoke(templatesRoute.GET as unknown as Handler, req(`/api/templates?invoiceId=${invoice.id}`, { cookie }));
    expect(response.status).toBe(200);
    const data = (await response.json()) as {
      invoice: { outstandingMinor: number; customerEmail: string };
      templates: { key: string; subject: string; body: string; mailto: string | null }[];
    };
    expect(data.invoice.outstandingMinor).toBe(100000);
    expect(data.templates).toHaveLength(3);
    const friendly = data.templates.find((t) => t.key === "friendly");
    expect(friendly?.subject).toContain(invoice.invoiceNumber);
    expect(friendly?.body).toContain("USD 1,000.00");
    expect(friendly?.body).toContain("Northwind Co.");
    expect(friendly?.body).not.toContain("{{");
    expect(friendly?.mailto?.startsWith("mailto:ap%40northwind.test?subject=")).toBe(true);

    const missing = await invoke(templatesRoute.GET as unknown as Handler, req(`/api/templates?invoiceId=${invoice.id}`, { cookie: (await signUp()).cookie }));
    expect(missing.status).toBe(404);
  });
});

describe("workspace isolation, dashboard, and export", () => {
  it("keeps another owner out of every resource", async () => {
    const ownerA = await signUp("Owner A");
    const ownerB = await signUp("Owner B");
    const customer = await createCustomer(ownerA.cookie, "Secret Customer", "secret@acme.test");
    const invoice = await createInvoice(ownerA.cookie, customer.id, { totalMinor: 9000 });
    const receipt = await pay(ownerA.cookie, invoice.id, { kind: "receipt", amountMinor: 1000, idempotencyKey: `iso-${Date.now()}` });
    expect(receipt.status).toBe(201);

    const bCustomers = (await (await invoke(customersRoute.GET as unknown as Handler, req("/api/customers", { cookie: ownerB.cookie }))).json()) as {
      customers: unknown[];
    };
    expect(bCustomers.customers).toHaveLength(0);

    const bGetCustomer = await invoke(customerRoute.GET as unknown as Handler, req(`/api/customers/${customer.id}`, { cookie: ownerB.cookie }), { id: customer.id });
    expect(bGetCustomer.status).toBe(404);
    const bPatchCustomer = await invoke(customerRoute.PATCH as unknown as Handler, req(`/api/customers/${customer.id}`, { method: "PATCH", cookie: ownerB.cookie, body: { name: "Hijack" } }), { id: customer.id });
    expect(bPatchCustomer.status).toBe(404);
    const bGetInvoice = await invoke(invoiceRoute.GET as unknown as Handler, req(`/api/invoices/${invoice.id}`, { cookie: ownerB.cookie }), { id: invoice.id });
    expect(bGetInvoice.status).toBe(404);
    const bPatchInvoice = await invoke(invoiceRoute.PATCH as unknown as Handler, req(`/api/invoices/${invoice.id}`, { method: "PATCH", cookie: ownerB.cookie, body: { notes: "x" } }), { id: invoice.id });
    expect(bPatchInvoice.status).toBe(404);
    const bPayment = await pay(ownerB.cookie, invoice.id, { kind: "receipt", amountMinor: 100, idempotencyKey: `iso-b-${Date.now()}` });
    expect(bPayment.status).toBe(404);
    const bTemplates = await invoke(templatesRoute.GET as unknown as Handler, req(`/api/templates?invoiceId=${invoice.id}`, { cookie: ownerB.cookie }));
    expect(bTemplates.status).toBe(404);

    const bExport = (await (await invoke(exportRoute.GET as unknown as Handler, req("/api/export", { cookie: ownerB.cookie }))).json()) as {
      customers: unknown[];
      invoices: unknown[];
      invoicePayments: unknown[];
      activities: unknown[];
    };
    expect(bExport.customers).toHaveLength(0);
    expect(bExport.invoices).toHaveLength(0);
    expect(bExport.invoicePayments).toHaveLength(0);
    expect(JSON.stringify(bExport)).not.toContain("Secret Customer");

    const aExport = (await (await invoke(exportRoute.GET as unknown as Handler, req("/api/export", { cookie: ownerA.cookie }))).json()) as {
      customers: { name: string }[];
      invoices: { id: string; outstandingMinor: number }[];
      invoicePayments: unknown[];
      activities: unknown[];
      exportedBy: { email: string };
      workspace: { ownerId: string };
    };
    expect(aExport.customers.map((c) => c.name)).toContain("Secret Customer");
    expect(aExport.invoices.find((i) => i.id === invoice.id)?.outstandingMinor).toBe(8000);
    expect(aExport.invoicePayments).toHaveLength(1);
    expect(aExport.exportedBy.email).toBe(ownerA.email);
    expect(aExport.workspace.ownerId).toBe(ownerA.userId);

    const raw = JSON.stringify(aExport).toLowerCase();
    expect(raw).not.toContain("password");
    expect(raw).not.toContain("session");
    expect(raw).not.toContain("account_id");
  });

  it("separates currencies on the dashboard", async () => {
    const { cookie } = await signUp();
    const customer = await createCustomer(cookie);
    const usd = await createInvoice(cookie, customer.id, { invoiceNumber: "USD-1", currency: "USD", totalMinor: 10000 });
    await createInvoice(cookie, customer.id, { invoiceNumber: "EUR-1", currency: "EUR", totalMinor: 5000 });
    const paid = await pay(cookie, usd.id, { kind: "receipt", amountMinor: 4000, idempotencyKey: `dash-${Date.now()}` });
    expect(paid.status).toBe(201);

    const dash = (await (await invoke(dashboardRoute.GET as unknown as Handler, req("/api/dashboard", { cookie }))).json()) as {
      outstandingByCurrency: { currency: string; outstandingMinor: number; overdueOutstandingMinor: number }[];
      customerCount: number;
      invoiceCount: number;
    };
    expect(dash.invoiceCount).toBe(2);
    expect(dash.customerCount).toBe(1);
    const usdRow = dash.outstandingByCurrency.find((r) => r.currency === "USD");
    const eurRow = dash.outstandingByCurrency.find((r) => r.currency === "EUR");
    expect(usdRow?.outstandingMinor).toBe(6000);
    expect(eurRow?.outstandingMinor).toBe(5000);
    expect(dash.outstandingByCurrency).toHaveLength(2);
  });

  it("returns an attachment header on export and keeps the database healthy", async () => {
    const { cookie } = await signUp();
    const response = await invoke(exportRoute.GET as unknown as Handler, req("/api/export", { cookie }));
    expect(response.status).toBe(200);
    expect(response.headers.get("content-disposition")).toContain("attachment; filename=\"duepilot-export-");
    const health = await invoke(healthRoute.GET as unknown as Handler, req("/api/health"));
    expect(health.status).toBe(200);
  });
});

describe("hardening and malformed input", () => {
  it("returns 404 or 400, never 500, for malformed resource ids and query ids", async () => {
    const { cookie } = await signUp();
    const bad = "not-a-uuid";
    const pathCalls: Promise<Response>[] = [
      invoke(customerRoute.GET as unknown as Handler, req(`/api/customers/${bad}`, { cookie }), { id: bad }),
      invoke(customerRoute.PATCH as unknown as Handler, req(`/api/customers/${bad}`, { method: "PATCH", cookie, body: { name: "X" } }), { id: bad }),
      invoke(customerRoute.DELETE as unknown as Handler, req(`/api/customers/${bad}`, { method: "DELETE", cookie }), { id: bad }),
      invoke(invoiceRoute.GET as unknown as Handler, req(`/api/invoices/${bad}`, { cookie }), { id: bad }),
      invoke(invoiceRoute.PATCH as unknown as Handler, req(`/api/invoices/${bad}`, { method: "PATCH", cookie, body: { notes: "x" } }), { id: bad }),
      invoke(invoiceRoute.DELETE as unknown as Handler, req(`/api/invoices/${bad}`, { method: "DELETE", cookie }), { id: bad }),
      invoke(paymentsRoute.GET as unknown as Handler, req(`/api/invoices/${bad}/payments`, { cookie }), { id: bad }),
      invoke(
        paymentsRoute.POST as unknown as Handler,
        req(`/api/invoices/${bad}/payments`, { method: "POST", cookie, body: { kind: "receipt", amountMinor: 100, idempotencyKey: "key-bad-uuid" } }),
        { id: bad },
      ),
      invoke(taskRoute.PATCH as unknown as Handler, req(`/api/tasks/${bad}`, { method: "PATCH", cookie, body: { status: "done" } }), { id: bad }),
      invoke(taskRoute.DELETE as unknown as Handler, req(`/api/tasks/${bad}`, { method: "DELETE", cookie }), { id: bad }),
    ];
    for (const response of await Promise.all(pathCalls)) {
      expect(response.status).toBe(404);
    }

    const badTemplateQuery = await invoke(templatesRoute.GET as unknown as Handler, req(`/api/templates?invoiceId=${bad}`, { cookie }));
    expect(badTemplateQuery.status).toBe(400);
    const badActivityQuery = await invoke(activitiesRoute.GET as unknown as Handler, req(`/api/activities?invoiceId=${bad}`, { cookie }));
    expect(badActivityQuery.status).toBe(400);
  });

  it("rejects oversized JSON with 413 and malformed JSON with 400", async () => {
    const { cookie } = await signUp();
    const huge = JSON.stringify({ name: "x".repeat(70_000) });
    const tooLarge = await invoke(
      customersRoute.POST as unknown as Handler,
      new Request(`${BASE}/api/customers`, {
        method: "POST",
        headers: { cookie, "content-type": "application/json", origin: BASE },
        body: huge,
      }),
    );
    expect(tooLarge.status).toBe(413);
    expect(((await tooLarge.json()) as { code: string }).code).toBe("payload_too_large");

    const badJson = await invoke(
      customersRoute.POST as unknown as Handler,
      new Request(`${BASE}/api/customers`, {
        method: "POST",
        headers: { cookie, "content-type": "application/json", origin: BASE },
        body: "{",
      }),
    );
    expect(badJson.status).toBe(400);
  });
});
