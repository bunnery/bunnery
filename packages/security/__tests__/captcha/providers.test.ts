/**
 * Both providers behind the inline gate (`./http`): the policy's rules are
 * checked against what each provider's answers carry, and the request's
 * `User-Agent` and client address reach reCAPTCHA Enterprise's assessment.
 */
import { afterAll, describe, expect, it } from "bun:test";
import { BunRouter, ConfigError } from "@bunnery/common";
import type { BunRequest } from "@bunnery/common";
import { captchaProviders } from "../../lib/captcha/providers";
import { friendlyCaptcha } from "../../lib/challenge/friendlyCaptcha";
import { recaptchaEnterprise } from "../../lib/challenge/recaptchaEnterprise";
import { securityMiddleware } from "../../lib/http/index";
import { createSecurity } from "../../lib/index";
import type { SecurityPolicy } from "../../lib/index";
import { fakeCaptchaVerifier } from "../../lib/testing/captcha";

const fake = await fakeCaptchaVerifier({
  hostname: "localhost",
  action: "login",
  score: 0.9,
  fallback: "pass",
  tokens: { bot: { score: 0.1 } },
});
afterAll(() => fake.close());

/** The two providers against the fake. */
const providers = () =>
  captchaProviders({
    enterprise: recaptchaEnterprise({
      siteKey: "site",
      project: "demo-project",
      apiKey: "demo-key-not-a-real-secret",
      verifyUrl: fake.url("recaptcha-enterprise"),
    }),
    friendly: friendlyCaptcha({
      siteKey: "site",
      apiKey: "demo-key-not-a-real-secret",
      verifyUrl: fake.url("friendly-captcha"),
    }),
  });

/** A policy with one rule on `/login`. */
const policy = ({
  provider,
  ...rule
}: { provider: string } & Record<string, unknown>) =>
  ({
    captcha: {
      rules: [
        {
          id: "login",
          when: { path: { equals: "/login" } },
          provider,
          ...rule,
        },
      ],
    },
  }) as SecurityPolicy;

/** A router guarded by the gate under `rule`. */
function guarded(rule: { provider: string } & Record<string, unknown>) {
  const router = new BunRouter();
  const security = createSecurity<BunRequest>({
    policy: policy(rule),
    logger: () => {},
    captcha: providers(),
  });
  router.use(securityMiddleware(security, { logger: () => {}, router }));
  router.post("/login", (_req, res) => res.json({ ok: true }));
  return router;
}

let n = 0;
const fresh = () => `token-${++n}-${crypto.randomUUID()}`;

describe("recaptchaEnterprise and friendlyCaptcha behind the gate", () => {
  it("passes Enterprise's action and score rule, sending the request's User-Agent", async () => {
    const router = guarded({
      provider: "enterprise",
      action: "login",
      minScore: 0.5,
    });
    const token = fresh();
    const passed = await router.fetch("/login", {
      method: "POST",
      headers: { "x-captcha-response": token, "user-agent": "Browser/1.0" },
      remoteAddress: "198.51.100.7",
    });
    expect(passed.status).toBe(200);
    const call = fake.calls.find((c) => c.body.event?.includes(token));
    expect(JSON.parse(call!.body.event)).toEqual({
      token,
      siteKey: "site",
      expectedAction: "login",
      userIpAddress: "198.51.100.7",
      userAgent: "Browser/1.0",
    });
    const bot = await router.fetch("/login", {
      method: "POST",
      headers: { "x-captcha-response": "bot" },
    });
    expect(bot.status).toBe(403);
    expect(((await bot.json()) as { code: string }).code).toBe(
      "captcha_failed",
    );
  });

  it("passes Friendly Captcha's rule from the form field", async () => {
    const router = guarded({ provider: "friendly" });
    const passed = await router.fetch("/login", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: `user=ada&frc-captcha-response=${fresh()}`,
    });
    expect(passed.status).toBe(200);
  });

  it("refuses a rule asking Friendly Captcha for an action or a score", () => {
    const attempt = (rule: { provider: string } & Record<string, unknown>) => {
      try {
        createSecurity({
          policy: policy(rule),
          captcha: providers(),
          logger: () => {},
        }).close();
        return undefined;
      } catch (error) {
        expect(error).toBeInstanceOf(ConfigError);
        return (error as Error).message;
      }
    };
    expect(attempt({ provider: "friendly", action: "login" })).toContain(
      "action needs a provider whose answers name one; friendly answers none",
    );
    expect(attempt({ provider: "friendly", minScore: 0.5 })).toContain(
      "minScore needs a provider whose answers carry a score; friendly answers none",
    );
  });
});
