import { and, asc, eq } from "drizzle-orm";
import type { Database } from "@/db";
import { activities, invoicePayments, invoices } from "@/db/schema";
import { ApiError } from "@/lib/api";
import { validateLedgerOrder, validateNewEntry, type LedgerEntry, type LedgerKind } from "@/lib/ledger";
import { formatMinor } from "@/lib/money";

export type RecordEntryInput = {
  workspaceId: string;
  invoiceId: string;
  actorId: string;
  kind: LedgerKind;
  amountMinor: number;
  idempotencyKey: string;
  reversesPaymentId?: string | null;
  note?: string | null;
};

function sameEntry(
  existing: { invoiceId: string; kind: string; amountMinor: number; reversesPaymentId: string | null },
  expected: { invoiceId: string; kind: string; signedAmountMinor: number; reversesPaymentId: string | null },
): boolean {
  return (
    existing.invoiceId === expected.invoiceId &&
    existing.kind === expected.kind &&
    existing.amountMinor === expected.signedAmountMinor &&
    (existing.reversesPaymentId ?? null) === (expected.reversesPaymentId ?? null)
  );
}

/**
 * Appends one ledger entry inside a transaction.
 * The invoice row is locked so concurrent payments, reversals and corrections
 * cannot overdraw or exceed limits. Duplicate idempotency keys return the first result.
 */
export async function recordLedgerEntry(
  db: Database,
  input: RecordEntryInput,
): Promise<{ payment: typeof invoicePayments.$inferSelect; replayed: boolean }> {
  validateLedgerOrder(input.kind, input.reversesPaymentId ?? null);
  const signedAmountMinor = input.kind === "reversal" ? -input.amountMinor : input.amountMinor;

  try {
    return await db.transaction(async (tx) => {
      const [invoice] = await tx
        .select()
        .from(invoices)
        .where(and(eq(invoices.id, input.invoiceId), eq(invoices.workspaceId, input.workspaceId)))
        .for("update");
      if (!invoice) throw new ApiError(404, "Invoice not found.");

      const [existing] = await tx
        .select()
        .from(invoicePayments)
        .where(and(eq(invoicePayments.workspaceId, input.workspaceId), eq(invoicePayments.idempotencyKey, input.idempotencyKey)))
        .limit(1);
      if (existing) {
        if (
          sameEntry(existing, {
            invoiceId: input.invoiceId,
            kind: input.kind,
            signedAmountMinor,
            reversesPaymentId: input.reversesPaymentId ?? null,
          })
        ) {
          return { payment: existing, replayed: true };
        }
        throw new ApiError(409, "This request key was already used for a different payment.", "idempotency_conflict");
      }

      const rows = await tx
        .select({
          id: invoicePayments.id,
          kind: invoicePayments.kind,
          amountMinor: invoicePayments.amountMinor,
          reversesPaymentId: invoicePayments.reversesPaymentId,
        })
        .from(invoicePayments)
        .where(eq(invoicePayments.invoiceId, invoice.id))
        .orderBy(asc(invoicePayments.createdAt), asc(invoicePayments.id));

      let signed: number;
      try {
        signed = validateNewEntry({
          kind: input.kind,
          amountMinor: input.amountMinor,
          reversesPaymentId: input.reversesPaymentId ?? null,
          invoiceTotalMinor: invoice.totalMinor,
          entries: rows as LedgerEntry[],
        }).signedAmountMinor;
      } catch (error) {
        throw new ApiError(400, error instanceof Error ? error.message : "Invalid payment.", "invalid_payment");
      }

      const [created] = await tx
        .insert(invoicePayments)
        .values({
          workspaceId: input.workspaceId,
          invoiceId: invoice.id,
          kind: input.kind,
          amountMinor: signed,
          reversesPaymentId: input.reversesPaymentId ?? null,
          idempotencyKey: input.idempotencyKey,
          note: input.note ?? null,
          createdBy: input.actorId,
        })
        .returning();

      const labels: Record<LedgerKind, string> = {
        receipt: "Payment",
        reversal: "Reversal",
        reversal_correction: "Reversal correction",
      };
      await tx.insert(activities).values({
        workspaceId: input.workspaceId,
        invoiceId: invoice.id,
        type: input.kind === "receipt" ? "payment_recorded" : input.kind === "reversal" ? "payment_reversed" : "reversal_corrected",
        message: `${labels[input.kind]} of ${formatMinor(input.amountMinor, invoice.currency)} for invoice ${invoice.invoiceNumber}.`,
        metadata: {
          paymentId: created.id,
          kind: input.kind,
          amountMinor: signed,
          reversesPaymentId: input.reversesPaymentId ?? null,
        },
        actorId: input.actorId,
      });

      return { payment: created, replayed: false };
    });
  } catch (error) {
    // A unique key collision can happen across two different invoices at the same time.
    const pgError = error as { code?: string };
    if (pgError?.code === "23505") {
      const [existing] = await db
        .select()
        .from(invoicePayments)
        .where(and(eq(invoicePayments.workspaceId, input.workspaceId), eq(invoicePayments.idempotencyKey, input.idempotencyKey)))
        .limit(1);
      if (
        existing &&
        sameEntry(existing, {
          invoiceId: input.invoiceId,
          kind: input.kind,
          signedAmountMinor,
          reversesPaymentId: input.reversesPaymentId ?? null,
        })
      ) {
        return { payment: existing, replayed: true };
      }
      throw new ApiError(409, "This request key was already used for a different payment.", "idempotency_conflict");
    }
    throw error;
  }
}
