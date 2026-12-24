/**
 * The inline CAPTCHA gate on @bunnery/common (`./http`): the route stage
 * reads the token from the header or the body the router already parsed
 * (a form's provider field, a JSON field), with no second read, and adds a
 * remembered pass's cookie to the route's answer.
 */
import { afterAll, describe, expect, it } from "bun:test";
import { BunHttpAdapter, BunRouter } from "@bunnery/common";
import type { BunRequest } from "@bunnery/common";
import { captchaProviders } from "../../lib/captcha/providers";
import { turnstile } from "../../lib/challenge/captcha";
import { createSecurity } from "../../lib/index";
import type { SecurityPolicy } from "../../lib/index";
import { installSecurity, securityMiddleware } from "../../lib/http/index";
import { fakeCaptchaVerifier } from "../../lib/testing/captcha";

const fake = await fakeCaptchaVerifier({
  hostname: "localhost",
  fallback: "pass",
  tokens: { bad: "fail" },
});
afterAll(() => fake.close());

const SECRET = "a-captcha-remember-secret-of-32-chars!!";

const policy = (rule: Record<string, unknown> = {}) =>
  ({
    captcha: {
      rules: [
        {
          id: "login",
          when: { path: { equals: "/login" } },
          provider: "turnstile",
          ...rule,
        },
      ],
    },
  }) as SecurityPolicy;

/** The engine. */
function engine(rule: Record<string, unknown> = {}) {
  return createSecurity<BunRequest>({
    policy: policy(rule),
    logger: () => {},
    captcha: captchaProviders(
      {
        turnstile: turnstile({
          siteKey: "k",
          secret: "s",
          verifyUrl: fake.url("turnstile"),
        }),
      },
      { secret: SECRET },
    ),
  });
}

/** A router guarded by the route stage alone. */
function guarded(rule: Record<string, unknown> = {}) {
  const router = new BunRouter();
  const seen: unknown[] = [];
  router.use(securityMiddleware(engine(rule), { logger: () => {}, router }));
  router.post("/login", (req, res) => {
    seen.push(req.body);
    res.json({ ok: true });
  });
  router.post("/other", (_req, res) => res.json({ ok: true }));
  return { router, seen };
}

let n = 0;
const fresh = () => `token-${++n}-${crypto.randomUUID()}`;

describe("securityMiddleware and the CAPTCHA gate", () => {
  it("refuses a covered route without a token, and leaves the others", async () => {
    const { router, seen } = guarded();
    const refused = await router.fetch("/login", { method: "POST" });
    expect(refused.status).toBe(403);
    expect(((await refused.json()) as { code: string }).code).toBe(
      "captcha_required",
    );
    expect(seen).toHaveLength(0);
    expect((await router.fetch("/other", { method: "POST" })).status).toBe(200);
  });

  it("reads the header, the parsed form's field and the parsed JSON's field; the body stays for the route", async () => {
    const { router, seen } = guarded();
    expect(
      (
        await router.fetch("/login", {
          method: "POST",
          headers: { "x-captcha-response": fresh() },
        })
      ).status,
    ).toBe(200);
    const token = fresh();
    const form = await router.fetch("/login", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: `user=ada&cf-turnstile-response=${token}`,
    });
    expect(form.status).toBe(200);
    expect(seen.at(-1)).toMatchObject({
      user: "ada",
      "cf-turnstile-response": token,
    });
    const json = await router.fetch("/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ user: "ada", captchaToken: fresh() }),
    });
    expect(json.status).toBe(200);
    const bad = await router.fetch("/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ captchaToken: "bad" }),
    });
    expect(bad.status).toBe(403);
    expect(((await bad.json()) as { code: string }).code).toBe(
      "captcha_failed",
    );
  });

  it("adds a remembered pass's cookie to the route's answer", async () => {
    const { router } = guarded({ remember: "5m" });
    const passed = await router.fetch("/login", {
      method: "POST",
      headers: { "x-captcha-response": fresh(), "user-agent": "B/1" },
    });
    expect(passed.status).toBe(200);
    const cookie = (passed.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
    expect(cookie).toStartWith("bun-security-captcha=");
    const again = await router.fetch("/login", {
      method: "POST",
      headers: { cookie, "user-agent": "B/1" },
    });
    expect(again.status).toBe(200);
  });
});

describe("installSecurity and the CAPTCHA gate", () => {
  const adapters: BunHttpAdapter[] = [];
  afterAll(async () => {
    for (const adapter of adapters) await adapter.close();
  });

  it("checks once, in the route stage, on a served request", async () => {
    const app = new BunHttpAdapter(0, { logger: () => {} });
    adapters.push(app);
    await installSecurity(app, engine(), { logger: () => {} });
    app.post("/login", (_req, res) => res.json({ ok: true }));
    const port = Number((await app.listen(0, "127.0.0.1")).port);
    const url = `http://127.0.0.1:${port}/login`;
    expect((await fetch(url, { method: "POST" })).status).toBe(403);
    const token = fresh();
    fake.script(token, { hostname: "127.0.0.1" });
    const before = fake.calls.length;
    expect(
      (
        await fetch(url, {
          method: "POST",
          headers: { "x-captcha-response": token },
        })
      ).status,
    ).toBe(200);
    expect(fake.calls.length).toBe(before + 1);
  });
});
