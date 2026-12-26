import { and, desc, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { activities, customers, invoices } from "@/db/schema";
import { ApiError, handleError, json, readJson, requireWorkspace } from "@/lib/api";
import { activityInput, isUuid, parseWith } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const db = getDb();
    const { workspace } = await requireWorkspace(db, request);
    const url = new URL(request.url);
    const invoiceId = url.searchParams.get("invoiceId");
    if (invoiceId && !isUuid(invoiceId)) throw new ApiError(400, "Invalid invoice id.");
    const where = invoiceId
      ? and(eq(activities.workspaceId, workspace.id), eq(activities.invoiceId, invoiceId))
      : eq(activities.workspaceId, workspace.id);
    const rows = await db.select().from(activities).where(where).orderBy(desc(activities.createdAt)).limit(200);
    return json({ activities: rows });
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
      input = parseWith(activityInput, await readJson(request));
    } catch (error) {
      if (error instanceof ApiError) throw error;
      throw new ApiError(400, error instanceof Error ? error.message : "Check the note fields.");
    }
    if (input.invoiceId) {
      const [invoice] = await db
        .select({ id: invoices.id })
        .from(invoices)
        .where(and(eq(invoices.id, input.invoiceId), eq(invoices.workspaceId, workspace.id)))
        .limit(1);
      if (!invoice) throw new ApiError(400, "Choose an invoice from this workspace.");
    }
    if (input.customerId) {
      const [customer] = await db
        .select({ id: customers.id })
        .from(customers)
        .where(and(eq(customers.id, input.customerId), eq(customers.workspaceId, workspace.id)))
        .limit(1);
      if (!customer) throw new ApiError(400, "Choose a customer from this workspace.");
    }
    const [created] = await db
      .insert(activities)
      .values({
        workspaceId: workspace.id,
        invoiceId: input.invoiceId ?? null,
        customerId: input.customerId ?? null,
        type: "manual_note",
        message: input.message,
        actorId: user.id,
      })
      .returning();
    return json({ activity: created }, 201);
  } catch (error) {
    return handleError(error);
  }
}
