/**
 * A CAPTCHA ban's route profiles (`Ban.profiles`): a CAPTCHA rule that
 * names a profile asks the key for a token on that profile's requests
 * alone, so the sign-in page's script, the app's pages and the session
 * check go on unasked after failed sign-ins; a rule without one, and any
 * `ban` or `challenge`, applies to every request. Merges take the union,
 * none absorbing, the same in any order. In two stages, the early stage
 * leaves such a ban to the route stage, which knows the profile.
 */
import { describe, expect, it } from "bun:test";
import { captchaProviders } from "../../lib/captcha/providers";
import { turnstile } from "../../lib/challenge/captcha";
import {
  isBanProfiles,
  mergeBanProfiles,
  normalBanProfiles,
} from "../../lib/engine/banProfiles";
import { BanTable, mergeBans } from "../../lib/engine/bans";
import type { Ban } from "../../lib/engine/bans";
import { createSecurity } from "../../lib/index";
import type {
  Decision,
  EvaluateOptions,
  RequestFacts,
  SecurityPolicy,
} from "../../lib/index";
import { facts, fakeClock } from "../helpers";

/** Turnstile, never asked to verify here. */
const providers = () =>
  captchaProviders({
    turnstile: turnstile({
      siteKey: "site-key",
      secret: "s",
      verifyUrl: "http://127.0.0.1:9/never",
    }),
  });

/** An engine with a CAPTCHA provider, on a fake clock, quiet. */
function engine(policy: SecurityPolicy) {
  return createSecurity({
    policy: { requestRules: { managed: false }, ...policy },
    now: fakeClock().now,
    logger: () => {},
    captcha: providers(),
  });
}
type Engine = ReturnType<typeof engine>;

/** `evaluate()`, required to be synchronous. */
function decide(
  security: Engine,
  request: RequestFacts,
  options?: EvaluateOptions,
): Decision {
  const decision = security.evaluate(request, options);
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

/** A policy with one CAPTCHA rule asking after two failures, on `profile` when given (else on the sign-in path). */
const captchaPolicy = (
  profile: string | undefined,
  by?: "address" | "username",
): SecurityPolicy => ({
  captcha: {
    rules: [
      {
        id: "sign-in-captcha",
        // Without a profile, a rule names the requests it asks on by `when`.
        ...(profile === undefined
          ? { when: { path: { equals: "/api/auth/sign-in/email" } } }
          : { profile }),
        provider: "turnstile",
        require: {
          afterFailures: 2,
          window: "15m",
          for: "15m",
          ...(by === undefined ? {} : { by }),
        },
      },
    ],
  },
});

const CLIENT = "203.0.113.10";

/** A request from `client` to `path`, on a route with `profile` when given. */
const request = (
  path: string,
  profile?: string,
  extra: Partial<RequestFacts> = {},
): RequestFacts =>
  facts({
    path,
    rawPath: path,
    client: CLIENT,
    peer: CLIENT,
    ...(profile === undefined ? {} : { profile }),
    ...extra,
  });

const signIn = (extra: Partial<RequestFacts> = {}) =>
  request("/api/auth/sign-in/email", "login", { method: "POST", ...extra });
const asset = () => request("/auth/assets/main-04m8fce2.js");
const page = () => request("/app");
const session = () => request("/api/auth/get-session");

/** Two failed sign-ins: the rule trips. */
function failTwice(security: Engine, extra: Partial<RequestFacts> = {}) {
  for (let i = 0; i < 2; i++) signal(security, signIn(extra), "auth.failure");
}

describe("a CAPTCHA rule that names a profile", () => {
  it("asks only on that profile's requests after it trips: the asset, the page and the session check go on", () => {
    const security = engine(captchaPolicy("login"));
    failTwice(security);
    expect(security.bans()).toHaveLength(1);
    expect(security.bans()[0]).toMatchObject({
      action: "captcha",
      rule: "counted:captcha:sign-in-captcha:address",
      profiles: ["login"],
    });
    expect(decide(security, signIn()).action).toBe("captcha");
    for (const other of [asset(), page(), session()]) {
      expect(decide(security, other).action, other.path).toBe("allow");
    }
    // Another profile's route is not asked either.
    expect(decide(security, request("/reset", "reset")).action).toBe("allow");
  });

  it("a rule without a profile still asks on every request of the key", () => {
    const security = engine(captchaPolicy(undefined));
    failTwice(security);
    expect(security.bans()[0]?.profiles).toBeUndefined();
    for (const other of [signIn(), asset(), page(), session()]) {
      expect(decide(security, other).action, other.path).toBe("captcha");
    }
  });

  it("by username: only that username's sign-ins are asked, from any address", () => {
    const security = engine(captchaPolicy("login", "username"));
    failTwice(security, { identity: { username: "ada" } });
    expect(security.bans()[0]?.profiles).toEqual(["login"]);
    const fresh = { client: "198.51.100.9", peer: "198.51.100.9" };
    expect(
      decide(security, signIn({ ...fresh, identity: { username: "ada" } }))
        .action,
    ).toBe("captcha");
    // The same username on a route without the profile is not.
    expect(
      decide(
        security,
        request("/account", undefined, {
          ...fresh,
          identity: { username: "ada" },
        }),
      ).action,
    ).toBe("allow");
  });

  it("merged with a ban, it refuses every request (absent profiles absorb)", () => {
    const security = engine(captchaPolicy("login"));
    failTwice(security);
    security.ban({ ip: CLIENT, reason: "abuse" });
    const merged = security.bans()[0];
    expect(merged?.action).toBe("ban");
    expect(merged?.profiles).toBeUndefined();
    for (const other of [signIn(), asset(), page()]) {
      expect(decide(security, other).action, other.path).toBe("ban");
    }
  });

  it("a ban or challenge record applies everywhere whatever profiles it names", () => {
    const security = engine({});
    security.ban({ ip: CLIENT, action: "ban", profiles: ["login"] });
    expect(decide(security, asset()).action).toBe("ban");
    const other = engine({});
    other.ban({ ip: CLIENT, action: "challenge", profiles: ["login"] });
    expect(decide(other, asset()).action).not.toBe("allow");
  });

  it("explain() says why a profile-scoped ban did not ask", async () => {
    const security = engine(captchaPolicy("login"));
    failTwice(security);
    const explained = await security.explain(asset());
    const step = explained.steps.find(
      (s) => s.check === "ban" && s.outcome.includes("asks only on"),
    );
    expect(step?.outcome).toContain('the "login" profile');
    expect(step?.outcome).toContain("not this route's (it has none)");
  });

  it("ban() refuses malformed profiles", () => {
    const security = engine({});
    for (const profiles of [
      [],
      [""],
      ["x".repeat(201)],
      Array.from({ length: 17 }, (_, at) => `p${at}`),
      "login",
    ]) {
      expect(() =>
        security.ban({
          ip: CLIENT,
          action: "captcha",
          profiles: profiles as readonly string[],
        }),
      ).toThrow(TypeError);
    }
    const ban = security.ban({
      ip: CLIENT,
      action: "captcha",
      profiles: ["otp", "login", "otp"],
    });
    expect(ban.profiles).toEqual(["login", "otp"]);
  });
});

/** A policy with one counted rule of the app's own, tripping after two failed sign-ins. */
const countedPolicy = (
  action: "ban" | "captcha",
  profile: string | undefined,
): SecurityPolicy => ({
  countedRules: [
    {
      id: "sign-in-failures",
      event: "auth.failure",
      threshold: 2,
      window: "15m",
      duration: "15m",
      action,
      ...(profile === undefined ? {} : { profile }),
    },
  ],
});

describe("a counted rule of the app's own", () => {
  it("with action captcha and a profile, asks only on that profile's requests after it trips", () => {
    const security = engine(countedPolicy("captcha", "login"));
    failTwice(security);
    expect(security.bans()).toHaveLength(1);
    expect(security.bans()[0]).toMatchObject({
      action: "captcha",
      rule: "counted:sign-in-failures",
      profiles: ["login"],
    });
    expect(decide(security, signIn()).action).toBe("captcha");
    for (const other of [asset(), page(), session()]) {
      expect(decide(security, other).action, other.path).toBe("allow");
    }
  });

  it("with action captcha and no profile, asks on every request of the key", () => {
    const security = engine(countedPolicy("captcha", undefined));
    failTwice(security);
    expect(security.bans()).toHaveLength(1);
    expect(security.bans()[0]?.profiles).toBeUndefined();
    for (const any of [signIn(), asset(), page(), session()]) {
      expect(decide(security, any).action, any.path).toBe("captcha");
    }
  });

  it("with action ban and a profile, refuses every request of the key", () => {
    const security = engine(countedPolicy("ban", "login"));
    failTwice(security);
    expect(security.bans()).toHaveLength(1);
    expect(security.bans()[0]?.action).toBe("ban");
    expect(security.bans()[0]?.profiles).toBeUndefined();
    for (const any of [signIn(), asset(), page(), session()]) {
      expect(decide(security, any).action, any.path).toBe("ban");
    }
  });
});

describe("two stages", () => {
  /** One request through both stages, as the @bunnery/common integration runs it. */
  function twoStages(
    security: Engine,
    early: RequestFacts,
    route: RequestFacts,
  ) {
    const first = decide(security, early, { track: true, stage: "early" });
    if (first.action === "block" || first.action === "ban") {
      return { early: first, route: undefined };
    }
    return { early: first, route: decide(security, route, { stage: "route" }) };
  }
  /** `request` as the early stage sees it: no route, so no profile. */
  const unrouted = (routed: RequestFacts): RequestFacts => {
    const { profile: _profile, ...rest } = routed;
    return rest;
  };

  it("the early stage leaves a profile-scoped ban to the route stage, which asks on the profile alone", () => {
    const security = engine(captchaPolicy("login"));
    failTwice(security);
    const login = twoStages(security, unrouted(signIn()), signIn());
    expect(login.early.action).toBe("allow");
    expect(login.route?.action).toBe("captcha");
    for (const other of [asset(), page(), session()]) {
      const both = twoStages(security, other, other);
      expect(both.early.action, other.path).toBe("allow");
      expect(both.route?.action, other.path).toBe("allow");
    }
    // Even an early stage that happens to know the profile leaves it.
    expect(decide(security, signIn(), { stage: "early" }).action).toBe("allow");
  });

  it("a ban that asks everywhere stays the early stage's, and the route stage does not ask again", () => {
    const security = engine(captchaPolicy(undefined));
    failTwice(security);
    const both = twoStages(security, unrouted(signIn()), signIn());
    expect(both.early.action).toBe("captcha");
    expect(both.route?.action).toBe("allow");
  });

  it("a range's profile-scoped ban follows the same split", () => {
    const security = engine({});
    security.ban({
      ip: "203.0.113.0/24",
      action: "captcha",
      profiles: ["login"],
    });
    expect(decide(security, signIn()).action).toBe("captcha");
    expect(decide(security, asset()).action).toBe("allow");
    const login = twoStages(security, unrouted(signIn()), signIn());
    expect(login.early.action).toBe("allow");
    expect(login.route?.action).toBe("captcha");
    const other = twoStages(security, asset(), asset());
    expect(other.route?.action).toBe("allow");
  });
});

describe("merging profiles", () => {
  /** A record of one ban. */
  const record = (over: Partial<Ban>): Ban =>
    Object.freeze({
      id: "ip:203.0.113.10",
      subject: { type: "ip", value: "203.0.113.10" },
      action: "captcha",
      reason: "r",
      source: "auto",
      createdAt: 1_000,
      expiresAt: 900_000,
      count: 1,
      ...over,
    });
  /** Every order of `items`. */
  function permutations<T>(items: readonly T[]): T[][] {
    if (items.length <= 1) return [[...items]];
    return items.flatMap((item, at) =>
      permutations([...items.slice(0, at), ...items.slice(at + 1)]).map(
        (rest) => [item, ...rest],
      ),
    );
  }
  const SETS: readonly (readonly Ban[])[] = [
    [
      record({ profiles: ["login"], reason: "a" }),
      record({ profiles: ["otp"], reason: "b", count: 2 }),
      record({ profiles: ["login", "reset"], reason: "c", createdAt: 500 }),
    ],
    [
      record({ profiles: ["login"], reason: "a" }),
      record({ reason: "b" }),
      record({ profiles: ["otp"], reason: "c", action: "challenge" }),
    ],
    [
      record({ profiles: ["login"], source: "manual", reason: "z" }),
      record({ profiles: ["otp"], reason: "y", step: 2 }),
      record({ profiles: ["signup"], reason: "x", expiresAt: null }),
    ],
  ];

  it("mergeBans is the same on every permutation of three records, and every grouping", () => {
    for (const records of SETS) {
      const results = permutations(records).flatMap(([a, b, c]) => [
        mergeBans(mergeBans(a, b), c),
        mergeBans(a, mergeBans(b, c)),
      ]);
      const first = JSON.stringify(results[0]);
      for (const result of results) expect(JSON.stringify(result)).toBe(first);
    }
    const [scoped, none, otp] = [SETS[0], SETS[1], SETS[2]];
    expect(
      mergeBans(mergeBans(scoped[0], scoped[1]), scoped[2]).profiles,
    ).toEqual(["login", "otp", "reset"]);
    expect(
      mergeBans(mergeBans(none[0], none[1]), none[2]).profiles,
    ).toBeUndefined();
    // The description's winner is the manual record, whatever profiles say.
    expect(mergeBans(mergeBans(otp[1], otp[0]), otp[2]).reason).toBe("z");
  });

  it("BanTable.merge ends with the same record in every order, and counts its profile-scoped bans", () => {
    for (const records of SETS) {
      const ends = permutations(records).map((order) => {
        const table = new BanTable(() => 100);
        for (const ban of order) table.merge(ban, 2_000);
        return JSON.stringify(table.get("ip:203.0.113.10"));
      });
      for (const end of ends) expect(end).toBe(ends[0]);
    }
    const table = new BanTable(() => 100);
    table.merge(record({ profiles: ["login"] }), 2_000);
    expect(table.scoped).toBe(1);
    // A record naming none widens it: no longer scoped.
    table.merge(record({}), 2_000);
    expect(table.scoped).toBe(0);
    expect(table.get("ip:203.0.113.10")?.profiles).toBeUndefined();
    table.merge(
      record({
        id: "ip:203.0.113.11",
        subject: { type: "ip", value: "203.0.113.11" },
        profiles: ["otp"],
      }),
      2_000,
    );
    expect(table.scoped).toBe(1);
    table.remove("ip:203.0.113.11");
    expect(table.scoped).toBe(0);
  });

  it("the add path merges the same way: union, none absorbing, a new ban after one ends", () => {
    const table = new BanTable(() => 100);
    const write = (profiles?: readonly string[]) =>
      table.add(
        {
          subject: { type: "ip", value: "203.0.113.10" },
          action: "captcha",
          reason: "r",
          source: "auto",
          expiresAt: 10_000,
          ...(profiles === undefined ? {} : { profiles }),
        },
        1_000,
      ).ban;
    expect(write(["otp"])?.profiles).toEqual(["otp"]);
    expect(write(["login"])?.profiles).toEqual(["login", "otp"]);
    expect(write()?.profiles).toBeUndefined();
    expect(write(["login"])?.profiles).toBeUndefined();
  });

  it("the helpers: checked, sorted without repeats, none past sixteen", () => {
    expect(isBanProfiles(["login"])).toBe(true);
    for (const bad of [[], [""], ["x".repeat(201)], "login", [1], null]) {
      expect(isBanProfiles(bad)).toBe(false);
    }
    expect(normalBanProfiles(["otp", "login", "otp"])).toEqual([
      "login",
      "otp",
    ]);
    const many = Array.from({ length: 9 }, (_, at) => `a${at}`);
    const more = Array.from({ length: 9 }, (_, at) => `b${at}`);
    expect(mergeBanProfiles(many, more)).toBeUndefined();
    expect(mergeBanProfiles(["login"], undefined)).toBeUndefined();
  });
});
