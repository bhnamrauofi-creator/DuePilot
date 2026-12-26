import { asc, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { activities, customers } from "@/db/schema";
import { ApiError, handleError, json, readJson, requireWorkspace } from "@/lib/api";
import { cleanOptional, customerInput, parseWith } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const db = getDb();
    const { workspace } = await requireWorkspace(db, request);
    const rows = await db
      .select()
      .from(customers)
      .where(eq(customers.workspaceId, workspace.id))
      .orderBy(asc(customers.name));
    return json({ customers: rows });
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
      input = parseWith(customerInput, await readJson(request));
    } catch (error) {
      if (error instanceof ApiError) throw error;
      throw new ApiError(400, error instanceof Error ? error.message : "Check the customer fields.");
    }
    const [created] = await db
      .insert(customers)
      .values({
        workspaceId: workspace.id,
        name: input.name,
        email: cleanOptional(input.email)?.toLowerCase() ?? null,
        company: cleanOptional(input.company),
        phone: cleanOptional(input.phone),
        notes: cleanOptional(input.notes),
      })
      .returning();
    await db.insert(activities).values({
      workspaceId: workspace.id,
      customerId: created.id,
      type: "customer_created",
      message: `Customer added: ${created.name}.`,
      actorId: user.id,
    });
    return json({ customer: created }, 201);
  } catch (error) {
    return handleError(error);
  }
}

export async function DELETE() {
  return handleError(new ApiError(405, "Delete a customer by its id."));
}

