/**
 * The `captcha` option and better-auth's `captcha` plugin on the server:
 * the widget the configuration carries (its site key, the plugin's action,
 * reCAPTCHA's version), the start-up warnings for one the pages cannot
 * draw, and the CSP that lets the widgets load (the hosts held equal to
 * @bunnery/security's).
 */
import type { AuthUiCaptchaWidgetName } from "../../../lib/auth/captcha";
import { describe, expect, it } from "bun:test";
import { createTestLogger } from "@bunnery/common";
import { hcaptcha, recaptcha, turnstile } from "@bunnery/security/challenge";
import { captcha } from "better-auth/plugins";
import {
  AUTH_UI_CAPTCHA_WIDGETS,
  captchaHostsOf,
  pageCaptcha,
  resolveCaptchaOptions,
} from "../../../lib/auth/captcha";
import {
  fetchAuthShell,
  fixtureAuthUi,
  hosted,
  makeAuth,
  parseCsp,
} from "./helpers";

/** better-auth with its captcha plugin for `provider`. */
function withCaptcha(options: Record<string, unknown>) {
  return makeAuth({
    plugins: [
      captcha({
        secretKey: "captcha-secret-not-real",
        ...options,
      } as Parameters<typeof captcha>[0]),
    ],
  });
}

/** The shell's config and CSP for `ui`. */
async function shellOf(ui: ReturnType<typeof fixtureAuthUi>) {
  const { response, shell } = await fetchAuthShell(
    hosted(ui),
    `${ui.basePath}/sign-in`,
  );
  return {
    config: shell.config,
    csp: parseCsp(response.headers.get("content-security-policy")),
  };
}

describe("authUi({ captcha })", () => {
  it("refuses an unusable option", () => {
    const fail = (message: string) => new TypeError(message);
    for (const [input, message] of [
      ["turnstile", "captcha must be an object"],
      [{ siteKey: "" }, "captcha.siteKey must be a non-empty string"],
      [{ version: 1 }, "captcha.version must be 2 or 3"],
      [{ widgets: "hcaptcha" }, "captcha.widgets must be an array"],
      [{ widgets: ["friendly"] }, "captcha.widgets may name"],
      [{ action: "sign_in" }, "captcha.action is not an option"],
    ] as const) {
      expect(() => resolveCaptchaOptions(input as never, fail)).toThrow(
        message,
      );
    }
    expect(() => fixtureAuthUi({ captcha: { version: 4 as 2 } })).toThrow(
      "authUi(): captcha.version must be 2 or 3",
    );
  });

  it("without a CAPTCHA, the config carries none and the CSP adds no host", async () => {
    const { config, csp } = await shellOf(fixtureAuthUi());
    expect(config.captcha).toBeNull();
    expect(csp.get("script-src")).toHaveLength(2);
    expect(csp.get("frame-src")).toBeUndefined();
  });

  it("draws Turnstile for better-auth's plugin with the option's site key and the plugin's action, and lets its hosts in", async () => {
    const ui = fixtureAuthUi({
      auth: withCaptcha({
        provider: "cloudflare-turnstile",
        expectedAction: "sign_in",
        endpoints: ["/sign-in/email", "/sign-up/*"],
      }),
      captcha: { siteKey: "1x00000000000000000000AA" },
    });
    const { config, csp } = await shellOf(ui);
    expect(config.captcha).toEqual({
      widget: {
        provider: "turnstile",
        field: "cf-turnstile-response",
        action: "sign_in",
        data: { siteKey: "1x00000000000000000000AA" },
      },
      endpoints: ["/sign-in/email", "/sign-up/*"],
      hosts: captchaHostsOf("turnstile"),
    });
    expect(csp.get("script-src")).toContain(
      "https://challenges.cloudflare.com",
    );
    expect(csp.get("frame-src")).toEqual([
      "'self'",
      "https://challenges.cloudflare.com",
    ]);
    expect(csp.get("connect-src")).toContain(
      "https://challenges.cloudflare.com",
    );
    // The secret never reaches the page.
    expect(JSON.stringify(config)).not.toContain("captcha-secret-not-real");
  });

  it("takes hCaptcha's site key from the plugin, and reCAPTCHA's version from the option", async () => {
    const h = await shellOf(
      fixtureAuthUi({
        auth: withCaptcha({ provider: "hcaptcha", siteKey: "plugin-key" }),
        captcha: { siteKey: "option-key" },
      }),
    );
    expect(
      (h.config.captcha as { widget: { data: unknown } }).widget.data,
    ).toEqual({ siteKey: "plugin-key" });

    const v2 = await shellOf(
      fixtureAuthUi({
        auth: withCaptcha({
          provider: "google-recaptcha",
          expectedAction: "login",
        }),
        captcha: { siteKey: "recaptcha-key", version: 2 },
      }),
    );
    // A v2 token names no action, so the page asks for none.
    expect((v2.config.captcha as { widget: unknown }).widget).toEqual({
      provider: "recaptcha",
      field: "g-recaptcha-response",
      data: { siteKey: "recaptcha-key", version: 2 },
    });
    const v3 = await shellOf(
      fixtureAuthUi({
        auth: withCaptcha({
          provider: "google-recaptcha",
          expectedAction: "login",
        }),
        captcha: { siteKey: "recaptcha-key" },
      }),
    );
    expect((v3.config.captcha as { widget: unknown }).widget).toEqual({
      provider: "recaptcha",
      field: "g-recaptcha-response",
      action: "login",
      data: { siteKey: "recaptcha-key", version: 3 },
    });
  });

  it("warns at start-up when the plugin's CAPTCHA cannot be drawn, and draws none", async () => {
    for (const [options, message] of [
      [
        { provider: "cloudflare-turnstile" },
        "carries no site key; set authUi({ captcha: { siteKey } })",
      ],
      [
        { provider: "captchafox", siteKey: "fox-key" },
        'the pages cannot draw better-auth\'s "captchafox" CAPTCHA',
      ],
    ] as const) {
      const { logger, events } = createTestLogger();
      const ui = fixtureAuthUi({ auth: withCaptcha(options), logger });
      const { config, csp } = await shellOf(ui);
      expect(config.captcha).toBeNull();
      expect(csp.get("frame-src")).toBeUndefined();
      expect(
        events.some(
          (event) => event.level === "warn" && event.message.includes(message),
        ),
      ).toBe(true);
    }
  });

  it("lets a request defence's widgets in by name, without a plugin", async () => {
    const { config, csp } = await shellOf(
      fixtureAuthUi({ captcha: { widgets: ["hcaptcha", "recaptcha"] } }),
    );
    expect(config.captcha).toEqual({
      widget: null,
      endpoints: [],
      hosts: {
        script: [
          ...captchaHostsOf("hcaptcha").script,
          ...captchaHostsOf("recaptcha").script,
        ],
        frame: [
          ...captchaHostsOf("hcaptcha").frame,
          ...captchaHostsOf("recaptcha").frame,
        ],
        connect: [
          ...captchaHostsOf("hcaptcha").connect,
          ...captchaHostsOf("recaptcha").connect,
        ],
      },
    });
    expect(csp.get("script-src")).toContain("https://*.hcaptcha.com");
    expect(csp.get("frame-src")).toContain(
      "https://recaptcha.google.com/recaptcha/",
    );
  });

  it("joins the plugin's widget and the defence's without repeats", () => {
    const joined = pageCaptcha(
      {
        provider: "cloudflare-turnstile",
        siteKey: "key",
        action: null,
        endpoints: ["/sign-in/email"],
      },
      resolveCaptchaOptions({ widgets: ["turnstile"] }, (m) => new Error(m)),
      () => {},
    );
    expect(joined?.hosts).toEqual(captchaHostsOf("turnstile"));
  });

  it("lists each widget's hosts as @bunnery/security's CAPTCHA providers issue them", () => {
    const issued = {
      turnstile: turnstile({ siteKey: "k", secret: "s" }).issue({} as never),
      hcaptcha: hcaptcha({ siteKey: "k", secret: "s" }).issue({} as never),
      recaptcha: recaptcha({ siteKey: "k", secret: "s", version: 3 }).issue(
        {} as never,
      ),
    } as unknown as Record<AuthUiCaptchaWidgetName, { origins: unknown }>;
    for (const name of AUTH_UI_CAPTCHA_WIDGETS) {
      const origins = issued[name].origins as Record<string, string[]>;
      expect(captchaHostsOf(name), name).toEqual({
        script: origins.script,
        frame: origins.frame,
        connect: origins.connect,
      });
    }
  });
});
