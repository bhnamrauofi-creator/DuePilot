import { z } from "zod";
import { ApiError } from "@/lib/api";
import { CURRENCY_PATTERN, isIsoDate, MAX_MINOR } from "@/lib/money";

export const optionalEmail = z
  .string()
  .trim()
  .max(254)
  .refine((v) => v === "" || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), "Enter a valid email address.")
  .optional()
  .nullable();

export const optionalText = (max: number) => z.string().trim().max(max).optional().nullable();

export const isoDate = z.string().refine(isIsoDate, "Use a YYYY-MM-DD date.");

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: string): boolean {
  return UUID_PATTERN.test(value);
}

export const currencyCode = z
  .string()
  .trim()
  .toUpperCase()
  .refine((v) => CURRENCY_PATTERN.test(v), "Use a three-letter currency code, for example USD.");

export const minorAmount = z
  .number()
  .int()
  .min(1)
  .max(MAX_MINOR, "Amount is too large.");

export const customerInput = z.object({
  name: z.string().trim().min(1, "Name is required.").max(200),
  email: optionalEmail,
  company: optionalText(200),
  phone: optionalText(60),
  notes: optionalText(2000),
});

export const customerPatch = customerInput.partial();

export const invoiceInput = z.object({
  customerId: z.string().uuid("Choose a customer."),
  invoiceNumber: z.string().trim().min(1, "Invoice number is required.").max(100),
  currency: currencyCode,
  totalMinor: minorAmount,
  issueDate: isoDate,
  dueDate: isoDate,
  notes: optionalText(2000),
});

export const invoicePatch = invoiceInput.partial();

export const paymentInput = z.object({
  kind: z.enum(["receipt", "reversal", "reversal_correction"]),
  amountMinor: minorAmount,
  idempotencyKey: z.string().trim().min(8, "Request key is too short.").max(100),
  reversesPaymentId: z.string().uuid().optional().nullable(),
  note: optionalText(500),
});

export const taskInput = z.object({
  title: z.string().trim().min(1, "Title is required.").max(200),
  dueDate: isoDate,
  invoiceId: z.string().uuid().optional().nullable(),
});

export const taskPatch = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  dueDate: isoDate.optional(),
  status: z.enum(["open", "done"]).optional(),
});

export const activityInput = z.object({
  invoiceId: z.string().uuid().optional().nullable(),
  customerId: z.string().uuid().optional().nullable(),
  message: z.string().trim().min(1, "Write a note.").max(2000),
});

export function parseWith<T>(schema: z.ZodType<T>, data: unknown, message = "Check the submitted fields."): T {
  const result = schema.safeParse(data);
  if (!result.success) {
    const first = result.error.issues[0];
    throw new ApiError(400, first ? `${message} ${first.message}` : message, "invalid_input");
  }
  return result.data;
}

export function cleanOptional(value: string | null | undefined): string | null {
  if (value === undefined || value === null) return null;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}
