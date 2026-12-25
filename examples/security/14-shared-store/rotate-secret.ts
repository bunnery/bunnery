/**
 * Rotating the keying secret: the secret that keys user ids, API key ids
 * and attempted usernames by their HMAC. A list, the new secret first,
 * keeps what the old one keyed matching while it is moved.
 *
 * ```bash
 * bun 14-shared-store/rotate-secret.ts
 * ```
 *
 * - `secret: [current, previous]` keys everything new under the first, and
 *   still matches a ban, a list entry or a lock the previous one keyed.
 * - `status().keying` counts the lookups that matched only under a
 *   previous secret, by kind, and the `keying.previous-secret` warning says
 *   so (never the id or the key), at most once a minute.
 * - `rekeyOnMatch: true` writes a ban the engine wrote itself (a counted
 *   rule's) again under the current key when a request matches it, through
 *   the shared store's ban log, so an engine under the new secret alone
 *   enforces it. A manual ban is left as it was written.
 * - `rekeyStore(store, { secret, users, apiKeys, dryRun })` moves the
 *   control plane's bans and drafts, from the ids the app gives:
 *   `dryRun` first, to see what would move, then the run.
 * - The list is checked at start: each secret at least 32 bytes, none
 *   repeated, or a `TypeError` that names the entry.
 * - The old secret can go once a dry run reports nothing left under it, and
 *   `previousMatches` has stopped growing for longer than the longest ban.
 */
import { generateKeyPairSync } from "node:crypto";
import { createCache, memoryDriver } from "@bunnery/cache";
import type { CacheDriver } from "@bunnery/cache";
import { BunHttpAdapter, ConfigError } from "@bunnery/common";
import { createSecurity, requestFacts } from "@bunnery/security";
import type {
  CreateSecurityOptions,
  SecurityPolicy,
  SecurityWarning,
} from "@bunnery/security";
import { createSecurityApi } from "@bunnery/security/control";
import { memoryStore, rekeyStore } from "@bunnery/security/store";
import type { SecurityStoreDriver } from "@bunnery/security/store";
import { cacheStore } from "@bunnery/security/stores";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("Rotating the keying secret");

const OLD = "the-previous-keying-secret-of-32-bytes!!";
const NEW = "the-current-keying-secret-of-32-bytes!!!";

/** Everything opened, closed at the end. */
const open: { close: () => unknown }[] = [];

/** One fleet's shared state: every engine given the same driver shares it. */
function shared(driver: CacheDriver) {
  const cache = createCache({ driver, logger: () => {} });
  const store = cacheStore(cache, { logger: () => {} });
  open.push(store, { close: () => cache.close() });
  return store;
}

/** A counted rule: two failed sign-ins for one username ban it for an hour. */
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

/** An engine keyed with `secret` over the fleet's `driver`. */
async function engine(
  secret: CreateSecurityOptions["secret"],
  driver: CacheDriver,
  options: Partial<CreateSecurityOptions> = {},
) {
  const security = createSecurity({
    policy,
    secret,
    store: shared(driver),
    logger: () => {},
    ...options,
  });
  open.push(security);
  await security.ready();
  return security;
}

/** `POST /login` attempting `username`. */
const login = (username: string) =>
  requestFacts(new Request("http://app.test/login", { method: "POST" }), {
    peer: "203.0.113.10",
    profile: "login",
    identity: { username },
  });

/** A request from the signed-in `user`. */
const as = (user: string) =>
  requestFacts(new Request("http://app.test/orders"), {
    peer: "203.0.113.20",
    identity: { user },
  });

step(
  "Before: the old secret alone — a counted rule bans erin, an app bans mallory",
);
const driver = memoryDriver();
const before = await engine(OLD, driver);
before.ban({ user: "mallory", duration: "1h" });
for (let i = 0; i < 2; i++) await before.signal(login("erin"), "auth.failure");
await before.flush();
checkEqual(
  "erin's username is banned",
  (await before.evaluate(login("erin"))).action,
  "ban",
);

step("The new secret alone would forget them — the reason for a list");
const forgetful = await engine(NEW, driver);
checkEqual(
  "erin is let through",
  (await forgetful.evaluate(login("erin"))).action,
  "allow",
);
checkEqual(
  "so is mallory",
  (await forgetful.evaluate(as("mallory"))).action,
  "allow",
);

step("[current, previous] with rekeyOnMatch — still enforced, and counted");
const warnings: SecurityWarning[] = [];
const rotating = await engine([NEW, OLD], driver, {
  rekeyOnMatch: true,
  onWarning: (warning) => warnings.push(warning),
});
checkEqual(
  "erin is still banned",
  (await rotating.evaluate(login("erin"))).action,
  "ban",
);
checkEqual(
  "mallory too",
  (await rotating.evaluate(as("mallory"))).action,
  "ban",
);
const { keying } = rotating.status();
show("status().keying", keying);
checkEqual(
  "two secrets, two ban lookups matched only under the old one",
  [keying.secrets, keying.previousMatches.bans],
  [2, 2],
);
check("with when it last happened", keying.lastPreviousMatchAt !== undefined);
checkEqual(
  "one warning, by kind",
  warnings.map((w) => w.kind),
  ["keying.previous-secret"],
);
check(
  "naming no id",
  !warnings[0]?.message.includes("erin") &&
    !warnings[0]?.message.includes("mallory"),
);
await rotating.evaluate(login("erin"));
checkEqual(
  "erin's ban was written again under the new key: the next match counts nothing",
  rotating.status().keying.previousMatches.bans,
  2,
);
await rotating.flush();

step(
  "Through the ban log, an engine on the new secret alone enforces erin's ban",
);
const after = await engine(NEW, driver);
checkEqual(
  "erin (the counted rule's ban): banned",
  (await after.evaluate(login("erin"))).action,
  "ban",
);
checkEqual(
  "mallory (a manual ban, left as written): not, until it is moved or lifted",
  (await after.evaluate(as("mallory"))).action,
  "allow",
);

step("The control plane's store — rekeyStore(), a dry run first");
const store: SecurityStoreDriver = memoryStore();
const app = new BunHttpAdapter(0, { logger: () => {} });
/** A control plane over the store, keyed with `secret`. */
function plane(secret: string | string[]) {
  const api = createSecurityApi({
    store,
    authenticate: (req) => {
      const id = req.request.headers.get("x-op");
      return id === null ? null : { id, name: id };
    },
    owners: ["alice"],
    allowWithoutStepUp: true,
    signing: {
      keyId: "bundle-key",
      privateKey: generateKeyPairSync("ed25519").privateKey,
    },
    audit: {
      signing: {
        keyId: "audit-key",
        privateKey: generateKeyPairSync("ed25519").privateKey,
      },
      allowNoExternalCheckpoints: true,
    },
    bans: { secret },
    logger: () => {},
  });
  return api;
}
const oldPlane = plane(OLD);
app.use(oldPlane.basePath, oldPlane.router);
for (const ban of [
  { user: "mallory" },
  { apiKey: "key_stolen" },
  { user: "forgotten" },
]) {
  const response = await app.fetch(`${oldPlane.basePath}/bans`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-bun-security-csrf": "1",
      "x-op": "alice",
    },
    body: JSON.stringify({ scope: "global", reason: "seeded", ...ban }),
  });
  await response.body?.cancel();
  checkEqual(`banned ${JSON.stringify(ban)}`, response.status, 201);
}

/** What the app knows: its users' and API keys' ids ("forgotten" is not among them). */
const ids = { users: ["mallory", "olivia"], apiKeys: new Set(["key_stolen"]) };
const plan = await rekeyStore(store, {
  secret: [NEW, OLD],
  ...ids,
  dryRun: true,
});
show("the dry run", plan);
checkEqual(
  "it would move two bans, and one key matches none of the ids",
  [plan.previous.bans, plan.rekeyed.bans, plan.unmatched],
  [2, 0, 1],
);

const moved = await rekeyStore(store, { secret: [NEW, OLD], ...ids });
show("the run", moved);
checkEqual(
  "two bans written again under the new key, none left under the old",
  [moved.rekeyed.bans, moved.previous.bans, moved.conflicts],
  [2, 0, 0],
);
const again = await rekeyStore(store, {
  secret: [NEW, OLD],
  ...ids,
  dryRun: true,
});
checkEqual(
  "a second dry run finds nothing to move: the old secret can go once the engines agree",
  again.previous,
  { bans: 0, entries: 0 },
);

step("The list is checked at start");
for (const [secret, message] of [
  [
    [NEW, "too-short"],
    "@bunnery/security: secret[1] must be at least 32 bytes (a string or a Uint8Array)",
  ],
  [
    [NEW, OLD, NEW],
    "@bunnery/security: secret[2] repeats secret[0]; list each secret once, the current one first",
  ],
] as const) {
  let thrown: unknown;
  try {
    createSecurity({ policy: {}, secret: [...secret], logger: () => {} });
  } catch (error) {
    thrown = error;
  }
  check(
    `${message}`,
    thrown instanceof TypeError && thrown.message === message,
  );
}
let badOption: unknown;
try {
  await rekeyStore(store, { secret: [NEW, OLD], pageSize: 5000 });
} catch (error) {
  badOption = error;
}
check(
  "rekeyStore's pageSize outside 1 to 1000 is a ConfigError before anything is read",
  badOption instanceof ConfigError,
);

for (const each of open.reverse()) await each.close();
summary();
