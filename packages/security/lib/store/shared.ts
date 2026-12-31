/**
 * What every security store driver checks and encodes the same way: kinds,
 * ids, page limits, JSON bodies, and the keyset cursors bound to their walk
 * (over @bunnery/sql's `encodePageCursor`/`decodePageCursor`).
 */
import type {
  BanInputRecord,
  BanPurgeQuery,
  BanQuery,
  BanRecord,
  StoredBanSubject,
  AuditCheckpoint,
  AuditInput,
  AuditQuery,
  DocKind,
  ListQuery,
  PolicyHead,
  PolicyVersionRecord,
  StoredDoc,
} from "./types";
import { ConfigError } from "@bunnery/common";
import type { JsonObject, JsonValue } from "@bunnery/contract";
import { parseJson } from "@bunnery/contract";
import { decodePageCursor, encodePageCursor } from "@bunnery/sql/cursor";
import type { CursorPart } from "@bunnery/sql/cursor";
import {
  isBanProfiles,
  mergeBanProfiles,
  normalBanProfiles,
} from "../engine/banProfiles";
import {
  DOC_KINDS,
  MAX_AUDIT_SCOPES,
  MAX_BAN_SEARCH_VALUES,
  MAX_PAGE_LIMIT,
} from "./types";

/** Each ban action's strength: two records of one ban keep the stronger. */
const BAN_ACTION_RANK = Object.freeze({ captcha: 0, challenge: 1, ban: 2 });

/** The stronger of two ban actions: `ban` over `challenge` over `captcha`. */
function strongerBanAction(
  a: BanInputRecord["action"],
  b: BanInputRecord["action"],
): BanInputRecord["action"] {
  return BAN_ACTION_RANK[a] >= BAN_ACTION_RANK[b] ? a : b;
}

/** The longest id a document or version may have. */
export const MAX_ID_LENGTH = 200;

/** Throws a `ConfigError` unless `kind` is a {@link DocKind}. */
export function checkKind(kind: unknown): asserts kind is DocKind {
  if (!DOC_KINDS.some((known) => known === kind)) {
    throw new ConfigError(
      `security store: "${String(kind)}" is not a document kind (${DOC_KINDS.join(", ")})`,
      { kind },
    );
  }
}

/** Throws a `ConfigError` unless `id` is a usable id: 1 to 200 characters. */
export function checkId(id: unknown, what = "an id"): asserts id is string {
  if (typeof id !== "string" || id.length === 0 || id.length > MAX_ID_LENGTH) {
    throw new ConfigError(
      `security store: ${what} must be a string of 1 to ${MAX_ID_LENGTH} characters`,
      { id },
    );
  }
}

/** Throws a `ConfigError` unless `revision` is a positive whole number (or `null` where allowed). */
export function checkRevision(
  revision: unknown,
  nullable: boolean,
): asserts revision is number | null {
  if (revision === null && nullable) return;
  if (
    typeof revision !== "number" ||
    !Number.isSafeInteger(revision) ||
    revision < 1
  ) {
    throw new ConfigError(
      `security store: a revision must be a positive whole number${nullable ? " or null" : ""}`,
      { revision },
    );
  }
}

/** The query, checked, with its defaults filled in. */
export interface ResolvedQuery {
  /** The page size. */
  readonly limit: number;
  /** The cursor, if any. */
  readonly cursor: string | undefined;
  /** The order. */
  readonly sort: "id" | "updatedAt";
  /** The direction. */
  readonly direction: "asc" | "desc";
  /** The id prefix ("" for none). */
  readonly prefix: string;
}

/** Checks a {@link ListQuery} and fills in its defaults. */
export function resolveQuery(query: ListQuery): ResolvedQuery {
  if (typeof query !== "object" || query === null) {
    throw new ConfigError("security store: a list query must be an object");
  }
  const { limit } = query;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_PAGE_LIMIT) {
    throw new ConfigError(
      `security store: a page's limit must be a whole number from 1 to ${MAX_PAGE_LIMIT}`,
      { limit },
    );
  }
  const sort = query.sort ?? "id";
  if (sort !== "id" && sort !== "updatedAt") {
    throw new ConfigError(
      `security store: a list sorts by "id" or "updatedAt", not "${String(sort)}"`,
      { sort },
    );
  }
  const direction = query.direction ?? "asc";
  if (direction !== "asc" && direction !== "desc") {
    throw new ConfigError(
      `security store: a direction is "asc" or "desc", not "${String(direction)}"`,
      { direction },
    );
  }
  const prefix = query.prefix ?? "";
  if (typeof prefix !== "string" || prefix.length > MAX_ID_LENGTH) {
    throw new ConfigError(
      "security store: a prefix must be a string of at most 200 characters",
      { prefix },
    );
  }
  return { limit, cursor: query.cursor, sort, direction, prefix };
}

/** A document list's cursor prefix (`sd1.`) and kind. */
const DOC_CURSOR = { prefix: "sd1.", kind: "docs" } as const;

/** A version list's cursor prefix (`sv1.`) and kind. */
const VERSION_CURSOR = { prefix: "sv1.", kind: "versions" } as const;

/** The walk a document list's cursor is bound to. */
function docWalk(kind: DocKind, query: ResolvedQuery): string[] {
  return [kind, query.sort, query.direction, query.prefix];
}

/** Where a document page stopped: its sort value and id. */
export interface DocPosition {
  /** The sort value: the id, or `updatedAt`. */
  readonly value: string | number;
  /** The id, which breaks ties. */
  readonly id: string;
}

/** The cursor after `last`, for a document list. */
export function docCursor(
  kind: DocKind,
  query: ResolvedQuery,
  last: StoredDoc,
): string {
  return encodePageCursor(
    DOC_CURSOR.prefix,
    DOC_CURSOR.kind,
    docWalk(kind, query),
    [query.sort === "id" ? last.id : last.updatedAt, last.id],
  );
}

/** The position a document list's cursor names, or a `ConfigError` (another walk, malformed). */
export function docPosition(
  kind: DocKind,
  query: ResolvedQuery,
): DocPosition | undefined {
  if (query.cursor === undefined) return undefined;
  const [value, id] = decodePageCursor(
    query.cursor,
    DOC_CURSOR.prefix,
    DOC_CURSOR.kind,
    docWalk(kind, query),
    [query.sort === "id" ? "string" : "number", "string"],
  );
  return { value: value!, id: cursorString(id) };
}

/** The cursor after `last`, for a version list. */
export function versionCursor(
  policyId: string,
  query: ResolvedQuery,
  last: PolicyVersionRecord,
): string {
  return encodePageCursor(
    VERSION_CURSOR.prefix,
    VERSION_CURSOR.kind,
    [policyId, query.direction],
    [last.number],
  );
}

/** The version number a version list's cursor names, or a `ConfigError`. */
export function versionPosition(
  policyId: string,
  query: ResolvedQuery,
): number | undefined {
  if (query.cursor === undefined) return undefined;
  const [number] = decodePageCursor(
    query.cursor,
    VERSION_CURSOR.prefix,
    VERSION_CURSOR.kind,
    [policyId, query.direction],
    ["number"],
  );
  return cursorNumber(number);
}

/**
 * A cursor's part `decodePageCursor` checked as a number; its refusal for
 * anything else (which that check already rules out).
 */
function cursorNumber(part: CursorPart | undefined): number {
  if (typeof part !== "number") {
    throw new ConfigError("security store: cursor is not one this walk issued");
  }
  return part;
}

/** A cursor's part `decodePageCursor` checked as a string; as {@link cursorNumber}. */
function cursorString(part: CursorPart | undefined): string {
  if (typeof part !== "string") {
    throw new ConfigError("security store: cursor is not one this walk issued");
  }
  return part;
}

/**
 * A body as every driver stores it: through JSON, so `undefined` members
 * vanish and a `Date` becomes its string on every backend alike. Throws a
 * `ConfigError` for a value JSON cannot hold (a `bigint`, a cycle, a
 * top-level `undefined`).
 */
export function jsonBody<TValue>(value: TValue, what: string): JsonValue {
  let text: string | undefined;
  try {
    text = JSON.stringify(value);
  } catch (error) {
    throw new ConfigError(`security store: ${what} is not JSON`, {
      cause: String(error),
    });
  }
  if (text === undefined) {
    throw new ConfigError(`security store: ${what} is not JSON`);
  }
  return parseJson(text);
}

/**
 * A policy's head document (kind `policy`) as every driver writes it,
 * `{ head, number }`; a `ConfigError` for anything else.
 */
export function readPolicyHead(doc: unknown): PolicyHead {
  if (typeof doc !== "object" || doc === null) {
    throw new ConfigError(
      "security store: a policy's head document must be { head, number }",
    );
  }
  const head = "head" in doc ? doc.head : undefined;
  const number = "number" in doc ? doc.number : undefined;
  if (typeof head !== "string" || typeof number !== "number") {
    throw new ConfigError(
      "security store: a policy's head document must be { head, number }",
    );
  }
  return { head, number };
}

/** Refuses a write to a `policy` document, whose head moves only with `appendVersion`. */
export function refusePolicyWrite(kind: DocKind, what: string): void {
  if (kind === "policy") {
    throw new ConfigError(
      `security store: a policy's head moves only with appendVersion(), not ${what}`,
      { kind },
    );
  }
}

/** Throws a `ConfigError` for a store that has been closed. */
export function refuseClosed(name: string, closed: boolean): void {
  if (closed) {
    throw new ConfigError(`security store "${name}" is closed`);
  }
}

/** Throws a `ConfigError` for a write to a read-only store. */
export function refuseReadOnly(name: string, what: string): never {
  throw new ConfigError(
    `security store "${name}" is read-only: ${what} is refused (edit its source instead)`,
  );
}

/** Checks a version's input and fills in its clock. */
export function checkVersionInput(
  version: unknown,
  now: () => number,
): {
  id: string;
  policy: JsonValue;
  createdAt: number;
  createdBy: string | undefined;
  message: string | undefined;
} {
  if (typeof version !== "object" || version === null) {
    throw new ConfigError("security store: a version must be an object");
  }
  const id = "id" in version ? version.id : undefined;
  checkId(id, "a version's id");
  const createdBy = readVersionText(
    "createdBy" in version ? version.createdBy : undefined,
    "createdBy",
  );
  const message = readVersionText(
    "message" in version ? version.message : undefined,
    "message",
  );
  const createdAt =
    ("createdAt" in version ? version.createdAt : undefined) ?? now();
  if (
    typeof createdAt !== "number" ||
    !Number.isSafeInteger(createdAt) ||
    createdAt < 0
  ) {
    throw new ConfigError(
      "security store: a version's createdAt must be epoch milliseconds",
      { createdAt },
    );
  }
  return {
    id,
    policy: jsonBody(
      "policy" in version ? version.policy : undefined,
      "a version's policy",
    ),
    createdAt,
    createdBy,
    message,
  };
}

/** A version's optional text member: a string or absent, else a `ConfigError`. */
function readVersionText(
  value: unknown,
  field: "createdBy" | "message",
): string | undefined {
  if (value !== undefined && typeof value !== "string") {
    throw new ConfigError(
      `security store: a version's ${field} must be a string`,
      { [field]: value },
    );
  }
  return value;
}

/** Throws a `ConfigError` unless `seq` and `limit` are a usable change-feed read. */
export function checkFeedRead(seq: bigint, limit: number): void {
  if (typeof seq !== "bigint" || seq < 0n) {
    throw new ConfigError(
      "security store: changesSince() takes a non-negative bigint sequence",
      { seq: String(seq) },
    );
  }
  if (
    typeof limit !== "number" ||
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > MAX_PAGE_LIMIT
  ) {
    throw new ConfigError(
      `security store: changesSince()'s limit must be a whole number from 1 to ${MAX_PAGE_LIMIT}`,
      { limit },
    );
  }
}

/** Throws a `ConfigError` unless `bundle` and `expectedVersion` are a usable {@link SecurityStoreDriver.putBundle}; the checked input. */
export function checkBundleInput(
  bundle: unknown,
  expectedVersion: unknown,
): { version: number; bundle: JsonValue } {
  if (typeof bundle !== "object" || bundle === null) {
    throw new ConfigError("security store: a bundle must be an object");
  }
  const version = "version" in bundle ? bundle.version : undefined;
  if (
    typeof version !== "number" ||
    !Number.isSafeInteger(version) ||
    version < 1
  ) {
    throw new ConfigError(
      "security store: a bundle's version must be a positive whole number",
      { version },
    );
  }
  if (
    expectedVersion !== null &&
    (typeof expectedVersion !== "number" ||
      !Number.isSafeInteger(expectedVersion) ||
      expectedVersion < 1)
  ) {
    throw new ConfigError(
      "security store: expectedVersion must be a positive whole number, or null for a service with no bundle yet",
      { expectedVersion },
    );
  }
  return {
    version,
    bundle: jsonBody(
      "bundle" in bundle ? bundle.bundle : undefined,
      "a bundle",
    ),
  };
}

/** A bundle's entity tag: its version, quoted, as an HTTP `ETag` is. */
export function bundleEtag(version: number): string {
  return `"${version}"`;
}

/** The predecessor of the first audit entry: 64 zeros. */
export const AUDIT_GENESIS_HASH = "0".repeat(64);

/** A SHA-256 hash in hex. */
const HASH = /^[\da-f]{64}$/;

/** Throws a `ConfigError` unless `input` is a usable audit entry for `expectedPrevHash`; the checked input. */
export function checkAuditInput(
  input: unknown,
  expectedPrevHash: unknown,
): AuditInput & { readonly entry: JsonValue } {
  if (typeof input !== "object" || input === null) {
    throw new ConfigError("security store: an audit entry must be an object");
  }
  if (
    expectedPrevHash !== null &&
    (typeof expectedPrevHash !== "string" || !HASH.test(expectedPrevHash))
  ) {
    throw new ConfigError(
      "security store: expectedPrevHash must be a SHA-256 hex hash, or null for an empty chain",
    );
  }
  const hash = readAuditHash("hash" in input ? input.hash : undefined, "hash");
  const prevHash = readAuditHash(
    "prevHash" in input ? input.prevHash : undefined,
    "prevHash",
  );
  if (prevHash !== (expectedPrevHash ?? AUDIT_GENESIS_HASH)) {
    throw new ConfigError(
      "security store: an audit entry's prevHash must be the head it is appended on",
    );
  }
  const actor = readAuditText(
    "actor" in input ? input.actor : undefined,
    "actor",
  );
  const action = readAuditText(
    "action" in input ? input.action : undefined,
    "action",
  );
  const scope = readAuditText(
    "scope" in input ? input.scope : undefined,
    "scope",
  );
  const at = "at" in input ? input.at : undefined;
  if (typeof at !== "number" || !Number.isSafeInteger(at) || at < 0) {
    throw new ConfigError(
      "security store: an audit entry's at must be epoch milliseconds",
    );
  }
  return {
    hash,
    prevHash,
    at,
    actor,
    action,
    scope,
    entry: jsonBody(
      "entry" in input ? input.entry : undefined,
      "an audit entry",
    ),
  };
}

/** An audit entry's `hash` or `prevHash`: a SHA-256 hex hash, else a `ConfigError`. */
function readAuditHash(value: unknown, field: "hash" | "prevHash"): string {
  if (typeof value !== "string" || !HASH.test(value)) {
    throw new ConfigError(
      `security store: an audit entry's ${field} must be a SHA-256 hex hash`,
    );
  }
  return value;
}

/** An audit entry's `actor`, `action` or `scope`: 1 to 200 characters, else a `ConfigError`. */
function readAuditText(
  value: unknown,
  field: "actor" | "action" | "scope",
): string {
  if (typeof value !== "string" || value === "" || value.length > 200) {
    throw new ConfigError(
      `security store: an audit entry's ${field} must be a string of 1 to 200 characters`,
    );
  }
  return value;
}

/** Throws a `ConfigError` unless `checkpoint` is a usable checkpoint. */
export function checkCheckpoint(checkpoint: unknown): AuditCheckpoint {
  if (typeof checkpoint !== "object" || checkpoint === null) {
    throw new ConfigError("security store: a checkpoint must be an object");
  }
  const n = "n" in checkpoint ? checkpoint.n : undefined;
  const hash = "hash" in checkpoint ? checkpoint.hash : undefined;
  if (
    typeof n !== "number" ||
    !Number.isSafeInteger(n) ||
    n < 1 ||
    typeof hash !== "string" ||
    !HASH.test(hash)
  ) {
    throw new ConfigError(
      "security store: a checkpoint needs an entry number and its hash",
    );
  }
  const at = "at" in checkpoint ? checkpoint.at : undefined;
  const keyId = "keyId" in checkpoint ? checkpoint.keyId : undefined;
  const signature =
    "signature" in checkpoint ? checkpoint.signature : undefined;
  if (
    typeof at !== "number" ||
    !Number.isSafeInteger(at) ||
    typeof keyId !== "string" ||
    typeof signature !== "string"
  ) {
    throw new ConfigError(
      "security store: a checkpoint needs at, keyId and signature",
    );
  }
  return { n, hash, at, keyId, signature };
}

/** An audit list's query, checked and defaulted. */
export interface ResolvedAuditQuery {
  /** The page size. */
  readonly limit: number;
  /** The cursor, if any. */
  readonly cursor: string | undefined;
  /** The direction. */
  readonly direction: "asc" | "desc";
  /** The filter, normalised (absent members `""` or `-1`), which a cursor is bound to. */
  readonly filter: {
    readonly actor: string;
    readonly action: string;
    readonly scope: string;
    /** The scopes, sorted and unique; `null` for any. */
    readonly scopes: readonly string[] | null;
    readonly since: number;
    readonly until: number;
    readonly fromN: number;
    readonly toN: number;
    /** The target, `<kind>:<id>`, or `""` for any. */
    readonly target: string;
    /** The real actor's id, or `""` for any. */
    readonly realActor: string;
  };
}

/**
 * An audit entry's target as a query names it, `<kind>:<id>`, from the
 * entry's `target` (the plane's `{ kind, id }`); `""` for an entry without
 * one.
 */
export function auditTargetOf<TEntry>(entry: TEntry): string {
  if (typeof entry !== "object" || entry === null || !("target" in entry)) {
    return "";
  }
  const { target } = entry;
  if (typeof target !== "object" || target === null) return "";
  const kind = "kind" in target ? target.kind : undefined;
  const id = "id" in target ? target.id : undefined;
  return typeof kind === "string" && typeof id === "string"
    ? `${kind}:${id}`.slice(0, 400)
    : "";
}

/**
 * The id of an audit entry's real actor, from the entry's
 * `actor.realActor.id` (the person behind the operator, an admin
 * impersonating them); `""` for an entry without one.
 */
export function auditRealActorOf<TEntry>(entry: TEntry): string {
  if (typeof entry !== "object" || entry === null || !("actor" in entry)) {
    return "";
  }
  const { actor } = entry;
  if (typeof actor !== "object" || actor === null || !("realActor" in actor)) {
    return "";
  }
  const { realActor } = actor;
  if (
    typeof realActor !== "object" ||
    realActor === null ||
    !("id" in realActor)
  ) {
    return "";
  }
  return typeof realActor.id === "string" ? realActor.id.slice(0, 200) : "";
}

/** Checks an audit query. */
export function resolveAuditQuery(query: AuditQuery): ResolvedAuditQuery {
  const base = resolveQuery({
    limit: query.limit,
    ...(query.cursor === undefined ? {} : { cursor: query.cursor }),
    ...(query.direction === undefined ? {} : { direction: query.direction }),
  });
  for (const field of ["since", "until", "fromN", "toN"] as const) {
    const value = query[field];
    if (value !== undefined && (!Number.isSafeInteger(value) || value < 0)) {
      throw new ConfigError(
        `security store: an audit query's ${field} must be a whole number`,
      );
    }
  }
  let scopes: string[] | null = null;
  if (query.scopes !== undefined) {
    if (
      !Array.isArray(query.scopes) ||
      query.scopes.length === 0 ||
      query.scopes.length > MAX_AUDIT_SCOPES ||
      query.scopes.some((scope) => typeof scope !== "string" || scope === "")
    ) {
      throw new ConfigError(
        `security store: an audit query's scopes must be 1 to ${MAX_AUDIT_SCOPES} scope names`,
      );
    }
    scopes = [...new Set(query.scopes)].sort();
  }
  if (
    query.target !== undefined &&
    (typeof query.target !== "string" ||
      query.target === "" ||
      query.target.length > 400)
  ) {
    throw new ConfigError(
      "security store: an audit query's target must be 1 to 400 characters",
    );
  }
  if (
    query.realActor !== undefined &&
    (typeof query.realActor !== "string" ||
      query.realActor === "" ||
      query.realActor.length > 200)
  ) {
    throw new ConfigError(
      "security store: an audit query's realActor must be 1 to 200 characters",
    );
  }
  return {
    limit: base.limit,
    cursor: base.cursor,
    direction: base.direction,
    filter: {
      realActor: query.realActor ?? "",
      actor: query.actor ?? "",
      action: query.action ?? "",
      scope: query.scope ?? "",
      scopes,
      since: query.since ?? -1,
      until: query.until ?? -1,
      fromN: query.fromN ?? -1,
      toN: query.toN ?? -1,
      target: query.target ?? "",
    },
  };
}

/** The walk an audit cursor is bound to. */
function auditWalk(query: ResolvedAuditQuery): string[] {
  const f = query.filter;
  return [
    query.direction,
    f.actor,
    f.action,
    f.scope,
    f.scopes === null
      ? ""
      : new Bun.CryptoHasher("sha256")
          .update(f.scopes.join("\n"))
          .digest("hex"),
    String(f.since),
    String(f.until),
    String(f.fromN),
    String(f.toN),
    f.target,
    // Only when set, so a cursor from before the filter still reads.
    ...(f.realActor === "" ? [] : [`realActor:${f.realActor}`]),
  ];
}

/** The cursor after entry `n`. */
export function auditCursor(query: ResolvedAuditQuery, n: number): string {
  return encodePageCursor("sa1.", "audit", auditWalk(query), [n]);
}

/** The entry number an audit cursor names, or a `ConfigError` (another walk, malformed). */
export function auditPosition(query: ResolvedAuditQuery): number | undefined {
  if (query.cursor === undefined) return undefined;
  const [n] = decodePageCursor(
    query.cursor,
    "sa1.",
    "audit",
    auditWalk(query),
    ["number"],
  );
  return cursorNumber(n);
}

/**
 * Document kinds written without a change row, since nothing follows them
 * through the feed: an agent's health, which a heartbeat rewrites every 30 s
 * (the user's decision), and the operators' sessions and their
 * setting. Their writes answer `seq` 0.
 */
export const UNFED_KINDS: ReadonlySet<string> = new Set([
  "agentHealth",
  "sessionPolicy",
  "operatorSession",
]);

/** Checks a counter's key and lifetime. */
export function checkCounter(key: string, ttlMs?: number): void {
  if (typeof key !== "string" || key.length === 0 || key.length > 200) {
    throw new ConfigError(
      "security store: a counter's key must be 1 to 200 characters",
    );
  }
  if (ttlMs !== undefined && (!Number.isSafeInteger(ttlMs) || ttlMs < 1)) {
    throw new ConfigError(
      "security store: a counter's ttlMs must be a positive whole number",
    );
  }
}

/** A ban's id: one per scope and subject, the same on every store. */
export function banId(scope: string, subject: StoredBanSubject): string {
  return `ban_${new Bun.CryptoHasher("sha256")
    .update(`${scope}\n${subject.type}\n${subject.value}`)
    .digest("hex")
    .slice(0, 40)}`;
}

/**
 * A ban as JSON, for a store's codec and its JSON column: every member it
 * has, an absent one left out (as `JSON.stringify` leaves it out).
 */
export function banJson(ban: BanRecord): JsonObject {
  return {
    scope: ban.scope,
    subject: { type: ban.subject.type, value: ban.subject.value },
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
    ...(ban.profiles === undefined ? {} : { profiles: [...ban.profiles] }),
    id: ban.id,
    createdAt: ban.createdAt,
    updatedAt: ban.updatedAt,
    count: ban.count,
    revision: ban.revision,
    liftedAt: ban.liftedAt,
    ...(ban.liftedBy === undefined ? {} : { liftedBy: ban.liftedBy }),
  };
}

/** A stored ban's JSON member that must be a string. */
function banString(value: JsonValue | undefined, what: string): string {
  if (typeof value !== "string") throw malformedStoredBan(what);
  return value;
}

/** A stored ban's JSON member that may be absent, else a string. */
function banOptionalString(
  value: JsonValue | undefined,
  what: string,
): string | undefined {
  return value === undefined ? undefined : banString(value, what);
}

/** A stored ban's JSON member that must be a number. */
function banNumber(value: JsonValue | undefined, what: string): number {
  if (typeof value !== "number") throw malformedStoredBan(what);
  return value;
}

/** A stored ban's JSON member that may be absent, else a number. */
function banOptionalNumber(
  value: JsonValue | undefined,
  what: string,
): number | undefined {
  return value === undefined ? undefined : banNumber(value, what);
}

/** A stored ban's JSON member that is a number or `null`. */
function banNullableNumber(
  value: JsonValue | undefined,
  what: string,
): number | null {
  return value === null ? null : banNumber(value, what);
}

/** The refusal of a stored ban that is not one. */
function malformedStoredBan(what: string): ConfigError {
  return new ConfigError(`security store: a stored ban's ${what} is malformed`);
}

/** Whether a JSON value is an object (not an array, not null). */
function isJsonObject(value: JsonValue | undefined): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * A ban as a store's JSON column holds it ({@link banJson}), read back: a
 * `ConfigError` naming the first member that is not what a ban holds.
 */
export function readStoredBan(value: JsonValue): BanRecord {
  if (!isJsonObject(value)) throw malformedStoredBan("body");
  const subject = value.subject;
  if (!isJsonObject(subject)) throw malformedStoredBan("subject");
  const type = subject.type;
  if (
    type !== "ip" &&
    type !== "cidr" &&
    type !== "user" &&
    type !== "apiKey"
  ) {
    throw malformedStoredBan("subject");
  }
  const { action, source, profiles } = value;
  if (action !== "ban" && action !== "challenge" && action !== "captcha") {
    throw malformedStoredBan("action");
  }
  if (source !== "auto" && source !== "manual") {
    throw malformedStoredBan("source");
  }
  if (profiles !== undefined && !isBanProfiles(profiles)) {
    throw malformedStoredBan("profiles");
  }
  const createdBy = banOptionalString(value.createdBy, "createdBy");
  const rule = banOptionalString(value.rule, "rule");
  const code = banOptionalString(value.code, "code");
  const service = banOptionalString(value.service, "service");
  const country = banOptionalString(value.country, "country");
  const asn = banOptionalNumber(value.asn, "asn");
  const step = banOptionalNumber(value.step, "step");
  const liftedBy = banOptionalString(value.liftedBy, "liftedBy");
  return {
    scope: banString(value.scope, "scope"),
    subject: { type, value: banString(subject.value, "subject") },
    action,
    reason: banString(value.reason, "reason"),
    source,
    expiresAt: banNullableNumber(value.expiresAt, "expiresAt"),
    ...(createdBy === undefined ? {} : { createdBy }),
    ...(rule === undefined ? {} : { rule }),
    ...(code === undefined ? {} : { code }),
    ...(service === undefined ? {} : { service }),
    ...(country === undefined ? {} : { country }),
    ...(asn === undefined ? {} : { asn }),
    ...(step === undefined ? {} : { step }),
    ...(profiles === undefined ? {} : { profiles }),
    id: banString(value.id, "id"),
    createdAt: banNumber(value.createdAt, "createdAt"),
    updatedAt: banNumber(value.updatedAt, "updatedAt"),
    count: banNumber(value.count, "count"),
    revision: banNumber(value.revision, "revision"),
    liftedAt: banNullableNumber(value.liftedAt, "liftedAt"),
    ...(liftedBy === undefined ? {} : { liftedBy }),
  };
}

/** Checks a ban to write; a `ConfigError` for a malformed one. */
export function checkBanInput(ban: BanInputRecord): BanInputRecord {
  const text = (
    value: string | undefined,
    max: number,
    optional = false,
  ): boolean =>
    (optional && value === undefined) ||
    (typeof value === "string" && value.length > 0 && value.length <= max);
  const ok =
    typeof ban === "object" &&
    ban !== null &&
    text(ban.scope, 200) &&
    typeof ban.subject === "object" &&
    ban.subject !== null &&
    ["ip", "cidr", "user", "apiKey"].includes(ban.subject.type) &&
    text(ban.subject.value, 512) &&
    // An API key's and a user's subject is its HMAC (32 hex characters),
    // never the id.
    ((ban.subject.type !== "apiKey" && ban.subject.type !== "user") ||
      /^[\da-f]{32}$/.test(ban.subject.value)) &&
    (ban.action === "ban" ||
      ban.action === "challenge" ||
      ban.action === "captcha") &&
    text(ban.reason, 500) &&
    (ban.source === "auto" || ban.source === "manual") &&
    (ban.expiresAt === null || Number.isSafeInteger(ban.expiresAt)) &&
    text(ban.createdBy, 200, true) &&
    text(ban.rule, 200, true) &&
    text(ban.code, 200, true) &&
    text(ban.service, 200, true) &&
    (ban.country === undefined ||
      (typeof ban.country === "string" && /^[A-Z]{2}$/.test(ban.country))) &&
    (ban.asn === undefined ||
      (Number.isSafeInteger(ban.asn) &&
        ban.asn >= 0 &&
        ban.asn <= 4_294_967_295)) &&
    (ban.step === undefined ||
      (Number.isSafeInteger(ban.step) && ban.step >= 1 && ban.step <= 100)) &&
    (ban.profiles === undefined || isBanProfiles(ban.profiles));
  if (!ok) throw new ConfigError("security store: a malformed ban", { ban });
  const profiles = normalBanProfiles(ban.profiles);
  return Object.freeze({
    scope: ban.scope,
    subject: Object.freeze({
      type: ban.subject.type,
      value: ban.subject.value,
    }),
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
    ...(profiles === undefined ? {} : { profiles }),
  });
}

/** Checks a lift's author and time. */
export function checkLift(by: string, at: number): void {
  if (
    typeof by !== "string" ||
    by.length === 0 ||
    by.length > 200 ||
    !Number.isSafeInteger(at)
  ) {
    throw new ConfigError(
      "security store: a lift takes who (1 to 200 characters) and when (epoch ms)",
    );
  }
}

/** Whether `ban` is in force at `now`. */
export function banActive(ban: BanRecord, now: number): boolean {
  return (
    ban.liftedAt === null && (ban.expiresAt === null || ban.expiresAt > now)
  );
}

/** The text a merge orders descriptions by (the engine's `mergeBans` order). */
function banDescription(ban: BanInputRecord): string {
  return JSON.stringify([
    ban.reason,
    ban.rule ?? "",
    ban.code ?? "",
    ban.createdBy ?? "",
    ban.service ?? "",
  ]);
}

/**
 * `input` written over `existing` (the engine's merge): an
 * active record merges, a lifted or expired one starts again.
 */
export function mergeStoredBan(
  existing: BanRecord | undefined,
  input: BanInputRecord,
  now: number,
): BanRecord {
  const id = banId(input.scope, input.subject);
  // The subject's country and ASN: the newest known.
  const country = input.country ?? existing?.country;
  const asn = input.asn ?? existing?.asn;
  // The ladder's step: the highest reported while it stays in force.
  const step =
    existing !== undefined && banActive(existing, now)
      ? Math.max(existing.step ?? 0, input.step ?? 0) || undefined
      : input.step;
  const facts = {
    ...(country === undefined ? {} : { country }),
    ...(asn === undefined ? {} : { asn }),
    ...(step === undefined ? {} : { step }),
  };
  if (existing === undefined || !banActive(existing, now)) {
    return Object.freeze({
      ...input,
      ...facts,
      id,
      createdAt: now,
      updatedAt: now,
      count: (existing?.count ?? 0) + 1,
      revision: (existing?.revision ?? 0) + 1,
      liftedAt: null,
    });
  }
  // The profiles asked on: the union, or every request when either names none.
  const profiles = mergeBanProfiles(existing.profiles, input.profiles);
  // The description of a manual record wins over an automatic one, then the greater text.
  const inputWins =
    input.source !== existing.source
      ? input.source === "manual"
      : banDescription(input) > banDescription(existing);
  const describing = inputWins ? input : existing;
  return Object.freeze({
    scope: existing.scope,
    subject: existing.subject,
    action: strongerBanAction(input.action, existing.action),
    reason: describing.reason,
    source: describing.source,
    expiresAt:
      input.expiresAt === null || existing.expiresAt === null
        ? null
        : Math.max(input.expiresAt, existing.expiresAt),
    ...(describing.createdBy === undefined
      ? {}
      : { createdBy: describing.createdBy }),
    ...(describing.rule === undefined ? {} : { rule: describing.rule }),
    ...(describing.code === undefined ? {} : { code: describing.code }),
    ...(describing.service === undefined
      ? {}
      : { service: describing.service }),
    ...facts,
    ...(profiles === undefined ? {} : { profiles }),
    id,
    createdAt: existing.createdAt,
    updatedAt: now,
    count: existing.count + 1,
    revision: existing.revision + 1,
    liftedAt: null,
  });
}

/** A ban query, resolved. */
export interface ResolvedBanQuery {
  /** The page size. */
  readonly limit: number;
  /** The cursor, if any. */
  readonly cursor: string | undefined;
  /** The direction. */
  readonly direction: "asc" | "desc";
  /** The scopes, sorted and unique; `null` for any. */
  readonly scopes: readonly string[] | null;
  /** Active only, inactive only, or `null` for both. */
  readonly active: boolean | null;
  /** The subject kind, or `null` for any. */
  readonly kind: BanQuery["kind"] | null;
  /** The source, or `null` for any. */
  readonly source: BanQuery["source"] | null;
  /** The rule, or `null` for any. */
  readonly rule: string | null;
  /** The subject values, sorted and unique; `null` for any. */
  readonly values: readonly string[] | null;
  /** The order. */
  readonly sort: "id" | "created" | "expires";
}

/** Checks a ban query. */
export function resolveBanQuery(query: BanQuery): ResolvedBanQuery {
  const base = resolveQuery({
    limit: query.limit,
    ...(query.cursor === undefined ? {} : { cursor: query.cursor }),
    ...(query.direction === undefined ? {} : { direction: query.direction }),
  });
  let scopes: string[] | null = null;
  if (query.scopes !== undefined) {
    if (
      !Array.isArray(query.scopes) ||
      query.scopes.length === 0 ||
      query.scopes.length > MAX_AUDIT_SCOPES ||
      query.scopes.some((scope) => typeof scope !== "string" || scope === "")
    ) {
      throw new ConfigError(
        `security store: a ban query's scopes must be 1 to ${MAX_AUDIT_SCOPES} scope names`,
      );
    }
    scopes = [...new Set(query.scopes)].sort();
  }
  if (query.active !== undefined && typeof query.active !== "boolean") {
    throw new ConfigError(
      "security store: a ban query's active must be a boolean",
    );
  }
  if (
    query.kind !== undefined &&
    !["ip", "cidr", "user", "apiKey"].includes(query.kind)
  ) {
    throw new ConfigError(
      "security store: a ban query's kind must be ip, cidr, user or apiKey",
    );
  }
  if (
    query.source !== undefined &&
    query.source !== "auto" &&
    query.source !== "manual"
  ) {
    throw new ConfigError(
      "security store: a ban query's source must be auto or manual",
    );
  }
  if (
    query.rule !== undefined &&
    (typeof query.rule !== "string" ||
      query.rule === "" ||
      query.rule.length > 200)
  ) {
    throw new ConfigError(
      "security store: a ban query's rule must be 1 to 200 characters",
    );
  }
  let values: string[] | null = null;
  if (query.values !== undefined) {
    if (
      !Array.isArray(query.values) ||
      query.values.length === 0 ||
      query.values.length > MAX_BAN_SEARCH_VALUES ||
      query.values.some(
        (value) =>
          typeof value !== "string" || value === "" || value.length > 512,
      )
    ) {
      throw new ConfigError(
        `security store: a ban query's values must be 1 to ${MAX_BAN_SEARCH_VALUES} subject values`,
      );
    }
    values = [...new Set(query.values)].sort();
  }
  const sort = query.sort ?? "id";
  if (sort !== "id" && sort !== "created" && sort !== "expires") {
    throw new ConfigError(
      "security store: a ban query's sort must be id, created or expires",
    );
  }
  return {
    limit: base.limit,
    cursor: base.cursor,
    direction: base.direction,
    scopes,
    active: query.active ?? null,
    kind: query.kind ?? null,
    source: query.source ?? null,
    rule: query.rule ?? null,
    values,
    sort,
  };
}

/** A permanent ban's expiry as an `expires` sort reads it: after every timed one. */
export const PERMANENT_SORT_KEY = Number.MAX_SAFE_INTEGER;

/** What `ban` sorts by under `sort`, besides its id; `undefined` under `id`. */
export function banSortKey(
  ban: BanRecord,
  sort: ResolvedBanQuery["sort"],
): number | undefined {
  if (sort === "created") return ban.createdAt;
  if (sort === "expires") return ban.expiresAt ?? PERMANENT_SORT_KEY;
  return undefined;
}

/** Whether `ban` passes `query`'s filters at `now` (not its cursor). */
export function banMatches(
  ban: BanRecord,
  query: ResolvedBanQuery,
  now: number,
): boolean {
  return (
    (query.scopes === null || query.scopes.includes(ban.scope)) &&
    (query.active === null || banActive(ban, now) === query.active) &&
    (query.kind === null || ban.subject.type === query.kind) &&
    (query.source === null || ban.source === query.source) &&
    (query.rule === null || ban.rule === query.rule) &&
    (query.values === null || query.values.includes(ban.subject.value))
  );
}

/** Orders bans as `query` walks them (its sort key, then its id). */
export function compareBans(
  query: ResolvedBanQuery,
): (a: BanRecord, b: BanRecord) => number {
  const sign = query.direction === "desc" ? -1 : 1;
  return (a, b) => {
    const ka = banSortKey(a, query.sort) ?? 0;
    const kb = banSortKey(b, query.sort) ?? 0;
    if (ka !== kb) return (ka < kb ? -1 : 1) * sign;
    return (a.id < b.id ? -1 : a.id > b.id ? 1 : 0) * sign;
  };
}

/** The walk a ban cursor is bound to: its order and every filter. */
function banWalk(query: ResolvedBanQuery): string[] {
  const digest = (parts: readonly string[] | null) =>
    parts === null
      ? ""
      : new Bun.CryptoHasher("sha256").update(parts.join("\n")).digest("hex");
  return [
    query.direction,
    String(query.active),
    digest(query.scopes),
    query.sort,
    query.kind ?? "",
    query.source ?? "",
    query.rule ?? "",
    digest(query.values),
  ];
}

/** The cursor after `ban` in `query`'s walk. */
export function banCursor(query: ResolvedBanQuery, ban: BanRecord): string {
  const key = banSortKey(ban, query.sort);
  return encodePageCursor(
    "sb2.",
    "bans",
    banWalk(query),
    key === undefined ? [ban.id] : [key, ban.id],
  );
}

/** Where a ban cursor stands: the sort key (absent under `id`) and the id; a `ConfigError` for a cursor of another walk. */
export function banPosition(
  query: ResolvedBanQuery,
): { readonly key?: number; readonly id: string } | undefined {
  if (query.cursor === undefined) return undefined;
  if (query.sort === "id") {
    const [id] = decodePageCursor(
      query.cursor,
      "sb2.",
      "bans",
      banWalk(query),
      ["string"],
    );
    return { id: cursorString(id) };
  }
  const [key, id] = decodePageCursor(
    query.cursor,
    "sb2.",
    "bans",
    banWalk(query),
    ["number", "string"],
  );
  return { key: cursorNumber(key), id: cursorString(id) };
}

/** Whether `ban` comes after `position` in `query`'s walk. */
export function banAfter(
  ban: BanRecord,
  query: ResolvedBanQuery,
  position: { readonly key?: number; readonly id: string },
): boolean {
  const desc = query.direction === "desc";
  const key = banSortKey(ban, query.sort);
  if (key !== undefined && position.key !== undefined && key !== position.key) {
    return desc ? key < position.key : key > position.key;
  }
  return desc ? ban.id < position.id : ban.id > position.id;
}

/** The cursor after checkpoint `n`. */
export function checkpointCursor(direction: string, n: number): string {
  return encodePageCursor("sc1.", "checkpoints", [direction], [n]);
}

/** The checkpoint number a cursor names. */
export function checkpointPosition(
  cursor: string | undefined,
  direction: string,
): number | undefined {
  if (cursor === undefined) return undefined;
  const [n] = decodePageCursor(
    cursor,
    "sc1.",
    "checkpoints",
    [direction],
    ["number"],
  );
  return cursorNumber(n);
}

/** Checks a ban purge's query. */
export function checkBanPurge(query: BanPurgeQuery): BanPurgeQuery {
  if (
    typeof query !== "object" ||
    query === null ||
    (query.source !== "auto" && query.source !== "manual") ||
    !Number.isSafeInteger(query.before) ||
    !Number.isSafeInteger(query.limit) ||
    query.limit < 1 ||
    query.limit > MAX_PAGE_LIMIT
  ) {
    throw new ConfigError(
      `security store: a ban purge takes a source (auto, manual), before (epoch ms) and a limit of 1 to ${MAX_PAGE_LIMIT}`,
    );
  }
  return query;
}

/** When `ban` ended (lifted, or expired), or `null` while it may still be in force. */
export function banEnd(ban: BanRecord): number | null {
  return ban.liftedAt ?? ban.expiresAt;
}
