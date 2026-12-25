/**
 * CAPTCHA providers in the heartbeat: each provider of the engine's
 * `captchaProviders()` reaches the control plane's agent record with what
 * it is, what its answers carry and its breaker's state, never a key; an
 * engine with none sends nothing; the control plane refuses a malformed
 * list. Each with its negative control.
 */
import { afterAll, describe, expect, it } from "bun:test";
import {
  AGENT_HEADER,
  AGENT_SIGNATURE_HEADER,
  agentEnvelope,
} from "../../lib/agent/protocol";
import { captchaProviders } from "../../lib/captcha/providers";
import { turnstile } from "../../lib/challenge/captcha";
import { powChallenge } from "../../lib/challenge/pow";
import { createSecurity } from "../../lib/index";
import type { SecurityPolicy } from "../../lib/index";
import { withSecurity } from "../../lib/serve/index";
import { fakeCaptchaVerifier } from "../../lib/testing/captcha";
import { agentOn, cleanUp, controlPlane } from "./fixture";

const fake = await fakeCaptchaVerifier({
  hostname: "app.test",
  fallback: "pass",
  tokens: { down: "500" },
});
afterAll(() => {
  cleanUp();
  return fake.close();
});

type ControlPlaneFixture = Awaited<ReturnType<typeof controlPlane>>;

/** The agent record's reported CAPTCHA providers. */
async function reported(cp: ControlPlaneFixture) {
  return (await cp.call("GET", "/agents/checkout-1")).body.reported.captcha;
}

/** Posts a signed heartbeat body as agent `checkout-1`; the status. */
async function postBeat(
  cp: ControlPlaneFixture,
  over: Record<string, unknown>,
): Promise<number> {
  const body = JSON.stringify({
    route: "heartbeat",
    sentAt: 1,
    agentVersion: "test",
    bundle: null,
    bans: { seq: "0", count: 0 },
    health: "ok",
    ...over,
  });
  const signature = await agentEnvelope.signEnvelope(body, {
    direction: "request",
    secret: cp.secret,
    now: cp.clock.now(),
  });
  const response = await cp.app.fetch(
    new Request(`http://cp.test${cp.api.basePath}/agent/heartbeat`, {
      method: "POST",
      headers: {
        [AGENT_HEADER]: "checkout-1",
        [AGENT_SIGNATURE_HEADER]: signature,
        "content-type": "application/json",
      },
      body,
    }),
  );
  await response.text();
  return response.status;
}

describe("CAPTCHA providers in the heartbeat", () => {
  it("reach the agent record with their kind, answers and breaker, never a key", async () => {
    const cp = await controlPlane();
    const security = createSecurity<Request>({
      policy: {
        captcha: {
          rules: [
            {
              id: "signup",
              when: { path: { equals: "/signup" } },
              provider: "turnstile",
            },
          ],
        },
      } as unknown as SecurityPolicy,
      logger: () => {},
      now: cp.clock.now,
      captcha: captchaProviders(
        {
          turnstile: turnstile({
            siteKey: "ts-site-key-not-a-secret",
            secret: "ts-secret-not-a-real-one",
            verifyUrl: fake.url("turnstile"),
          }),
          pow: powChallenge({ secret: "a-pow-secret-of-at-least-32-chars!!" }),
        },
        { breaker: { failures: 2, window: "10s", cooldown: "20s" } },
      ),
    });
    const handler = withSecurity(security, () => new Response("ok"), {
      logger: () => {},
    });
    for (let i = 0; i < 2; i++) {
      const answer = await handler(
        new Request("http://app.test/signup", {
          method: "POST",
          headers: { "x-captcha-response": "down" },
        }),
        { requestIP: () => ({ address: "203.0.113.7" }) },
      );
      expect(answer.status).toBe(503);
    }
    const at = cp.clock.now();
    const { agent } = agentOn(cp, { security });
    await agent.ready;
    await agent.heartbeat();
    const captcha = await reported(cp);
    expect(captcha).toEqual({
      providers: [
        {
          provider: "turnstile",
          kind: "turnstile",
          score: false,
          action: true,
          state: "down",
          failures: 2,
          downUntil: at + 20_000,
          lastUnavailableAt: at,
          lastError: "unavailable",
        },
        {
          provider: "pow",
          kind: "pow",
          score: false,
          action: false,
          state: "up",
          failures: 0,
          downUntil: null,
          lastUnavailableAt: null,
        },
      ],
    });
    const record = JSON.stringify(
      (await cp.call("GET", "/agents/checkout-1")).body,
    );
    expect(record).not.toContain("ts-site-key-not-a-secret");
    expect(record).not.toContain("ts-secret-not-a-real-one");
    await agent.close();
  });

  it("negative control: an engine with no CAPTCHA providers sends none", async () => {
    const cp = await controlPlane();
    const { agent } = agentOn(cp);
    await agent.ready;
    await agent.heartbeat();
    const record = (await cp.call("GET", "/agents/checkout-1")).body.reported;
    expect(record.health).toBe("ok");
    expect(record.captcha).toBeUndefined();
    await agent.close();
  });
});

describe("the control plane's check of a heartbeat's CAPTCHA providers", () => {
  const provider = {
    provider: "turnstile",
    kind: "turnstile",
    score: false,
    action: true,
    state: "down",
    failures: 5,
    downUntil: 2000,
    lastUnavailableAt: 1000,
    lastError: "internal-error",
  };
  it("takes a well-formed list (the negative control)", async () => {
    const cp = await controlPlane();
    expect(await postBeat(cp, { captcha: { providers: [provider] } })).toBe(
      200,
    );
    expect(await reported(cp)).toEqual({ providers: [provider] });
  });

  it.each([
    ["more than 32", { providers: Array.from({ length: 33 }, () => provider) }],
    ["a bad name", { providers: [{ ...provider, provider: "-x" }] }],
    ["a bad kind", { providers: [{ ...provider, kind: "a b" }] }],
    ["an unknown state", { providers: [{ ...provider, state: "open" }] }],
    ["negative failures", { providers: [{ ...provider, failures: -1 }] }],
    ["a string time", { providers: [{ ...provider, downUntil: "soon" }] }],
    [
      "an overlong error",
      { providers: [{ ...provider, lastError: "e".repeat(65) }] },
    ],
    ["an empty error", { providers: [{ ...provider, lastError: "" }] }],
    ["a non-boolean score", { providers: [{ ...provider, score: 1 }] }],
    [
      "an unknown key (a secret has no place)",
      { providers: [{ ...provider, secret: "s" }] },
    ],
    ["an unknown key beside the list", { providers: [], total: 0 }],
    ["no list", {}],
  ])("refuses %s", async (_name, captcha) => {
    const cp = await controlPlane();
    expect(await postBeat(cp, { captcha })).toBe(400);
  });
});
