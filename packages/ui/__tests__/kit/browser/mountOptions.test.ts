/**
 * The options a mount takes in the server function's shape: `unauthorized`
 * resolved with the server's rules and defaults (bunnery/bunnery#1244: a
 * plain-JavaScript `{ redirectTo }` sent the browser to `?undefined=`), and
 * `csrfHeader` as `string | false` on every mount. No DOM: the pure halves
 * the mount functions call.
 */
import { describe, expect, it } from "bun:test";
import {
  requireMountCsrfHeader,
  resolveMountCsrfHeader,
} from "../../../lib/kit/browser/mount";
import {
  DEFAULT_RETURN_PARAM,
  unauthorizedRedirectUrl,
} from "../../../lib/kit/browser/unauthorized";
import {
  resolveMountUnauthorized,
  resolveUnauthorized,
} from "../../../lib/kit/browser/unauthorizedCheck";
import { resolveUnauthorized as serverResolveUnauthorized } from "../../../lib/kit/unauthorized";
import { untyped } from "../../harness/untyped";

describe("unauthorizedRedirectUrl (#1244)", () => {
  it("reads a returnParam left out as the default, as the server functions do", () => {
    const fromPlainJs = JSON.parse('{ "redirectTo": "/login" }') as never;
    expect(unauthorizedRedirectUrl(fromPlainJs, "/jobs/queues")).toBe(
      "/login?returnTo=%2Fjobs%2Fqueues",
    );
    expect(DEFAULT_RETURN_PARAM).toBe("returnTo");
  });

  it("still adds nothing for returnParam null", () => {
    expect(
      unauthorizedRedirectUrl(
        { redirectTo: "/login", returnParam: null },
        "/jobs",
      ),
    ).toBe("/login");
  });
});

describe("resolveMountUnauthorized", () => {
  it("fills in the server's defaults for the server's input shape", () => {
    const resolved = resolveMountUnauthorized(
      { redirectTo: "/login" },
      "mountJobsUi",
    );
    expect(resolved).toEqual({
      redirectTo: "/login",
      returnParam: "returnTo",
      statuses: [401],
    });
    expect(Object.isFrozen(resolved)).toBe(true);
  });

  it("gives what the server function gives, for the same input", () => {
    const fail = (message: string) => new Error(message);
    for (const input of [
      { redirectTo: "/login" },
      { redirectTo: "/login", returnParam: false as const },
      { redirectTo: "/login", returnParam: "next", statuses: [403, 401] },
      { redirectTo: "https://id.example/sign-in?app=jobs" },
    ] as const) {
      expect(resolveMountUnauthorized(input, "mountJobsUi")).toEqual(
        serverResolveUnauthorized(input, "/jobs", fail),
      );
    }
  });

  it("takes the resolved shape a host copies from ui.config, null meaning false", () => {
    expect(
      resolveMountUnauthorized(
        { redirectTo: "/login", returnParam: null, statuses: [401, 403] },
        "mountJobsUi",
      ),
    ).toEqual({
      redirectTo: "/login",
      returnParam: null,
      statuses: [401, 403],
    });
    expect(
      resolveMountUnauthorized(
        { redirectTo: "/login", returnParam: "returnTo", statuses: [401] },
        "mountJobsUi",
      ),
    ).toEqual({
      redirectTo: "/login",
      returnParam: "returnTo",
      statuses: [401],
    });
  });

  it("is off for null and unset", () => {
    expect(resolveMountUnauthorized(undefined, "mountJobsUi")).toBeNull();
    expect(resolveMountUnauthorized(null, "mountJobsUi")).toBeNull();
  });

  it("refuses what the server refuses, with a TypeError naming the mount", () => {
    const refuse = untyped(resolveMountUnauthorized);
    for (const [value, words] of [
      [{}, "unauthorized.redirectTo must be"],
      [
        { redirectTo: "javascript:alert(1)" },
        "unauthorized.redirectTo must be",
      ],
      [
        { redirectTo: "//evil.example" },
        `unauthorized.redirectTo may not start with "//"`,
      ],
      [
        { redirectTo: "/login", returnParam: "a b" },
        "unauthorized.returnParam",
      ],
      [{ redirectTo: "/login", statuses: [] }, "unauthorized.statuses"],
      [{ redirectTo: "/login", statuses: [500] }, "unauthorized.statuses"],
      ["/login", "unauthorized must be an object"],
    ] as const) {
      expect(() => refuse(value, "mountJobsUi")).toThrow(TypeError);
      expect(() => refuse(value, "mountJobsUi")).toThrow(
        `mountJobsUi: ${words}`,
      );
    }
  });

  it("does not refuse a target inside a basePath it does not know (the browser skips it)", () => {
    expect(
      resolveMountUnauthorized({ redirectTo: "/jobs/login" }, "mountJobsUi")
        ?.redirectTo,
    ).toBe("/jobs/login");
    // The server function, which knows its basePath, refuses it.
    expect(() =>
      resolveUnauthorized(
        { redirectTo: "/jobs/login" },
        "/jobs",
        (message) => new Error(message),
      ),
    ).toThrow("redirect loop");
  });
});

describe("csrfHeader on a mount", () => {
  it("is a header name, or none for false, null and unset", () => {
    expect(resolveMountCsrfHeader("x-jobs-csrf", "mountJobsUi")).toBe(
      "x-jobs-csrf",
    );
    for (const none of [false, null, undefined] as const) {
      expect(resolveMountCsrfHeader(none, "mountJobsUi")).toBeNull();
    }
  });

  it("refuses anything else with a TypeError", () => {
    for (const bad of ["", "x csrf", true, 1, {}]) {
      expect(() => untyped(resolveMountCsrfHeader)(bad, "mountDocsUi")).toThrow(
        "mountDocsUi: csrfHeader must be a header name or false",
      );
    }
  });

  it("where the API always checks one: the fallback when unset, false refused with the reason", () => {
    const fallback = "x-bun-security-csrf";
    expect(requireMountCsrfHeader(undefined, "mountSecurityUi", fallback)).toBe(
      fallback,
    );
    expect(requireMountCsrfHeader(null, "mountSecurityUi", fallback)).toBe(
      fallback,
    );
    expect(requireMountCsrfHeader("X-Csrf", "mountSecurityUi", fallback)).toBe(
      "x-csrf",
    );
    expect(() =>
      requireMountCsrfHeader(false, "mountSecurityUi", fallback),
    ).toThrow(
      "mountSecurityUi: csrfHeader cannot be false: the security API checks a CSRF header on every change, so the UI always sends one",
    );
    expect(() =>
      requireMountCsrfHeader("a b", "mountSecurityUi", fallback),
    ).toThrow("mountSecurityUi: csrfHeader must be a header name");
  });
});
