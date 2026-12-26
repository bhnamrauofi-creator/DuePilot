import { and, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { activities, customers, invoices } from "@/db/schema";
import { ApiError, handleError, json, readJson, requireWorkspace } from "@/lib/api";
import { cleanOptional, customerPatch, isUuid, parseWith } from "@/lib/validation";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

async function ownedCustomer(request: Request, id: string) {
  if (!isUuid(id)) throw new ApiError(404, "Customer not found.");
  const db = getDb();
  const { user, workspace } = await requireWorkspace(db, request);
  const [customer] = await db
    .select()
    .from(customers)
    .where(and(eq(customers.id, id), eq(customers.workspaceId, workspace.id)))
    .limit(1);
  if (!customer) throw new ApiError(404, "Customer not found.");
  return { db, user, workspace, customer };
}

export async function GET(request: Request, ctx: Ctx) {
  try {
    const { id } = await ctx.params;
    const { customer } = await ownedCustomer(request, id);
    return json({ customer });
  } catch (error) {
    return handleError(error);
  }
}

export async function PATCH(request: Request, ctx: Ctx) {
  try {
    const { id } = await ctx.params;
    const { db, user, workspace, customer } = await ownedCustomer(request, id);
    let input;
    try {
      input = parseWith(customerPatch, await readJson(request));
    } catch (error) {
      if (error instanceof ApiError) throw error;
      throw new ApiError(400, error instanceof Error ? error.message : "Check the customer fields.");
    }
    const [updated] = await db
      .update(customers)
      .set({
        name: input.name ?? customer.name,
        email: input.email === undefined ? customer.email : cleanOptional(input.email)?.toLowerCase() ?? null,
        company: input.company === undefined ? customer.company : cleanOptional(input.company),
        phone: input.phone === undefined ? customer.phone : cleanOptional(input.phone),
        notes: input.notes === undefined ? customer.notes : cleanOptional(input.notes),
        updatedAt: new Date(),
      })
      .where(and(eq(customers.id, customer.id), eq(customers.workspaceId, workspace.id)))
      .returning();
    await db.insert(activities).values({
      workspaceId: workspace.id,
      customerId: updated.id,
      type: "customer_updated",
      message: `Customer updated: ${updated.name}.`,
      actorId: user.id,
    });
    return json({ customer: updated });
  } catch (error) {
    return handleError(error);
  }
}

export async function DELETE(request: Request, ctx: Ctx) {
  try {
    const { id } = await ctx.params;
    const { db, user, workspace, customer } = await ownedCustomer(request, id);
    const used = await db
      .select({ id: invoices.id })
      .from(invoices)
      .where(and(eq(invoices.customerId, customer.id), eq(invoices.workspaceId, workspace.id)))
      .limit(1);
    if (used.length > 0) {
      throw new ApiError(409, "This customer has invoices. Remove or keep those invoices first.", "in_use");
    }
    await db.delete(customers).where(and(eq(customers.id, customer.id), eq(customers.workspaceId, workspace.id)));
    await db.insert(activities).values({
      workspaceId: workspace.id,
      type: "customer_deleted",
      message: `Customer removed: ${customer.name}.`,
      actorId: user.id,
    });
    return json({ ok: true });
  } catch (error) {
    return handleError(error);
  }
}
