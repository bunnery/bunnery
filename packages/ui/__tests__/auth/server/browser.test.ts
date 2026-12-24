/**
 * The browser contract's pure parts: `authUiLinks` (paths and absolute
 * links, its refusals), `isAuthUiDescription` (the version check, against a
 * real description), and the kit's CSP with a widget's `scriptSrc` and
 * `frameSrc`.
 */
import { describeAuth } from "@bunnery/auth/ui";
import { describe, expect, it } from "bun:test";
import { authUiLinks } from "../../../lib/auth";
import { isAuthUiDescription } from "../../../lib/auth/browser";
import { cspHeader } from "../../../lib/kit/shell";
import { makeAuth, parseCsp } from "./helpers";

describe("authUiLinks", () => {
  it("builds paths under the base, and absolute links with an origin", () => {
    const paths = authUiLinks();
    expect(paths.signIn()).toBe("/auth/sign-in");
    expect(paths.signIn("/billing")).toBe("/auth/sign-in?returnTo=%2Fbilling");
    expect(paths.invitation("inv/1")).toBe("/auth/accept-invitation/inv%2F1");
    expect([paths.error, paths.confirm, paths.account]).toEqual([
      "/auth/error",
      "/auth/confirm",
      "/auth/account",
    ]);
    const links = authUiLinks({
      basePath: "/id/",
      origin: "https://app.example.com",
      returnParam: "next",
    });
    expect(links.signIn("/x")).toBe(
      "https://app.example.com/id/sign-in?next=%2Fx",
    );
    expect(links.error).toBe("https://app.example.com/id/error");
    expect(Object.isFrozen(links)).toBe(true);
  });

  it("refuses an unusable base path, origin or parameter", () => {
    expect(() => authUiLinks({ basePath: "auth" })).toThrow(
      'authUiLinks(): basePath must be an absolute path starting with "/"',
    );
    for (const origin of [
      "app.example.com",
      "https://app.example.com/path",
      "javascript:alert(1)",
      "https://u:p@app.example.com",
    ]) {
      expect(() => authUiLinks({ origin }), origin).toThrow(
        "authUiLinks(): origin must be an http(s) origin with no path, like https://app.example.com",
      );
    }
    expect(() => authUiLinks({ returnParam: "a b" })).toThrow(
      'authUiLinks(): returnParam must be letters, digits, "_", ".", "~" and "-"',
    );
  });
});

describe("isAuthUiDescription", () => {
  it("accepts describeAuth's own description, and refuses another version or shape", async () => {
    const description = await describeAuth(makeAuth(), { warn: false });
    expect(isAuthUiDescription(JSON.parse(JSON.stringify(description)))).toBe(
      true,
    );
    for (const bad of [
      null,
      "x",
      { ...description, version: 2 },
      { ...description, signIn: null },
      { ...description, signUp: { ...description.signUp, fields: "none" } },
      { ...description, password: { minLength: "8", maxLength: 128 } },
    ]) {
      expect(isAuthUiDescription(bad)).toBe(false);
    }
  });
});

describe("the kit's CSP with a widget", () => {
  it("adds scriptSrc after the nonce and a frame-src only when given, dropping a source that is not one token", () => {
    const plain = parseCsp(cspHeader({ nonce: "n" }));
    expect(plain.get("script-src")).toEqual(["'self'", "'nonce-n'"]);
    expect(plain.has("frame-src")).toBe(false);
    const widget = parseCsp(
      cspHeader({
        nonce: "n",
        scriptSrc: ["https://challenges.cloudflare.com", "bad; source"],
        frameSrc: ["https://challenges.cloudflare.com"],
      }),
    );
    expect(widget.get("script-src")).toEqual([
      "'self'",
      "'nonce-n'",
      "https://challenges.cloudflare.com",
    ]);
    expect(widget.get("frame-src")).toEqual([
      "'self'",
      "https://challenges.cloudflare.com",
    ]);
    expect(widget.get("frame-ancestors")).toEqual(["'none'"]);
  });
});
