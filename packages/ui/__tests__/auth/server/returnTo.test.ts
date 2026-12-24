/**
 * `safeReturnTo` over a corpus of known open-redirect bypasses, with a
 * negative control: the same corpus through a copy whose path rule is
 * weakened to `startsWith("/")` must let some through.
 */
import { describe, expect, it } from "bun:test";
import { safeReturnTo } from "../../../lib/auth/browser";

const OPTIONS = {
  origin: "https://app.example.com",
  basePath: "/auth",
  returnOrigins: ["https://admin.example.com", "https://xn--exmple-cua.com"],
  fallback: "/home",
};

/** Targets that must land on the fallback. */
const REFUSED: readonly unknown[] = [
  undefined,
  null,
  42,
  "",
  "//evil.example",
  "//evil.example/path",
  "/\\evil.example",
  "\\\\evil.example",
  "/\\/evil.example",
  "java\tscript:alert(1)",
  "javascript:alert(1)",
  "data:text/html,hi",
  "https:evil.example",
  "https:/evil.example",
  "https://evil.example",
  "http://app.example.com.evil.example",
  "https://app.example.com@evil.example",
  "https://good@evil.example",
  "https://user:pw@app.example.com/x",
  "https://exаmple.com", // a Cyrillic а
  " /settings",
  "/settings ",
  "/sett\nings",
  "/settings\u0000",
  `/${"a".repeat(4096)}`,
  "/auth/sign-in",
  "/auth/sign-in/",
  "/AUTH/Sign-In?x=1",
  "/auth/sign-up",
  "/auth/sign-out",
  "/auth/two-factor",
  "/auth/%73ign-in",
  "https://app.example.com/auth/sign-in",
  "ftp://admin.example.com/",
  "settings",
  "?returnTo=/x",
];

/** Targets that are kept, with what is answered. */
const KEPT: ReadonlyArray<[string, string]> = [
  ["/", "/"],
  ["/settings", "/settings"],
  ["/settings?tab=2#top", "/settings?tab=2#top"],
  ["/%2F%2Fevil.example", "/%2F%2Fevil.example"],
  ["/%09/evil.example", "/%09/evil.example"],
  ["/a/../b", "/b"],
  ["/auth/account", "/auth/account"],
  ["/auth/error", "/auth/error"],
  ["https://app.example.com/billing", "https://app.example.com/billing"],
  [
    "https://admin.example.com/queues?x=1",
    "https://admin.example.com/queues?x=1",
  ],
  ["HTTPS://ADMIN.EXAMPLE.COM/x", "HTTPS://ADMIN.EXAMPLE.COM/x"],
];

/** A weakened copy: any string starting with "/" is a path. */
function weakened(value: unknown): string {
  return typeof value === "string" && value.startsWith("/")
    ? value
    : OPTIONS.fallback;
}

describe("safeReturnTo", () => {
  it("lands every bypass on the fallback", () => {
    for (const value of REFUSED) {
      expect(safeReturnTo(value, OPTIONS), JSON.stringify(value)).toBe("/home");
    }
  });

  it("keeps a safe target, a path as a path", () => {
    for (const [value, kept] of KEPT) {
      expect(safeReturnTo(value, OPTIONS), value).toBe(kept);
    }
  });

  it("allows no other origin without returnOrigins", () => {
    expect(
      safeReturnTo("https://admin.example.com/x", {
        ...OPTIONS,
        returnOrigins: [],
      }),
    ).toBe("/home");
  });

  it("negative control: the corpus catches a rule weakened to startsWith('/')", () => {
    const through = REFUSED.filter((value) => weakened(value) !== "/home");
    expect(through.length).toBeGreaterThan(5);
  });
});
