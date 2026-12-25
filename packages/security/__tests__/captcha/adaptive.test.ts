/**
 * CAPTCHAs asked adaptively: the `captcha` action of list entries, request
 * rules and counted rules (a "CAPTCHA ban"), and a CAPTCHA rule's `require`
 * modes (`afterFailures`, `onRisk`, `onChallenge`), over the fake verifier.
 * A request decided `captcha` is admitted by the engine and refused by the
 * CAPTCHA check without a good token; without providers the action is a
 * challenge. Each mode has a negative control: the request it must not ask.
 */
import { afterAll, describe, expect, it } from "bun:test";
import { captchaProviders } from "../../lib/captcha/providers";
import { FALLBACK_RULE_ID } from "../../lib/captcha/gate";
import type { CaptchaCheck } from "../../lib/captcha/gate";
import { turnstile } from "../../lib/challenge/captcha";
import type { ChallengeFlow } from "../../lib/challenge/flow";
import { refuses } from "../../lib/engine/actions";
import { createSecurity } from "../../lib/index";
import type { Decision, RequestFacts, SecurityPolicy } from "../../lib/index";
import { admittedWith, tokenReader } from "../../lib/serve/captcha";
import { withSecurity } from "../../lib/serve/index";
import { fakeCaptchaVerifier } from "../../lib/testing/captcha";
import { facts, fakeClock } from "../helpers";
import type { FakeClock } from "../helpers";

const fake = await fakeCaptchaVerifier({
  hostname: "app.test",
  tokens: { good: "pass", bad: "fail" },
  fallback: "pass",
});
afterAll(() => fake.close());

/** Turnstile on the fake verifier. */
const providers = () =>
  captchaProviders({
    turnstile: turnstile({
      siteKey: "site-key",
      secret: "s",
      verifyUrl: fake.url("turnstile"),
    }),
  });

/** An engine with Turnstile registered (or none), on a fake clock. */
function engine(
  policy: SecurityPolicy,
  options: {
    captcha?: boolean;
    clock?: FakeClock;
    challenge?: ChallengeFlow;
  } = {},
) {
  return createSecurity({
    policy,
    logger: () => {},
    now: (options.clock ?? fakeClock()).now,
    ...(options.captcha === false ? {} : { captcha: providers() }),
    ...(options.challenge === undefined
      ? {}
      : { challenge: options.challenge }),
  });
}
type Engine = ReturnType<typeof engine>;

/** `evaluate()`, required to be synchronous. */
function decide(security: Engine, request: RequestFacts): Decision {
  const decision = security.evaluate(request);
  if (decision instanceof Promise)
    throw new Error("expected a synchronous decision");
  return decision;
}

/** `signal()`, required to be synchronous. */
function signal(security: Engine, request: RequestFacts, event: string) {
  const hits = security.signal(request, event);
  if (hits instanceof Promise) throw new Error("expected synchronous hits");
  return hits;
}

/** The CAPTCHA check of `request`, with `token` in the header when given. */
async function check(
  security: Engine,
  request: RequestFacts,
  decision: Decision | undefined,
  token?: string,
): Promise<CaptchaCheck> {
  const headers = new Headers(
    token === undefined ? {} : { "x-captcha-response": token },
  );
  return security.checkCaptcha(
    request,
    new Request(`http://app.test${request.path}`, {
      method: request.method,
      headers,
    }),
    tokenReader(headers, undefined),
    decision,
  );
}

/** A request from `client` to `path`. */
const at = (
  path: string,
  client = "203.0.113.10",
  extra: Partial<RequestFacts> = {},
) =>
  facts({
    path,
    rawPath: path,
    client,
    peer: client,
    method: "POST",
    chain: [{ address: client, source: "socket", trusted: false }],
    ...extra,
  });

/** A flow that always challenges. */
const challengingFlow = (): ChallengeFlow =>
  ({ cleared: () => false }) as unknown as ChallengeFlow;

describe("the captcha action", () => {
  const SOURCES: readonly { name: string; policy: SecurityPolicy }[] = [
    {
      name: "a list entry",
      policy: {
        lists: [{ id: "suspect", ip: "203.0.113.10", action: "captcha" }],
      },
    },
    {
      name: "a request rule",
      policy: {
        requestRules: {
          rules: [
            {
              id: "form",
              when: { path: { equals: "/form" } },
              action: "captcha",
            },
          ],
        },
      },
    },
  ];

  for (const { name, policy } of SOURCES) {
    it(`from ${name}: admitted, then refused without a good token, passed with one`, async () => {
      const security = engine(policy);
      const request = at("/form");
      const decision = decide(security, request);
      expect(decision.action).toBe("captcha");
      expect(refuses(decision.action)).toBe(false);
      expect(decision.status).toBeUndefined();
      const missing = await check(security, request, decision);
      expect(missing.outcome).toBe("required");
      expect(missing.rule).toBe(FALLBACK_RULE_ID);
      expect(missing.problem?.code).toBe("captcha_required");
      expect(missing.problem?.captcha.providers.map((p) => p.provider)).toEqual(
        ["turnstile"],
      );
      expect((await check(security, request, decision, "bad")).outcome).toBe(
        "failed",
      );
      expect((await check(security, request, decision, "good")).outcome).toBe(
        "passed",
      );
      // Negative control: the same request without the decision is not asked.
      expect((await check(security, request, undefined)).outcome).toBe("none");
    });

    it(`from ${name}: without CAPTCHA providers it is a challenge (a block with no flow)`, () => {
      const blocked = decide(engine(policy, { captcha: false }), at("/form"));
      expect(blocked.action).toBe("block");
      expect(
        blocked.hits.some((h) => h.reason?.includes("no CAPTCHA providers")),
      ).toBe(true);
      const challenged = decide(
        engine(policy, { captcha: false, challenge: challengingFlow() }),
        at("/form"),
      );
      expect(challenged.action).toBe("challenge");
      expect(challenged.code).toBe("challenge_required");
    });
  }

  it("is asked by the first CAPTCHA rule that covers the request, whatever its require", async () => {
    const security = engine({
      lists: [{ id: "suspect", ip: "203.0.113.10", action: "captcha" }],
      captcha: {
        rules: [
          {
            id: "risky",
            when: { path: { equals: "/form" } },
            provider: "turnstile",
            require: "onRisk",
            riskAt: 50,
          },
        ],
      },
    });
    const request = at("/form");
    const decided = await check(security, request, decide(security, request));
    expect(decided.rule).toBe("risky");
    expect(decided.outcome).toBe("required");
    // Negative control: another client, risk 0, is not asked by the onRisk rule.
    const other = at("/form", "198.51.100.1");
    expect(
      (await check(security, other, decide(security, other))).outcome,
    ).toBe("none");
  });

  it("weighs between delay and challenge: a block wins over it", () => {
    const security = engine({
      lists: [{ id: "suspect", ip: "203.0.113.10", action: "captcha" }],
      requestRules: {
        rules: [
          { id: "no", when: { path: { equals: "/admin" } }, action: "block" },
        ],
      },
    });
    expect(decide(security, at("/admin")).action).toBe("block");
    expect(decide(security, at("/form")).action).toBe("captcha");
  });

  it("a dry-run entry records it as the would-be action", () => {
    const security = engine({
      lists: [
        {
          id: "suspect",
          ip: "203.0.113.10",
          action: "captcha",
          mode: "dryRun",
        },
      ],
    });
    const decision = decide(security, at("/form"));
    expect(decision.action).toBe("log");
    expect(decision.hits.find((h) => h.rule === "suspect")?.wouldHaveBeen).toBe(
      "captcha",
    );
  });
});

describe("a CAPTCHA ban", () => {
  it("a counted rule's trip asks the key's later requests for a token, for its duration", async () => {
    const clock = fakeClock();
    const security = engine(
      {
        countedRules: [
          {
            id: "fails",
            event: "auth.failure",
            threshold: 2,
            window: "1m",
            duration: "10m",
            action: "captcha",
          },
        ],
      },
      { clock },
    );
    const request = at("/login");
    expect(decide(security, request).action).toBe("allow");
    signal(security, request, "auth.failure");
    signal(security, request, "auth.failure");
    const decision = decide(security, request);
    expect(decision.action).toBe("captcha");
    const ban = security.bans().find((b) => b.id === "ip:203.0.113.10");
    expect(ban?.action).toBe("captcha");
    expect((await check(security, request, decision)).outcome).toBe("required");
    expect((await check(security, request, decision, "good")).outcome).toBe(
      "passed",
    );
    // Another address is not banned; after the duration nobody is.
    expect(decide(security, at("/login", "198.51.100.1")).action).toBe("allow");
    clock.advance(10 * 60_000 + 1);
    expect(decide(security, request).action).toBe("allow");
  });

  it('a ban written with security.ban({ action: "captcha" }) does the same', () => {
    const security = engine({});
    security.ban({ ip: "203.0.113.10", action: "captcha", duration: "1h" });
    expect(decide(security, at("/")).action).toBe("captcha");
  });

  it("a stronger ban of the same subject wins: ban over challenge over captcha", () => {
    const security = engine({});
    const action = () => security.bans()[0]?.action;
    security.ban({ ip: "203.0.113.10", action: "captcha", duration: "1h" });
    expect(action()).toBe("captcha");
    security.ban({ ip: "203.0.113.10", action: "challenge", duration: "1h" });
    expect(action()).toBe("challenge");
    security.ban({ ip: "203.0.113.10", action: "captcha", duration: "1h" });
    expect(action()).toBe("challenge");
    security.ban({ ip: "203.0.113.10", action: "ban", duration: "1h" });
    expect(action()).toBe("ban");
  });
});

describe("require: { afterFailures }", () => {
  const policy = (by?: unknown): SecurityPolicy =>
    ({
      captcha: {
        rules: [
          {
            id: "login",
            profile: "login",
            provider: "turnstile",
            require: {
              afterFailures: 3,
              window: "15m",
              for: "15m",
              ...(by === undefined ? {} : { by }),
            },
          },
        ],
      },
    }) as SecurityPolicy;
  const login = (client = "203.0.113.10", username = "ada") =>
    at("/login", client, { profile: "login", identity: { username } });

  it("asks nothing for the first failures, then asks the address for a token", async () => {
    const security = engine(policy());
    const request = login();
    for (let i = 0; i < 2; i++) {
      signal(security, request, "auth.failure");
      const decision = decide(security, request);
      expect(decision.action).toBe("allow");
      expect((await check(security, request, decision)).outcome).toBe("none");
    }
    signal(security, request, "auth.failure");
    const decision = decide(security, request);
    expect(decision.action).toBe("captcha");
    const asked = await check(security, request, decision);
    expect(asked.outcome).toBe("required");
    expect(asked.rule).toBe("login");
    expect(security.bans()[0]?.rule).toBe("counted:captcha:login:address");
    // Negative control: another address with the same username is not asked.
    expect(decide(security, login("198.51.100.1")).action).toBe("allow");
  });

  it("by username: the username is asked from any address", async () => {
    const security = engine(policy("username"));
    for (const client of ["203.0.113.1", "203.0.113.2", "203.0.113.3"]) {
      signal(security, login(client), "auth.failure");
    }
    const fresh = login("198.51.100.9");
    const decision = decide(security, fresh);
    expect(decision.action).toBe("captcha");
    expect((await check(security, fresh, decision)).outcome).toBe("required");
    // Negative control: another username from that address is not.
    expect(decide(security, login("198.51.100.9", "grace")).action).toBe(
      "allow",
    );
  });

  it("counts only failures on the rule's profile", () => {
    const security = engine(policy());
    const elsewhere = at("/reset", "203.0.113.10", { profile: "reset" });
    for (let i = 0; i < 5; i++) signal(security, elsewhere, "auth.failure");
    expect(decide(security, login()).action).toBe("allow");
  });

  it("is refused when malformed, with each problem's path", () => {
    expect(() =>
      engine({
        captcha: {
          rules: [
            {
              id: "x",
              profile: "login",
              provider: "turnstile",
              require: {
                afterFailures: 0,
                window: 15,
                by: ["email"],
                for: "1y",
              },
            },
          ],
        },
      } as unknown as SecurityPolicy),
    ).toThrow(/afterFailures[\s\S]*window[\s\S]*for[\s\S]*by/);
  });
});

describe('require: "onRisk"', () => {
  const policy: SecurityPolicy = {
    botSignals: { challengeAt: 100 },
    captcha: {
      rules: [
        {
          id: "risky",
          when: { path: { equals: "/form" } },
          provider: "turnstile",
          require: "onRisk",
          riskAt: 1,
        },
      ],
    },
  };

  it("asks a request whose risk reaches riskAt, and not one below it", async () => {
    const security = engine(policy);
    const curl = at("/form", "203.0.113.10", {
      headers: { "user-agent": "curl/8.5.0" },
    });
    const risky = decide(security, curl);
    expect(risky.risk).toBeGreaterThanOrEqual(1);
    expect(refuses(risky.action)).toBe(false);
    expect((await check(security, curl, risky)).outcome).toBe("required");
    // Negative control: the same rule, a decision with no risk.
    const calm: Decision = { ...risky, action: "allow", risk: 0 };
    expect((await check(security, curl, calm)).outcome).toBe("none");
  });

  it("needs riskAt, and refuses it on another require", () => {
    expect(() =>
      engine({
        captcha: {
          rules: [
            { id: "r", profile: "x", provider: "turnstile", require: "onRisk" },
          ],
        },
      }),
    ).toThrow(/riskAt/);
    expect(() =>
      engine({
        captcha: {
          rules: [{ id: "r", profile: "x", provider: "turnstile", riskAt: 2 }],
        },
      }),
    ).toThrow(/riskAt/);
  });
});

describe('require: "onChallenge"', () => {
  const policy: SecurityPolicy = {
    requestRules: {
      rules: [
        {
          id: "suspicious",
          when: { path: { prefix: "/" } },
          action: "challenge",
        },
      ],
    },
    captcha: {
      rules: [
        {
          id: "inline",
          when: { path: { equals: "/login" } },
          provider: "turnstile",
          require: "onChallenge",
        },
      ],
    },
  };

  it("answers a challenge on a covered request with a token on the request", async () => {
    const security = engine(policy, { challenge: challengingFlow() });
    const request = at("/login");
    const decision = decide(security, request);
    expect(decision.action).toBe("captcha");
    expect(
      decision.hits.some((h) => h.reason?.includes("answered inline")),
    ).toBe(true);
    const asked = await check(security, request, decision);
    expect(asked.rule).toBe("inline");
    expect(asked.outcome).toBe("required");
    expect((await check(security, request, decision, "good")).outcome).toBe(
      "passed",
    );
  });

  it("leaves a challenge elsewhere to the challenge page", () => {
    const security = engine(policy, { challenge: challengingFlow() });
    expect(decide(security, at("/other")).action).toBe("challenge");
  });

  it("asks for a token where there is no challenge flow (a block otherwise)", () => {
    const security = engine(policy);
    expect(decide(security, at("/login")).action).toBe("captcha");
    expect(decide(security, at("/other")).action).toBe("block");
  });

  it("lets a client with a challenge clearance through, as the challenge would", () => {
    const cleared = { cleared: () => true } as unknown as ChallengeFlow;
    const security = engine(policy, { challenge: cleared });
    expect(decide(security, at("/login")).action).toBe("log");
  });

  it("does not ask a covered request the engine does not challenge", async () => {
    const security = engine(
      { captcha: policy.captcha! },
      { challenge: challengingFlow() },
    );
    const request = at("/login");
    const decision = decide(security, request);
    expect(decision.action).toBe("allow");
    expect((await check(security, request, decision)).outcome).toBe("none");
  });
});

describe("explain()", () => {
  it("names the rule that asks a captcha decision for a token", async () => {
    const security = engine({
      lists: [{ id: "suspect", ip: "203.0.113.10", action: "captcha" }],
    });
    const explained = await security.explain(at("/form"));
    expect(explained.decision.action).toBe("captcha");
    expect(
      explained.steps.some(
        (s) =>
          s.check === "captcha" && s.rule === `captcha:${FALLBACK_RULE_ID}`,
      ),
    ).toBe(true);
  });
});

describe("withSecurity", () => {
  it("refuses a request decided captcha without a token, and runs the handler with one", async () => {
    const security = createSecurity<Request>({
      policy: {
        lists: [{ id: "suspect", ip: "203.0.113.7", action: "captcha" }],
      },
      logger: () => {},
      captcha: providers(),
    });
    let reached = 0;
    const handler = withSecurity(
      security,
      () => {
        reached++;
        return new Response("ok");
      },
      { logger: () => {} },
    );
    const server = { requestIP: () => ({ address: "203.0.113.7" }) };
    const refused = await handler(
      new Request("http://app.test/form", { method: "POST" }),
      server,
    );
    expect(refused.status).toBe(403);
    expect(((await refused.json()) as { code: string }).code).toBe(
      "captcha_required",
    );
    expect(reached).toBe(0);
    const passed = await handler(
      new Request("http://app.test/form", {
        method: "POST",
        headers: { "x-captcha-response": "good" },
      }),
      server,
    );
    expect(passed.status).toBe(200);
    expect(reached).toBe(1);
  });
});

describe("admittedWith", () => {
  const base = { hits: [], tags: [], subject: {} } as const;
  it("carries the early stage's captcha and risk into the route stage's decision", () => {
    const early: Decision = { ...base, action: "captcha", risk: 2 };
    const route: Decision = { ...base, action: "allow", risk: 0 };
    expect(admittedWith(early, route)).toMatchObject({
      action: "captcha",
      risk: 2,
    });
    expect(admittedWith(undefined, route)).toBe(route);
    expect(admittedWith(early, undefined)).toBe(early);
    const plain: Decision = { ...base, action: "allow", risk: 0 };
    expect(admittedWith(plain, route)).toBe(route);
  });
});
