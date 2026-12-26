import { and, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { activities, customers, invoicePayments, invoices } from "@/db/schema";
import { ApiError, handleError, json, readJson, requireWorkspace } from "@/lib/api";
import { getInvoiceView, listLedger, listInvoiceViews } from "@/lib/queries";
import { cleanOptional, invoicePatch, isUuid, parseWith } from "@/lib/validation";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

async function ownedInvoice(request: Request, id: string) {
  if (!isUuid(id)) throw new ApiError(404, "Invoice not found.");
  const db = getDb();
  const { user, workspace } = await requireWorkspace(db, request);
  const [invoice] = await db
    .select()
    .from(invoices)
    .where(and(eq(invoices.id, id), eq(invoices.workspaceId, workspace.id)))
    .limit(1);
  if (!invoice) throw new ApiError(404, "Invoice not found.");
  return { db, user, workspace, invoice };
}

export async function GET(request: Request, ctx: Ctx) {
  try {
    const { id } = await ctx.params;
    const { db, workspace } = await ownedInvoice(request, id);
    const view = await getInvoiceView(db, workspace.id, id);
    const ledger = await listLedger(db, workspace.id, id);
    return json({ invoice: view, payments: ledger });
  } catch (error) {
    return handleError(error);
  }
}

export async function PATCH(request: Request, ctx: Ctx) {
  try {
    const { id } = await ctx.params;
    const { db, user, workspace, invoice } = await ownedInvoice(request, id);
    let input;
    try {
      input = parseWith(invoicePatch, await readJson(request));
    } catch (error) {
      if (error instanceof ApiError) throw error;
      throw new ApiError(400, error instanceof Error ? error.message : "Check the invoice fields.");
    }
    const next = {
      customerId: input.customerId ?? invoice.customerId,
      invoiceNumber: input.invoiceNumber ?? invoice.invoiceNumber,
      currency: input.currency ?? invoice.currency,
      totalMinor: input.totalMinor ?? invoice.totalMinor,
      issueDate: input.issueDate ?? invoice.issueDate,
      dueDate: input.dueDate ?? invoice.dueDate,
      notes: input.notes === undefined ? invoice.notes : cleanOptional(input.notes),
    };
    if (next.dueDate < next.issueDate) throw new ApiError(400, "The due date cannot be before the issue date.");

    const [customer] = await db
      .select({ id: customers.id })
      .from(customers)
      .where(and(eq(customers.id, next.customerId), eq(customers.workspaceId, workspace.id)))
      .limit(1);
    if (!customer) throw new ApiError(400, "Choose a customer from this workspace.");

    const payments = await listLedger(db, workspace.id, invoice.id);
    const paid = payments.reduce((sum, p) => sum + p.amountMinor, 0);
    if (next.totalMinor < paid) {
      throw new ApiError(409, "The total cannot be lower than the amount already recorded as paid.", "below_paid");
    }
    if (next.currency !== invoice.currency && payments.length > 0) {
      throw new ApiError(409, "The currency cannot change after payments exist for this invoice.", "currency_locked");
    }

    await db
      .update(invoices)
      .set({ ...next, updatedAt: new Date() })
      .where(and(eq(invoices.id, invoice.id), eq(invoices.workspaceId, workspace.id)));
    await db.insert(activities).values({
      workspaceId: workspace.id,
      invoiceId: invoice.id,
      customerId: next.customerId,
      type: "invoice_updated",
      message: `Invoice ${next.invoiceNumber} updated.`,
      actorId: user.id,
    });
    const view = (await listInvoiceViews(db, workspace.id)).find((inv) => inv.id === invoice.id);
    return json({ invoice: view });
  } catch (error) {
    return handleError(error);
  }
}

export async function DELETE(request: Request, ctx: Ctx) {
  try {
    const { id } = await ctx.params;
    const { db, user, workspace, invoice } = await ownedInvoice(request, id);
    const payments = await db
      .select({ id: invoicePayments.id })
      .from(invoicePayments)
      .where(eq(invoicePayments.invoiceId, invoice.id))
      .limit(1);
    if (payments.length > 0) {
      throw new ApiError(409, "Invoices with payment history cannot be deleted. The payment ledger is append-only.", "has_payments");
    }
    await db.delete(invoices).where(and(eq(invoices.id, invoice.id), eq(invoices.workspaceId, workspace.id)));
    await db.insert(activities).values({
      workspaceId: workspace.id,
      customerId: invoice.customerId,
      type: "invoice_deleted",
      message: `Invoice ${invoice.invoiceNumber} deleted.`,
      actorId: user.id,
    });
    return json({ ok: true });
  } catch (error) {
    return handleError(error);
  }
}
