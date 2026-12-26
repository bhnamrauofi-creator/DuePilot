import { asc, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { reminderTemplates } from "@/db/schema";
import { ApiError, handleError, json, requireWorkspace } from "@/lib/api";
import { getInvoiceView } from "@/lib/queries";
import { buildMailto, renderTemplate } from "@/lib/templates";
import { isUuid } from "@/lib/validation";
import { todayUtc } from "@/lib/money";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const db = getDb();
    const { workspace } = await requireWorkspace(db, request);
    const templates = await db
      .select()
      .from(reminderTemplates)
      .where(eq(reminderTemplates.workspaceId, workspace.id))
      .orderBy(asc(reminderTemplates.createdAt));
    const url = new URL(request.url);
    const invoiceId = url.searchParams.get("invoiceId");
    if (!invoiceId) {
      return json({ templates });
    }
    if (!isUuid(invoiceId)) throw new ApiError(400, "Invalid invoice id.");
    const invoice = await getInvoiceView(db, workspace.id, invoiceId);
    if (!invoice) throw new ApiError(404, "Invoice not found.");
    const today = todayUtc();
    const rendered = templates.map((template) => {
      const ctx = {
        customerName: invoice.customerName,
        invoiceNumber: invoice.invoiceNumber,
        outstandingMinor: invoice.outstandingMinor,
        currency: invoice.currency,
        dueDate: invoice.dueDate,
        today,
      };
      const subject = renderTemplate(template.subject, ctx);
      const body = renderTemplate(template.body, ctx);
      return {
        id: template.id,
        key: template.key,
        name: template.name,
        subject,
        body,
        mailto: buildMailto(invoice.customerEmail, subject, body),
      };
    });
    return json({
      invoice: {
        id: invoice.id,
        invoiceNumber: invoice.invoiceNumber,
        customerName: invoice.customerName,
        customerEmail: invoice.customerEmail,
        currency: invoice.currency,
        totalMinor: invoice.totalMinor,
        paidMinor: invoice.paidMinor,
        outstandingMinor: invoice.outstandingMinor,
        dueDate: invoice.dueDate,
        status: invoice.status,
        daysOverdue: invoice.daysOverdue,
      },
      templates: rendered,
    });
  } catch (error) {
    return handleError(error);
  }
}
