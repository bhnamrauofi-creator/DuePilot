import { and, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { activities, customers, invoices } from "@/db/schema";
import { ApiError, handleError, json, readJson, requireWorkspace } from "@/lib/api";
import { listInvoiceViews } from "@/lib/queries";
import { cleanOptional, invoiceInput, parseWith } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const db = getDb();
    const { workspace } = await requireWorkspace(db, request);
    const invoicesList = await listInvoiceViews(db, workspace.id);
    return json({ invoices: invoicesList });
  } catch (error) {
    return handleError(error);
  }
}

export async function POST(request: Request) {
  try {
    const db = getDb();
    const { user, workspace } = await requireWorkspace(db, request);
    let input;
    try {
      input = parseWith(invoiceInput, await readJson(request));
    } catch (error) {
      if (error instanceof ApiError) throw error;
      throw new ApiError(400, error instanceof Error ? error.message : "Check the invoice fields.");
    }
    if (input.dueDate < input.issueDate) throw new ApiError(400, "The due date cannot be before the issue date.");
    const [customer] = await db
      .select({ id: customers.id })
      .from(customers)
      .where(and(eq(customers.id, input.customerId), eq(customers.workspaceId, workspace.id)))
      .limit(1);
    if (!customer) throw new ApiError(400, "Choose a customer from this workspace.");

    const [created] = await db
      .insert(invoices)
      .values({
        workspaceId: workspace.id,
        customerId: input.customerId,
        invoiceNumber: input.invoiceNumber,
        currency: input.currency,
        totalMinor: input.totalMinor,
        issueDate: input.issueDate,
        dueDate: input.dueDate,
        notes: cleanOptional(input.notes),
      })
      .returning();
    await db.insert(activities).values({
      workspaceId: workspace.id,
      invoiceId: created.id,
      customerId: created.customerId,
      type: "invoice_created",
      message: `Invoice ${created.invoiceNumber} created.`,
      metadata: { totalMinor: created.totalMinor, currency: created.currency },
      actorId: user.id,
    });
    const view = (await listInvoiceViews(db, workspace.id)).find((inv) => inv.id === created.id);
    return json({ invoice: view }, 201);
  } catch (error) {
    return handleError(error);
  }
}
