/**
 * The inline CAPTCHA gate on a plain `Bun.serve` (`withSecurity`), over the
 * fake verifier: what a covered request without a token, with a good one,
 * a bad one and during an outage gets; dry run; the body opt-in; a
 * remembered pass; the signals and analytics; `explain()`.
 */
import { afterAll, describe, expect, it } from "bun:test";
import { captchaProviders } from "../../lib/captcha/providers";
import type { CaptchaProvidersOptions } from "../../lib/captcha/providers";
import { turnstile } from "../../lib/challenge/captcha";
import { powChallenge, solvePowChallenge } from "../../lib/challenge/pow";
import type { PowChallengeData } from "../../lib/challenge/pow";
import { createSecurity } from "../../lib/index";
import type { SecurityPolicy } from "../../lib/index";
import { withSecurity } from "../../lib/serve/index";
import type { WithSecurityOptions } from "../../lib/serve/index";
import { createAnalyticsRecorder } from "../../lib/analytics/recorder";
import { analyticsSignalHook } from "../../lib/analytics/index";
import { fakeCaptchaVerifier } from "../../lib/testing/captcha";

const fake = await fakeCaptchaVerifier({
  hostname: "app.test",
  tokens: { good: "pass", bad: "fail", boom: "500" },
  fallback: "pass",
});
afterAll(() => fake.close());

const SECRET = "a-captcha-remember-secret-of-32-chars!!";
const server = { requestIP: () => ({ address: "203.0.113.7" }) };

/** A guarded handler, what reached it, and what was signalled. */
function guarded(
  policy: SecurityPolicy,
  options: WithSecurityOptions = {},
  providers: CaptchaProvidersOptions = {},
) {
  const reached: Request[] = [];
  const signals: { event: string; captcha: string | undefined }[] = [];
  const security = createSecurity<Request>({
    policy,
    logger: () => {},
    captcha: captchaProviders(
      {
        turnstile: turnstile({
          siteKey: "site-key",
          secret: "s",
          verifyUrl: fake.url("turnstile"),
        }),
        pow: powChallenge({ secret: SECRET, maxNumber: 1000 }),
      },
      providers,
    ),
    onSignal: (event, _facts, _subject, detail) =>
      signals.push({ event, captcha: detail?.captcha }),
  });
  const handler = withSecurity(
    security,
    async (request: Request) => {
      reached.push(request);
      const body = request.body === null ? "" : await request.text();
      return new Response(`ok ${body}`);
    },
    { ...options, logger: () => {} },
  );
  const send = (path: string, init: RequestInit = {}) =>
    handler(
      new Request(`http://app.test${path}`, { method: "POST", ...init }),
      server,
    );
  return { security, handler, send, reached, signals };
}

const RULE = {
  id: "login",
  when: { path: { equals: "/login" } },
  provider: "turnstile",
};
const policy = (
  rule: Record<string, unknown> = {},
  extra: Record<string, unknown> = {},
) =>
  ({ captcha: { rules: [{ ...RULE, ...rule }], ...extra } }) as SecurityPolicy;

describe("withSecurity and the CAPTCHA gate", () => {
  it("asks a covered request without a token for one, before the handler", async () => {
    const { send, reached, signals } = guarded(policy());
    const before = fake.calls.length;
    const response = await send("/login");
    expect(response.status).toBe(403);
    expect(response.headers.get("content-type")).toBe(
      "application/problem+json",
    );
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({
      type: "about:blank",
      title: "Forbidden",
      status: 403,
      code: "captcha_required",
      captcha: {
        providers: [
          {
            provider: "turnstile",
            field: "cf-turnstile-response",
            data: { siteKey: "site-key", field: "cf-turnstile-response" },
          },
        ],
        header: "x-captcha-response",
      },
    });
    expect(reached).toHaveLength(0);
    expect(fake.calls.length).toBe(before);
    expect(signals).toEqual([]);
  });

  it("lets a request with a good token through, and signals the pass", async () => {
    const { send, reached, signals } = guarded(policy());
    const response = await send("/login", {
      headers: { "x-captcha-response": "good" },
      body: "hi",
    });
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("ok hi");
    expect(reached).toHaveLength(1);
    expect(signals).toEqual([
      { event: "captcha.passed", captcha: "turnstile" },
    ]);
    expect(fake.calls.at(-1)?.body.remoteip).toBe("203.0.113.7");
  });

  it("refuses a bad token (captcha_failed) and an outage (503 captcha_unavailable)", async () => {
    const { send, reached, signals } = guarded(policy());
    const bad = await send("/login", {
      headers: { "x-captcha-response": "bad" },
    });
    expect(bad.status).toBe(403);
    expect(((await bad.json()) as { code: string }).code).toBe(
      "captcha_failed",
    );
    const down = await send("/login", {
      headers: { "x-captcha-response": "boom" },
    });
    expect(down.status).toBe(503);
    expect(down.headers.get("retry-after")).toBe("5");
    expect(((await down.json()) as { code: string; title: string }).code).toBe(
      "captcha_unavailable",
    );
    expect(reached).toHaveLength(0);
    expect(signals.map((s) => s.event)).toEqual([
      "captcha.failed",
      "captcha.unavailable",
    ]);
  });

  it("refuses a token used twice: the second is a replay, never posted", async () => {
    const { send } = guarded(policy());
    const token = { "x-captcha-response": `once-${crypto.randomUUID()}` };
    expect((await send("/login", { headers: token })).status).toBe(200);
    const before = fake.calls.length;
    const again = await send("/login", { headers: token });
    expect(again.status).toBe(403);
    expect(fake.calls.length).toBe(before);
  });

  it("leaves a request no rule covers alone, with no verify call", async () => {
    const { send, reached } = guarded(policy());
    const before = fake.calls.length;
    expect((await send("/other")).status).toBe(200);
    expect(reached).toHaveLength(1);
    expect(fake.calls.length).toBe(before);
  });

  it("covers a rule's profile, and applies the first rule that covers a request", async () => {
    const { send } = guarded(
      {
        captcha: {
          rules: [
            { id: "by-profile", profile: "login", provider: "pow" },
            { ...RULE, id: "by-path" },
          ],
        },
      },
      {
        profile: (request) =>
          new URL(request.url).pathname === "/login" ? "login" : undefined,
      },
    );
    const body = (await (await send("/login")).json()) as {
      captcha: { providers: { provider: string }[] };
    };
    expect(body.captcha.providers.map((p) => p.provider)).toEqual(["pow"]);
  });

  it("in dry run, verifies and signals but never refuses", async () => {
    const { send, reached, signals } = guarded(policy({ mode: "dryRun" }));
    expect((await send("/login")).status).toBe(200);
    expect(
      (await send("/login", { headers: { "x-captcha-response": "bad" } }))
        .status,
    ).toBe(200);
    expect(reached).toHaveLength(2);
    expect(signals.map((s) => s.event)).toEqual(["captcha.failed"]);
  });

  it("follows the policy's own dry run, and does nothing with the policy off", async () => {
    const dry = guarded({ ...policy(), mode: "dryRun" });
    expect((await dry.send("/login")).status).toBe(200);
    const off = guarded({ ...policy(), mode: "off" });
    const before = fake.calls.length;
    expect(
      (await off.send("/login", { headers: { "x-captcha-response": "bad" } }))
        .status,
    ).toBe(200);
    expect(fake.calls.length).toBe(before);
  });

  it("reads only the header on a plain Bun.serve, unless body: true", async () => {
    const form = {
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: "user=ada&cf-turnstile-response=good",
    };
    const headerOnly = guarded(policy());
    expect((await headerOnly.send("/login", form)).status).toBe(403);
    const withBody = guarded(policy(), { captcha: { body: true } });
    const passed = await withBody.send("/login", form);
    expect(passed.status).toBe(200);
    // The handler still reads the whole body.
    expect(await passed.text()).toBe("ok user=ada&cf-turnstile-response=good");
    const json = await withBody.send("/login", {
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ captchaToken: "good-json" }),
    });
    expect(json.status).toBe(200);
    const tooLong = await withBody.send("/login", {
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        captchaToken: "good-long",
        pad: "x".repeat(20_000),
      }),
    });
    expect(tooLong.status).toBe(403);
  });

  it("reads the token where the policy says", async () => {
    const { send } = guarded(
      policy(
        {},
        { token: { header: "x-token", field: true, jsonField: false } },
      ),
      {
        captcha: { body: true },
      },
    );
    expect(
      (await send("/login", { headers: { "x-token": "good" } })).status,
    ).toBe(200);
    expect(
      (await send("/login", { headers: { "x-captcha-response": "good" } }))
        .status,
    ).toBe(403);
    const json = await send("/login", {
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ captchaToken: "good" }),
    });
    expect(json.status).toBe(403);
    expect(
      ((await json.json()) as { captcha: { header: string } }).captcha.header,
    ).toBe("x-token");
  });

  it("remembers a pass for the rule, bound to the client's browser", async () => {
    const { send, reached } = guarded(
      policy({ remember: "10m" }),
      {},
      { secret: SECRET },
    );
    const ua = { "user-agent": "Browser/1" };
    const passed = await send("/login", {
      headers: { ...ua, "x-captcha-response": "good" },
    });
    expect(passed.status).toBe(200);
    const setCookie = passed.headers.get("set-cookie") ?? "";
    expect(setCookie).toStartWith("bun-security-captcha=");
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("Max-Age=600");
    const cookie = setCookie.split(";")[0] ?? "";
    const before = fake.calls.length;
    expect((await send("/login", { headers: { ...ua, cookie } })).status).toBe(
      200,
    );
    expect(fake.calls.length).toBe(before);
    // Another browser with the copied cookie is asked again.
    expect(
      (await send("/login", { headers: { "user-agent": "Other/2", cookie } }))
        .status,
    ).toBe(403);
    // The pass of another rule's key does not count.
    const other = guarded(
      policy({ id: "other", remember: "10m" }),
      {},
      { secret: SECRET },
    );
    expect(
      (await other.send("/login", { headers: { ...ua, cookie } })).status,
    ).toBe(403);
    expect(reached).toHaveLength(2);
  });

  it("signs a remembered pass with the challenge flow's secret when the providers have none", async () => {
    const { challenges } = await import("../../lib/challenge/flow");
    const security = createSecurity<Request>({
      policy: policy({ remember: "1m" }),
      logger: () => {},
      challenge: challenges({
        provider: powChallenge({ secret: SECRET }),
        secret: SECRET,
      }),
      captcha: captchaProviders({
        turnstile: turnstile({
          siteKey: "k",
          secret: "s",
          verifyUrl: fake.url("turnstile"),
        }),
      }),
    });
    const handler = withSecurity(security, () => new Response("ok"), {
      logger: () => {},
    });
    const response = await handler(
      new Request("http://app.test/login", {
        method: "POST",
        headers: { "x-captcha-response": "good" },
      }),
      server,
    );
    expect(response.headers.get("set-cookie")).toStartWith(
      "bun-security-captcha=",
    );
    security.close();
  });

  it("asks for the proof of work with its challenge, and passes its solution", async () => {
    const { send } = guarded(policy({ provider: "pow" }), {
      captcha: { body: true },
    });
    const problem = (await (await send("/login")).json()) as {
      captcha: { providers: { field: string; data: PowChallengeData }[] };
    };
    const [entry] = problem.captcha.providers;
    expect(entry?.field).toBe("altcha");
    const solution = solvePowChallenge(entry.data);
    expect(solution).toBeString();
    const passed = await send("/login", {
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ altcha: solution! }).toString(),
    });
    expect(passed.status).toBe(200);
  });

  it("counts the outcomes in the analytics, by provider", async () => {
    const recorder = createAnalyticsRecorder({ service: "api" });
    const security = createSecurity<Request>({
      policy: policy(),
      logger: () => {},
      captcha: captchaProviders({
        turnstile: turnstile({
          siteKey: "k",
          secret: "s",
          verifyUrl: fake.url("turnstile"),
        }),
      }),
      onSignal: analyticsSignalHook({ recorder }),
    });
    const handler = withSecurity(security, () => new Response("ok"), {
      logger: () => {},
    });
    for (const token of ["good", "bad", "boom"]) {
      await handler(
        new Request("http://app.test/login", {
          method: "POST",
          headers: { "x-captcha-response": token },
        }),
        server,
      );
    }
    const counted = recorder
      .flush({ all: true })
      .filter((row) => row.metric === "captcha")
      .map((row) => `${row.dims?.provider}:${row.dims?.outcome}=${row.value}`)
      .sort();
    expect(counted).toEqual([
      "turnstile:failed=1",
      "turnstile:passed=1",
      "turnstile:unavailable=1",
    ]);
    security.close();
  });

  it("explains which rule asks for a token", async () => {
    const { security } = guarded(policy());
    const { requestFacts } = await import("../../lib/engine/facts");
    const explained = await security.explain(
      requestFacts(new Request("http://app.test/login", { method: "POST" }), {
        peer: "203.0.113.7",
      }),
    );
    expect(explained.steps.filter((s) => s.check === "captcha")).toEqual([
      {
        layer: "L10",
        check: "captcha",
        rule: "captcha:login",
        outcome:
          "the CAPTCHA rule asks for a turnstile token: refused without a good one",
      },
    ]);
  });
});
