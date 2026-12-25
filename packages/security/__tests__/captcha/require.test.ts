/**
 * A CAPTCHA a route requires in code: `requireCaptcha()` on @bunnery/common
 * routes, and `checkCaptcha()`'s `required` it is passed through. It
 * replaces the policy's choice of rule on its route; a rule id asks with
 * that rule whatever its paths (its `require` still decides when), an id
 * the policy lacks asks with the first provider, and `{ provider, action,
 * minScore }` asks with that provider, checked for both.
 */
import { afterAll, describe, expect, it } from "bun:test";
import { BunRouter, ConfigError } from "@bunnery/common";
import type {
  BunRequest,
  BunResponse,
  LogEvent,
  RouterErrorMiddlewareHandler,
} from "@bunnery/common";
import { captchaProviders } from "../../lib/captcha/providers";
import { captchaRequirement } from "../../lib/captcha/requirement";
import { hcaptcha, turnstile } from "../../lib/challenge/captcha";
import { recaptcha } from "../../lib/challenge/recaptcha";
import { createSecurity } from "../../lib/index";
import type { RequestFacts, SecurityPolicy } from "../../lib/index";
import {
  requestSecurity,
  requireCaptcha,
  securityMiddleware,
} from "../../lib/http/index";
import { tokenReader } from "../../lib/serve/captcha";
import { fakeCaptchaVerifier } from "../../lib/testing/captcha";

const fake = await fakeCaptchaVerifier({
  hostname: "localhost",
  fallback: "pass",
  action: "login",
  score: 0.9,
  tokens: { bad: "fail", low: { score: 0.2 }, other: { action: "signup" } },
});
afterAll(() => fake.close());

/** An engine with Turnstile first, then reCAPTCHA v3, over `policy`. */
function engine(policy: SecurityPolicy = {}, errors: string[] = []) {
  return createSecurity<BunRequest>({
    policy,
    logger: (event: LogEvent) => {
      if (event.level === "error") errors.push(event.message);
    },
    captcha: captchaProviders({
      turnstile: turnstile({
        siteKey: "ts",
        secret: "s",
        verifyUrl: fake.url("turnstile"),
      }),
      recaptcha: recaptcha({
        version: 3,
        siteKey: "rc",
        secret: "s",
        verifyUrl: fake.url("recaptcha"),
      }),
      hcaptcha: hcaptcha({
        siteKey: "hc",
        secret: "s",
        verifyUrl: fake.url("hcaptcha"),
      }),
    }),
  });
}

/** A router whose `/x` route carries `marker`, with a seen-requests list. */
function app(
  marker: ReturnType<typeof requireCaptcha> | undefined,
  policy: SecurityPolicy = {},
  errors: string[] = [],
) {
  const router = new BunRouter();
  const security = engine(policy, errors);
  const seen: unknown[] = [];
  router.use(securityMiddleware(security, { logger: () => {}, router }));
  const handler = (req: BunRequest, res: BunResponse) => {
    seen.push(requestSecurity(req)?.captcha?.outcome);
    void res.json({ ok: true });
  };
  if (marker === undefined) router.post("/x", handler);
  else router.post("/x", marker, handler);
  router.post("/free", handler);
  return { router, seen, security };
}

let n = 0;
const fresh = () => `token-${++n}-${crypto.randomUUID()}`;

/** A POST to `path` with `headers`. */
const post = (
  router: BunRouter,
  path: string,
  headers: Record<string, string> = {},
) => router.fetch(path, { method: "POST", headers });

/** The problem's code and the providers it offers. */
async function problem(response: Response) {
  const body = (await response.json()) as {
    code: string;
    captcha?: { providers: { provider: string }[] };
  };
  return {
    code: body.code,
    providers: body.captcha?.providers.map((p) => p.provider) ?? [],
  };
}

describe("requireCaptcha()", () => {
  it("with no argument asks the first provider on its route alone, with no policy rule", async () => {
    const { router, seen } = app(requireCaptcha());
    const refused = await post(router, "/x");
    expect(refused.status).toBe(403);
    expect(await problem(refused)).toEqual({
      code: "captcha_required",
      providers: ["turnstile"],
    });
    expect(
      (await post(router, "/x", { "x-captcha-response": fresh() })).status,
    ).toBe(200);
    expect(seen).toEqual(["passed"]);
    expect((await post(router, "/free")).status).toBe(200);
  });

  it("negative control: the same route without the marker is not asked", async () => {
    const { router } = app(undefined);
    expect((await post(router, "/x")).status).toBe(200);
  });

  it("with { provider, action, minScore } asks that provider and checks both", async () => {
    const { router } = app(
      requireCaptcha({ provider: "recaptcha", action: "login", minScore: 0.5 }),
    );
    const refused = await post(router, "/x");
    expect(await problem(refused)).toEqual({
      code: "captcha_required",
      providers: ["recaptcha"],
    });
    const ok = await post(router, "/x", { "x-captcha-response": fresh() });
    expect(ok.status).toBe(200);
    const low = await post(router, "/x", { "x-captcha-response": "low" });
    expect(low.status).toBe(403);
    expect((await problem(low)).code).toBe("captcha_failed");
    const wrong = await post(router, "/x", { "x-captcha-response": "other" });
    expect(wrong.status).toBe(403);
    expect((await problem(wrong)).code).toBe("captcha_failed");
  });

  it("with a rule id asks with that rule whatever its paths, and replaces the covering rule", async () => {
    const policy = {
      captcha: {
        rules: [
          {
            id: "everything",
            when: { path: { prefix: "/" } },
            provider: "turnstile",
          },
          {
            id: "elsewhere",
            when: { path: { equals: "/nowhere" } },
            provider: "recaptcha",
            action: "login",
          },
        ],
      },
    } as SecurityPolicy;
    const { router, security } = app(requireCaptcha("elsewhere"), policy);
    const refused = await post(router, "/x");
    expect(await problem(refused)).toEqual({
      code: "captcha_required",
      providers: ["recaptcha"],
    });
    // The covering rule's provider is not what the route asks for.
    const facts = {
      client: "203.0.113.9",
      headers: {},
      path: "/x",
      method: "POST",
    } as unknown as RequestFacts;
    const check = await security.checkCaptcha(
      facts,
      new Request("http://localhost/x", { method: "POST" }),
      tokenReader(new Headers(), undefined),
      undefined,
      "elsewhere",
    );
    expect(check.rule).toBe("elsewhere");
    expect((await post(router, "/free")).status).toBe(403);
  });

  it("a named rule's require still says when it asks; a rule turned off is not asked", async () => {
    const policy = {
      captcha: {
        rules: [
          {
            id: "risky",
            profile: "none",
            provider: "turnstile",
            require: "onRisk",
            riskAt: 50,
          },
          { id: "off", profile: "none", provider: "turnstile", mode: "off" },
        ],
      },
    } as SecurityPolicy;
    expect(
      (await post(app(requireCaptcha("risky"), policy).router, "/x")).status,
    ).toBe(200);
    expect(
      (await post(app(requireCaptcha("off"), policy).router, "/x")).status,
    ).toBe(200);
  });

  it("a rule id the policy lacks still asks, with the first provider, logged once", async () => {
    const errors: string[] = [];
    const { router } = app(requireCaptcha("gone"), {}, errors);
    for (let i = 0; i < 2; i++) {
      const refused = await post(router, "/x");
      expect(await problem(refused)).toEqual({
        code: "captcha_required",
        providers: ["turnstile"],
      });
    }
    expect(errors).toEqual([
      '@bunnery/security: the CAPTCHA rule "gone" a route requires is not in the policy; the route asks with turnstile instead',
    ]);
  });

  it("refuses a malformed argument at once", () => {
    expect(() => requireCaptcha("not an id")).toThrow(TypeError);
    expect(() => requireCaptcha({ action: "a b" })).toThrow(
      'requireCaptcha(): action must be 1 to 100 letters, digits, "/" and "_"; got "a b"',
    );
    expect(() => requireCaptcha({ minScore: 2 })).toThrow(
      "requireCaptcha(): minScore must be a number from 0 to 1; got 2",
    );
    expect(() => requireCaptcha({ provider: "" as string })).toThrow(
      "requireCaptcha(): provider must be a provider's name",
    );
    expect(() =>
      requireCaptcha({ score: 1 } as unknown as { minScore: number }),
    ).toThrow('requireCaptcha(): unknown option "score"');
    expect(captchaRequirement(undefined, "x")).toEqual({});
  });

  it("an unregistered provider, or an action or score the provider lacks, is a ConfigError on the request", async () => {
    for (const [required, message] of [
      [
        { provider: "friendly" },
        'names provider "friendly", which is not registered',
      ],
      [
        { minScore: 0.5 },
        "asks for minScore, but turnstile's answers carry no score",
      ],
      [
        { provider: "hcaptcha", action: "login" },
        "asks for an action, but hcaptcha's answers name none",
      ],
    ] as const) {
      const router = new BunRouter();
      const errors: unknown[] = [];
      router.use(securityMiddleware(engine(), { logger: () => {}, router }));
      router.post("/x", requireCaptcha(required), (_req, res) =>
        res.json({ ok: true }),
      );
      router.use(((err, _req, res, _next) => {
        errors.push(err);
        res.status(500).json({});
      }) satisfies RouterErrorMiddlewareHandler);
      expect((await post(router, "/x")).status).toBe(500);
      expect(errors[0]).toBeInstanceOf(ConfigError);
      expect((errors[0] as Error).message).toContain(message);
    }
  });

  it("on an engine without providers, the route fails with a ConfigError rather than passing", async () => {
    const router = new BunRouter();
    const errors: unknown[] = [];
    router.use(
      securityMiddleware(
        createSecurity<BunRequest>({ policy: {}, logger: () => {} }),
        { logger: () => {}, router },
      ),
    );
    router.post("/x", requireCaptcha(), (_req, res) => res.json({ ok: true }));
    router.use(((err, _req, res, _next) => {
      errors.push(err);
      res.status(500).json({});
    }) satisfies RouterErrorMiddlewareHandler);
    expect((await post(router, "/x")).status).toBe(500);
    expect((errors[0] as Error).message).toContain(
      "a route requires a CAPTCHA, but the engine has no CAPTCHA providers",
    );
  });

  it("requestSecurity(req).captcha says what the gate made of the request", async () => {
    const { router, seen } = app(undefined);
    await post(router, "/x");
    expect(seen).toEqual(["none"]);
  });
});
