/**
 * Rotating the fleet's keying secret on the control plane (#1190):
 * `bans.secret` takes a list, the current secret first. A ban and an
 * account list entry are keyed under the first; a test of a request
 * (`POST /rules/test`) matches a ban and a list entry keyed under any of
 * them, as the services' engines do. Every store and plane reads the same
 * fake clock (each `fakeClock()` starts at the same instant). The list is checked at start, also
 * with both account kinds off. Run on the memory and SQLite stores, and on
 * Postgres when its URL is set. Each case has its control: the new secret
 * alone does not match what the previous one keyed.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "bun:test";
import { ConfigError } from "@bunnery/common";
import type { SecurityApiOptions } from "../../lib/control/index";
import { Keyring } from "../../lib/sensitive/keys";
import { memoryStore, postgresStore, sqliteStore } from "../../lib/store/index";
import type { SecurityStoreDriver } from "../../lib/store/index";
import { fakeClock } from "../helpers";
import {
  dropStore,
  freshPrefix,
  POSTGRES_URL,
  postgresAvailable,
} from "../store/pgBackend";
import { testApi } from "./helpers";

const OLD = "the-previous-fleet-secret-of-32-bytes!!";
const NEW = "the-current-fleet-secret-of-32-bytes!!!";
const oldKeys = new Keyring(OLD);
const newKeys = new Keyring(NEW);

const dirs: string[] = [];
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

/** A control plane over `store` keyed with `secret`, with groups and services set up once. */
async function plane(
  store: SecurityStoreDriver,
  secret: NonNullable<SecurityApiOptions["bans"]>["secret"],
) {
  const t = testApi({ store, bans: { secret } });
  if ((await t.store.get("service", "pay")) === undefined) {
    await t.call("POST", "/services", { id: "pay", name: "Pay" });
  }
  return t;
}

/** Saves and publishes `policy` at `scope`. */
async function publish(
  t: Awaited<ReturnType<typeof plane>>,
  scope: string,
  policy: unknown,
) {
  const head = await t.call("GET", `/policies/${scope}`);
  const saved = await t.call("PUT", `/policies/${scope}/draft`, {
    policy,
    revision: head.body?.draft?.revision ?? null,
  });
  expect(saved.status).toBeLessThan(300);
  const published = await t.call("POST", `/policies/${scope}/publish`, {
    expectedHead: head.body?.head?.id ?? null,
    confirm: scope,
  });
  expect(published.status).toBeLessThan(300);
  return saved.body;
}

/** A test of `GET /orders` on service pay from `identity`. */
const test = (
  t: Awaited<ReturnType<typeof plane>>,
  identity: Record<string, string>,
) =>
  t.call("POST", "/rules/test", {
    service: "pay",
    method: "GET",
    path: "/orders",
    peer: "192.0.2.1",
    identity,
  });

/** The cases, on one store. */
function rotationCases(make: () => Promise<SecurityStoreDriver>) {
  it("a ban and a list entry keyed before the rotation still match in a test; new ones are keyed under the first", async () => {
    const store = await make();
    try {
      const before = await plane(store, OLD);
      const banned = await before.call("POST", "/bans", {
        scope: "global",
        user: "mallory",
        reason: "x",
      });
      expect(banned.status).toBe(201);
      expect(banned.body.subject).toEqual({
        type: "user",
        value: oldKeys.user("mallory"),
      });
      expect(
        (
          await before.call("POST", "/bans", {
            scope: "global",
            apiKey: "key_stolen",
            reason: "x",
          })
        ).status,
      ).toBe(201);
      const saved = await publish(before, "global", {
        lists: [{ user: "olivia", action: "block" }],
      });
      expect(saved.policy.lists[0].userHash).toBe(oldKeys.user("olivia"));

      const after = await plane(store, [NEW, OLD]);
      expect(
        (await test(after, { user: "mallory" })).body.decision.action,
      ).toBe("ban");
      expect(
        (await test(after, { apiKey: "key_stolen" })).body.decision.action,
      ).toBe("ban");
      expect((await test(after, { user: "olivia" })).body.decision.action).toBe(
        "block",
      );
      expect((await test(after, { user: "alice" })).body.decision.action).toBe(
        "allow",
      );
      // The tested subject is keyed under the current secret.
      expect(
        (await test(after, { user: "alice" })).body.decision.subject.user,
      ).toBe(newKeys.user("alice"));
      // New writes: under the first secret.
      const fresh = await after.call("POST", "/bans", {
        scope: "global",
        user: "trent",
        reason: "x",
      });
      expect(fresh.body.subject.value).toBe(newKeys.user("trent"));
      const resaved = await publish(after, "global", {
        lists: [
          { userHash: oldKeys.user("olivia"), action: "block" },
          { user: "peggy", action: "block" },
        ],
      });
      expect(resaved.policy.lists[1].userHash).toBe(newKeys.user("peggy"));
      expect((await test(after, { user: "peggy" })).body.decision.action).toBe(
        "block",
      );
      expect((await test(after, { user: "trent" })).body.decision.action).toBe(
        "ban",
      );

      // The control: the new secret alone matches nothing keyed before.
      const alone = await plane(store, NEW);
      expect(
        (await test(alone, { user: "mallory" })).body.decision.action,
      ).toBe("allow");
      expect(
        (await test(alone, { apiKey: "key_stolen" })).body.decision.action,
      ).toBe("allow");
      expect((await test(alone, { user: "olivia" })).body.decision.action).toBe(
        "allow",
      );
      expect((await test(alone, { user: "trent" })).body.decision.action).toBe(
        "ban",
      );
    } finally {
      await store.close();
    }
    // About thirty requests through three control planes, each a few
    // queries on Postgres: seconds on a loaded machine.
  }, 30_000);
}

describe("rotating bans.secret: memoryStore", () => {
  rotationCases(async () => memoryStore({ now: fakeClock().now }));
});

describe("rotating bans.secret: sqliteStore", () => {
  rotationCases(async () => {
    const dir = mkdtempSync(join(tmpdir(), "bun-security-rotation-"));
    dirs.push(dir);
    return sqliteStore({
      path: join(dir, "store.sqlite"),
      now: fakeClock().now,
    });
  });
});

if (await postgresAvailable()) {
  describe("rotating bans.secret: postgresStore", () => {
    const prefixes: string[] = [];
    afterAll(async () => {
      for (const prefix of prefixes) await dropStore(prefix);
    });
    rotationCases(async () => {
      const prefix = freshPrefix();
      prefixes.push(prefix);
      return postgresStore({
        url: POSTGRES_URL!,
        prefix,
        now: fakeClock().now,
      });
    });
  });
}

describe("bans.secret is checked at start", () => {
  const cases: [string, NonNullable<SecurityApiOptions["bans"]>, string][] = [
    [
      "an empty list",
      { secret: [] },
      "createSecurityApi(): bans.secret: @bunnery/security: secret is an empty list; give the current secret first, then the previous ones still in use",
    ],
    [
      "an entry too short",
      { secret: [NEW, "short"] },
      "createSecurityApi(): bans.secret: @bunnery/security: secret[1] must be at least 32 bytes (a string or a Uint8Array)",
    ],
    [
      "a repeated entry",
      { secret: [NEW, NEW] },
      "createSecurityApi(): bans.secret: @bunnery/security: secret[1] repeats secret[0]; list each secret once, the current one first",
    ],
    [
      "a secret too short with both account kinds off (the tests and estimates key with it)",
      { secret: "short", apiKeys: false, users: false },
      "createSecurityApi(): bans.secret: @bunnery/security: secret must be at least 32 bytes (a string or a Uint8Array)",
    ],
  ];
  for (const [name, bans, message] of cases) {
    it(`refuses ${name}`, () => {
      let thrown: unknown;
      try {
        testApi({ bans });
      } catch (error) {
        thrown = error;
      }
      expect(thrown).toBeInstanceOf(ConfigError);
      expect((thrown as Error).message).toBe(message);
    });
  }

  it("takes a list, and both kinds off with no secret, as before", () => {
    expect(() => testApi({ bans: { secret: [NEW, OLD] } })).not.toThrow();
    expect(() =>
      testApi({ bans: { apiKeys: false, users: false } }),
    ).not.toThrow();
  });
});
