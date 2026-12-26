import { and, asc, desc, eq } from "drizzle-orm";
import type { Database } from "@/db";
import { activities, customers, followUpTasks, invoicePayments, invoices } from "@/db/schema";
import { summarizeInvoice, type InvoiceSummary } from "@/lib/ledger";
import { todayUtc } from "@/lib/money";

export type CustomerRow = typeof customers.$inferSelect;
export type InvoiceRow = typeof invoices.$inferSelect;
export type PaymentRow = typeof invoicePayments.$inferSelect;
export type TaskRow = typeof followUpTasks.$inferSelect;
export type ActivityRow = typeof activities.$inferSelect;

export type InvoiceView = InvoiceRow & InvoiceSummary & {
  customerName: string;
  customerEmail: string | null;
};

export async function listInvoiceViews(db: Database, workspaceId: string, day = todayUtc()): Promise<InvoiceView[]> {
  const rows = await db
    .select({ invoice: invoices, customerName: customers.name, customerEmail: customers.email })
    .from(invoices)
    .innerJoin(customers, eq(customers.id, invoices.customerId))
    .where(eq(invoices.workspaceId, workspaceId))
    .orderBy(asc(invoices.dueDate), asc(invoices.invoiceNumber));
  const payments = await db
    .select({ invoiceId: invoicePayments.invoiceId, amountMinor: invoicePayments.amountMinor })
    .from(invoicePayments)
    .where(eq(invoicePayments.workspaceId, workspaceId));
  const byInvoice = new Map<string, { amountMinor: number }[]>();
  for (const p of payments) {
    const list = byInvoice.get(p.invoiceId) ?? [];
    list.push({ amountMinor: p.amountMinor });
    byInvoice.set(p.invoiceId, list);
  }
  return rows.map(({ invoice, customerName, customerEmail }) => ({
    ...invoice,
    ...summarizeInvoice(invoice, byInvoice.get(invoice.id) ?? [], day),
    customerName,
    customerEmail,
  }));
}

export async function getInvoiceView(db: Database, workspaceId: string, invoiceId: string, day = todayUtc()): Promise<InvoiceView | null> {
  // Fetch one invoice and its ledger rows only. Avoid loading the whole workspace for one record.
  const [row] = await db
    .select({ invoice: invoices, customerName: customers.name, customerEmail: customers.email })
    .from(invoices)
    .innerJoin(customers, eq(customers.id, invoices.customerId))
    .where(and(eq(invoices.id, invoiceId), eq(invoices.workspaceId, workspaceId)))
    .limit(1);
  if (!row) return null;
  const payments = await db
    .select({ amountMinor: invoicePayments.amountMinor })
    .from(invoicePayments)
    .where(and(eq(invoicePayments.workspaceId, workspaceId), eq(invoicePayments.invoiceId, invoiceId)));
  return {
    ...row.invoice,
    ...summarizeInvoice(row.invoice, payments, day),
    customerName: row.customerName,
    customerEmail: row.customerEmail,
  };
}

export async function listLedger(db: Database, workspaceId: string, invoiceId: string): Promise<PaymentRow[]> {
  return db
    .select()
    .from(invoicePayments)
    .where(and(eq(invoicePayments.workspaceId, workspaceId), eq(invoicePayments.invoiceId, invoiceId)))
    .orderBy(asc(invoicePayments.createdAt), asc(invoicePayments.id));
}

export type CurrencySummary = {
  currency: string;
  outstandingMinor: number;
  overdueOutstandingMinor: number;
  paidMinor: number;
  invoiceCount: number;
  overdueCount: number;
};

/** Groups only within the same currency. Never adds different currencies together. */
export function summarizeByCurrency(views: InvoiceView[]): CurrencySummary[] {
  const map = new Map<string, CurrencySummary>();
  for (const inv of views) {
    const item =
      map.get(inv.currency) ??
      {
        currency: inv.currency,
        outstandingMinor: 0,
        overdueOutstandingMinor: 0,
        paidMinor: 0,
        invoiceCount: 0,
        overdueCount: 0,
      };
    item.outstandingMinor += inv.outstandingMinor;
    item.paidMinor += inv.paidMinor;
    item.invoiceCount += 1;
    if (inv.status === "overdue") {
      item.overdueOutstandingMinor += inv.outstandingMinor;
      item.overdueCount += 1;
    }
    map.set(inv.currency, item);
  }
  return [...map.values()].sort((a, b) => a.currency.localeCompare(b.currency));
}

export async function recentActivities(db: Database, workspaceId: string, limit = 15): Promise<ActivityRow[]> {
  return db
    .select()
    .from(activities)
    .where(eq(activities.workspaceId, workspaceId))
    .orderBy(desc(activities.createdAt))
    .limit(limit);
}

export async function listTasksView(db: Database, workspaceId: string) {
  return db
    .select({
      id: followUpTasks.id,
      invoiceId: followUpTasks.invoiceId,
      title: followUpTasks.title,
      dueDate: followUpTasks.dueDate,
      status: followUpTasks.status,
      createdAt: followUpTasks.createdAt,
      completedAt: followUpTasks.completedAt,
      invoiceNumber: invoices.invoiceNumber,
    })
    .from(followUpTasks)
    .leftJoin(invoices, eq(invoices.id, followUpTasks.invoiceId))
    .where(eq(followUpTasks.workspaceId, workspaceId))
    .orderBy(asc(followUpTasks.status), asc(followUpTasks.dueDate));
}
