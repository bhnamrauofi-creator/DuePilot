import { and, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { invoices } from "@/db/schema";
import { ApiError, handleError, json, readJson, requireWorkspace } from "@/lib/api";
import { getInvoiceView, listLedger } from "@/lib/queries";
import { recordLedgerEntry } from "@/lib/payments";
import { isUuid, parseWith, paymentInput } from "@/lib/validation";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(request: Request, ctx: Ctx) {
  try {
    const { id } = await ctx.params;
    if (!isUuid(id)) throw new ApiError(404, "Invoice not found.");
    const db = getDb();
    const { workspace } = await requireWorkspace(db, request);
    const view = await getInvoiceView(db, workspace.id, id);
    if (!view) throw new ApiError(404, "Invoice not found.");
    const payments = await listLedger(db, workspace.id, id);
    return json({ invoice: view, payments });
  } catch (error) {
    return handleError(error);
  }
}

export async function POST(request: Request, ctx: Ctx) {
  try {
    const { id } = await ctx.params;
    if (!isUuid(id)) throw new ApiError(404, "Invoice not found.");
    const db = getDb();
    const { user, workspace } = await requireWorkspace(db, request);
    const [invoice] = await db
      .select({ id: invoices.id })
      .from(invoices)
      .where(and(eq(invoices.id, id), eq(invoices.workspaceId, workspace.id)))
      .limit(1);
    if (!invoice) throw new ApiError(404, "Invoice not found.");
    let input;
    try {
      input = parseWith(paymentInput, await readJson(request));
    } catch (error) {
      if (error instanceof ApiError) throw error;
      throw new ApiError(400, error instanceof Error ? error.message : "Check the payment fields.");
    }
    const { payment, replayed } = await recordLedgerEntry(db, {
      workspaceId: workspace.id,
      invoiceId: id,
      actorId: user.id,
      kind: input.kind,
      amountMinor: input.amountMinor,
      idempotencyKey: input.idempotencyKey,
      reversesPaymentId: input.reversesPaymentId ?? null,
      note: input.note ?? null,
    });
    const view = await getInvoiceView(db, workspace.id, id);
    return json({ payment, replayed, invoice: view }, replayed ? 200 : 201);
  } catch (error) {
    return handleError(error);
  }
}
