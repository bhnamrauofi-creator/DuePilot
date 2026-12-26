import { daysBetween, MAX_MINOR } from "./money";

export type LedgerKind = "receipt" | "reversal" | "reversal_correction";

export type LedgerEntry = {
  id: string;
  kind: LedgerKind;
  amountMinor: number;
  reversesPaymentId: string | null;
};

export type InvoiceLike = {
  totalMinor: number;
  currency: string;
  dueDate: string;
};

export type InvoiceSummary = {
  paidMinor: number;
  outstandingMinor: number;
  status: "paid" | "overdue" | "open";
  daysOverdue: number;
};

/** Paid and outstanding are always derived from ledger entries, never stored. */
export function summarizeInvoice(invoice: InvoiceLike, entries: Pick<LedgerEntry, "amountMinor">[], today: string): InvoiceSummary {
  const paidMinor = entries.reduce((sum, entry) => sum + entry.amountMinor, 0);
  if (!Number.isSafeInteger(paidMinor) || Math.abs(paidMinor) > MAX_MINOR) {
    throw new Error("Ledger sum is out of range.");
  }
  const outstandingMinor = invoice.totalMinor - paidMinor;
  const daysOverdue = outstandingMinor > 0 ? Math.max(0, daysBetween(invoice.dueDate, today)) : 0;
  let status: InvoiceSummary["status"] = "open";
  if (outstandingMinor <= 0) status = "paid";
  else if (daysOverdue > 0) status = "overdue";
  return { paidMinor, outstandingMinor, status, daysOverdue };
}

/**
 * Validates a new append-only entry against existing entries for one invoice.
 * Returns the signed amount to store, or throws a user-facing error.
 * The caller must run this inside a transaction that locks the invoice row.
 */
export function validateNewEntry(params: {
  kind: LedgerKind;
  amountMinor: number; // positive magnitude from the client
  reversesPaymentId?: string | null;
  invoiceTotalMinor: number;
  entries: LedgerEntry[];
}): { signedAmountMinor: number } {
  const { kind, amountMinor, invoiceTotalMinor, entries } = params;
  if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0 || amountMinor > MAX_MINOR) {
    throw new Error("Amount must be a positive integer in minor units.");
  }

  const currentPaid = entries.reduce((s, e) => s + e.amountMinor, 0);
  const currentOutstanding = invoiceTotalMinor - currentPaid;

  if (kind === "receipt") {
    if (params.reversesPaymentId) throw new Error("A receipt must not reference another payment.");
    if (amountMinor > currentOutstanding) {
      throw new Error("Payment exceeds the outstanding balance.");
    }
    return { signedAmountMinor: amountMinor };
  }

  const targetId = params.reversesPaymentId;
  if (!targetId) throw new Error(`${kind} must reference an earlier payment.`);
  const target = entries.find((e) => e.id === targetId);
  if (!target) throw new Error("The referenced payment was not found on this invoice.");

  if (kind === "reversal") {
    if (target.kind !== "receipt") throw new Error("A reversal must reference a receipt.");
    const targetReversals = entries.filter((e) => e.kind === "reversal" && e.reversesPaymentId === target.id);
    const correctionByReversal = new Map<string, number>();
    for (const e of entries) {
      if (e.kind === "reversal_correction" && e.reversesPaymentId) {
        correctionByReversal.set(e.reversesPaymentId, (correctionByReversal.get(e.reversesPaymentId) ?? 0) + e.amountMinor);
      }
    }
    const alreadyReversed = targetReversals.reduce(
      (sum, r) => sum + Math.abs(r.amountMinor) - (correctionByReversal.get(r.id) ?? 0),
      0,
    );
    const reversible = target.amountMinor - alreadyReversed;
    if (amountMinor > reversible) throw new Error("Reversal exceeds the unreversed amount of the receipt.");
    if (currentPaid - amountMinor < 0) throw new Error("Reversal would make the paid amount negative.");
    return { signedAmountMinor: -amountMinor };
  }

  // reversal_correction
  if (target.kind !== "reversal") throw new Error("A correction must reference a reversal.");
  const alreadyCorrected = entries
    .filter((e) => e.kind === "reversal_correction" && e.reversesPaymentId === target.id)
    .reduce((sum, e) => sum + e.amountMinor, 0);
  const correctable = Math.abs(target.amountMinor) - alreadyCorrected;
  if (amountMinor > correctable) throw new Error("Correction exceeds the remaining reversed amount.");
  if (currentPaid + amountMinor > invoiceTotalMinor) throw new Error("Correction would exceed the invoice total.");
  return { signedAmountMinor: amountMinor };
}

/** Validates ledger shape for ordering (target must exist before its reversal/correction). */
export function validateLedgerOrder(kind: LedgerKind, reversesPaymentId: string | null): void {
  if (kind === "receipt" && reversesPaymentId) throw new Error("A receipt must not reference another payment.");
  if (kind !== "receipt" && !reversesPaymentId) throw new Error("Reversal and correction entries need a target payment.");
}
