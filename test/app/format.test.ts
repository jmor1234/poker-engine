import { cents, dollars, errorText, whole } from "../../app/format";

/**
 * The one conversion between what a person types and what the server is asked to move. Expected values are hand-
 * authored, not derived: a dollar string, a range, and the whole number of cents that may be sent.
 */
test("dollars a person typed become whole cents inside the offered range", () => {
  expect(cents("150.00", 6000, 15000)).toBe(15000);
  expect(cents("72.50", 6000, 15000)).toBe(7250);
  // Rounded to the cent, never truncated, so a typed third digit cannot shave a cent off the ask.
  expect(cents("72.505", 6000, 15000)).toBe(7251);
  expect(cents("0.1", 1, 15000)).toBe(10);
  // Clamped to the range that was shown, in both directions.
  expect(cents("1000", 6000, 15000)).toBe(15000);
  expect(cents("5", 6000, 15000)).toBe(6000);
  // A blank or unparsable field is the floor, never NaN and never the top.
  expect(cents("", 6000, 15000)).toBe(6000);
  expect(cents("abc", 6000, 15000)).toBe(6000);
});

test("dollars groups thousands, which the top rungs need", () => {
  expect(dollars(1_500_000)).toBe("$15,000.00");
  expect(dollars(60_00)).toBe("$60.00");
});

/** Whole dollars lose the cents, everything else reads exactly as dollars() does. Expected strings hand-authored. */
test("whole drops the cents only when there are none", () => {
  expect(whole(0)).toBe("$0");
  expect(whole(50)).toBe("$0.50");
  expect(whole(100)).toBe("$1");
  expect(whole(150_000)).toBe("$1,500");
  expect(whole(3_750_000)).toBe("$37,500");
  expect(whole(1250)).toBe("$12.50");
});

/** A code from the URL only ever picks fixed text. Written out here, not imported, so a reworded message is caught. */
test("an auth code maps to fixed text and everything else to the fallback", () => {
  expect(errorText(undefined)).toBe(undefined);
  expect(errorText("signin")).toBe("That email and password did not match.");
  expect(errorText("signup")).toBe("Could not create that account. Try another email or a longer password.");
  expect(errorText("access_denied")).toBe("That link is no longer valid. Sign in, or create the account again.");
  expect(errorText("nonsense")).toBe("Sign-in failed. Try again.");
  // Inherited names are unknown codes, not values off Object's prototype.
  expect(errorText("__proto__")).toBe("Sign-in failed. Try again.");
  expect(errorText("constructor")).toBe("Sign-in failed. Try again.");
  expect(errorText("toString")).toBe("Sign-in failed. Try again.");
});
