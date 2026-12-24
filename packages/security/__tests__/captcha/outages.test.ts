/**
 * The CAPTCHA gate when a provider cannot answer, and with several
 * providers: `onUnavailable` (closed, open, a fallback accepted only while
 * the provider fails), the breaker and `status().captcha`, alternatives
 * named by field or header, and escalation on a middling score.
 */
import { afterAll, describe, expect, it } from "bun:test";
import { createAnalyticsRecorder } from "../../lib/analytics/recorder";
import { analyticsSignalHook } from "../../lib/analytics/index";
import { captchaProviders } from "../../lib/captcha/providers";
import type { CaptchaProvidersOptions } from "../../lib/captcha/providers";
import { turnstile } from "../../lib/challenge/captcha";
import { powChallenge, solvePowChallenge } from "../../lib/challenge/pow";
import type { PowChallengeData } from "../../lib/challenge/pow";
import { recaptcha } from "../../lib/challenge/recaptcha";
import { createSecurity } from "../../lib/index";
import type { SecurityPolicy, SecurityWarning } from "../../lib/index";
import { withSecurity } from "../../lib/serve/index";
import { fakeCaptchaVerifier } from "../../lib/testing/captcha";

const fake = await fakeCaptchaVerifier({
  hostname: "app.test",
  action: "signup",
  fallback: "pass",
  tokens: {
    down: "500",
    wrong: "bad-secret",
    bad: "fail",
  },
});
afterAll(() => fake.close());

const SECRET = "a-captcha-remember-secret-of-32-chars!!";
const server = { requestIP: () => ({ address: "203.0.113.7" }) };

let n = 0;
/** A token the fake passes, never seen before. */
const fresh = () => `ok-${++n}-${crypto.randomUUID()}`;
/** A scored token, never seen before. */
function scored(score: number): string {
  const token = fresh();
  fake.script(token, { score, action: "signup" });
  return token;
}

/** An engine with turnstile, recaptcha v3 and the proof of work, on a clock the test moves. */
function setup(
  rule: Record<string, unknown>,
  providers: CaptchaProvidersOptions = {},
) {
  let now = 1_000_000;
  const signals: string[] = [];
  const warnings: SecurityWarning[] = [];
  const logged: string[] = [];
  const recorder = createAnalyticsRecorder({ service: "api" });
  const hook = analyticsSignalHook({ recorder });
  const security = createSecurity<Request>({
    policy: {
      captcha: {
        rules: [
          { id: "signup", when: { path: { equals: "/signup" } }, ...rule },
        ],
      },
    } as unknown as SecurityPolicy,
    now: () => now,
    logger: (event) => {
      if (event.level === "error") logged.push(event.message);
    },
    onWarning: (warning) => warnings.push(warning),
    onSignal: (event, facts, subject, detail) => {
      signals.push(`${event}:${detail?.captcha}`);
      hook(event, facts, subject, detail);
    },
    captcha: captchaProviders(
      {
        turnstile: turnstile({
          siteKey: "ts-key",
          secret: "s",
          verifyUrl: fake.url("turnstile"),
          now: () => now,
        }),
        recaptcha: recaptcha({
          version: 3,
          siteKey: "rc-key",
          secret: "s",
          verifyUrl: fake.url("recaptcha"),
        }),
        pow: powChallenge({ secret: SECRET, maxNumber: 500, now: () => now }),
      },
      providers,
    ),
  });
  const handler = withSecurity(security, () => new Response("ok"), {
    logger: () => {},
    captcha: { body: true },
  });
  const send = (headers: Record<string, string> = {}, form?: string) =>
    handler(
      new Request("http://app.test/signup", {
        method: "POST",
        headers:
          form === undefined
            ? headers
            : {
                ...headers,
                "content-type": "application/x-www-form-urlencoded",
              },
        ...(form === undefined ? {} : { body: form }),
      }),
      server,
    );
  const problem = async (response: Response) =>
    (await response.json()) as {
      code: string;
      captcha: {
        providers: { provider: string; field: string; data: unknown }[];
      };
    };
  return {
    security,
    send,
    problem,
    signals,
    warnings,
    logged,
    recorder,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

const token = (value: string) => ({ "x-captcha-response": value });

describe("onUnavailable", () => {
  it('is "closed" by default: 503 captcha_unavailable', async () => {
    const { send, problem, signals } = setup({ provider: "turnstile" });
    const response = await send(token("down"));
    expect(response.status).toBe(503);
    expect((await problem(response)).code).toBe("captcha_unavailable");
    expect(signals).toEqual(["captcha.unavailable:turnstile"]);
  });

  it('"open" lets the request through unverified, and signals it', async () => {
    const t = setup({ provider: "turnstile", onUnavailable: "open" });
    expect((await t.send(token("down"))).status).toBe(200);
    expect(t.signals).toEqual(["captcha.unavailable:turnstile"]);
    // A refused token is still refused: only an outage is let through.
    expect((await t.send(token("bad"))).status).toBe(403);
  });

  it('"open" never lets a misconfiguration through, and logs it once a minute', async () => {
    const t = setup({ provider: "turnstile", onUnavailable: "open" });
    const first = await t.send(token("wrong"));
    expect(first.status).toBe(503);
    expect(((await first.json()) as { code: string }).code).toBe(
      "captcha_unavailable",
    );
    await t.send(token("wrong"));
    const said = t.logged.filter((m) => m.includes("refused our own request"));
    expect(said).toEqual([
      "@bunnery/security: the CAPTCHA provider turnstile refused our own request (a wrong secret or key?); its tokens cannot be verified, and requests that need one are refused",
    ]);
    t.advance(61_000);
    await t.send(token("wrong"));
    expect(
      t.logged.filter((m) => m.includes("refused our own request")),
    ).toHaveLength(2);
  });

  it("{ fallback } asks for the fallback's token, accepted while the provider fails", async () => {
    const t = setup({
      provider: "turnstile",
      onUnavailable: { fallback: "pow" },
    });
    const asked = await t.send(token("down"));
    expect(asked.status).toBe(403);
    const body = await t.problem(asked);
    expect(body.code).toBe("captcha_required");
    expect(body.captcha.providers.map((p) => p.provider)).toEqual(["pow"]);
    const solution = solvePowChallenge(
      body.captcha.providers[0]?.data as PowChallengeData,
    );
    expect(solution).toBeString();
    const passed = await t.send(
      {},
      new URLSearchParams({ altcha: solution as string }).toString(),
    );
    expect(passed.status).toBe(200);
    expect(t.signals.at(-1)).toBe("captcha.passed:pow");
  });

  it("refuses a fallback token while the provider is healthy, and after its cooldown", async () => {
    const t = setup({
      provider: "turnstile",
      onUnavailable: { fallback: "pow" },
    });
    const pow = powChallenge({ secret: SECRET, maxNumber: 500 });
    const issued = await pow.issue({
      client: "203.0.113.7",
      risk: 0,
      hostname: "app.test",
    });
    const solution = solvePowChallenge(issued.data as PowChallengeData) ?? "";
    const healthy = await t.send(
      {},
      new URLSearchParams({ altcha: solution }).toString(),
    );
    expect(healthy.status).toBe(403);
    expect(
      (await t.problem(healthy)).captcha.providers.map((p) => p.provider),
    ).toEqual(["turnstile"]);
    // An outage opens the window; past the cooldown it closes again.
    await t.send(token("down"));
    t.advance(31_000);
    const late = await t.send(
      {},
      new URLSearchParams({ altcha: solution }).toString(),
    );
    expect(late.status).toBe(403);
  });
});

describe("the breaker", () => {
  it("marks a provider down after its failures, answers without a call, then tries once", async () => {
    const t = setup(
      { provider: "turnstile" },
      { breaker: { failures: 2, window: "10s", cooldown: "20s" } },
    );
    await t.send(token("down"));
    expect(t.security.status().captcha?.providers[0]).toMatchObject({
      provider: "turnstile",
      state: "up",
      failures: 1,
    });
    await t.send(token("down"));
    const status = t.security
      .status()
      .captcha?.providers.find((p) => p.provider === "turnstile");
    expect(status?.state).toBe("down");
    expect(status?.downUntil).toBe(1_000_000 + 20_000);
    expect(t.warnings.map((w) => w.kind)).toEqual(["captcha.unavailable"]);
    expect(t.warnings[0]?.message).toBe(
      "@bunnery/security: the CAPTCHA provider turnstile could not answer 2 times in a row; it is treated as down for 20s, and the rules' onUnavailable answers for it",
    );
    expect(t.security.status().warnings.map((w) => w.kind)).toContain(
      "captcha.unavailable",
    );
    const before = fake.calls.length;
    expect((await t.send(token(fresh()))).status).toBe(503);
    expect(fake.calls.length).toBe(before);
    // A request without a token gets the outage's answer too.
    expect((await t.send()).status).toBe(503);
    t.advance(20_000);
    expect(t.security.status().captcha?.providers[0]?.state).toBe("trial");
    expect((await t.send(token("down"))).status).toBe(503);
    // The trial call (Turnstile retries a 5xx once, with the same idempotency key).
    expect(fake.calls.length).toBeGreaterThan(before);
    expect(t.security.status().captcha?.providers[0]?.state).toBe("down");
    t.advance(20_000);
    expect((await t.send(token(fresh()))).status).toBe(200);
    expect(t.security.status().captcha?.providers[0]).toMatchObject({
      state: "up",
      failures: 0,
      downUntil: undefined,
    });
  });

  it("starts the count again after a gap longer than the window, and an answer resets it", async () => {
    const t = setup(
      { provider: "turnstile" },
      { breaker: { failures: 2, window: "10s" } },
    );
    await t.send(token("down"));
    t.advance(11_000);
    await t.send(token("down"));
    expect(t.security.status().captcha?.providers[0]?.state).toBe("up");
    await t.send(token("bad"));
    await t.send(token("down"));
    expect(t.security.status().captcha?.providers[0]?.state).toBe("up");
  });

  it("is off with breaker: false", async () => {
    const t = setup({ provider: "turnstile" }, { breaker: false });
    for (let i = 0; i < 8; i++) await t.send(token("down"));
    expect(t.security.status().captcha?.providers[0]).toMatchObject({
      state: "up",
      failures: 0,
    });
    expect(t.warnings).toEqual([]);
  });

  it("is in status() only with captcha", () => {
    const plain = createSecurity({ policy: {}, logger: () => {} });
    expect(plain.status().captcha).toBeUndefined();
    plain.close();
  });
});

describe("alternatives", () => {
  it("lists every provider, and verifies a token by the provider it names", async () => {
    const t = setup({ provider: ["turnstile", "pow"] });
    const asked = await t.problem(await t.send());
    expect(asked.captcha.providers.map((p) => [p.provider, p.field])).toEqual([
      ["turnstile", "cf-turnstile-response"],
      ["pow", "altcha"],
    ]);
    const solution =
      solvePowChallenge(asked.captcha.providers[1]?.data as PowChallengeData) ??
      "";
    const before = fake.calls.length;
    const passed = await t.send({
      "x-captcha-response": solution,
      "x-captcha-provider": "pow",
    });
    expect(passed.status).toBe(200);
    expect(fake.calls.length).toBe(before);
    expect(t.signals.at(-1)).toBe("captcha.passed:pow");
    // A header token naming no provider goes to the first.
    expect((await t.send(token(fresh()))).status).toBe(200);
    expect(t.signals.at(-1)).toBe("captcha.passed:turnstile");
    // The provider's own field names it.
    expect((await t.send({}, `cf-turnstile-response=${fresh()}`)).status).toBe(
      200,
    );
  });

  it("leaves a down provider out of the list, and sends an unnamed token to the next", async () => {
    const t = setup(
      { provider: ["turnstile", "pow"] },
      { breaker: { failures: 1 } },
    );
    await t.send(token("down"));
    const asked = await t.problem(await t.send());
    expect(asked.captcha.providers.map((p) => p.provider)).toEqual(["pow"]);
    const before = fake.calls.length;
    expect((await t.send(token(fresh()))).status).toBe(403);
    expect(fake.calls.length).toBe(before);
    expect(t.signals.at(-1)).toBe("captcha.failed:pow");
  });
});

describe("escalate", () => {
  const rule = {
    provider: "recaptcha",
    action: "signup",
    minScore: 0.3,
    escalate: { below: 0.7, to: "turnstile" },
  };

  it("passes a high score, refuses a low one, and asks for the second provider in between", async () => {
    const t = setup(rule);
    expect((await t.send(token(scored(0.9)))).status).toBe(200);
    expect((await t.send(token(scored(0.1)))).status).toBe(403);
    const middling = await t.send(token(scored(0.5)));
    expect(middling.status).toBe(403);
    const body = await t.problem(middling);
    expect(body.code).toBe("captcha_required");
    expect(body.captcha.providers.map((p) => p.provider)).toEqual([
      "turnstile",
    ]);
    expect(t.signals).toEqual([
      "captcha.passed:recaptcha",
      "captcha.failed:recaptcha",
      "captcha.escalated:recaptcha",
    ]);
    expect((await t.send({}, `cf-turnstile-response=${fresh()}`)).status).toBe(
      200,
    );
    expect(t.signals.at(-1)).toBe("captcha.passed:turnstile");
    const counted = t.recorder
      .flush({ all: true })
      .filter((row) => row.metric === "captcha")
      .map((row) => `${row.dims?.provider}:${row.dims?.outcome}=${row.value}`)
      .sort();
    expect(counted).toEqual([
      "recaptcha:escalated=1",
      "recaptcha:failed=1",
      "recaptcha:passed=1",
      "turnstile:passed=1",
    ]);
  });

  it("in dry run, signals the escalation and lets the request through", async () => {
    const t = setup({ ...rule, mode: "dryRun" });
    const check = await t.security.checkCaptcha(
      (await import("../../lib/engine/facts")).requestFacts(
        new Request("http://app.test/signup", { method: "POST" }),
        { peer: "203.0.113.7" },
      ),
      new Request("http://app.test/signup", { method: "POST" }),
      {
        header: (name) =>
          name === "x-captcha-response" ? scored(0.5) : undefined,
        field: () => undefined,
      },
    );
    expect(check).toMatchObject({
      outcome: "escalated",
      provider: "recaptcha",
      dryRun: true,
      score: 0.5,
      problem: undefined,
    });
  });
});

describe("rules the providers cannot serve", () => {
  const providers = () =>
    captchaProviders({
      turnstile: turnstile({ siteKey: "k", secret: "s" }),
      recaptcha: recaptcha({ version: 3, siteKey: "k", secret: "s" }),
    });
  const refusal = (rule: Record<string, unknown>) => {
    try {
      createSecurity({
        policy: {
          captcha: {
            rules: [{ id: "r", profile: "signup", ...rule }],
          },
        } as unknown as SecurityPolicy,
        logger: () => {},
        captcha: providers(),
      }).close();
      return undefined;
    } catch (error) {
      return (error as Error).message;
    }
  };

  it("refuses each, naming the rule", () => {
    expect(
      refusal({
        provider: "turnstile",
        escalate: { below: 0.5, to: "recaptcha" },
      }),
    ).toContain(
      "captcha.rules[0] (r): escalate needs a first provider whose answers carry a score; turnstile answers none",
    );
    expect(
      refusal({
        provider: "recaptcha",
        escalate: { below: 0.5, to: "recaptcha" },
      }),
    ).toContain(
      "escalate.to names the rule's own provider, recaptcha; name a second, interactive one",
    );
    expect(
      refusal({
        provider: "turnstile",
        onUnavailable: { fallback: "turnstile" },
      }),
    ).toContain(
      "onUnavailable.fallback names the rule's own provider, turnstile; name another",
    );
    expect(refusal({ provider: ["turnstile", "pow"] })).toContain(
      'provider "pow" is not registered (captchaProviders() has turnstile, recaptcha)',
    );
    expect(
      refusal({ provider: "turnstile", onUnavailable: { fallback: "pow" } }),
    ).toContain('provider "pow" is not registered');
    // minScore checked by the first provider only.
    expect(
      refusal({ provider: ["recaptcha", "turnstile"], minScore: 0.5 }),
    ).toBeUndefined();
    expect(
      refusal({ provider: ["turnstile", "recaptcha"], minScore: 0.5 }),
    ).toContain("minScore needs a provider whose answers carry a score");
  });
});

describe("captchaProviders()'s breaker", () => {
  const make = (breaker: unknown) => () =>
    captchaProviders(
      { turnstile: turnstile({ siteKey: "k", secret: "s" }) },
      { breaker: breaker as never },
    );

  it("checks its settings", () => {
    expect(make({ failures: 0 })).toThrow(
      "captchaProviders(): breaker.failures must be a whole number from 1 to 1000; got 0",
    );
    expect(make({ window: "100ms" })).toThrow(
      "captchaProviders(): breaker.window must be from a second to an hour",
    );
    expect(make({ cooldown: "2h" })).toThrow(
      "captchaProviders(): breaker.cooldown must be from a second to an hour",
    );
    expect(make({ cooldown: 5 })).toThrow("a bare number is ambiguous");
    expect(make("on")).toThrow(
      "captchaProviders(): breaker must be { failures, window, cooldown } or false",
    );
    expect(make(undefined)().breaker).toEqual({
      failures: 5,
      windowMs: 30_000,
      cooldownMs: 30_000,
    });
    expect(make(false)().breaker).toBeUndefined();
  });
});
