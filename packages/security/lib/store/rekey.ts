/**
 * `rekeyStore()`: moves what a security store keeps keyed under a previous
 * keying secret (`createSecurityApi`'s `bans.secret`) to the current one.
 * A user's or an API key's key is an HMAC, which cannot be worked out again
 * without the id, so the app gives the ids it knows; each id's keys under
 * the previous secrets then map to its key under the current one.
 *
 * - **Bans** in force of a user or an API key: each one under a previous
 *   key is written again under the current key and the old one lifted, both
 *   audited as the control plane audits a ban and a lift.
 * - **Drafts**: the `userHash`/`apiKeyHash` of list entries, canaries and
 *   request-rule conditions are rewritten, at the revision read.
 * - **Published policies** are append-only: they are counted, never
 *   rewritten; publishing the rekeyed draft replaces them.
 */
import { ConfigError } from "@bunnery/common";
import type { JsonObject, JsonValue } from "@bunnery/contract";
import { isJsonObject } from "../policy/unchecked";
import { auditHash } from "../control/audit/log";
import type { AuditBody } from "../control/audit/log";
import { diffPolicies } from "../control/merge";
import { boundKey } from "../engine/identity";
import { ACCOUNT_KEY_RE } from "../policy/schema";
import { Keyring } from "../sensitive/keys";
import { AUDIT_GENESIS_HASH, banId } from "./shared";
import type {
  BanInputRecord,
  BanRecord,
  SecurityStoreDriver,
  StoredBanSubject,
} from "./types";

/** Options of {@link rekeyStore}. */
export interface RekeyStoreOptions {
  /**
   * The keying secrets, the current one first, then the previous ones
   * whose keys are moved: `[current, ...previous]`, the same list as
   * `createSecurityApi`'s `bans.secret`. Each entry is at least 32 bytes,
   * and none repeats.
   */
  readonly secret: readonly (string | Uint8Array)[];
  /**
   * The user ids the app knows (as `identify()` gives them): a ban or an
   * entry keyed under a previous secret is moved only when its id is here.
   * Default none.
   */
  readonly users?: Iterable<string>;
  /** The API key ids the app knows, as {@link users}. Default none. */
  readonly apiKeys?: Iterable<string>;
  /** Report only: count what is keyed under a previous secret and write nothing. Default `false`. */
  readonly dryRun?: boolean;
  /** Bans and documents read per page. Default `100`. */
  readonly pageSize?: number;
}

/** What {@link rekeyStore} found and did. */
export interface RekeyResult {
  /** Records read: the bans in force of a user or an API key, the drafts and the published policies. */
  readonly scanned: number;
  /** What was written under the current secret (none with `dryRun`). */
  readonly rekeyed: {
    /** Bans written again under the current key, the old one lifted. */
    readonly bans: number;
    /** Drafts written back with their keys moved. */
    readonly drafts: number;
  };
  /**
   * What is still keyed under a previous secret when the run ends (with
   * `dryRun`: what a run would move, and the published entries). The old
   * secret can go once a `dryRun` reports 0 here and nothing in
   * {@link unmatched} still needs it.
   */
  readonly previous: {
    /** Bans in force under a previous key. */
    readonly bans: number;
    /**
     * Keys under a previous secret in policies: in a published policy
     * (never rewritten), or in a draft that was not written (`dryRun`, a
     * conflict). Each list entry, canary and condition value counts once.
     */
    readonly entries: number;
  };
  /**
   * Keys in bans and policies that match none of the ids given, under any
   * secret: an id the app did not list, under the current secret or a
   * previous one (the key alone cannot tell which).
   */
  readonly unmatched: number;
  /** Drafts and bans changed by someone else between the read and the write: left as their writer wrote them. */
  readonly conflicts: number;
}

/** The account kinds a key names, and the field each is kept in. */
const KINDS = [
  { kind: "user", field: "userHash" },
  { kind: "apiKey", field: "apiKeyHash" },
] as const;

/** An account kind. */
type AccountKind = (typeof KINDS)[number]["kind"];

/** How a key stands against the ids given. */
type Standing =
  | { readonly is: "current" }
  | { readonly is: "previous"; readonly current: string }
  | { readonly is: "unmatched" };

/** A key under the current secret. */
const CURRENT: Standing = Object.freeze({ is: "current" });
/** A key matching no id given. */
const UNMATCHED: Standing = Object.freeze({ is: "unmatched" });

/** The ids' keys: the current ones, and each previous key's current one. */
class KeyMap {
  /** Keys under the current secret. */
  readonly #current = new Set<string>();
  /** A key under a previous secret → the same id's key under the current one. */
  readonly #previous = new Map<string, string>();

  constructor(keyring: Keyring, kind: AccountKind, ids: Iterable<string>) {
    const keyOf = (keys: Keyring, id: string) =>
      kind === "user" ? keys.user(boundKey(id)) : keys.apiKey(boundKey(id));
    for (const id of ids) {
      if (typeof id !== "string" || id === "") {
        throw new ConfigError(
          `rekeyStore(): ${kind === "user" ? "users" : "apiKeys"} must hold non-empty strings, the ids as identify() gives them`,
        );
      }
      const current = keyOf(keyring, id);
      this.#current.add(current);
      for (const previous of keyring.previous)
        this.#previous.set(keyOf(previous, id), current);
    }
  }

  /** Where `key` stands. */
  standing(key: string): Standing {
    if (this.#current.has(key)) return CURRENT;
    const current = this.#previous.get(key);
    return current === undefined ? UNMATCHED : { is: "previous", current };
  }
}

/** What a pass over one policy found, and the policy with its keys moved. */
interface PolicyPass {
  /** The policy, its keys under a previous secret replaced; the same object when none was. */
  readonly policy: JsonObject;
  /** Keys under a previous secret. */
  readonly previous: number;
  /** Keys matching no id given. */
  readonly unmatched: number;
}

/** Whether `value` is a plain JSON object. */
const isObject = isJsonObject;

/** Moves the keys of one policy (see the module's description). */
function rekeyPolicy(
  policy: JsonValue | undefined,
  maps: Readonly<Record<AccountKind, KeyMap>>,
): PolicyPass {
  let previous = 0;
  let unmatched = 0;
  /** `key`'s replacement, counting it; the same string when it stays. */
  const moved = (kind: AccountKind, key: JsonValue): JsonValue => {
    if (typeof key !== "string" || !ACCOUNT_KEY_RE.test(key)) return key;
    const standing = maps[kind].standing(key);
    if (standing.is === "previous") {
      previous += 1;
      return standing.current;
    }
    if (standing.is === "unmatched") unmatched += 1;
    return key;
  };
  /** A list entry or a canary with its key moved. */
  const entry = (value: JsonValue): JsonValue => {
    if (!isObject(value)) return value;
    for (const { kind, field } of KINDS) {
      const key = value[field];
      if (key === undefined) continue;
      const next = moved(kind, key);
      return next === key ? value : { ...value, [field]: next };
    }
    return value;
  };
  /** A request rule's condition with its `equals`/`in` keys moved. */
  const condition = (value: JsonValue): JsonValue => {
    if (!isObject(value)) return value;
    let out = value;
    for (const op of ["all", "any"] as const) {
      const children = value[op];
      if (!Array.isArray(children)) continue;
      const mapped = children.map(condition);
      if (mapped.some((child, i) => child !== children[i]))
        out = { ...out, [op]: mapped };
    }
    if (value.not !== undefined) {
      const not = condition(value.not);
      if (not !== value.not) out = { ...out, not };
    }
    for (const { kind, field } of KINDS) {
      const matcher = value[field];
      if (!isObject(matcher)) continue;
      const equals = matcher.equals;
      const keys = matcher.in;
      if (equals !== undefined) {
        const next = moved(kind, equals);
        if (next !== equals)
          out = { ...out, [field]: { ...matcher, equals: next } };
      } else if (Array.isArray(keys)) {
        const next = keys.map((key) => moved(kind, key));
        if (next.some((key, i) => key !== keys[i]))
          out = { ...out, [field]: { ...matcher, in: next } };
      }
    }
    return out;
  };
  if (!isObject(policy)) return { policy: {}, previous, unmatched };
  let out = policy;
  const given = policy.lists;
  if (Array.isArray(given)) {
    const lists = given.map(entry);
    if (lists.some((item, i) => item !== given[i])) out = { ...out, lists };
  }
  const deception = policy.deception;
  const canaried = isObject(deception) ? deception.canaries : undefined;
  if (isObject(deception) && Array.isArray(canaried)) {
    const canaries = canaried.map(entry);
    if (canaries.some((item, i) => item !== canaried[i]))
      out = { ...out, deception: { ...deception, canaries } };
  }
  const requestRules = policy.requestRules;
  const ruled = isObject(requestRules) ? requestRules.rules : undefined;
  if (isObject(requestRules) && Array.isArray(ruled)) {
    const rules = ruled.map((rule): JsonValue => {
      if (!isObject(rule) || rule.when === undefined) return rule;
      const when = condition(rule.when);
      return when === rule.when ? rule : { ...rule, when };
    });
    if (rules.some((rule, i) => rule !== ruled[i]))
      out = { ...out, requestRules: { ...requestRules, rules } };
  }
  return { policy: out, previous, unmatched };
}

/** The audit actor of what {@link rekeyStore} writes: the host's own call. */
const SYSTEM = Object.freeze({
  actor: Object.freeze({ id: "system", kind: "system" }),
  address: null,
  sessionId: null,
  requestId: "system",
  permissions: Object.freeze([]),
  stepUp: false,
});

/** What an audit entry says of the change. */
const MESSAGE = "rekeyStore(): moved to the current keying secret";

/** Appends one entry to the store's audit chain, as the control plane does; its number. */
async function appendAudit(
  store: SecurityStoreDriver,
  action: string,
  scope: string,
  entry: AuditBody,
): Promise<number> {
  const appended = await store.appendAuditAtHead((head) => {
    const prevHash = head?.hash ?? AUDIT_GENESIS_HASH;
    const at = Date.now();
    // The indexed columns are in the hashed body too, as the control plane writes them.
    const body = { ...SYSTEM, ...entry, action, scope, at };
    return {
      hash: auditHash(prevHash, body),
      prevHash,
      at,
      actor: SYSTEM.actor.id,
      action,
      scope,
      entry: body,
    };
  });
  return appended.n;
}

/** Runs `change` between an audited intent and its done; what `change` answered. */
async function audited<T>(
  store: SecurityStoreDriver,
  intent: {
    readonly action: string;
    readonly scope: string;
    readonly target: AuditBody;
    readonly before?: JsonValue | object;
    readonly after?: JsonValue | object;
  },
  change: () => Promise<T>,
  done: (result: T) => { outcome: "applied" | "refused"; extra?: AuditBody },
): Promise<T> {
  const n = await appendAudit(store, intent.action, intent.scope, {
    phase: "intent",
    target: intent.target,
    ...(intent.before === undefined ? {} : { before: intent.before }),
    ...(intent.after === undefined ? {} : { after: intent.after }),
    message: MESSAGE,
  });
  let result: T;
  try {
    result = await change();
  } catch (error) {
    await appendAudit(store, intent.action, intent.scope, {
      phase: "done",
      intent: n,
      outcome: "refused",
      reason: "error",
    });
    throw error;
  }
  const { outcome, extra } = done(result);
  await appendAudit(store, intent.action, intent.scope, {
    phase: "done",
    intent: n,
    outcome,
    ...extra,
  });
  return result;
}

/** A ban as an audit entry's `before` shows it, as the control plane does. */
function banBody(ban: BanRecord, now: number): AuditBody {
  return {
    id: ban.id,
    scope: ban.scope,
    subject: ban.subject,
    action: ban.action,
    reason: ban.reason,
    source: ban.source,
    createdAt: ban.createdAt,
    expiresAt: ban.expiresAt,
    ...(ban.createdBy === undefined ? {} : { createdBy: ban.createdBy }),
    ...(ban.rule === undefined ? {} : { rule: ban.rule }),
    count: ban.count,
    liftedAt: ban.liftedAt,
    ...(ban.liftedBy === undefined ? {} : { liftedBy: ban.liftedBy }),
    active:
      ban.liftedAt === null && (ban.expiresAt === null || ban.expiresAt > now),
    revision: ban.revision,
    ...(ban.country === undefined ? {} : { country: ban.country }),
    ...(ban.asn === undefined ? {} : { asn: ban.asn }),
    ...(ban.step === undefined ? {} : { step: ban.step }),
    ...(ban.profiles === undefined ? {} : { profiles: ban.profiles }),
  };
}

/** Whether `ban` exists and was not lifted (whether it ended is the store's to say, by its own clock). */
function unlifted(ban: BanRecord | undefined): ban is BanRecord {
  return ban !== undefined && ban.liftedAt === null;
}

/** Lifts a ban, audited as the control plane audits a lift; whether it was in force. */
async function liftAudited(
  store: SecurityStoreDriver,
  ban: BanRecord,
): Promise<boolean> {
  return await audited(
    store,
    {
      action: "ban.lift",
      scope: ban.scope,
      target: { kind: "ban", id: ban.id, deleted: true },
      before: banBody(ban, Date.now()),
    },
    async () => await store.liftBan(ban.id, "system", Date.now()),
    (lifted) =>
      lifted
        ? { outcome: "applied" }
        : { outcome: "refused", extra: { reason: "conflict" } },
  );
}

/**
 * Moves the store's bans and drafts keyed under a previous keying secret
 * to the current one (see {@link RekeyStoreOptions} and
 * {@link RekeyResult}): each id in `users` and `apiKeys` is keyed under
 * every secret in `secret`, and a ban or a draft's key under a previous one
 * is replaced by the id's key under the first. A ban is written again and
 * the old one lifted; a draft is written back at the revision read, and
 * one written in between is a conflict, left as its writer wrote it.
 * Published policies are counted and never rewritten. Works on any
 * {@link SecurityStoreDriver}; a `ConfigError` for a bad option.
 */
export async function rekeyStore(
  store: SecurityStoreDriver,
  options: RekeyStoreOptions,
): Promise<RekeyResult> {
  if (typeof options !== "object" || options === null) {
    throw new ConfigError(
      "rekeyStore(): takes the store and { secret: [current, ...previous], users?, apiKeys?, dryRun?, pageSize? }",
    );
  }
  if (!Array.isArray(options.secret)) {
    throw new ConfigError(
      "rekeyStore(): secret must be a list, the current secret first, then the previous ones: [current, ...previous]",
    );
  }
  let keyring: Keyring;
  try {
    keyring = new Keyring(options.secret);
  } catch (error) {
    throw new ConfigError(
      `rekeyStore(): ${error instanceof Error ? error.message.replace(/^@bunnery\/security: /, "") : String(error)}`,
    );
  }
  const limit = options.pageSize ?? 100;
  if (!(Number.isInteger(limit) && limit >= 1 && limit <= 1000)) {
    throw new ConfigError(
      "rekeyStore(): pageSize must be an integer from 1 to 1000",
    );
  }
  if (options.dryRun !== undefined && typeof options.dryRun !== "boolean") {
    throw new ConfigError("rekeyStore(): dryRun must be true or false");
  }
  for (const [name, ids] of [
    ["users", options.users],
    ["apiKeys", options.apiKeys],
  ] as const) {
    if (
      ids !== undefined &&
      (typeof ids !== "object" ||
        ids === null ||
        typeof ids[Symbol.iterator] !== "function")
    ) {
      throw new ConfigError(
        `rekeyStore(): ${name} must be an iterable of ids, such as an array or a Set`,
      );
    }
  }
  const dryRun = options.dryRun === true;
  const maps = {
    user: new KeyMap(keyring, "user", options.users ?? []),
    apiKey: new KeyMap(keyring, "apiKey", options.apiKeys ?? []),
  };

  let scanned = 0;
  let rekeyedBans = 0;
  let rekeyedDrafts = 0;
  let previousBans = 0;
  let previousEntries = 0;
  let unmatched = 0;
  let conflicts = 0;

  // Bans: read whole first, so the bans written below are not read again.
  const moves: { readonly ban: BanRecord; readonly current: string }[] = [];
  for (const { kind } of KINDS) {
    let cursor: string | undefined;
    do {
      const page = await store.listBans({
        limit,
        active: true,
        kind,
        ...(cursor === undefined ? {} : { cursor }),
      });
      for (const ban of page.items) {
        scanned += 1;
        const standing = maps[kind].standing(ban.subject.value);
        if (standing.is === "unmatched") unmatched += 1;
        else if (standing.is === "previous")
          moves.push({ ban, current: standing.current });
      }
      cursor = page.next;
    } while (cursor !== undefined);
  }
  for (const { ban, current } of moves) {
    if (dryRun) {
      previousBans += 1;
      continue;
    }
    const now = Date.now();
    // Changed since it was read (lifted, written again): left to its writer.
    const fresh = await store.getBan(ban.id);
    if (!unlifted(fresh) || fresh.revision !== ban.revision) {
      conflicts += 1;
      if (unlifted(fresh)) previousBans += 1;
      continue;
    }
    const subject: StoredBanSubject = {
      type: ban.subject.type,
      value: current,
    };
    const record: BanInputRecord = {
      scope: ban.scope,
      subject,
      action: ban.action,
      reason: ban.reason,
      source: ban.source,
      expiresAt: ban.expiresAt,
      ...(ban.createdBy === undefined ? {} : { createdBy: ban.createdBy }),
      ...(ban.rule === undefined ? {} : { rule: ban.rule }),
      ...(ban.code === undefined ? {} : { code: ban.code }),
      ...(ban.service === undefined ? {} : { service: ban.service }),
      ...(ban.country === undefined ? {} : { country: ban.country }),
      ...(ban.asn === undefined ? {} : { asn: ban.asn }),
      ...(ban.step === undefined ? {} : { step: ban.step }),
      ...(ban.profiles === undefined ? {} : { profiles: ban.profiles }),
    };
    const id = banId(ban.scope, subject);
    const before = await store.getBan(id);
    // Whether the current key's ban was in force already, by the store's clock.
    const activeBefore =
      unlifted(before) &&
      (
        await store.listBans({
          limit: 10,
          active: true,
          kind: subject.type,
          scopes: [ban.scope],
          values: [current],
        })
      ).items.some((each) => each.id === id);
    const written = await audited(
      store,
      {
        action: "ban.create",
        scope: ban.scope,
        target: { kind: "ban", id, revision: (before?.revision ?? 0) + 1 },
        ...(before === undefined ? {} : { before: banBody(before, now) }),
        after: {
          subject,
          action: record.action,
          reason: record.reason,
          expiresAt: record.expiresAt,
        },
      },
      async () => await store.upsertBan(record),
      (ban) => ({
        outcome: "applied",
        extra: { revision: ban.revision, count: ban.count },
      }),
    );
    if (await liftAudited(store, ban)) {
      rekeyedBans += 1;
      continue;
    }
    // Lifted in between: the ban written for it goes too, unless it was
    // already in force before this run wrote it.
    conflicts += 1;
    if (!activeBefore) await liftAudited(store, written);
  }

  // Drafts: rewritten at the revision read.
  let cursor: string | undefined;
  do {
    const page = await store.list("policyDraft", {
      limit,
      ...(cursor === undefined ? {} : { cursor }),
    });
    for (const item of page.items) {
      scanned += 1;
      const body = isObject(item.doc) ? item.doc : {};
      const pass = rekeyPolicy(body.policy, maps);
      unmatched += pass.unmatched;
      if (pass.previous === 0) continue;
      if (dryRun) {
        previousEntries += pass.previous;
        continue;
      }
      const ok = await audited(
        store,
        {
          action: "policy.draft",
          scope: item.id,
          target: {
            kind: "policyDraft",
            id: item.id,
            revision: item.revision + 1,
          },
          after: { diff: diffPolicies(body.policy ?? {}, pass.policy) },
        },
        async () =>
          await store.put(
            "policyDraft",
            item.id,
            { ...body, policy: pass.policy },
            item.revision,
          ),
        (written) =>
          written.ok
            ? { outcome: "applied", extra: { revision: written.revision } }
            : { outcome: "refused", extra: { reason: "conflict" } },
      );
      if (ok.ok) rekeyedDrafts += 1;
      else {
        conflicts += 1;
        previousEntries += pass.previous;
      }
    }
    cursor = page.next;
  } while (cursor !== undefined);

  // Published policies: each scope's head version, counted only.
  cursor = undefined;
  do {
    const page = await store.list("policy", {
      limit,
      ...(cursor === undefined ? {} : { cursor }),
    });
    for (const item of page.items) {
      const head = isObject(item.doc) ? item.doc.head : undefined;
      if (typeof head !== "string") continue;
      const version = await store.getVersion(item.id, head);
      if (version === undefined) continue;
      scanned += 1;
      const pass = rekeyPolicy(version.policy, maps);
      previousEntries += pass.previous;
      unmatched += pass.unmatched;
    }
    cursor = page.next;
  } while (cursor !== undefined);

  return Object.freeze({
    scanned,
    rekeyed: Object.freeze({ bans: rekeyedBans, drafts: rekeyedDrafts }),
    previous: Object.freeze({ bans: previousBans, entries: previousEntries }),
    unmatched,
    conflicts,
  });
}
