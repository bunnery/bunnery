/**
 * `rekeyStore()` (#1190): moves what a security store keeps keyed under a
 * previous keying secret to the current one, from the ids the app gives.
 * A control plane under the old secret writes the bans, a published policy
 * and a draft; `dryRun` reports and writes nothing; a run writes each ban
 * again under the current key and lifts the old (both audited, and the
 * chain still verifies), rewrites the draft and counts the published
 * policy's entries without touching it; after it, a control plane under the
 * new secret alone matches what was moved. Bans and drafts changed in
 * between are conflicts. Run on the memory and SQLite stores, and on
 * Postgres when its URL is set. Each case has its control: without the
 * run, the new secret alone matches nothing the old one keyed.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it, setDefaultTimeout } from "bun:test";
import { ConfigError } from "@bunnery/common";
import type { SecurityApiOptions } from "../../lib/control/index";
import { Keyring } from "../../lib/sensitive/keys";
import {
  memoryStore,
  postgresStore,
  rekeyStore,
  sqliteStore,
} from "../../lib/store/index";
import type {
  AuditRecord,
  RekeyStoreOptions,
  SecurityStoreDriver,
} from "../../lib/store/index";
import { testApi } from "../control/helpers";
import { fakeClock } from "../helpers";
import {
  dropStore,
  freshPrefix,
  POSTGRES_URL,
  postgresAvailable,
} from "./pgBackend";

// Cases on Postgres create tables and indexes (`CREATE INDEX CONCURRENTLY`
// waits for every older transaction in the database): milliseconds alone,
// seconds when every worker of a parallel run shares a loaded machine. A
// case's limit sized for that, not bun's 5 s.
setDefaultTimeout(30_000);

const OLD = "the-previous-fleet-secret-of-32-bytes!!";
const NEW = "the-current-fleet-secret-of-32-bytes!!!";
const oldKeys = new Keyring(OLD);
const newKeys = new Keyring(NEW);

const dirs: string[] = [];
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

/** A control plane over `store` keyed with `secret`. */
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

type Plane = Awaited<ReturnType<typeof plane>>;

/** Saves `policy` as the global draft. */
async function saveDraft(t: Plane, policy: unknown) {
  const head = await t.call("GET", "/policies/global");
  const saved = await t.call("PUT", "/policies/global/draft", {
    policy,
    revision: head.body?.draft?.revision ?? null,
  });
  expect(saved.status).toBeLessThan(300);
  return saved.body;
}

/** Publishes the global draft. */
async function publishDraft(t: Plane) {
  const head = await t.call("GET", "/policies/global");
  const published = await t.call("POST", "/policies/global/publish", {
    expectedHead: head.body?.head?.id ?? null,
    confirm: "global",
  });
  expect(published.status).toBeLessThan(300);
}

/** A test of `GET /orders` on service pay from `identity`. */
async function action(t: Plane, identity: Record<string, string>) {
  const tested = await t.call("POST", "/rules/test", {
    service: "pay",
    method: "GET",
    path: "/orders",
    peer: "192.0.2.1",
    identity,
  });
  return tested.body.decision.action as string;
}

/** The policy the old control plane publishes: an entry, a canary and a rule per account kind. */
const POLICY = {
  lists: [{ user: "olivia", action: "block" }],
  deception: { canaries: [{ id: "c1", user: "carol" }] },
  requestRules: {
    managed: false,
    rules: [
      { id: "r1", when: { apiKey: { in: ["key_rule"] } }, action: "block" },
    ],
  },
};

/** The draft saved after it: the same, and one more entry. */
const DRAFT = {
  ...POLICY,
  lists: [...POLICY.lists, { user: "victor", action: "block" }],
};

/** What the app knows. */
const IDS: Pick<RekeyStoreOptions, "users" | "apiKeys"> = {
  users: ["mallory", "olivia", "carol", "victor", "nobody-banned"],
  apiKeys: new Set(["key_stolen", "key_rule"]),
};

/** The store as the old secret left it. */
async function seed(store: SecurityStoreDriver): Promise<Plane> {
  const before = await plane(store, OLD);
  for (const ban of [
    { user: "mallory" },
    { apiKey: "key_stolen" },
    // An id the app does not list: unmatched.
    { user: "forgotten" },
    { ip: "203.0.113.7" },
  ]) {
    const banned = await before.call("POST", "/bans", {
      scope: "global",
      reason: "seeded",
      ...ban,
    });
    expect(banned.status).toBe(201);
  }
  await saveDraft(before, POLICY);
  await publishDraft(before);
  const draft = await saveDraft(before, DRAFT);
  expect(draft.policy.lists[1].userHash).toBe(oldKeys.user("victor"));
  return before;
}

/** The store's audit entries, oldest first. */
async function auditOf(store: SecurityStoreDriver): Promise<AuditRecord[]> {
  const out: AuditRecord[] = [];
  let cursor: string | undefined;
  do {
    const page = await store.listAudit({
      limit: 1000,
      ...(cursor === undefined ? {} : { cursor }),
    });
    out.push(...page.items);
    cursor = page.next;
  } while (cursor !== undefined);
  return out;
}

/**
 * The cases, on one store.
 *
 * @param timeout Each case's time limit, ms: a server-backed store makes
 *   many round trips per case, which a busy machine stretches past
 *   bun:test's default of 5 s.
 */
function rekeyCases(make: () => Promise<SecurityStoreDriver>, timeout = 5_000) {
  it(
    "dryRun reports what is keyed under the previous secret, and writes nothing",
    async () => {
      const store = await make();
      try {
        await seed(store);
        const head = await store.getAuditHead();
        const bans = await store.listBans({ limit: 100 });
        const draft = await store.get("policyDraft", "global");
        const result = await rekeyStore(store, {
          secret: [NEW, OLD],
          ...IDS,
          dryRun: true,
          pageSize: 1,
        });
        expect(result).toEqual({
          // 3 account bans, 1 draft, 1 published policy.
          scanned: 5,
          rekeyed: { bans: 0, drafts: 0 },
          // mallory's and key_stolen's bans; the draft's 4 keys and the
          // published policy's 3.
          previous: { bans: 2, entries: 7 },
          unmatched: 1,
          conflicts: 0,
        });
        expect(await store.getAuditHead()).toEqual(head);
        expect(await store.listBans({ limit: 100 })).toEqual(bans);
        expect(await store.get("policyDraft", "global")).toEqual(draft);
      } finally {
        await store.close();
      }
    },
    timeout,
  );

  it(
    "a run moves the bans and the draft, audited; the new secret alone then matches them",
    async () => {
      const store = await make();
      try {
        await seed(store);
        // The control: before the run, the new secret alone matches nothing
        // the old one keyed.
        const unmoved = await plane(store, NEW);
        expect(await action(unmoved, { user: "mallory" })).toBe("allow");
        expect(await action(unmoved, { apiKey: "key_stolen" })).toBe("allow");

        const audited = (await auditOf(store)).length;
        const result = await rekeyStore(store, {
          secret: [NEW, OLD],
          ...IDS,
          pageSize: 1,
        });
        expect(result).toEqual({
          scanned: 5,
          rekeyed: { bans: 2, drafts: 1 },
          // The published policy's: counted, never rewritten.
          previous: { bans: 0, entries: 3 },
          unmatched: 1,
          conflicts: 0,
        });

        // Bans: one in force per account, under the current key; the old lifted.
        const active = (
          await store.listBans({ limit: 100, active: true })
        ).items.map((ban) => ban.subject);
        expect(active).toEqual(
          expect.arrayContaining([
            { type: "user", value: newKeys.user("mallory") },
            { type: "apiKey", value: newKeys.apiKey("key_stolen") },
            { type: "user", value: oldKeys.user("forgotten") },
            { type: "ip", value: "203.0.113.7" },
          ]),
        );
        expect(active).toHaveLength(4);
        const moved = (await store.listBans({ limit: 100 })).items.find(
          (ban) => ban.subject.value === newKeys.user("mallory"),
        );
        expect(moved).toMatchObject({
          scope: "global",
          action: "ban",
          reason: "seeded",
          source: "manual",
          createdBy: "alice",
        });

        // The draft: every key moved, nothing else changed.
        const draft = (await store.get("policyDraft", "global"))?.doc as {
          policy: unknown;
          updatedBy: string;
        };
        expect(draft.updatedBy).toBe("alice");
        expect(draft.policy).toEqual({
          lists: [
            { userHash: newKeys.user("olivia"), action: "block" },
            { userHash: newKeys.user("victor"), action: "block" },
          ],
          deception: {
            canaries: [{ id: "c1", userHash: newKeys.user("carol") }],
          },
          requestRules: {
            managed: false,
            rules: [
              {
                id: "r1",
                when: { apiKeyHash: { in: [newKeys.apiKey("key_rule")] } },
                action: "block",
              },
            ],
          },
        });

        // Audited as the control plane audits a ban, a lift and a draft.
        const entries = (await auditOf(store)).slice(audited);
        expect(
          entries.map((entry) => [
            entry.action,
            (entry.entry as { phase: string }).phase,
            entry.actor,
          ]),
        ).toEqual([
          ["ban.create", "intent", "system"],
          ["ban.create", "done", "system"],
          ["ban.lift", "intent", "system"],
          ["ban.lift", "done", "system"],
          ["ban.create", "intent", "system"],
          ["ban.create", "done", "system"],
          ["ban.lift", "intent", "system"],
          ["ban.lift", "done", "system"],
          ["policy.draft", "intent", "system"],
          ["policy.draft", "done", "system"],
        ]);
        expect(
          entries.every(
            (entry) =>
              (entry.entry as { phase: string; outcome?: string }).phase ===
                "intent" ||
              (entry.entry as { outcome?: string }).outcome === "applied",
          ),
        ).toBe(true);
        // No id the app gave reaches the log.
        const text = JSON.stringify(entries);
        for (const id of ["mallory", "key_stolen", "olivia", "victor"])
          expect(text).not.toContain(`"${id}"`);

        const after = await plane(store, NEW);
        const verify = await after.call("GET", "/audit/verify");
        expect(verify.body).toMatchObject({ ok: true, problems: [] });
        expect(await action(after, { user: "mallory" })).toBe("ban");
        expect(await action(after, { apiKey: "key_stolen" })).toBe("ban");
        // The published policy is the old one until the draft is published.
        expect(await action(after, { user: "olivia" })).toBe("allow");
        await publishDraft(after);
        expect(await action(after, { user: "olivia" })).toBe("block");
        expect(await action(after, { user: "victor" })).toBe("block");
        expect(await action(after, { apiKey: "key_rule" })).toBe("block");

        // Nothing left under the old secret.
        expect(
          await rekeyStore(store, { secret: [NEW, OLD], ...IDS, dryRun: true }),
        ).toEqual({
          scanned: 4,
          rekeyed: { bans: 0, drafts: 0 },
          previous: { bans: 0, entries: 0 },
          unmatched: 1,
          conflicts: 0,
        });
      } finally {
        await store.close();
      }
    },
    timeout,
  );

  it(
    "an id not given is left as it is, and counted unmatched",
    async () => {
      const store = await make();
      try {
        await seed(store);
        const result = await rekeyStore(store, {
          secret: [NEW, OLD],
          users: ["mallory"],
        });
        // forgotten's ban, key_stolen's, and every policy key.
        expect(result.unmatched).toBe(2 + 4 + 3);
        expect(result.rekeyed).toEqual({ bans: 1, drafts: 0 });
        expect(result.previous).toEqual({ bans: 0, entries: 0 });
      } finally {
        await store.close();
      }
    },
    timeout,
  );
}

describe("rekeyStore: memoryStore", () => {
  rekeyCases(async () => memoryStore({ now: fakeClock().now }));
});

describe("rekeyStore: sqliteStore", () => {
  rekeyCases(async () => {
    const dir = mkdtempSync(join(tmpdir(), "bun-security-rekey-"));
    dirs.push(dir);
    return sqliteStore({
      path: join(dir, "store.sqlite"),
      now: fakeClock().now,
    });
  });
});

if (await postgresAvailable()) {
  describe("rekeyStore: postgresStore", () => {
    const prefixes: string[] = [];
    afterAll(async () => {
      for (const prefix of prefixes) await dropStore(prefix);
    });
    rekeyCases(async () => {
      const prefix = freshPrefix();
      prefixes.push(prefix);
      return postgresStore({
        url: POSTGRES_URL!,
        prefix,
        now: fakeClock().now,
      });
    }, 30_000);
  });
}

describe("rekeyStore: writes changed in between", () => {
  it("a draft saved between the read and the write is a conflict, left as its writer saved it", async () => {
    const store = memoryStore({ now: fakeClock().now });
    const before = await seed(store);
    const racing: SecurityStoreDriver = {
      ...store,
      list: async (kind, query, options) => {
        const page = await store.list(kind, query, options);
        if (kind === "policyDraft") await saveDraft(before, DRAFT);
        return page;
      },
    };
    const result = await rekeyStore(racing, { secret: [NEW, OLD], ...IDS });
    expect(result.conflicts).toBe(1);
    expect(result.rekeyed).toEqual({ bans: 2, drafts: 0 });
    expect(result.previous).toEqual({ bans: 0, entries: 4 + 3 });
    const draft = (await store.get("policyDraft", "global"))?.doc as {
      policy: { lists: { userHash: string }[] };
    };
    expect(draft.policy.lists[0]?.userHash).toBe(oldKeys.user("olivia"));
    const refused = (await auditOf(store)).filter(
      (entry) =>
        entry.action === "policy.draft" &&
        (entry.entry as { outcome?: string }).outcome === "refused",
    );
    expect(refused).toHaveLength(1);
    await store.close();
  });

  it("a ban lifted before the run reaches it is left alone", async () => {
    const store = memoryStore({ now: fakeClock().now });
    const before = await seed(store);
    const mallory = (await store.listBans({ limit: 100 })).items.find(
      (ban) => ban.subject.value === oldKeys.user("mallory"),
    )!;
    const racing: SecurityStoreDriver = {
      ...store,
      listBans: async (query) => {
        const page = await store.listBans(query);
        if (
          query.kind === "user" &&
          (await store.getBan(mallory.id))?.liftedAt === null
        )
          expect(
            (await before.call("POST", `/bans/${mallory.id}/lift`)).status,
          ).toBe(200);
        return page;
      },
    };
    const result = await rekeyStore(racing, { secret: [NEW, OLD], ...IDS });
    expect(result.conflicts).toBe(1);
    expect(result.rekeyed.bans).toBe(1);
    expect(result.previous.bans).toBe(0);
    expect(
      await store.getBan(
        (await store.listBans({ limit: 100 })).items.find(
          (ban) => ban.subject.value === newKeys.user("mallory"),
        )?.id ?? "none",
      ),
    ).toBeUndefined();
    await store.close();
  });

  it("a ban lifted between its new ban's write and its lift: the new ban is lifted too", async () => {
    const store = memoryStore({ now: fakeClock().now });
    await seed(store);
    const racing: SecurityStoreDriver = {
      ...store,
      upsertBan: async (ban) => {
        const written = await store.upsertBan(ban);
        // Someone lifts the old ban the moment the new one lands.
        for (const old of (await store.listBans({ limit: 100, active: true }))
          .items) {
          if (
            old.subject.type === ban.subject.type &&
            old.subject.value === oldKeys.user("mallory")
          )
            await store.liftBan(old.id, "bob", Date.now());
        }
        return written;
      },
    };
    const result = await rekeyStore(racing, { secret: [NEW, OLD], ...IDS });
    expect(result.conflicts).toBe(1);
    expect(result.rekeyed.bans).toBe(1);
    const mallory = (await store.listBans({ limit: 100 })).items.filter(
      (ban) =>
        ban.subject.type === "user" &&
        ban.subject.value !== oldKeys.user("forgotten"),
    );
    expect(mallory.map((ban) => ban.liftedAt !== null)).toEqual([true, true]);
    await store.close();
  });
});

describe("rekeyStore: its options are checked", () => {
  const store = memoryStore();
  const cases: [string, unknown, string][] = [
    [
      "a secret that is not a list",
      { secret: NEW },
      "rekeyStore(): secret must be a list, the current secret first, then the previous ones: [current, ...previous]",
    ],
    [
      "an empty list",
      { secret: [] },
      "rekeyStore(): secret is an empty list; give the current secret first, then the previous ones still in use",
    ],
    [
      "a secret too short",
      { secret: [NEW, "short"] },
      "rekeyStore(): secret[1] must be at least 32 bytes (a string or a Uint8Array)",
    ],
    [
      "a pageSize of 0",
      { secret: [NEW, OLD], pageSize: 0 },
      "rekeyStore(): pageSize must be an integer from 1 to 1000",
    ],
    [
      "a dryRun that is not a boolean",
      { secret: [NEW, OLD], dryRun: "yes" },
      "rekeyStore(): dryRun must be true or false",
    ],
    [
      "users as a string",
      { secret: [NEW, OLD], users: "mallory" },
      "rekeyStore(): users must be an iterable of ids, such as an array or a Set",
    ],
    [
      "an empty API key id",
      { secret: [NEW, OLD], apiKeys: [""] },
      "rekeyStore(): apiKeys must hold non-empty strings, the ids as identify() gives them",
    ],
  ];
  for (const [name, options, message] of cases) {
    it(`refuses ${name}`, async () => {
      let thrown: unknown;
      try {
        await rekeyStore(store, options as RekeyStoreOptions);
      } catch (error) {
        thrown = error;
      }
      expect(thrown).toBeInstanceOf(ConfigError);
      expect((thrown as Error).message).toBe(message);
    });
  }
});
