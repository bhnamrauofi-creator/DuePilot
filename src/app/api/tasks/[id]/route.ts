import { and, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { activities, followUpTasks } from "@/db/schema";
import { ApiError, handleError, json, readJson, requireWorkspace } from "@/lib/api";
import { isUuid, parseWith, taskPatch } from "@/lib/validation";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, ctx: Ctx) {
  try {
    const { id } = await ctx.params;
    if (!isUuid(id)) throw new ApiError(404, "Task not found.");
    const db = getDb();
    const { user, workspace } = await requireWorkspace(db, request);
    const [task] = await db
      .select()
      .from(followUpTasks)
      .where(and(eq(followUpTasks.id, id), eq(followUpTasks.workspaceId, workspace.id)))
      .limit(1);
    if (!task) throw new ApiError(404, "Task not found.");
    let input;
    try {
      input = parseWith(taskPatch, await readJson(request));
    } catch (error) {
      if (error instanceof ApiError) throw error;
      throw new ApiError(400, error instanceof Error ? error.message : "Check the task fields.");
    }
    const status = input.status ?? task.status;
    const [updated] = await db
      .update(followUpTasks)
      .set({
        title: input.title ?? task.title,
        dueDate: input.dueDate ?? task.dueDate,
        status,
        completedAt: status === "done" ? task.completedAt ?? new Date() : null,
        updatedAt: new Date(),
      })
      .where(and(eq(followUpTasks.id, task.id), eq(followUpTasks.workspaceId, workspace.id)))
      .returning();
    await db.insert(activities).values({
      workspaceId: workspace.id,
      invoiceId: updated.invoiceId,
      type: status === "done" ? "task_completed" : "task_updated",
      message: status === "done" ? `Follow-up task completed: ${updated.title}.` : `Follow-up task updated: ${updated.title}.`,
      actorId: user.id,
    });
    return json({ task: updated });
  } catch (error) {
    return handleError(error);
  }
}

export async function DELETE(request: Request, ctx: Ctx) {
  try {
    const { id } = await ctx.params;
    if (!isUuid(id)) throw new ApiError(404, "Task not found.");
    const db = getDb();
    const { user, workspace } = await requireWorkspace(db, request);
    const [task] = await db
      .select()
      .from(followUpTasks)
      .where(and(eq(followUpTasks.id, id), eq(followUpTasks.workspaceId, workspace.id)))
      .limit(1);
    if (!task) throw new ApiError(404, "Task not found.");
    await db.delete(followUpTasks).where(and(eq(followUpTasks.id, task.id), eq(followUpTasks.workspaceId, workspace.id)));
    await db.insert(activities).values({
      workspaceId: workspace.id,
      invoiceId: task.invoiceId,
      type: "task_deleted",
      message: `Follow-up task removed: ${task.title}.`,
      actorId: user.id,
    });
    return json({ ok: true });
  } catch (error) {
    return handleError(error);
  }
}
