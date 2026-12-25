/**
 * The control plane recovering on its own: a bundle renewed before it
 * expires, and an agent whose sealed secret no longer opens.
 *
 * ```bash
 * bun 20-control/recovery.ts
 * ```
 *
 * - **Bundle renewal.** The repair pass re-signs a bundle whose policy has
 *   not changed once less than half of `bundleTtl` is left before its
 *   expiry: the same effective policy, a new version and a new expiry,
 *   audited as `bundle.repair` by `system` with the old `expiresAt` in
 *   `before`. It runs at start and every `bundleRepair.interval`; with
 *   `bundleRepair: false`, as here, the host calls `api.repairBundles()`
 *   itself, more often than half of `bundleTtl`. A fake clock (`now`)
 *   stands in for the days.
 * - **An unreadable agent.** When the store's sealing key changed or was
 *   lost, an agent's sealed secret never opens again: `GET /agents` lists it
 *   as `unreadable` beside the others, and its requests are refused.
 *   Rotating it at its revision replaces the secret (shown once; the audit
 *   entry says `replacedUnreadable: true`), and it is `never-seen` until it
 *   uses the new one.
 * - Socket-free: every call is the API router's `fetch()`. The store is a
 *   temporary SQLite file, deleted at the end; the sealing keys are fixed
 *   bytes, for the example only.
 */
import { generateKeyPairSync } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BunHttpAdapter } from "@bunnery/common";
import { createSecurity } from "@bunnery/security";
import { connectAgent } from "@bunnery/security/agent";
import { createSecurityApi } from "@bunnery/security/control";
import { sealedFields } from "@bunnery/security/sealing";
import { sqliteStore } from "@bunnery/security/store";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("the control plane recovering: bundle renewal, an unreadable agent");

const DAY = 86_400_000;
/** The sealing key the store was set up with, and the one after it was lost. */
const FIRST_KEY = { id: "2026-11", key: new Uint8Array(32).fill(3) };
const NEW_KEY = { id: "2026-12", key: new Uint8Array(32).fill(5) };
/** The control plane's clock, moved by hand. */
let clock = Date.parse("2026-12-01T09:00:00Z");

const work = mkdtempSync(join(tmpdir(), "bun-security-example-recovery-"));
const path = join(work, "security.sqlite");
const bundleKeys = generateKeyPairSync("ed25519");
const auditKeys = generateKeyPairSync("ed25519");

/** A control plane over the store file, sealing with `keys`. */
async function controlPlane(keys: readonly (typeof FIRST_KEY)[]) {
  const store = sqliteStore({ path, codec: sealedFields({ keys: [...keys] }) });
  await store.connect();
  const api = createSecurityApi({
    store,
    authenticate: (req) => {
      const id = req.request.headers.get("x-op");
      return id === null ? null : { id };
    },
    owners: ["alice"],
    allowWithoutStepUp: true,
    signing: { keyId: "sk_example", privateKey: bundleKeys.privateKey },
    audit: {
      signing: { keyId: "ak_example", privateKey: auditKeys.privateKey },
      allowNoExternalCheckpoints: true,
    },
    bans: { apiKeys: false, users: false },
    agents: {},
    bundleTtl: "7d",
    // No timer: the host runs the pass itself.
    bundleRepair: false,
    now: () => clock,
    logger: () => {},
  });
  const app = new BunHttpAdapter(0, { logger: () => {} });
  app.use(api.basePath, api.router);
  /** An operator's call: the status and the parsed body. */
  const call = async <T = Record<string, unknown>>(
    method: string,
    route: string,
    body?: unknown,
  ): Promise<{ status: number; body: T }> => {
    const response = await app.fetch(`${api.basePath}${route}`, {
      method,
      headers: {
        "content-type": "application/json",
        "x-bun-security-csrf": "1",
        "x-op": "alice",
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    return {
      status: response.status,
      body: (text === "" ? undefined : JSON.parse(text)) as T,
    };
  };
  const close = async () => {
    api.close();
    await store.close();
  };
  /** An agent for checkout with `secret`, over the router's `fetch()`. */
  const agentWith = (name: string, secret: string) =>
    connectAgent({
      url: `http://localhost${api.basePath}`,
      agent: "checkout-1",
      secret,
      service: "checkout",
      publicKeys: {
        sk_example: bundleKeys.publicKey
          .export({ format: "pem", type: "spki" })
          .toString(),
      },
      security: createSecurity({
        secret: "an-example-fleet-secret-of-32-bytes!!",
        policy: { service: "checkout" },
        logger: () => {},
      }),
      stateFile: join(work, `${name}.json`),
      pollInterval: "1h",
      banPollInterval: "1h",
      reconcileInterval: "1h",
      heartbeatInterval: "1h",
      nudge: false,
      fetch: (url, init) => app.fetch(new Request(url, init)),
      // The control plane's clock: their signatures carry timestamps.
      now: () => clock,
      logger: () => {},
    });
  return { api, call, close, agentWith };
}

/** What the bundle route answers: its version and expiry. */
interface BundleSeen {
  /** Its version. */
  version: number;
  /** When it expires, ISO 8601. */
  expiresAt: string;
}

/**
 * An audit entry, as far as this example reads one. Each change is two:
 * its `intent` (with `before` and `after`), then its outcome (`done`).
 */
interface AuditEntry {
  /** What was done. */
  action: string;
  /** Who did it: an operator's id, or `system`. */
  actor: string;
  /** The recorded entry. */
  entry: {
    /** `intent`, then `done` (or `failed`). */
    phase: string;
    /** The state before. */
    before?: Record<string, unknown>;
    /** The state after. */
    after?: Record<string, unknown>;
  };
}

/** The intent entry of the latest `action` on the page. */
const intentOf = (entries: readonly AuditEntry[], action: string) =>
  entries.find(
    (entry) => entry.action === action && entry.entry.phase === "intent",
  );

try {
  let plane = await controlPlane([FIRST_KEY]);

  /* ---------------------------------------------------------------- */
  step("a published policy, its bundle valid for 7 days");
  await plane.call("POST", "/services", { id: "checkout", name: "Checkout" });
  await plane.call("PUT", "/policies/global/draft", {
    policy: { lists: [{ ip: "203.0.113.200", action: "block" }] },
    revision: null,
  });
  checkEqual(
    "published",
    (
      await plane.call("POST", "/policies/global/publish", {
        expectedHead: null,
        confirm: "global",
      })
    ).status,
    200,
  );
  const first = (
    await plane.call<BundleSeen>("GET", "/services/checkout/bundle")
  ).body;
  show("the bundle", first);
  checkEqual(
    "it expires 7 days after it was signed",
    Date.parse(first.expiresAt) - clock,
    7 * DAY,
  );

  /* ---------------------------------------------------------------- */
  step("the repair pass, by hand: nothing to renew while over half is left");
  clock += 3 * DAY;
  checkEqual(
    "3 days in (4 left): repairBundles() does nothing",
    await plane.api.repairBundles(),
    [],
  );
  clock += 1 * DAY;
  const renewed = await plane.api.repairBundles();
  show("4 days in (3 left)", renewed);
  checkEqual("renewed: checkout, a new version", renewed, [
    { service: "checkout", version: first.version + 1 },
  ]);
  const second = (
    await plane.call<BundleSeen>("GET", "/services/checkout/bundle")
  ).body;
  checkEqual(
    "a new expiry, 7 days from now",
    Date.parse(second.expiresAt) - clock,
    7 * DAY,
  );
  const audit = (
    await plane.call<{ items: AuditEntry[] }>("GET", "/audit?limit=20")
  ).body.items;
  const repair = intentOf(audit, "bundle.repair");
  show("its audit intent", repair?.entry);
  checkEqual(
    "audited as bundle.repair by system, the old expiry in before",
    [repair?.actor, repair?.entry.before?.expiresAt],
    ["system", first.expiresAt],
  );

  /* ---------------------------------------------------------------- */
  step("an agent, then the sealing key is lost");
  const made = await plane.call<{ secret: string }>("POST", "/agents", {
    id: "checkout-1",
    service: "checkout",
  });
  checkEqual("agent made, its secret shown once", made.status, 201);
  await plane.close();
  // The store reopened with a ring that no longer has the first key.
  plane = await controlPlane([NEW_KEY]);
  const agents = (
    await plane.call<{
      items: { id: string; status: string; revision: number }[];
    }>("GET", "/agents")
  ).body.items;
  show("GET /agents", agents);
  const lost = agents.find((agent) => agent.id === "checkout-1");
  checkEqual("listed as unreadable, not dropped", lost?.status, "unreadable");
  const stale = plane.agentWith("stale", made.body.secret);
  await stale.ready;
  await stale.sync().catch(() => {});
  const staleStatus = stale.status();
  show("the agent with the secret it had", {
    bundle: staleStatus.bundle,
    lastError: staleStatus.lastError,
  });
  check(
    "its requests are refused: no bundle, a 401",
    staleStatus.bundle === null &&
      (staleStatus.lastError ?? "").includes("(401)"),
    staleStatus,
  );
  await stale.close();

  /* ---------------------------------------------------------------- */
  step("rotating it at its revision replaces the secret");
  const rotated = await plane.call<{ secret: string }>(
    "POST",
    "/agents/checkout-1/rotate",
    { revision: lost?.revision },
  );
  checkEqual(
    "a new secret, shown once",
    [
      rotated.status,
      typeof rotated.body.secret,
      rotated.body.secret === made.body.secret,
    ],
    [200, "string", false],
  );
  const after = (
    await plane.call<{ status: string }>("GET", "/agents/checkout-1")
  ).body;
  checkEqual(
    "readable again: never-seen until it uses the new one",
    after.status,
    "never-seen",
  );
  const renewedAgent = plane.agentWith("renewed", rotated.body.secret);
  await renewedAgent.ready;
  await renewedAgent.sync();
  const fresh = renewedAgent.status();
  checkEqual(
    "with the new secret it syncs: the renewed bundle arrives",
    [fresh.bundle?.version, fresh.lastError],
    [second.version, null],
  );
  await renewedAgent.close();
  const rotation = intentOf(
    (await plane.call<{ items: AuditEntry[] }>("GET", "/audit?limit=20")).body
      .items,
    "agent.rotate",
  );
  checkEqual(
    "the audit entry says replacedUnreadable",
    rotation?.entry.after?.replacedUnreadable,
    true,
  );
  await plane.close();
} finally {
  rmSync(work, { recursive: true, force: true });
}

summary();
