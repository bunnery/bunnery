/**
 * Reading the configuration `authUi()` inlines (`app/auth/config.ts`): the
 * fields the pages rely on are checked, so a stale or hand-edited shell fails
 * with a message naming the field; the rest are as the server resolved them.
 */
import { describe, expect, it } from "bun:test";
import { AuthUiConfigError, parseAuthUiConfig } from "../../../app/auth/config";
import { fixtureConfig } from "./fixtures";

/** The message `parseAuthUiConfig(value)` throws. */
function refusal(value: object): string {
  try {
    parseAuthUiConfig(value);
  } catch (error) {
    if (error instanceof AuthUiConfigError) return error.message;
    throw error;
  }
  throw new Error("the configuration was accepted");
}

describe("parseAuthUiConfig", () => {
  it("keeps a whole configuration as it is (the control)", () => {
    const config = fixtureConfig({
      brand: {
        name: "Acme",
        logo: "/logo.svg",
        logoDark: null,
        homeUrl: "https://acme.example",
      },
      fields: {
        company: {
          label: "Company",
          placeholder: "Acme Ltd",
          help: null,
          order: 1,
          hidden: false,
        },
      },
      captcha: {
        widget: {
          provider: "turnstile",
          field: "cf-turnstile-response",
          data: { siteKey: "1x00000000000000000000AA" },
        },
        endpoints: ["/sign-up/email"],
        hosts: {
          script: ["https://challenges.cloudflare.com"],
          frame: ["https://challenges.cloudflare.com"],
          connect: [],
        },
      },
      stepUp: { endpoint: "/api/auth-step-up" },
      encryption: { publicKeys: "bxp1.demo-key-not-a-real-key" },
    });
    expect(parseAuthUiConfig(config)).toEqual(config);
  });

  it("refuses a description from another version", () => {
    expect(refusal({ ...fixtureConfig(), description: { version: 99 } })).toBe(
      "The UI configuration's description is missing or from another version of @bunnery/auth.",
    );
  });

  it("refuses a non-string title, as before", () => {
    expect(refusal({ ...fixtureConfig(), title: 1 })).toBe(
      `The UI configuration's "title" is not a string.`,
    );
  });
});
