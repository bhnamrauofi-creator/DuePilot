import { and, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { activities, followUpTasks, invoices } from "@/db/schema";
import { ApiError, handleError, json, readJson, requireWorkspace } from "@/lib/api";
import { listTasksView } from "@/lib/queries";
import { parseWith, taskInput } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const db = getDb();
    const { workspace } = await requireWorkspace(db, request);
    const url = new URL(request.url);
    const due = url.searchParams.get("due");
    let tasks = await listTasksView(db, workspace.id);
    if (due === "today" || due === "overdue") {
      const today = new Date().toISOString().slice(0, 10);
      tasks = tasks.filter((task) => {
        if (task.status !== "open") return false;
        return due === "today" ? task.dueDate <= today : task.dueDate < today;
      });
    }
    return json({ tasks });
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
      input = parseWith(taskInput, await readJson(request));
    } catch (error) {
      if (error instanceof ApiError) throw error;
      throw new ApiError(400, error instanceof Error ? error.message : "Check the task fields.");
    }
    if (input.invoiceId) {
      const [invoice] = await db
        .select({ id: invoices.id })
        .from(invoices)
        .where(and(eq(invoices.id, input.invoiceId), eq(invoices.workspaceId, workspace.id)))
        .limit(1);
      if (!invoice) throw new ApiError(400, "Choose an invoice from this workspace.");
    }
    const [created] = await db
      .insert(followUpTasks)
      .values({
        workspaceId: workspace.id,
        invoiceId: input.invoiceId ?? null,
        title: input.title,
        dueDate: input.dueDate,
      })
      .returning();
    await db.insert(activities).values({
      workspaceId: workspace.id,
      invoiceId: created.invoiceId,
      type: "task_created",
      message: `Follow-up task added: ${created.title}.`,
      actorId: user.id,
    });
    return json({ task: created }, 201);
  } catch (error) {
    return handleError(error);
  }
}
