import { asc, eq } from "drizzle-orm";
import { getDb } from "@/db";
import {
  activities,
  customers,
  followUpTasks,
  invoicePayments,
  reminderTemplates,
  workspaces,
} from "@/db/schema";
import { handleError, requireWorkspace } from "@/lib/api";
import { listInvoiceViews } from "@/lib/queries";

export const dynamic = "force-dynamic";

/** Workspace-scoped export. It never includes auth sessions, password hashes or other users. */
export async function GET(request: Request) {
  try {
    const db = getDb();
    const { user, workspace } = await requireWorkspace(db, request);
    const [customerRows, invoiceViews, paymentRows, taskRows, templateRows, activityRows, workspaceRow] = await Promise.all([
      db.select().from(customers).where(eq(customers.workspaceId, workspace.id)).orderBy(asc(customers.name)),
      listInvoiceViews(db, workspace.id),
      db.select().from(invoicePayments).where(eq(invoicePayments.workspaceId, workspace.id)).orderBy(asc(invoicePayments.createdAt)),
      db.select().from(followUpTasks).where(eq(followUpTasks.workspaceId, workspace.id)).orderBy(asc(followUpTasks.dueDate)),
      db.select().from(reminderTemplates).where(eq(reminderTemplates.workspaceId, workspace.id)).orderBy(asc(reminderTemplates.createdAt)),
      db.select().from(activities).where(eq(activities.workspaceId, workspace.id)).orderBy(asc(activities.createdAt)),
      db.select().from(workspaces).where(eq(workspaces.id, workspace.id)).limit(1),
    ]);
    const exportedAt = new Date().toISOString();
    const payload = {
      format: "duepilot-workspace-export",
      version: 1,
      exportedAt,
      exportedBy: { id: user.id, email: user.email },
      workspace: workspaceRow[0] ?? workspace,
      customers: customerRows,
      invoices: invoiceViews,
      invoicePayments: paymentRows,
      followUpTasks: taskRows,
      reminderTemplates: templateRows,
      activities: activityRows,
    };
    return new Response(JSON.stringify(payload, null, 2), {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="duepilot-export-${exportedAt.slice(0, 10)}.json"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    return handleError(error);
  }
}
