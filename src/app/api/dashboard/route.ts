import { and, count, eq, lte } from "drizzle-orm";
import { getDb } from "@/db";
import { customers, followUpTasks } from "@/db/schema";
import { handleError, json, requireWorkspace } from "@/lib/api";
import { listInvoiceViews, recentActivities, summarizeByCurrency } from "@/lib/queries";
import { todayUtc } from "@/lib/money";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const db = getDb();
    const { workspace } = await requireWorkspace(db, request);
    const today = todayUtc();
    const [invoiceViews, customerCount, openTaskCount, dueTodayCount, activityRows] = await Promise.all([
      listInvoiceViews(db, workspace.id, today),
      db.select({ value: count() }).from(customers).where(eq(customers.workspaceId, workspace.id)),
      db
        .select({ value: count() })
        .from(followUpTasks)
        .where(and(eq(followUpTasks.workspaceId, workspace.id), eq(followUpTasks.status, "open"))),
      db
        .select({ value: count() })
        .from(followUpTasks)
        .where(
          and(
            eq(followUpTasks.workspaceId, workspace.id),
            eq(followUpTasks.status, "open"),
            lte(followUpTasks.dueDate, today),
          ),
        ),
      recentActivities(db, workspace.id, 8),
    ]);
    const byCurrency = summarizeByCurrency(invoiceViews);
    return json({
      today,
      outstandingByCurrency: byCurrency.map((c) => ({
        currency: c.currency,
        outstandingMinor: c.outstandingMinor,
        overdueOutstandingMinor: c.overdueOutstandingMinor,
      })),
      overdueByCurrency: byCurrency
        .filter((c) => c.overdueCount > 0)
        .map((c) => ({ currency: c.currency, overdueOutstandingMinor: c.overdueOutstandingMinor, overdueCount: c.overdueCount })),
      customerCount: customerCount[0]?.value ?? 0,
      invoiceCount: invoiceViews.length,
      openFollowUps: openTaskCount[0]?.value ?? 0,
      followUpsDueToday: dueTodayCount[0]?.value ?? 0,
      recentActivities: activityRows,
    });
  } catch (error) {
    return handleError(error);
  }
}

