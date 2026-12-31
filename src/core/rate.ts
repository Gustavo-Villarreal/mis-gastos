import type { Rate } from "./income";

/**
 * The only address outside its own site that the app may contact, and only when
 * the person asks. vite.config.ts and sw.js allow this same host and no other.
 * The request is always identical: nothing about the person can travel in it.
 */
export const RATE_URL = "https://api.frankfurter.dev/v1/latest?base=USD&symbols=MXN";

/** Accept only a believable answer. */
export function readRate(answer: unknown): Rate | null {
  if (typeof answer !== "object" || answer === null) return null;
  const { date, rates } = answer as { date?: unknown; rates?: { MXN?: unknown } | null };
  const value = rates?.MXN;
  if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !isRateValue(value)) return null;
  return { value, date, source: "auto" };
}

export const isRateValue = (v: unknown): v is number => typeof v === "number" && v >= 5 && v <= 100;

export async function fetchRate(): Promise<Rate | null> {
  try {
    const response = await fetch(RATE_URL, { credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store", signal: AbortSignal.timeout(12_000) });
    return response.ok ? readRate(await response.json()) : null;
  } catch {
    return null;
  }
}
