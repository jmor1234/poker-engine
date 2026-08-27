import type { Cents } from "../src/types";

/**
 * The two screens speak dollars to the person and cents to the server. Both conversions live here so a chip amount is
 * rounded once and clamped to the range it was offered in before it is sent; a blank or unparsable field is the floor.
 */
export function cents(typed: string, min: Cents, max: Cents): Cents {
  const n = Math.round(Number(typed) * 100);
  return Number.isFinite(n) ? Math.min(Math.max(n, min), max) : min;
}

export function dollars(amount: Cents): string {
  return `$${(amount / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function messageOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
