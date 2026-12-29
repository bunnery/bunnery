/**
 * The sign-in pages' `stepUp` option: the step-up handler "Confirm it's you"
 * calls, checked by the kit's rule (as `securityUi()`'s), carried in the
 * configuration as `stepUp: { endpoint }` (or `null`), and `/confirm`
 * served as a page with or without it. The negative controls: the same
 * checks fed what they must refuse, and the security UI's own messages kept
 * word for word now that the rule is shared.
 */
import { describe, expect, it } from "bun:test";
import { ConfigError } from "@bunnery/common";
import { resolveStepUpEndpoint } from "../../../lib/kit/stepUp";
import { fixtureAuthUi, hosted, shellConfig } from "./helpers";

describe("authUi({ stepUp })", () => {
  const refusals: Array<[unknown, string]> = [
    ["/api/auth-step-up", "authUi(): stepUp must be an object: { endpoint }"],
    [
      { endpoint: "/api/auth-step-up", page: "/x" },
      'authUi(): stepUp has no option "page"',
    ],
    [
      { endpoint: "https://elsewhere.example/api/auth-step-up" },
      "authUi(): stepUp.endpoint must be on the UI's own origin",
    ],
    [
      { endpoint: "//elsewhere.example/step-up" },
      "authUi(): stepUp.endpoint must be on the UI's own origin",
    ],
    [
      { endpoint: "/api/auth-step-up?x=1" },
      "authUi(): stepUp.endpoint may not carry a query or a fragment",
    ],
    [
      { endpoint: "/auth/step-up" },
      "authUi(): stepUp.endpoint /auth/step-up may not equal or sit under the UI's basePath /auth: the UI would answer its requests",
    ],
    [
      { endpoint: "/api/auth/step-up" },
      "authUi(): stepUp.endpoint /api/auth/step-up may not equal or sit under better-auth's base path /api/auth",
    ],
    [{ endpoint: 42 }, "authUi(): stepUp.endpoint"],
  ];
  for (const [stepUp, message] of refusals) {
    it(`refuses ${JSON.stringify(stepUp)}`, () => {
      expect(() => fixtureAuthUi({ stepUp: stepUp as never })).toThrow(message);
    });
  }

  it("refuses it with better-auth on another origin", () => {
    expect(() =>
      fixtureAuthUi({
        authBase: "https://id.example.com/api/auth",
        stepUp: { endpoint: "/api/auth-step-up" },
      }),
    ).toThrow("authUi(): stepUp needs better-auth on the pages' own origin");
  });

  it("carries the endpoint in the configuration, without a trailing slash; null without it", async () => {
    const withIt = fixtureAuthUi({
      stepUp: { endpoint: "/api/auth-step-up/" },
    });
    const response = await hosted(withIt).fetch("/auth/confirm");
    expect(response.status).toBe(200);
    expect(shellConfig(await response.text()).stepUp).toEqual({
      endpoint: "/api/auth-step-up",
    });
    const without = fixtureAuthUi();
    const plain = await hosted(without).fetch("/auth/confirm");
    expect(plain.status).toBe(200);
    expect(shellConfig(await plain.text()).stepUp).toBeNull();
  });

  it("serves /confirm at the address the links give", () => {
    expect(fixtureAuthUi().links.confirm).toBe("/auth/confirm");
  });
});

describe("the shared rule, as the security UI words it", () => {
  const fail = (message: string, context: Record<string, unknown>) =>
    new ConfigError(message, context);
  const api = {
    path: "/admin/security-api",
    name: "the API's basePath",
    contextKey: "apiBasePath",
  };

  it("names the API's basePath, with its context key", () => {
    let caught: unknown;
    try {
      resolveStepUpEndpoint(
        { endpoint: "/admin/security-api/step-up" },
        "/admin/security",
        api,
        fail,
      );
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(ConfigError);
    expect((caught as Error).message).toBe(
      "stepUp.endpoint /admin/security-api/step-up may not equal or sit under the API's basePath /admin/security-api",
    );
    expect((caught as ConfigError).details).toEqual({
      endpoint: "/admin/security-api/step-up",
      apiBasePath: "/admin/security-api",
    });
  });

  it("accepts a path beside both, and nothing without the option", () => {
    expect(
      resolveStepUpEndpoint(
        { endpoint: "/api/auth-step-up" },
        "/admin/security",
        api,
        fail,
      ),
    ).toBe("/api/auth-step-up");
    expect(
      resolveStepUpEndpoint(undefined, "/admin/security", api, fail),
    ).toBeNull();
  });
});
