import { formatMinor, daysBetween } from "./money";

export type TemplateSeed = { key: string; name: string; subject: string; body: string };

export const DEFAULT_TEMPLATES: TemplateSeed[] = [
  {
    key: "friendly",
    name: "Friendly reminder",
    subject: "Friendly reminder: invoice {{invoice_number}}",
    body: [
      "Hello {{customer_name}},",
      "",
      "This is a friendly reminder that invoice {{invoice_number}} has an outstanding balance of {{outstanding_amount}}. The invoice was due on {{due_date}}.",
      "",
      "Please let me know if you have any questions or if payment is already on its way.",
      "",
      "Thank you.",
    ].join("\n"),
  },
  {
    key: "firm",
    name: "Overdue notice",
    subject: "Overdue invoice {{invoice_number}} — {{outstanding_amount}} outstanding",
    body: [
      "Hello {{customer_name}},",
      "",
      "Invoice {{invoice_number}} is now {{days_overdue}} days overdue. The outstanding balance is {{outstanding_amount}}.",
      "",
      "Please arrange payment as soon as possible, or contact me if there is an issue with this invoice.",
      "",
      "Thank you.",
    ].join("\n"),
  },
  {
    key: "final",
    name: "Final payment request",
    subject: "Final payment request for invoice {{invoice_number}}",
    body: [
      "Hello {{customer_name}},",
      "",
      "This is a final request to settle invoice {{invoice_number}} for {{outstanding_amount}}. The payment was due on {{due_date}} and is {{days_overdue}} days late.",
      "",
      "If payment has not been made, please pay now or contact me today to agree on a plan.",
      "",
      "Thank you.",
    ].join("\n"),
  },
];

export type TemplateContext = {
  customerName: string;
  invoiceNumber: string;
  outstandingMinor: number;
  currency: string;
  dueDate: string;
  today: string;
};

export function renderTemplate(template: string, ctx: TemplateContext): string {
  const daysOverdue = Math.max(0, daysBetween(ctx.dueDate, ctx.today));
  const values: Record<string, string> = {
    "{{customer_name}}": ctx.customerName,
    "{{invoice_number}}": ctx.invoiceNumber,
    "{{outstanding_amount}}": formatMinor(ctx.outstandingMinor, ctx.currency),
    "{{due_date}}": ctx.dueDate,
    "{{days_overdue}}": String(daysOverdue),
    "{{currency}}": ctx.currency,
  };
  return Object.entries(values).reduce((text, [token, value]) => text.split(token).join(value), template);
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Builds a safe mailto: URL. Returns null if the customer has no usable email. */
export function buildMailto(email: string | null | undefined, subject: string, body: string): string | null {
  if (!email || !EMAIL_PATTERN.test(email)) return null;
  const url = `mailto:${encodeURIComponent(email)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  return url.length <= 1900 ? url : null;
}
