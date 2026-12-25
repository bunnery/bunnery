/**
 * The double-verification warning: a CAPTCHA token is good once, so when
 * @bunnery/security's CAPTCHA check and better-auth's `captcha` plugin both
 * verify it, the second check fails every sign-in. @bunnery/auth warns,
 * once, when @bunnery/security verified the request's token and
 * better-auth then refused it with the plugin's `VERIFICATION_FAILED`; it
 * changes neither. On @bunnery/common (`mountAuth`) and on a plain
 * `Bun.serve` (`withAuth` under `withSecurity`).
 */
import type { BunRequest } from "@bunnery/common";
import type { SecurityPolicy } from "@bunnery/security";
import { BunHttpAdapter, createTestLogger } from "@bunnery/common";
import { createSecurity } from "@bunnery/security";
import { captchaProviders, turnstile } from "@bunnery/security/challenge";
import { installSecurity } from "@bunnery/security/http";
import { withSecurity } from "@bunnery/security/serve";
import { fakeCaptchaVerifier } from "@bunnery/security/testing";
import { captcha } from "better-auth/plugins";
import { afterAll, describe, expect, it, setDefaultTimeout } from "bun:test";
import { mountAuth } from "../../lib";
import {
  createDoubleCaptchaCheck,
  doubleCaptchaWarning,
} from "../../lib/captcha";
import { withAuth } from "../../lib/serve";
import { jsonPost, makePlainAuth, ORIGIN, PASSWORD } from "../helpers";

// better-auth's scrypt hashing is CPU-bound: a loaded machine needs time.
setDefaultTimeout(30_000);

/** What @bunnery/security asks: every token passes. */
const passing = await fakeCaptchaVerifier({
  hostname: "localhost",
  fallback: "pass",
});
/** What better-auth's plugin asks: every token is already spent, as after a first check. */
const spent = await fakeCaptchaVerifier({
  hostname: "localhost",
  fallback: "duplicate",
});
const servers: ReturnType<typeof Bun.serve>[] = [];
afterAll(async () => {
  for (const server of servers) await server.stop(true);
  await passing.close();
  await spent.close();
});

/** A CAPTCHA rule on better-auth's sign-in. */
const RULED: SecurityPolicy = {
  captcha: {
    rules: [
      {
        id: "sign-in",
        when: { path: { prefix: "/api/auth/sign-" } },
        provider: "turnstile",
      },
    ],
  },
};

/** The engine's providers. */
const providers = () =>
  captchaProviders({
    turnstile: turnstile({
      siteKey: "k",
      secret: "s",
      verifyUrl: passing.url("turnstile"),
    }),
  });

/** A better-auth instance, with its `captcha` plugin when `plugin`. */
function authWith(plugin: boolean) {
  return makePlainAuth(
    plugin
      ? {
          plugins: [
            captcha({
              provider: "cloudflare-turnstile",
              secretKey: "s",
              siteVerifyURLOverride: spent.url("turnstile"),
            }),
          ],
        }
      : {},
  );
}

/** The double-captcha warnings among `events`. */
const doubles = (events: { fields: Record<string, unknown> }[]) =>
  events.filter((event) => event.fields.warning === "double-captcha");

/** Two sign-ins with a token through an adapter under `policy`, with or without the plugin. */
async function mounted(policy: SecurityPolicy, plugin: boolean) {
  const { logger, events } = createTestLogger();
  const app = new BunHttpAdapter(0, { logger });
  await installSecurity(
    app,
    createSecurity<BunRequest>({
      policy,
      secret: "a-test-secret-of-at-least-thirty-two-bytes",
      logger: () => {},
      captcha: providers(),
    }),
    { logger: () => {} },
  );
  mountAuth(app, authWith(plugin));
  const statuses: number[] = [];
  for (let i = 0; i < 2; i++) {
    const answer = await app.fetch(`${ORIGIN}/api/auth/sign-in/email`, {
      ...jsonPost(
        { email: "nobody@example.test", password: PASSWORD },
        { "x-captcha-response": `token-${i}-${crypto.randomUUID()}` },
      ),
      remoteAddress: "198.51.100.7",
    });
    statuses.push(answer.status);
  }
  return { events, statuses, app };
}

describe("the double-verification warning", () => {
  it("is logged once when @bunnery/security verified the token and the plugin refused it", async () => {
    const { events, statuses } = await mounted(RULED, true);
    expect(statuses).toEqual([403, 403]);
    const warned = doubles(events);
    expect(warned).toHaveLength(1);
    expect(warned[0]?.fields).toMatchObject({
      path: "/api/auth/sign-in/email",
      rule: "sign-in",
    });
    expect((warned[0] as unknown as { message: string }).message).toBe(
      doubleCaptchaWarning("/api/auth/sign-in/email", "sign-in"),
    );
  });

  it("is logged once per path: a second route gets its own", async () => {
    const { events, app } = await mounted(RULED, true);
    const signUp = await app.fetch(`${ORIGIN}/api/auth/sign-up/email`, {
      ...jsonPost(
        { email: "new@example.test", password: PASSWORD, name: "New" },
        { "x-captcha-response": crypto.randomUUID() },
      ),
      remoteAddress: "198.51.100.7",
    });
    expect(signUp.status).toBe(403);
    expect(doubles(events).map((event) => event.fields.path)).toEqual([
      "/api/auth/sign-in/email",
      "/api/auth/sign-up/email",
    ]);
  });

  it("negative control: not when only the plugin verifies", async () => {
    const { events, statuses } = await mounted({}, true);
    expect(statuses).toEqual([403, 403]);
    expect(doubles(events)).toHaveLength(0);
  });

  it("negative control: not when only @bunnery/security verifies", async () => {
    const { events, statuses } = await mounted(RULED, false);
    expect(statuses).toEqual([401, 401]);
    expect(doubles(events)).toHaveLength(0);
  });

  it("on a plain Bun.serve: withAuth under withSecurity", async () => {
    const { logger, events } = createTestLogger();
    const server = Bun.serve({
      port: 0,
      fetch: withSecurity(
        createSecurity<Request>({
          policy: { internal: false, ...RULED },
          secret: "a-test-secret-of-at-least-thirty-two-bytes",
          logger: () => {},
          captcha: providers(),
        }),
        withAuth(authWith(true), () => new Response("app"), { logger }),
        { logger: () => {} },
      ),
    });
    servers.push(server);
    const answer = await fetch(
      `http://localhost:${server.port}/api/auth/sign-in/email`,
      jsonPost(
        { email: "nobody@example.test", password: PASSWORD },
        { origin: ORIGIN, "x-captcha-response": crypto.randomUUID() },
      ),
    );
    expect(answer.status).toBe(403);
    expect(doubles(events)).toHaveLength(1);
  });

  it("reads the outcome: only the plugin's VERIFICATION_FAILED after a verified token", async () => {
    const check = createDoubleCaptchaCheck(
      authWith(true),
      () => (request) =>
        request.headers.has("x-verified")
          ? { captcha: { outcome: "passed", rule: "r" } }
          : { captcha: { outcome: "required", rule: "r" } },
    );
    if (check === undefined) throw new Error("no check for a plugin instance");
    const refused = (code: string, status = 403) =>
      Response.json({ code }, { status });
    const verified = new Request(`${ORIGIN}/api/auth/sign-in/email`, {
      headers: { "x-verified": "1" },
    });
    const unverified = new Request(`${ORIGIN}/api/auth/sign-in/email`);
    expect(await check(verified, refused("VERIFICATION_FAILED"))).toEqual({
      path: "/api/auth/sign-in/email",
      rule: "r",
    });
    expect(await check(verified, refused("INVALID_ORIGIN"))).toBeUndefined();
    expect(
      await check(verified, refused("VERIFICATION_FAILED", 400)),
    ).toBeUndefined();
    expect(
      await check(unverified, refused("VERIFICATION_FAILED")),
    ).toBeUndefined();
    expect(createDoubleCaptchaCheck(authWith(false))).toBeUndefined();
  });

  it("text", () => {
    expect(doubleCaptchaWarning("/api/auth/sign-in/email", "sign-in")).toBe(
      "@bunnery/auth: better-auth's captcha plugin and @bunnery/security's CAPTCHA rule \"sign-in\" both verified the token on /api/auth/sign-in/email. A token is good once, so the second check fails every sign-in: keep one of them on these routes.",
    );
  });
});
