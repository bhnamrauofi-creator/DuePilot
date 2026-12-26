export const MAX_MINOR = 9_007_199_254_740_991;
export const CURRENCY_PATTERN = /^[A-Z]{3}$/;

export function assertMinorAmount(value: number, label = "amount"): number {
  if (!Number.isSafeInteger(value)) {
    throw new Error(`${label} must be an integer in minor units.`);
  }
  if (value <= 0 || value > MAX_MINOR) {
    throw new Error(`${label} must be between 1 and ${MAX_MINOR} minor units.`);
  }
  return value;
}

/** Deterministic format from integer minor units. No locale dependence. */
export function formatMinor(amountMinor: number, currency: string): string {
  if (!Number.isSafeInteger(amountMinor)) throw new Error("Amount must be an integer in minor units.");
  const negative = amountMinor < 0;
  const abs = Math.abs(amountMinor);
  const whole = Math.floor(abs / 100)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const fraction = String(abs % 100).padStart(2, "0");
  return `${negative ? "-" : ""}${currency} ${whole}.${fraction}`;
}

/** Days between two YYYY-MM-DD dates. Positive when b is after a. */
export function daysBetween(a: string, b: string): number {
  const start = Date.parse(`${a}T00:00:00Z`);
  const end = Date.parse(`${b}T00:00:00Z`);
  if (Number.isNaN(start) || Number.isNaN(end)) throw new Error("Invalid date.");
  return Math.round((end - start) / 86_400_000);
}

export function todayUtc(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

export function isIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}
