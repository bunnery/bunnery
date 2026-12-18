/**
 * What the engine reports and refreshes while the keying secret is rotated
 * (#1190): `status().keying` counts each lookup that matched only under a
 * previous secret, by kind, never while explaining; the
 * `keying.previous-secret` warning says so at most once a minute and names
 * no id or key; a device cookie verified under a previous secret is issued
 * again under the current one, keeping its device and its end; and
 * `rekeyOnMatch` writes an automatic ban matched under a previous key again
 * under the current one, lifting the old, while manual bans stay as they
 * are. Each case has its control.
 */
import { afterEach, describe, expect, it, spyOn } from "bun:test";
import { createCache, memoryDriver } from "@bunnery/cache";
import type { CacheDriver } from "@bunnery/cache";
import { ConfigError } from "@bunnery/common";
import { createSecurity } from "../../lib/index";
import type {
  CreateSecurityOptions,
  RequestFacts,
  Security,
  SecurityPolicy,
  SecurityWarning,
} from "../../lib/index";
import { Keyring } from "../../lib/sensitive/keys";
import { cacheStore } from "../../lib/stores/index";
import { facts, fakeClock } from "../helpers";
import type { FakeClock } from "../helpers";

const OLD = "the-previous-keying-secret-of-32-bytes!!";
const NEW = "the-current-keying-secret-of-32-bytes!!!";
const USER = "alice@example.com";
const API_KEY = "key_live_1234";

const oldKeys = new Keyring(OLD);
const newKeys = new Keyring(NEW);

const open: { close: () => Promise<void> | void }[] = [];
afterEach(async () => {
  for (const each of open.splice(0)) await each.close();
});

/** An engine keyed with `secret`, quiet, on `clock`. */
function engine(
  secret: CreateSecurityOptions["secret"],
  policy: SecurityPolicy = {},
  clock: FakeClock = fakeClock(),
  options: Partial<CreateSecurityOptions> = {},
): Security {
  const security = createSecurity({
    policy,
    secret,
    now: clock.now,
    logger: () => {},
    ...options,
  });
  open.push(security);
  return security;
}

/** A shared store over `driver` (one driver: one fleet's state). */
function shared(driver: CacheDriver) {
  const cache = createCache({ driver, logger: () => {} });
  const store = cacheStore(cache, { logger: () => {} });
  open.push({ close: () => cache.close() }, store);
  return store;
}

/** A request from `user` with API key `apiKey`, from `client`. */
const as = (
  user?: string,
  apiKey?: string,
  client = "203.0.113.10",
): RequestFacts =>
  facts({
    client,
    path: "/api/orders",
    rawPath: "/api/orders",
    routeKey: "GET /api/orders",
    identity: {
      ...(user === undefined ? {} : { user }),
      ...(apiKey === undefined ? {} : { apiKey }),
    },
  });

/** `POST /login` attempting `username`, with an optional `cookie` header. */
const login = (username: string, cookie?: string): RequestFacts =>
  facts({
    method: "POST",
    path: "/login",
    rawPath: "/login",
    routeKey: "POST /login",
    profile: "login",
    ...(cookie === undefined ? {} : { headers: { cookie } }),
    identity: { username },
  });

/** No lookup matched under a previous secret. */
const NONE = {
  bans: 0,
  lists: 0,
  rules: 0,
  canaries: 0,
  locks: 0,
  devices: 0,
};

describe("status().keying", () => {
  it("one secret: one, nothing counted", async () => {
    const security = engine(NEW, {
      lists: [{ userHash: oldKeys.user(USER), action: "block" }],
    });
    await security.evaluate(as(USER));
    expect(security.status().keying).toEqual({
      secrets: 1,
      previousMatches: NONE,
      lastPreviousMatchAt: undefined,
    });
  });

  it("counts a ban matched under a previous key, at the engine's clock", async () => {
    const clock = fakeClock();
    const security = engine([NEW, OLD], {}, clock);
    security.ban({ userHash: oldKeys.user(USER) });
    clock.advance(1234);
    expect((await security.evaluate(as(USER))).action).toBe("ban");
    expect(security.status().keying).toEqual({
      secrets: 2,
      previousMatches: { ...NONE, bans: 1 },
      lastPreviousMatchAt: clock.now(),
    });
    // A ban under the current key counts nothing.
    security.ban({ user: "bob" });
    await security.evaluate(as("bob"));
    expect(security.status().keying.previousMatches.bans).toBe(1);
  });

  it("counts list entries, request rules and canaries by kind", async () => {
    const policy: SecurityPolicy = {
      ladder: false,
      lists: [{ userHash: oldKeys.user(USER), action: "block" }],
      requestRules: {
        managed: false,
        rules: [
          {
            id: "old-key",
            when: { apiKeyHash: { in: [oldKeys.apiKey(API_KEY)] } },
            action: "log",
          },
        ],
      },
      deception: {
        canaries: [{ id: "old-canary", userHash: oldKeys.user("mallory") }],
      },
    };
    const security = engine([NEW, OLD], policy);
    await security.evaluate(as(USER));
    await security.evaluate(as(undefined, API_KEY));
    await security.evaluate(as("mallory", undefined, "203.0.113.20"));
    expect(security.status().keying.previousMatches).toEqual({
      ...NONE,
      lists: 1,
      rules: 1,
      canaries: 1,
    });
    // The control: under the current keys nothing is counted.
    const current = engine([NEW, OLD], {
      ...policy,
      lists: [{ userHash: newKeys.user(USER), action: "block" }],
    });
    await current.evaluate(as(USER));
    expect(current.status().keying.previousMatches.lists).toBe(0);
  });

  it("explain() counts nothing and issues nothing", async () => {
    const security = engine([NEW, OLD], {
      lists: [{ userHash: oldKeys.user(USER), action: "block" }],
    });
    security.ban({ apiKeyHash: oldKeys.apiKey(API_KEY) });
    const explained = await security.explain(as(USER, API_KEY));
    expect(explained.decision.action).not.toBe("allow");
    expect(security.status().keying.previousMatches).toEqual(NONE);
    expect(security.status().keying.lastPreviousMatchAt).toBeUndefined();
  });

  it("counts a soft lock set under a previous secret", async () => {
    const driver = memoryDriver();
    const clock = fakeClock();
    const policy: SecurityPolicy = {
      profiles: {
        login: {
          failures: { delayAfter: 2, challengeAfter: 3, lockAfter: 4 },
        },
      },
    };
    const before = engine(OLD, policy, clock, { store: shared(driver) });
    for (let i = 0; i < 4; i++) {
      await before.evaluate(login("frank"));
      await before.signal(login("frank"), "auth.failure");
      clock.advance(5_000);
    }
    const after = engine([NEW, OLD], policy, clock, {
      store: shared(driver),
    });
    await after.evaluate(login("grace"));
    expect(after.status().keying.previousMatches.locks).toBe(0);
    await after.evaluate(login("frank"));
    expect(after.status().keying.previousMatches.locks).toBe(1);
  });
});

describe("the keying.previous-secret warning", () => {
  it("is raised once a minute, through onWarning and status().warnings, naming no id or key", async () => {
    const clock = fakeClock();
    const warnings: SecurityWarning[] = [];
    const logged: unknown[] = [];
    const security = engine(
      [NEW, OLD],
      { lists: [{ userHash: oldKeys.user(USER), action: "block" }] },
      clock,
      {
        onWarning: (warning) => warnings.push(warning),
        logger: (event) => logged.push(event),
      },
    );
    const start = clock.now();
    await security.evaluate(as(USER));
    clock.advance(30_000);
    await security.evaluate(as(USER));
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toEqual({
      kind: "keying.previous-secret",
      message:
        "@bunnery/security: a list entry keyed under a previous keying secret matched a request; keep that secret in the secret list while status().keying.previousMatches still grows",
      service: undefined,
      minutes: 1,
      share: 0,
      since: start,
    });
    expect(security.status().warnings.map((warning) => warning.kind)).toContain(
      "keying.previous-secret",
    );
    clock.advance(30_000);
    await security.evaluate(as(USER));
    expect(warnings).toHaveLength(2);
    expect(security.status().keying.previousMatches.lists).toBe(3);
    // Nothing that names the account reaches the warning or the log.
    const text = JSON.stringify([warnings, logged]);
    for (const secret of [
      USER,
      oldKeys.user(USER),
      newKeys.user(USER),
      OLD,
      NEW,
    ]) {
      expect(text).not.toContain(secret);
    }
  });

  it("is not raised with one secret, nor for matches under the current one", async () => {
    const warnings: SecurityWarning[] = [];
    const security = engine(
      [NEW, OLD],
      { lists: [{ userHash: newKeys.user(USER), action: "block" }] },
      fakeClock(),
      { onWarning: (warning) => warnings.push(warning) },
    );
    await security.evaluate(as(USER));
    expect(warnings).toEqual([]);
  });
});

describe("a device cookie verified under a previous secret", () => {
  /** A device cookie issued by an engine under `OLD` for `username`. */
  async function oldCookie(
    clock: FakeClock,
    username: string,
  ): Promise<string> {
    const before = engine(OLD, {}, clock);
    const signedIn = login(username);
    await before.evaluate(signedIn);
    await before.signal(signedIn, "auth.success");
    return before.deviceCookie(signedIn)!.split(";")[0];
  }

  it("is issued again under the current secret: same device, same end", async () => {
    const clock = fakeClock();
    const cookie = await oldCookie(clock, "carol");
    const value = cookie.slice(cookie.indexOf("=") + 1);
    const [id, , issued] = value.split(".");
    clock.advance(60 * 60_000);
    const after = engine([NEW, OLD], {}, clock);
    const attempt = login("carol", cookie);
    const decision = await after.evaluate(attempt);
    expect(decision.subject.device).toBe(id);
    expect(after.status().keying.previousMatches.devices).toBe(1);
    const renewed = after.deviceCookie(attempt);
    expect(renewed).toBeDefined();
    const [pair, ...attributes] = renewed!.split("; ");
    const renewedValue = pair.slice(pair.indexOf("=") + 1);
    expect(renewedValue).not.toBe(value);
    const [renewedId, , renewedIssued] = renewedValue.split(".");
    expect(renewedId).toBe(id);
    expect(renewedIssued).toBe(issued);
    // Default maxAge a year, an hour of it gone.
    expect(attributes).toContain(`Max-Age=${365 * 24 * 3600 - 3600}`);
    // The new secret alone verifies it, for the same device.
    const alone = engine(NEW, {}, clock);
    expect((await alone.evaluate(login("carol", pair))).subject.device).toBe(
      id,
    );
  });

  it("is not issued again while explaining, nor for a cookie under the current secret", async () => {
    const clock = fakeClock();
    const cookie = await oldCookie(clock, "carol");
    const after = engine([NEW, OLD], {}, clock);
    const explained = login("carol", cookie);
    await after.explain(explained);
    expect(after.deviceCookie(explained)).toBeUndefined();
    expect(after.status().keying.previousMatches.devices).toBe(0);

    const current = engine(NEW, {}, clock);
    const signedIn = login("dave");
    await current.evaluate(signedIn);
    await current.signal(signedIn, "auth.success");
    const fresh = current.deviceCookie(signedIn)!.split(";")[0];
    const rotated = engine([NEW, OLD], {}, clock);
    const attempt = login("dave", fresh);
    expect((await rotated.evaluate(attempt)).subject.device).toBeDefined();
    expect(rotated.deviceCookie(attempt)).toBeUndefined();
    expect(rotated.status().keying.previousMatches.devices).toBe(0);
  });
});

describe("rekeyOnMatch", () => {
  const policy: SecurityPolicy = {
    countedRules: [
      {
        id: "username-failures",
        event: "auth.failure",
        threshold: 2,
        window: "15m",
        key: "username",
        duration: "1h",
      },
    ],
  };

  /** A fleet whose counted rule banned `erin`'s username under `OLD`. */
  async function bannedBefore(driver: CacheDriver, clock: FakeClock) {
    const before = engine(OLD, policy, clock, { store: shared(driver) });
    await before.ready();
    before.ban({ user: USER, duration: "1h" });
    for (let i = 0; i < 2; i++)
      await before.signal(login("erin"), "auth.failure");
    await before.flush();
  }

  it("writes an automatic ban matched under a previous key again under the current one, and lifts the old", async () => {
    const driver = memoryDriver();
    const clock = fakeClock();
    await bannedBefore(driver, clock);
    const after = engine([NEW, OLD], policy, clock, {
      store: shared(driver),
      rekeyOnMatch: true,
    });
    await after.ready();
    const old = after.bans().find((ban) => ban.subject.type === "username");
    expect(old?.subject.value).toBe(oldKeys.username("erin"));
    clock.advance(1_000);
    expect((await after.evaluate(login("erin"))).action).toBe("ban");
    const usernames = after
      .bans()
      .filter((ban) => ban.subject.type === "username");
    expect(usernames.map((ban) => ban.subject.value)).toEqual([
      newKeys.username("erin"),
    ]);
    expect(usernames[0]).toMatchObject({
      source: "auto",
      rule: "counted:username-failures",
      action: old!.action,
      reason: old!.reason,
      expiresAt: old!.expiresAt,
    });
    // Matched under the current key now: counted once.
    await after.evaluate(login("erin"));
    expect(after.status().keying.previousMatches.bans).toBe(1);
    await after.flush();
    // Through the ban log: an engine under the new secret alone enforces it.
    const alone = engine(NEW, policy, clock, { store: shared(driver) });
    await alone.ready();
    expect((await alone.evaluate(login("erin"))).action).toBe("ban");
    expect(
      alone.bans().filter((ban) => ban.subject.type === "username"),
    ).toHaveLength(1);
    // A manual ban stays as it was written.
    expect((await after.evaluate(as(USER))).action).toBe("ban");
    expect(
      after.bans().find((ban) => ban.subject.type === "user")?.subject.value,
    ).toBe(oldKeys.user(USER));
    expect((await alone.evaluate(as(USER))).action).toBe("allow");
  });

  it("is off by default: the ban stays under its previous key", async () => {
    const driver = memoryDriver();
    const clock = fakeClock();
    await bannedBefore(driver, clock);
    const after = engine([NEW, OLD], policy, clock, {
      store: shared(driver),
    });
    await after.ready();
    expect((await after.evaluate(login("erin"))).action).toBe("ban");
    expect(
      after
        .bans()
        .filter((ban) => ban.subject.type === "username")
        .map((ban) => ban.subject.value),
    ).toEqual([oldKeys.username("erin")]);
    await after.flush();
    const alone = engine(NEW, policy, clock, { store: shared(driver) });
    await alone.ready();
    expect((await alone.evaluate(login("erin"))).action).toBe("allow");
  });

  it("rewrites nothing while explaining", async () => {
    const driver = memoryDriver();
    const clock = fakeClock();
    await bannedBefore(driver, clock);
    const after = engine([NEW, OLD], policy, clock, {
      store: shared(driver),
      rekeyOnMatch: true,
    });
    await after.ready();
    expect((await after.explain(login("erin"))).decision.action).toBe("ban");
    expect(
      after
        .bans()
        .filter((ban) => ban.subject.type === "username")
        .map((ban) => ban.subject.value),
    ).toEqual([oldKeys.username("erin")]);
  });

  it("must be true or false", () => {
    expect(() =>
      createSecurity({
        policy: {},
        secret: NEW,
        rekeyOnMatch: "yes" as unknown as boolean,
      }),
    ).toThrow(
      new ConfigError(
        "createSecurity(): rekeyOnMatch must be true or false; got yes",
      ),
    );
  });
});

describe("one secret costs what it did", () => {
  /** Counts `Keyring#user` calls while `run` runs. */
  async function userKeyings(run: () => unknown): Promise<number> {
    const spy = spyOn(Keyring.prototype, "user");
    try {
      await run();
      return spy.mock.calls.length;
    } finally {
      spy.mockRestore();
    }
  }

  it("rekeyOnMatch with one secret keys a request once, and counts nothing", async () => {
    const security = engine(
      NEW,
      {
        lists: [{ userHash: oldKeys.user("someone"), action: "block" }],
      },
      fakeClock(),
      { rekeyOnMatch: true },
    );
    security.ban({ user: "someone-else" });
    expect(await userKeyings(() => security.evaluate(as(USER)))).toBe(1);
    expect(security.status().keying.previousMatches).toEqual(NONE);
  });

  it("no reissue work with one secret: verifyPreviousDevice and reissueDevice are never called", async () => {
    const verify = spyOn(Keyring.prototype, "verifyPreviousDevice");
    const reissue = spyOn(Keyring.prototype, "reissueDevice");
    try {
      const security = engine(NEW);
      await security.evaluate(
        login("carol", "__Host-bun-security-device=a.b.c.d"),
      );
      expect(verify).not.toHaveBeenCalled();
      expect(reissue).not.toHaveBeenCalled();
    } finally {
      verify.mockRestore();
      reissue.mockRestore();
    }
  });
});
