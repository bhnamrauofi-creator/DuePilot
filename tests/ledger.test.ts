import { describe, expect, it } from "vitest";
import { summarizeInvoice, validateNewEntry, type LedgerEntry } from "@/lib/ledger";
import { daysBetween, formatMinor, todayUtc } from "@/lib/money";
import { buildMailto, renderTemplate } from "@/lib/templates";
import { summarizeByCurrency, type InvoiceView } from "@/lib/queries";

const invoice = { totalMinor: 10000, currency: "USD", dueDate: "2026-12-20" };

function entry(id: string, kind: LedgerEntry["kind"], amountMinor: number, reversesPaymentId: string | null = null): LedgerEntry {
  return { id, kind, amountMinor, reversesPaymentId };
}

describe("balance and overdue calculations", () => {
  it("derives paid and outstanding from the ledger", () => {
    const summary = summarizeInvoice(invoice, [entry("r1", "receipt", 4000)], "2026-12-26");
    expect(summary.paidMinor).toBe(4000);
    expect(summary.outstandingMinor).toBe(6000);
    expect(summary.status).toBe("overdue");
    expect(summary.daysOverdue).toBe(6);
    expect(formatMinor(summary.outstandingMinor, "USD")).toBe("USD 60.00");
  });

  it("marks fully paid invoices as paid, even after the due date", () => {
    const summary = summarizeInvoice(invoice, [entry("r1", "receipt", 10000)], "2026-12-26");
    expect(summary.outstandingMinor).toBe(0);
    expect(summary.status).toBe("paid");
    expect(summary.daysOverdue).toBe(0);
  });

  it("marks unpaid invoices before due date as open", () => {
    const summary = summarizeInvoice(invoice, [], "2026-12-01");
    expect(summary.status).toBe("open");
    expect(summary.outstandingMinor).toBe(10000);
    expect(summary.daysOverdue).toBe(0);
  });

  it("formats negative minor units deterministically", () => {
    expect(formatMinor(-125000, "EUR")).toBe("-EUR 1,250.00");
    expect(formatMinor(1, "USD")).toBe("USD 0.01");
  });

  it("rejects invalid dates and computes date gaps", () => {
    expect(daysBetween("2026-12-20", "2026-12-26")).toBe(6);
    expect(() => daysBetween("bad", "2026-12-26")).toThrow();
  });

  it("does not add different currencies together", () => {
    const base = {
      workspaceId: "w",
      customerId: "c",
      invoiceNumber: "INV-1",
      issueDate: "2026-12-01",
      dueDate: "2026-12-20",
      notes: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      customerName: "A",
      customerEmail: null,
    };
    const views: InvoiceView[] = [
      { ...base, id: "1", currency: "USD", totalMinor: 10000, paidMinor: 0, outstandingMinor: 10000, status: "overdue", daysOverdue: 6 },
      { ...base, id: "2", invoiceNumber: "INV-2", currency: "EUR", totalMinor: 5000, paidMinor: 1000, outstandingMinor: 4000, status: "overdue", daysOverdue: 2 },
      { ...base, id: "3", invoiceNumber: "INV-3", currency: "USD", totalMinor: 2000, paidMinor: 2000, outstandingMinor: 0, status: "paid", daysOverdue: 0 },
    ];
    const summary = summarizeByCurrency(views);
    expect(summary).toHaveLength(2);
    expect(summary.find((s) => s.currency === "USD")).toMatchObject({ outstandingMinor: 10000, overdueOutstandingMinor: 10000, paidMinor: 2000, invoiceCount: 2, overdueCount: 1 });
    expect(summary.find((s) => s.currency === "EUR")).toMatchObject({ outstandingMinor: 4000, overdueOutstandingMinor: 4000, paidMinor: 1000, invoiceCount: 1, overdueCount: 1 });
  });
});

describe("append-only ledger rules", () => {
  it("accepts a valid partial receipt and rejects an overpayment", () => {
    expect(validateNewEntry({ kind: "receipt", amountMinor: 4000, invoiceTotalMinor: 10000, entries: [] }).signedAmountMinor).toBe(4000);
    expect(() => validateNewEntry({ kind: "receipt", amountMinor: 10001, invoiceTotalMinor: 10000, entries: [] })).toThrow(/exceeds/);
    expect(() =>
      validateNewEntry({ kind: "receipt", amountMinor: 6001, invoiceTotalMinor: 10000, entries: [entry("r1", "receipt", 4000)] }),
    ).toThrow(/exceeds/);
  });

  it("supports partial and full reversal of a receipt", () => {
    const entries = [entry("r1", "receipt", 4000)];
    const rev = validateNewEntry({ kind: "reversal", amountMinor: 1500, reversesPaymentId: "r1", invoiceTotalMinor: 10000, entries });
    expect(rev.signedAmountMinor).toBe(-1500);
    const after = [...entries, entry("v1", "reversal", -1500, "r1")];
    expect(() =>
      validateNewEntry({ kind: "reversal", amountMinor: 2501, reversesPaymentId: "r1", invoiceTotalMinor: 10000, entries: after }),
    ).toThrow(/exceeds/);
    expect(
      validateNewEntry({ kind: "reversal", amountMinor: 2500, reversesPaymentId: "r1", invoiceTotalMinor: 10000, entries: after }).signedAmountMinor,
    ).toBe(-2500);
  });

  it("counts corrections when checking how much of a receipt can still be reversed", () => {
    const entries = [entry("r1", "receipt", 4000), entry("v1", "reversal", -3000, "r1"), entry("c1", "reversal_correction", 1000, "v1")];
    expect(() =>
      validateNewEntry({ kind: "reversal", amountMinor: 2001, reversesPaymentId: "r1", invoiceTotalMinor: 10000, entries }),
    ).toThrow(/exceeds/);
    expect(
      validateNewEntry({ kind: "reversal", amountMinor: 2000, reversesPaymentId: "r1", invoiceTotalMinor: 10000, entries }).signedAmountMinor,
    ).toBe(-2000);
  });

  it("allows corrections only up to the reversed amount", () => {
    const entries = [entry("r1", "receipt", 4000), entry("v1", "reversal", -3000, "r1")];
    expect(
      validateNewEntry({ kind: "reversal_correction", amountMinor: 1000, reversesPaymentId: "v1", invoiceTotalMinor: 10000, entries }).signedAmountMinor,
    ).toBe(1000);
    const after = [...entries, entry("c1", "reversal_correction", 1000, "v1")];
    expect(() =>
      validateNewEntry({ kind: "reversal_correction", amountMinor: 2001, reversesPaymentId: "v1", invoiceTotalMinor: 10000, entries: after }),
    ).toThrow(/exceeds/);
  });

  it("rejects wrong targets and bad links", () => {
    const entries = [entry("r1", "receipt", 4000), entry("v1", "reversal", -1000, "r1")];
    expect(() =>
      validateNewEntry({ kind: "reversal", amountMinor: 100, reversesPaymentId: "v1", invoiceTotalMinor: 10000, entries }),
    ).toThrow(/receipt/);
    expect(() =>
      validateNewEntry({ kind: "reversal_correction", amountMinor: 100, reversesPaymentId: "r1", invoiceTotalMinor: 10000, entries }),
    ).toThrow(/reversal/);
    expect(() =>
      validateNewEntry({ kind: "reversal", amountMinor: 100, reversesPaymentId: "missing", invoiceTotalMinor: 10000, entries }),
    ).toThrow(/not found/);
    expect(() =>
      validateNewEntry({ kind: "receipt", amountMinor: 100, reversesPaymentId: "r1", invoiceTotalMinor: 10000, entries }),
    ).toThrow(/must not reference/);
  });

  it("rejects zero and fractional amounts", () => {
    expect(() => validateNewEntry({ kind: "receipt", amountMinor: 0, invoiceTotalMinor: 10000, entries: [] })).toThrow();
    expect(() => validateNewEntry({ kind: "receipt", amountMinor: 1.5, invoiceTotalMinor: 10000, entries: [] })).toThrow();
  });
});

describe("deterministic templates", () => {
  const ctx = {
    customerName: "Acme Studio",
    invoiceNumber: "INV-1042",
    outstandingMinor: 125000,
    currency: "USD",
    dueDate: "2026-12-20",
    today: "2026-12-26",
  };

  it("renders placeholders deterministically", () => {
    const text = renderTemplate("Hi {{customer_name}}, invoice {{invoice_number}} for {{outstanding_amount}} is {{days_overdue}} days late.", ctx);
    expect(text).toBe("Hi Acme Studio, invoice INV-1042 for USD 1,250.00 is 6 days late.");
  });

  it("builds a mailto URL only for a valid email", () => {
    const url = buildMailto("billing@acme.test", "Hello", "Body text");
    expect(url).toBe("mailto:billing%40acme.test?subject=Hello&body=Body%20text");
    expect(buildMailto(null, "Hello", "Body")).toBeNull();
    expect(buildMailto("not-an-email", "Hello", "Body")).toBeNull();
  });

  it("uses a stable UTC date", () => {
    expect(todayUtc(new Date("2026-12-26T23:30:00Z"))).toBe("2026-12-26");
  });
});
