// Local performance check against a running production server and a real PostgreSQL database.
// Usage: BASE_URL=http://127.0.0.1:3000 ORIGIN=https://your-preview-host node scripts/perf-bench.mjs
// Creates one throwaway account and test data in the target database. Do not run against production data.
import { randomUUID } from "node:crypto";

const BASE_URL = (process.env.BASE_URL ?? "http://127.0.0.1:3000").replace(/\/$/, "");
const ORIGIN = process.env.ORIGIN ?? BASE_URL;
const CUSTOMERS = Number(process.env.PERF_CUSTOMERS ?? 100);
const INVOICES = Number(process.env.PERF_INVOICES ?? 500);
const RECEIPTS_PER_INVOICE = Number(process.env.PERF_RECEIPTS ?? 2);
const ITERATIONS = Number(process.env.PERF_ITERATIONS ?? 12);

let cookie = "";

async function api(path, options = {}) {
  const response = await fetch(`${BASE_URL}${path}`, {
    ...options,
    headers: {
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      Origin: ORIGIN,
      ...(cookie ? { Cookie: cookie } : {}),
      ...(options.headers ?? {}),
    },
  });
  const setCookies = typeof response.headers.getSetCookie === "function" ? response.headers.getSetCookie() : [];
  if (setCookies.length > 0 && !cookie) {
    cookie = setCookies.map((value) => value.split(";")[0]).join("; ");
  }
  if (!response.ok) {
    throw new Error(`${options.method ?? "GET"} ${path} failed: ${response.status} ${(await response.text()).slice(0, 200)}`);
  }
  return { response, data: await response.json(), bytes: Number(response.headers.get("content-length") ?? 0) };
}

async function pool(items, concurrency, worker) {
  let index = 0;
  const runners = Array.from({ length: concurrency }, async () => {
    while (index < items.length) {
      const current = items[index++];
      await worker(current);
    }
  });
  await Promise.all(runners);
}

const email = `perf-${Date.now()}@duepilot.test`;
await api("/api/auth/sign-up/email", {
  method: "POST",
  body: JSON.stringify({ name: "Perf User", email, password: "perf-password-12345" }),
});
if (!cookie) {
  await api("/api/auth/sign-in/email", {
    method: "POST",
    body: JSON.stringify({ email, password: "perf-password-12345" }),
  });
}
if (!cookie) throw new Error("Could not get a session cookie.");

const today = new Date().toISOString().slice(0, 10);
const past = new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10);

const customerIds = [];
for (let i = 0; i < CUSTOMERS; i += 1) {
  const { data } = await api("/api/customers", {
    method: "POST",
    body: JSON.stringify({ name: `Customer ${i + 1}`, email: `customer${i + 1}@example.test`, company: `Company ${i + 1}` }),
  });
  customerIds.push(data.customer.id);
}

const invoiceIds = [];
const invoicePayloads = Array.from({ length: INVOICES }, (_, i) => ({
  customerId: customerIds[i % customerIds.length],
  invoiceNumber: `PERF-${String(i + 1).padStart(5, "0")}`,
  currency: i % 2 === 0 ? "USD" : "EUR",
  totalMinor: 100_000,
  issueDate: past,
  dueDate: i % 3 === 0 ? past : today,
  notes: `Benchmark invoice ${i + 1}`,
}));

let writeFailures = 0;
await pool(invoicePayloads, 12, async (body) => {
  try {
    const { data } = await api("/api/invoices", { method: "POST", body: JSON.stringify(body) });
    invoiceIds.push(data.invoice.id);
  } catch {
    writeFailures += 1;
  }
});

const paymentJobs = [];
for (const invoiceId of invoiceIds) {
  for (let r = 0; r < RECEIPTS_PER_INVOICE; r += 1) {
    paymentJobs.push({ invoiceId, amountMinor: 10_000, idempotencyKey: randomUUID() });
  }
}
await pool(paymentJobs, 12, async ({ invoiceId, amountMinor, idempotencyKey }) => {
  await api(`/api/invoices/${invoiceId}/payments`, {
    method: "POST",
    body: JSON.stringify({ kind: "receipt", amountMinor, idempotencyKey, note: "Benchmark payment" }),
  });
});

const sampleInvoiceId = invoiceIds[0];
const endpoints = [
  ["GET /api/dashboard", "/api/dashboard"],
  ["GET /api/customers", "/api/customers"],
  ["GET /api/invoices", "/api/invoices"],
  ["GET /api/tasks", "/api/tasks"],
  ["GET /api/activities", "/api/activities"],
  ["GET /api/export", "/api/export"],
  ["GET /api/invoices/:id/payments", `/api/invoices/${sampleInvoiceId}/payments`],
];

const results = [];
for (const [label, path] of endpoints) {
  await api(path); // Warm up the route.
  const timings = [];
  let bytes = 0;
  for (let i = 0; i < ITERATIONS; i += 1) {
    const start = performance.now();
    const { bytes: size } = await api(path);
    timings.push(performance.now() - start);
    bytes = size;
  }
  timings.sort((a, b) => a - b);
  const pick = (p) => timings[Math.min(timings.length - 1, Math.floor((timings.length - 1) * p))];
  results.push({
    endpoint: label,
    minMs: +timings[0].toFixed(1),
    medianMs: +pick(0.5).toFixed(1),
    p95Ms: +pick(0.95).toFixed(1),
    maxMs: +timings[timings.length - 1].toFixed(1),
    contentLength: bytes,
  });
}

console.log(
  JSON.stringify(
    {
      conditions: {
        baseUrl: BASE_URL,
        node: process.version,
        customers: customerIds.length,
        invoices: invoiceIds.length,
        invoiceWriteFailures: writeFailures,
        ledgerEntries: paymentJobs.length,
        iterations: ITERATIONS,
        note: "Single local machine: Next.js production server and PostgreSQL 17.10 on loopback. Not a network benchmark.",
      },
      results,
    },
    null,
    2,
  ),
);
