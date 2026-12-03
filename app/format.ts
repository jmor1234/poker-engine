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

/** dollars() without the cents when there are none. Stakes and buy-ins are whole dollars often enough that the ".00" is
 * only width, and width is what makes a two-column card wrap on a phone. */
export function whole(amount: Cents): string {
  return amount % 100 === 0 ? `$${(amount / 100).toLocaleString("en-US")}` : dollars(amount);
}

export function messageOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** Error codes the auth redirects can carry. The URL never supplies text, only a key into this table. */
const ERRORS: Record<string, string> = {
  signin: "That email and password did not match.",
  signup: "Could not create that account. Try another email or a longer password.",
  exists: "That email already has an account. Sign in instead.",
  guest: "Could not start a guest game. Try again in a minute.",
  keep: "Could not save the account. Check the email and use a password of at least 6 characters.",
  taken: "That email already has an account. Use another email.",
  // Supabase sends an expired or reused confirmation link back to the Site URL with this code.
  access_denied: "That link is no longer valid. Sign in, or create the account again.",
};

/**
 * The fixed text for a code from the URL, or undefined when there is no code. hasOwn, not a plain lookup: `__proto__`
 * and every other inherited name must fall through to the default text, not to a value off Object's prototype.
 */
export function errorText(code: string | undefined): string | undefined {
  if (code === undefined) return undefined;
  return Object.hasOwn(ERRORS, code) ? ERRORS[code] : "Sign-in failed. Try again.";
}

/** Notices work the same way: a key from the URL, fixed text from here. */
const NOTICES: Record<string, string> = {
  confirm: "Check your email for a confirmation link. Sign in after you have clicked it.",
  kept: "Account saved. Sign in with that email and password on any device.",
};

export function noticeText(code: string | undefined): string | undefined {
  return code !== undefined && Object.hasOwn(NOTICES, code) ? NOTICES[code] : undefined;
}
