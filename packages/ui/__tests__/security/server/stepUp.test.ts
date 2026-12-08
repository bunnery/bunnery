/**
 * The step-up page's server side (#937): the `stepUp` option (a same-origin
 * handler path, `ConfigError` otherwise), the config it adds,
 * `ui.stepUpUrl`, and the page's route — the kit's shell at
 * `<basePath>/step-up`, under its CSP (no inline script, `connect-src
 * 'self'`, which covers the handler), behind the UI's own guards.
 *
 * `securityStepUpUrl(basePath)` (#966) is `ui.stepUpUrl` known before the UI
 * exists: equal for every `basePath`, refusing what `securityUi()` refuses
 * with the same `ConfigError`.
 */
import { BunRouter, ConfigError } from "@kingsleyweb/bun-common";
import { afterAll, describe, expect, it } from "bun:test";
import { ConfigError as ContractConfigError } from "@kingsleyweb/bun-contract";
import { securityStepUpUrl } from "../../../lib/security";
import { securityStepUpUrl as browserStepUpUrl } from "../../../lib/security/browser";
import {
  closeSecurityApis,
  cspNonce,
  fetchSecurityShell,
  fixtureSecurityUi,
  memorySecurityApi,
  parseCsp,
} from "./helpers";

afterAll(closeSecurityApis);

/** Expects `fn` to throw a `ConfigError` matching `pattern`. */
function expectConfigError(fn: () => unknown, pattern: RegExp): void {
  let caught: unknown;
  try {
    fn();
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(ConfigError);
  expect((caught as Error).message).toMatch(pattern);
}

describe("the stepUp option", () => {
  it("adds the handler's path and the page's to the config, and stepUpUrl", () => {
    const ui = fixtureSecurityUi({
      stepUp: { endpoint: "/api/auth-step-up/" },
    });
    expect(ui.config.stepUp).toEqual({
      endpoint: "/api/auth-step-up",
      page: "/security/step-up",
    });
    expect(ui.stepUpUrl).toBe("/security/step-up");
    expect(Object.isFrozen(ui.config.stepUp)).toBe(true);
    const moved = fixtureSecurityUi({
      basePath: "/admin/sec",
      stepUp: { endpoint: "/auth/step-up" },
    });
    expect(moved.stepUpUrl).toBe("/admin/sec/step-up");
    expect(moved.config.stepUp?.page).toBe("/admin/sec/step-up");
  });

  it("without it: no step-up page, stepUpUrl undefined", () => {
    const ui = fixtureSecurityUi();
    expect(ui.config.stepUp).toBe(null);
    expect(ui.stepUpUrl).toBe(undefined);
  });

  it("refuses a cross-origin endpoint, whatever its form", () => {
    for (const endpoint of [
      "https://auth.example.com/step-up",
      "http://127.0.0.1/step-up",
      "//auth.example.com/step-up",
      "javascript:alert(1)",
    ]) {
      expectConfigError(
        () => fixtureSecurityUi({ stepUp: { endpoint } }),
        /stepUp\.endpoint must be on the UI's own origin/,
      );
    }
  });

  it("refuses an endpoint that is not an absolute path, or carries a query or fragment", () => {
    expectConfigError(
      () => fixtureSecurityUi({ stepUp: { endpoint: "api/step-up" } }),
      /stepUp\.endpoint must be an absolute path/,
    );
    expectConfigError(
      () => fixtureSecurityUi({ stepUp: { endpoint: "/" } }),
      /stepUp\.endpoint may not be "\/"/,
    );
    expectConfigError(
      () => fixtureSecurityUi({ stepUp: { endpoint: "/a/../b" } }),
      /stepUp\.endpoint may only contain/,
    );
    expectConfigError(
      () => fixtureSecurityUi({ stepUp: { endpoint: "/step-up?x=1" } }),
      /query or a fragment/,
    );
    expectConfigError(
      () => fixtureSecurityUi({ stepUp: { endpoint: 42 as never } }),
      /stepUp\.endpoint must be an absolute path/,
    );
  });

  it("refuses an endpoint the UI's or the API's router would answer", async () => {
    expectConfigError(
      () => fixtureSecurityUi({ stepUp: { endpoint: "/security" } }),
      /may not equal or sit under the UI's basePath/,
    );
    expectConfigError(
      () => fixtureSecurityUi({ stepUp: { endpoint: "/security/auth" } }),
      /may not equal or sit under the UI's basePath/,
    );
    const api = await memorySecurityApi({ basePath: "/sec-api" });
    expectConfigError(
      () => fixtureSecurityUi({ api, stepUp: { endpoint: "/sec-api/step" } }),
      /may not equal or sit under the API's basePath/,
    );
    // Beside both is fine; a prefix that is not a segment is beside.
    expect(
      fixtureSecurityUi({ api, stepUp: { endpoint: "/security-auth" } }).config
        .stepUp?.endpoint,
    ).toBe("/security-auth");
  });

  it("refuses anything but an object with endpoint", () => {
    for (const stepUp of ["/api/auth-step-up", null, [], 1]) {
      expectConfigError(
        () => fixtureSecurityUi({ stepUp: stepUp as never }),
        /stepUp must be an object/,
      );
    }
    expectConfigError(
      () =>
        fixtureSecurityUi({
          stepUp: { endpoint: "/a", page: "/b" } as never,
        }),
      /stepUp has no option "page"/,
    );
    expectConfigError(
      () => fixtureSecurityUi({ stepUp: {} as never }),
      /stepUp\.endpoint must be an absolute path/,
    );
  });
});

/** What `fn` throws (fails when it throws nothing). */
function thrown(fn: () => unknown): ConfigError {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(ConfigError);
    return error as ConfigError;
  }
  throw new Error("expected a ConfigError, nothing was thrown");
}

describe("securityStepUpUrl", () => {
  const stepUp = { endpoint: "/api/auth-step-up" };
  /** Root-level, nested, trailing slashes, every segment character the kit allows. */
  const BASES = [
    "/security",
    "/admin/security",
    "/admin/security/",
    "/a/b/c//",
    "/ops~1/sec_ui.v-2",
  ];

  it("is ui.stepUpUrl, for every basePath", () => {
    for (const basePath of BASES) {
      const ui = fixtureSecurityUi({ basePath, stepUp });
      expect(securityStepUpUrl(basePath)).toBe(ui.stepUpUrl!);
    }
    expect(securityStepUpUrl("/admin/security/")).toBe(
      "/admin/security/step-up",
    );
  });

  it("negative control: another basePath, or the path joined by hand, is not it", () => {
    const ui = fixtureSecurityUi({ basePath: "/admin/security/", stepUp });
    expect(securityStepUpUrl("/admin/sec")).not.toBe(ui.stepUpUrl!);
    // Unnormalised, a trailing slash drifts from the UI's own.
    expect(`${"/admin/security/"}/step-up`).not.toBe(ui.stepUpUrl!);
  });

  it("refuses what securityUi() refuses, with the same ConfigError", () => {
    for (const basePath of ["", "security", "/", "///", "/a/../b", "/a b"]) {
      const fromUi = thrown(() => fixtureSecurityUi({ basePath, stepUp }));
      const fromHelper = thrown(() => securityStepUpUrl(basePath));
      expect(fromHelper.message).toBe(fromUi.message);
      expect(fromHelper.details).toEqual(fromUi.details);
    }
    expect(
      thrown(() => securityStepUpUrl(1 as unknown as string)).message,
    ).toBe('basePath must be an absolute path starting with "/"');
  });

  it("is the same function from /security/browser, throwing the one ConfigError", () => {
    expect(browserStepUpUrl).toBe(securityStepUpUrl);
    // bun-contract's class, which bun-common re-exports: both checks hold.
    const error = thrown(() => browserStepUpUrl("security"));
    expect(error).toBeInstanceOf(ContractConfigError);
    expect(ContractConfigError).toBe(ConfigError);
  });
});

describe("the step-up page's route", () => {
  it("is the kit's shell at <basePath>/step-up, with the config and the nonce CSP", async () => {
    const ui = fixtureSecurityUi({
      stepUp: { endpoint: "/api/auth-step-up" },
    });
    for (const path of ["/step-up", "/step-up/"]) {
      const { response, shell, html } = await fetchSecurityShell(
        ui.router,
        path,
      );
      expect(response.status).toBe(200);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(shell.config).toEqual(JSON.parse(JSON.stringify(ui.config)));
      const csp = response.headers.get("content-security-policy");
      const nonce = cspNonce(csp);
      const directives = parseCsp(csp);
      // The handler is on the page's origin: 'self' covers it.
      expect(directives.get("connect-src")).toEqual(["'self'"]);
      expect(directives.get("script-src")).toEqual([
        "'self'",
        `'nonce-${nonce}'`,
      ]);
      expect(directives.get("frame-ancestors")).toEqual(["'none'"]);
      // No inline script: the page's code is the bundle, by src.
      const inline = [
        ...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g),
      ]
        .filter(([, attributes]) => !/\bsrc=/.test(attributes))
        .filter(
          ([, attributes]) => !/type="application\/json"/.test(attributes),
        );
      expect(inline).toEqual([]);
    }
  });

  it("is behind the UI's own guards: middleware and authorize", async () => {
    const seen: string[] = [];
    const ui = fixtureSecurityUi({
      stepUp: { endpoint: "/api/auth-step-up" },
      middleware: [
        (req, _res, next) => {
          seen.push(req.path);
          next();
        },
      ],
      authorize: (req) => req.get("x-operator") === "alice",
    });
    const refused = await ui.router.fetch("/step-up");
    expect(refused.status).toBe(403);
    expect(seen).toContain("/step-up");
    const allowed = await ui.router.fetch("/step-up", {
      headers: { "x-operator": "alice" },
    });
    expect(allowed.status).toBe(200);
  });

  it("mounted on a host, the page's path is stepUpUrl", async () => {
    const ui = fixtureSecurityUi({
      basePath: "/admin/security",
      stepUp: { endpoint: "/api/auth-step-up" },
    });
    const host = new BunRouter();
    host.use(ui.basePath, ui.router);
    const { response, shell } = await fetchSecurityShell(host, ui.stepUpUrl!);
    expect(response.status).toBe(200);
    expect(shell.config.stepUp).toEqual({
      endpoint: "/api/auth-step-up",
      page: "/admin/security/step-up",
    });
  });
});
