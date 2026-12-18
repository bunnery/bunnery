/**
 * Rotating the keying secret (#1190): `createSecurity({ secret })` takes a
 * list, the current secret first. Everything new is keyed and signed under
 * the first; what was keyed under a previous one still matches: a ban (the
 * user's, the API key's, a counted rule's on the username, through the
 * shared ban log), a list entry's, a request rule's and a canary's
 * `userHash`/`apiKeyHash`, a soft lock in the shared store, a device cookie.
 * One secret behaves as before, and the previous keys are worked out only
 * when a lookup under the current one misses. Each case has its control: the
 * same request under the new secret alone does not match.
 */
import { afterEach, describe, expect, it, spyOn } from "bun:test";
import { createCache, memoryDriver } from "@bunnery/cache";
import type { CacheDriver } from "@bunnery/cache";
import { createSecurity } from "../../lib/index";
import type {
  CreateSecurityOptions,
  Decision,
  RequestFacts,
  Security,
  SecurityPolicy,
} from "../../lib/index";
import { Keyring } from "../../lib/sensitive/keys";
import { cacheStore } from "../../lib/stores/index";
import { facts, fakeClock } from "../helpers";
import type { FakeClock } from "../helpers";

const OLD = "the-previous-keying-secret-of-32-bytes!!";
const NEW = "the-current-keying-secret-of-32-bytes!!!";
const USER = "alice@example.com";
const API_KEY = "key_live_1234";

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

const decide = async (
  security: Security,
  request: RequestFacts,
): Promise<Decision> => await security.evaluate(request);

const oldKeys = new Keyring(OLD);
const newKeys = new Keyring(NEW);

describe("one secret, as before", () => {
  it("a list of one keys as the value alone, and holds no previous keyring", async () => {
    const single = engine(NEW);
    const listed = engine([NEW]);
    const a = await decide(single, as(USER, API_KEY));
    const b = await decide(listed, as(USER, API_KEY));
    expect(a.subject).toEqual(b.subject);
    expect(a.subject.user).toBe(newKeys.user(USER));
    expect(a.subject.apiKey).toBe(newKeys.apiKey(API_KEY));
    expect(new Keyring(NEW).previous).toEqual([]);
    expect(new Keyring([NEW]).previous).toEqual([]);
  });

  it("a ban keyed under another secret does not match (the control for every case below)", async () => {
    const security = engine(NEW);
    security.ban({ userHash: oldKeys.user(USER) });
    expect((await decide(security, as(USER))).action).toBe("allow");
  });
});

describe("new keys are written under the first secret", () => {
  it("the subject, a ban and a lifted ban use the current secret", async () => {
    const security = engine([NEW, OLD]);
    const decision = await decide(security, as(USER, API_KEY));
    expect(decision.subject.user).toBe(newKeys.user(USER));
    expect(decision.subject.apiKey).toBe(newKeys.apiKey(API_KEY));
    expect(security.ban({ user: USER }).id).toBe(`user:${newKeys.user(USER)}`);
    expect(security.ban({ apiKey: API_KEY }).id).toBe(
      `apiKey:${newKeys.apiKey(API_KEY)}`,
    );
  });

  it("a device cookie is issued under the current secret: the new secret alone verifies it", async () => {
    const clock = fakeClock();
    const rotated = engine([NEW, OLD], {}, clock);
    const signedIn = login("bob");
    await rotated.evaluate(signedIn);
    await rotated.signal(signedIn, "auth.success");
    const cookie = rotated.deviceCookie(signedIn)?.split(";")[0];
    expect(cookie).toBeDefined();
    const fresh = engine(NEW, {}, clock);
    expect(
      (await decide(fresh, login("bob", cookie))).subject.device,
    ).toBeDefined();
    const previous = engine(OLD, {}, clock);
    expect(
      (await decide(previous, login("bob", cookie))).subject.device,
    ).toBeUndefined();
  });
});

describe("what was keyed under a previous secret still matches", () => {
  it("a user's and an API key's ban made before the rotation", async () => {
    const before = engine(OLD);
    const userBan = before.ban({ user: USER, duration: "1h" });
    const keyBan = before.ban({ apiKey: API_KEY, duration: "1h" });
    // The bans as an agent or the shared log hands them on: by their keys.
    const after = engine([NEW, OLD]);
    after.ban({ userHash: userBan.subject.value, duration: "1h" });
    after.ban({ apiKeyHash: keyBan.subject.value, duration: "1h" });
    const user = await decide(after, as(USER));
    expect(user.action).toBe("ban");
    expect(user.hits.map((hit) => hit.rule)).toEqual([`ban:${userBan.id}`]);
    expect((await decide(after, as(undefined, API_KEY))).action).toBe("ban");
    // Another account is not refused.
    expect((await decide(after, as("bob", "key_other"))).action).toBe("allow");
    // The new secret alone: nothing matches.
    const alone = engine(NEW);
    alone.ban({ userHash: userBan.subject.value });
    alone.ban({ apiKeyHash: keyBan.subject.value });
    expect((await decide(alone, as(USER, API_KEY))).action).toBe("allow");
  });

  it("unban('user:<id>') lifts the ban keyed under a previous secret too", async () => {
    const security = engine([NEW, OLD]);
    security.ban({ userHash: oldKeys.user(USER) });
    expect((await decide(security, as(USER))).action).toBe("ban");
    expect(security.unban(`user:${USER}`)?.id).toBe(
      `user:${oldKeys.user(USER)}`,
    );
    expect((await decide(security, as(USER))).action).toBe("allow");
    expect(security.bans()).toEqual([]);
  });

  it("list entries named by userHash and apiKeyHash", async () => {
    const policy: SecurityPolicy = {
      lists: [
        { userHash: oldKeys.user(USER), action: "block" },
        { apiKeyHash: oldKeys.apiKey(API_KEY), action: "block" },
      ],
    };
    const after = engine([NEW, OLD], policy);
    const user = await decide(after, as(USER));
    expect(user.action).toBe("block");
    expect(user.hits.map((hit) => hit.rule)).toEqual([
      `user:${oldKeys.user(USER)}`,
    ]);
    expect((await decide(after, as(undefined, API_KEY))).action).toBe("block");
    expect((await decide(after, as("bob"))).action).toBe("allow");
    // A raw-id entry still matches as before.
    const raw = engine([NEW, OLD], {
      lists: [{ user: USER, action: "block" }],
    });
    expect((await decide(raw, as(USER))).action).toBe("block");
    const alone = engine(NEW, policy);
    expect((await decide(alone, as(USER, API_KEY))).action).toBe("allow");
  });

  it("an entry under the current key matches first, without the previous ones", async () => {
    const after = engine([NEW, OLD], {
      lists: [
        { id: "new", userHash: newKeys.user(USER), action: "block" },
        { id: "old", userHash: oldKeys.user(USER), action: "allow" },
      ],
    });
    const decision = await decide(after, as(USER));
    expect(decision.hits.map((hit) => hit.rule)).toEqual(["new"]);
  });

  it("a request rule's userHash and apiKeyHash condition (equals, in)", async () => {
    const policy: SecurityPolicy = {
      ladder: false,
      requestRules: {
        managed: false,
        rules: [
          {
            id: "old-user",
            when: { userHash: { equals: oldKeys.user(USER) } },
            action: "block",
          },
          {
            id: "old-key",
            when: { apiKeyHash: { in: [oldKeys.apiKey(API_KEY)] } },
            action: "block",
          },
          {
            id: "not-old-user",
            when: {
              all: [
                { path: { equals: "/not" } },
                { not: { userHash: { equals: oldKeys.user(USER) } } },
              ],
            },
            action: "block",
          },
        ],
      },
    };
    const after = engine([NEW, OLD], policy);
    expect((await decide(after, as(USER))).hits.map((hit) => hit.rule)).toEqual(
      ["rule:old-user"],
    );
    expect(
      (await decide(after, as(undefined, API_KEY))).hits.map((hit) => hit.rule),
    ).toEqual(["rule:old-key"]);
    // `not` holds for the account under any of its keys.
    const not = facts({
      path: "/not",
      rawPath: "/not",
      identity: { user: USER },
    });
    expect((await decide(after, not)).hits.map((hit) => hit.rule)).toEqual([
      "rule:old-user",
    ]);
    const alone = engine(NEW, policy);
    expect((await decide(alone, as(USER, API_KEY))).action).toBe("allow");
    expect((await decide(alone, not)).hits.map((hit) => hit.rule)).toEqual([
      "rule:not-old-user",
    ]);
  });

  it("a canary named by userHash and apiKeyHash", async () => {
    const policy: SecurityPolicy = {
      deception: {
        canaries: [
          { id: "old-user", userHash: oldKeys.user(USER) },
          { id: "old-key", apiKeyHash: oldKeys.apiKey(API_KEY) },
        ],
      },
    };
    const after = engine([NEW, OLD], policy);
    expect(
      (await decide(after, as(USER))).hits.map((hit) => hit.rule),
    ).toContain("canary:old-user");
    // Another address: the canary's ban of the first one stays out of it.
    expect(
      (await decide(after, as(undefined, API_KEY, "203.0.113.11"))).hits.map(
        (hit) => hit.rule,
      ),
    ).toContain("canary:old-key");
    const alone = engine(NEW, policy);
    expect((await decide(alone, as(USER, API_KEY))).action).toBe("allow");
  });

  it("a device cookie issued before the rotation still names its device", async () => {
    const clock = fakeClock();
    const before = engine(OLD, {}, clock);
    const signedIn = login("carol");
    await before.evaluate(signedIn);
    await before.signal(signedIn, "auth.success");
    const cookie = before.deviceCookie(signedIn)?.split(";")[0];
    expect(cookie).toBeDefined();
    const after = engine([NEW, OLD], {}, clock);
    expect(
      (await decide(after, login("carol", cookie))).subject.device,
    ).toBeDefined();
    // Not for another username, and not under the new secret alone.
    expect(
      (await decide(after, login("dave", cookie))).subject.device,
    ).toBeUndefined();
    const alone = engine(NEW, {}, clock);
    expect(
      (await decide(alone, login("carol", cookie))).subject.device,
    ).toBeUndefined();
  });
});

describe("shared-store state across the rotation", () => {
  it("bans in the shared ban log: a user's, and a counted rule's on the username", async () => {
    const driver = memoryDriver();
    const clock = fakeClock();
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
    const before = engine(OLD, policy, clock, { store: shared(driver) });
    await before.ready();
    before.ban({ user: USER, duration: "1h" });
    for (let i = 0; i < 2; i++)
      await before.signal(login("erin"), "auth.failure");
    await before.flush();
    const after = engine([NEW, OLD], policy, clock, {
      store: shared(driver),
    });
    await after.ready();
    expect((await decide(after, as(USER))).action).toBe("ban");
    const erin = await decide(after, login("erin"));
    expect(erin.action).toBe("ban");
    expect(erin.hits.map((hit) => hit.rule)).toEqual([
      `ban:username:${oldKeys.username("erin")}`,
    ]);
    const alone = engine(NEW, policy, clock, { store: shared(driver) });
    await alone.ready();
    expect((await decide(alone, as(USER))).action).toBe("allow");
    expect((await decide(alone, login("erin"))).action).toBe("allow");
  });

  it("a username's soft lock lasts its time, and unlock() lifts it under every secret", async () => {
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
    const lockedBefore = await decide(before, login("frank"));
    expect(lockedBefore.hits.map((hit) => hit.rule)).toContain("login:lock");
    const after = engine([NEW, OLD], policy, clock, {
      store: shared(driver),
    });
    const locked = await decide(after, login("frank"));
    expect(locked.hits.map((hit) => hit.rule)).toContain("login:lock");
    expect((await decide(after, login("grace"))).action).toBe("allow");
    const alone = engine(NEW, policy, clock, { store: shared(driver) });
    expect(
      (await decide(alone, login("frank"))).hits.map((hit) => hit.rule),
    ).not.toContain("login:lock");
    await after.unlock("frank");
    expect(
      (await decide(after, login("frank"))).hits.map((hit) => hit.rule),
    ).not.toContain("login:lock");
  });

  it("counters start again under the current secret (a limit by user)", async () => {
    const driver = memoryDriver();
    const clock = fakeClock();
    const policy: SecurityPolicy = {
      limits: [
        {
          id: "per-user",
          limit: 1,
          window: "1m",
          key: "user",
          state: "shared",
        },
      ],
    };
    const before = engine(OLD, policy, clock, { store: shared(driver) });
    await decide(before, as(USER));
    expect((await decide(before, as(USER))).action).toBe("block");
    const after = engine([NEW, OLD], policy, clock, {
      store: shared(driver),
    });
    expect((await decide(after, as(USER))).action).toBe("allow");
    expect((await decide(after, as(USER))).action).toBe("block");
  });
});

describe("the previous keys are worked out only when a lookup misses", () => {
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

  it("nothing keyed to look up: the current key alone", async () => {
    const security = engine([NEW, OLD]);
    expect(await userKeyings(() => security.evaluate(as(USER)))).toBe(1);
  });

  it("a hit under the current key: the current key alone", async () => {
    const security = engine([NEW, OLD]);
    security.ban({ user: USER });
    expect(await userKeyings(() => security.evaluate(as(USER)))).toBe(1);
  });

  it("a miss with user bans held: the previous key too, once for the request", async () => {
    const security = engine([NEW, OLD], {
      lists: [{ userHash: oldKeys.user("someone"), action: "block" }],
    });
    security.ban({ user: "someone-else" });
    expect(await userKeyings(() => security.evaluate(as(USER)))).toBe(2);
  });

  it("one secret: never more than the current key", async () => {
    const security = engine(NEW, {
      lists: [{ userHash: oldKeys.user("someone"), action: "block" }],
    });
    security.ban({ user: "someone-else" });
    expect(await userKeyings(() => security.evaluate(as(USER)))).toBe(1);
  });
});

describe("the list is checked", () => {
  const cases: [string, CreateSecurityOptions["secret"], string][] = [
    [
      "an empty list",
      [],
      "@bunnery/security: secret is an empty list; give the current secret first, then the previous ones still in use",
    ],
    [
      "an entry too short",
      [NEW, "short"],
      "@bunnery/security: secret[1] must be at least 32 bytes (a string or a Uint8Array)",
    ],
    [
      "an entry that is not a string or bytes",
      [NEW, 42] as unknown as string[],
      "@bunnery/security: secret[1] must be at least 32 bytes (a string or a Uint8Array)",
    ],
    [
      "a repeated entry",
      [NEW, OLD, NEW],
      "@bunnery/security: secret[2] repeats secret[0]; list each secret once, the current one first",
    ],
    [
      "the same bytes given as a string and as a Uint8Array",
      [OLD, new TextEncoder().encode(OLD)],
      "@bunnery/security: secret[1] repeats secret[0]; list each secret once, the current one first",
    ],
    [
      "a single value too short (as before)",
      "short",
      "@bunnery/security: secret must be at least 32 bytes (a string or a Uint8Array)",
    ],
  ];
  for (const [name, secret, message] of cases) {
    it(`refuses ${name}`, () => {
      expect(() =>
        createSecurity({ policy: {}, secret, logger: () => {} }),
      ).toThrow(message);
    });
  }

  it("takes Uint8Array entries beside strings", async () => {
    const security = engine([new TextEncoder().encode(NEW), OLD]);
    expect((await decide(security, as(USER))).subject.user).toBe(
      newKeys.user(USER),
    );
  });
});
