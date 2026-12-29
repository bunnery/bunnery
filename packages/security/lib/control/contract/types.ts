/**
 * The management API's wire types: what each
 * route takes and answers, browser-safe and import-free, for the UI and
 * any typed client. The server's schemas are checked against them.
 */
import type {
  SecurityAlertKind,
  SecurityApiErrorCode,
  SecurityApiPermission,
  SecurityLiveEventName,
  SecurityRole,
} from "./constants";
import type { SecurityEventViewDto } from "./live";
import type { JsonObject, JsonValue } from "@bunnery/contract";

/**
 * A policy's scope: `global`, `group:<id>` or `service:<id>`.
 */
export type PolicyScopeId = string;

/** A page of a list: keyset, with an opaque cursor bound to its walk. */
export interface PageDto<T> {
  /** The items, in order. */
  readonly items: readonly T[];
  /** The next page's cursor; absent on the last. */
  readonly next?: string;
  /** About how many the walk has, where that is cheap. */
  readonly totalEstimate?: number;
}

/** A problem answer (RFC 9457), as every refusal and error is sent. */
export interface ProblemDto {
  /** `urn:bun-security:problem:<code>`. */
  readonly type: string;
  /** A short summary. */
  readonly title: string;
  /** The HTTP status. */
  readonly status: number;
  /** The machine-readable code. */
  readonly code: SecurityApiErrorCode;
  /** What went wrong, for a person, in English. */
  readonly detail?: string;
  /**
   * The values `detail` names, under stable names, so a client can word the
   * problem in another language from `code` and these: `{ kind: "service",
   * id: "billing" }` for `service "billing" was not found`. Absent when the
   * detail names no value. Each code's names are in the package's README.
   */
  readonly params?: Readonly<Record<string, string | number | boolean>>;
  /** The request's issues, for `invalid_request` and `invalid_policy`. */
  readonly issues?: readonly {
    readonly message: string;
    readonly path: readonly (string | number)[];
  }[];
  /** Where to send the operator for a fresh second factor, for `step_up_required`. */
  readonly stepUpUrl?: string;
  /** The current state of what the request raced, for `conflict`. */
  readonly current?: JsonValue;
  /** The dangerous changes found, for `confirmation_required` and `approval_required`. */
  readonly dangerous?: readonly string[];
  /** How many more tries unlock the session, for `unlock_failed`; the last wrong one signs the operator out. */
  readonly attemptsLeft?: number;
  /** The partner clients that rely on what a change would remove (at most 20), for `partner_certificate_source_in_use`. */
  readonly clients?: readonly string[];
}

/** A service. */
export interface ServiceDto {
  /** Its id: letters, digits, `_`, `.` and `-`. */
  readonly id: string;
  /** Its display name. */
  readonly name: string;
  /** The groups it belongs to, outermost policy first. */
  readonly groups: readonly string[];
  /** Its environment (`production`, `staging`, …); `production` makes some changes dangerous. */
  readonly environment: string;
  /** The hosts it answers on. */
  readonly hosts: readonly string[];
  /** Its topology: `a`, `b` or `c`. */
  readonly topology: "a" | "b" | "c";
  /** Free-form labels. */
  readonly labels: Readonly<Record<string, string>>;
  /** Whether every change to its policy needs a step-up. */
  readonly requireStepUp: boolean;
  /** Its revision, for the next write. */
  readonly revision: number;
  /** When it was last written, epoch milliseconds. */
  readonly updatedAt: number;
}

/** What `POST /services` and `PUT /services/:id` take. */
export interface ServiceInput {
  /** The service's id (create only; the path's on update). */
  readonly id?: string;
  /** Its display name. */
  readonly name: string;
  /** Its groups. Default none. */
  readonly groups?: readonly string[];
  /** Its environment. Default `production`. */
  readonly environment?: string;
  /** Its hosts. Default none. */
  readonly hosts?: readonly string[];
  /** Its topology. Default `a`. */
  readonly topology?: "a" | "b" | "c";
  /** Its labels. Default none. */
  readonly labels?: Readonly<Record<string, string>>;
  /** Whether its changes need a step-up. Default `false`. */
  readonly requireStepUp?: boolean;
  /** The revision read (update only); a stale one is a `409`. */
  readonly revision?: number;
}

/** A group of services. */
export interface GroupDto {
  /** Its id. */
  readonly id: string;
  /** Its display name. */
  readonly name: string;
  /** Its parent group, or `null` at the top; groups nest at most 4 deep. */
  readonly parent: string | null;
  /** Free-form labels. */
  readonly labels: Readonly<Record<string, string>>;
  /** Its revision. */
  readonly revision: number;
  /** When it was last written. */
  readonly updatedAt: number;
}

/** What `POST /groups` and `PUT /groups/:id` take. */
export interface GroupInput {
  /** Its id (create only). */
  readonly id?: string;
  /** Its display name. */
  readonly name: string;
  /** Its parent. Default none. */
  readonly parent?: string | null;
  /** Its labels. */
  readonly labels?: Readonly<Record<string, string>>;
  /** The revision read (update only). */
  readonly revision?: number;
}

/** A sibling service's identity: who may call with a token or a client certificate. */
export interface ServiceIdentityDto {
  /** The calling service's id (`billing-api`). */
  readonly id: string;
  /** The token's verifier: `sha256:<hex>`, or several during a rotation. Never the token. Absent for a service known by its certificate alone. */
  readonly verifier?: string | readonly string[];
  /** Its client certificates' thumbprints, each `x5t#S256:<43 base64url>`; absent for a service known by its token alone. */
  readonly certificate?: readonly string[];
  /** Whether its forwarded end-user address is believed. */
  readonly forwardsClientIp: boolean;
  /** What it is exempt from (`lists`, `bans`, `countedRules`, `globalLimits`). */
  readonly exempt: readonly string[];
  /** The services it may call; empty for every service. */
  readonly services: readonly string[];
  /** Its revision. */
  readonly revision: number;
  /** When it was last written. */
  readonly updatedAt: number;
}

/** What `POST /service-identities` and `PUT /service-identities/:id` take. */
export interface ServiceIdentityInput {
  /** The calling service's id (create only). */
  readonly id?: string;
  /** The token's verifier, `sha256:<hex>`, or several. This, `certificate` or both. */
  readonly verifier?: string | readonly string[];
  /** Its client certificates' thumbprints, each `x5t#S256:<43 base64url>`, 1 to 4. This, `verifier` or both. */
  readonly certificate?: readonly string[];
  /** Whether its forwarded address is believed. Default `false`. */
  readonly forwardsClientIp?: boolean;
  /** Its exemptions. Default the engine's. */
  readonly exempt?: readonly string[];
  /** The services it may call. Default every service. */
  readonly services?: readonly string[];
  /** The revision read (update only). */
  readonly revision?: number;
}

/** A scope's draft policy: edits not yet published. */
export interface PolicyDraftDto {
  /** The draft policy: a partial policy, layered over the scopes above it. */
  readonly policy: Readonly<JsonObject>;
  /** The head version it was based on (`null`: none yet). */
  readonly baseHead: string | null;
  /** Its revision, for the next save. */
  readonly revision: number;
  /** Who saved it last. */
  readonly updatedBy: string;
  /** When. */
  readonly updatedAt: number;
  /**
   * The account ids typed in the saved draft's `lists`, each now stored as
   * its key (`userHash`, `apiKeyHash`): in `PUT /policies/:scope/draft`'s
   * answer only, when it keyed any, and never stored, audited or sent again.
   */
  readonly entered?: readonly EnteredListEntryDto[];
}

/**
 * One list entry whose account id the control plane keyed when a draft was
 * saved: where it is and what was typed (exactly one of `user`, `apiKey`).
 */
export interface EnteredListEntryDto {
  /**
   * Where the id was typed: `lists` (absent, the default), a canary
   * (`deception.canaries`) or a request rule's condition
   * (`requestRules.rules`).
   */
  readonly section?: "canaries" | "requestRules";
  /** The index in that section: `lists`, `deception.canaries` or `requestRules.rules`. */
  readonly index: number;
  /** For a rule's condition: the condition's path in the policy (`requestRules.rules[2].when.any[0]`). */
  readonly path?: string;
  /** The user id typed; the entry holds its key as `userHash`. */
  readonly user?: string;
  /** The API key id typed; the entry holds its key as `apiKeyHash`. */
  readonly apiKey?: string;
}

/** `GET /policies/:scope`: a scope's draft and head. */
export interface PolicyDto {
  /** The scope. */
  readonly scope: PolicyScopeId;
  /** The draft, if one is open. */
  readonly draft: PolicyDraftDto | null;
  /** The published head, if any. */
  readonly head: { readonly id: string; readonly number: number } | null;
}

/** What `PUT /policies/:scope/draft` takes. */
export interface PolicyDraftInput {
  /** The draft policy. */
  readonly policy: Readonly<JsonObject>;
  /** The draft's revision read (`null`: no draft yet); a stale one is a `409`. */
  readonly revision: number | null;
}

/** A published version of a scope's policy. */
export interface PolicyVersionDto {
  /** The scope. */
  readonly scope: PolicyScopeId;
  /** The version's id (`pv_…`). */
  readonly id: string;
  /** Its number in the scope. */
  readonly number: number;
  /** The policy as published. */
  readonly policy: Readonly<JsonObject>;
  /** When. */
  readonly createdAt: number;
  /** Who. */
  readonly createdBy: string | null;
  /** Why. */
  readonly message: string | null;
  /** `published` (the head) or `superseded`. */
  readonly status: "published" | "superseded";
}

/** One difference between two policies. */
export interface PolicyChangeDto {
  /** Where, as a path (`limits[id=per-ip].limit`). */
  readonly path: string;
  /** The value before (absent: added). */
  readonly before?: JsonValue;
  /** The value after (absent: removed). */
  readonly after?: JsonValue;
}

/** `GET /policies/:scope/diff`. */
export interface PolicyDiffDto {
  /** What the diff is from: a version id, `head` or `draft`; for an approval's, the head it expects, or `none`. */
  readonly from: string;
  /** What it is to (`approval:<id>` for an approval's). */
  readonly to: string;
  /** The differences. */
  readonly changes: readonly PolicyChangeDto[];
}

/** What `POST /policies/:scope/publish` takes. */
export interface PublishInput {
  /** The head the draft was based on (`null`: none yet); a moved head is a `409`. */
  readonly expectedHead: string | null;
  /** Why, in a line. */
  readonly message?: string;
  /** The scope's name, typed, confirming a dangerous change when approvals are off. */
  readonly confirm?: string;
  /** Publish at once and open a mandatory review. */
  readonly emergency?: boolean;
}

/** What `POST /policies/:scope/rollback` takes. */
export interface RollbackInput extends PublishInput {
  /** The version whose content is published again. */
  readonly versionId: string;
}

/** A recompiled bundle, as a publish reports it. */
export interface CompiledBundleDto {
  /** The service. */
  readonly service: string;
  /** Its new bundle version. */
  readonly version: number;
}

/** What a publish (or rollback, or an approval carrying one) answers. */
export interface PublishResultDto {
  /** The version published. */
  readonly version: PolicyVersionDto;
  /** The bundles recompiled for it. */
  readonly bundles: readonly CompiledBundleDto[];
  /** The review an emergency publish opened. */
  readonly review?: ApprovalDto;
}

/** `GET /services/:id/effective`: the merged policy and each field's origin. */
/** `GET /groups/:id/effective`: a group's effective policy (global's and its ancestors' heads merged down to its own). */
export interface GroupEffectivePolicyDto {
  /** The group. */
  readonly group: string;
  /** The versions merged, global's first (a scope without one is left out). */
  readonly policyVersions: readonly string[];
  /** The merged policy. */
  readonly policy: Readonly<JsonObject>;
  /** Each field's path → the scope it comes from. */
  readonly origins: Readonly<Record<string, PolicyScopeId>>;
  /**
   * Each locked item's path (as in {@link origins}) → the scope that locked
   * it. A scope below that one cannot override or disable it; the
   * locking scope itself still can.
   */
  readonly locked: Readonly<Record<string, PolicyScopeId>>;
}

export interface EffectivePolicyDto {
  /** The service. */
  readonly service: string;
  /** The versions merged, outermost first. */
  readonly policyVersions: readonly string[];
  /** The effective policy. */
  readonly policy: Readonly<JsonObject>;
  /** Where each field came from: a path to a scope (`limits[id=per-ip]` → `group:payments`). */
  readonly origins: Readonly<Record<string, PolicyScopeId>>;
  /**
   * Each locked item's path (as in {@link origins}) → the scope that locked
   * it. A scope below that one cannot override or disable it; the
   * locking scope itself still can.
   */
  readonly locked: Readonly<Record<string, PolicyScopeId>>;
}

/** An approval: a change waiting for a second operator. */
export interface ApprovalDto {
  /** Its id. */
  readonly id: string;
  /** What it would do. */
  readonly action:
    | "policy.publish"
    | "policy.rollback"
    | "roleBinding.create"
    | "roleBinding.delete"
    | "serviceIdentity.put"
    | "serviceIdentity.delete"
    | "bans.lift"
    | "sessionPolicy.update"
    | "partnerSettings.update";
  /** The scope it acts on. */
  readonly scope: PolicyScopeId;
  /** `pending`; `review` after an emergency publish; then `approved`, `rejected`, `expired` or `stale`. */
  readonly status:
    "pending" | "review" | "approved" | "rejected" | "expired" | "stale";
  /** Who asked. */
  readonly author: string;
  /** Who acted on the author's behalf when it opened (an admin impersonating them), recorded then; `null` when no one did, or on an approval opened before 3.4.0. */
  readonly authorRealActor: {
    readonly id: string;
    readonly name?: string;
  } | null;
  /** When. */
  readonly createdAt: number;
  /** When a pending approval expires (24 hours by default). */
  readonly expiresAt: number;
  /** Who decided, once decided. */
  readonly decidedBy: string | null;
  /** Who acted on the decider's behalf, recorded when it was decided; `null` when no one did, before a decision, or on one decided before 3.4.0. */
  readonly decidedByRealActor: {
    readonly id: string;
    readonly name?: string;
  } | null;
  /** When. */
  readonly decidedAt: number | null;
  /** The decider's reason. */
  readonly reason: string | null;
  /** Why it needs an approval: the dangerous changes found, or `step-up unavailable`. */
  readonly dangerous: readonly string[];
  /** A summary of the change (its message, the version rolled back to, the binding). */
  readonly summary: Readonly<JsonObject>;
  /** Its revision. */
  readonly revision: number;
}

/** What `POST /approvals/:id/approve` and `/reject` take. */
export interface ApprovalDecisionInput {
  /** The approval's revision read. */
  readonly revision: number;
  /** Why. */
  readonly reason?: string;
}

/** A role bound to an operator on a scope. */
export interface RoleBindingDto {
  /** Its id. */
  readonly id: string;
  /** The operator's id. */
  readonly operator: string;
  /** The role. */
  readonly role: SecurityRole;
  /** The scope it applies to (and every scope below it). */
  readonly scope: PolicyScopeId;
  /** Who bound it. */
  readonly createdBy: string;
  /** When. */
  readonly createdAt: number;
  /** Its revision. */
  readonly revision: number;
}

/** What `POST /role-bindings` takes. */
export interface RoleBindingInput {
  /** The operator's id. */
  readonly operator: string;
  /** The role. */
  readonly role: SecurityRole;
  /** The scope. */
  readonly scope: PolicyScopeId;
}

/** What `POST /operators/lookup` takes. */
export interface OperatorLookupInput {
  /** The operator ids to name: from 1 to `OPERATOR_LOOKUP_MAX_IDS`, each from 1 to 200 characters; repeats are answered once. */
  readonly ids: readonly string[];
  /** The scope `operators:read` is checked on. Default `global`. */
  readonly scope?: PolicyScopeId;
}

/** `POST /operators/lookup`: each operator asked about, by display name. */
export interface OperatorLookupDto {
  /** One per distinct id, in the order asked. */
  readonly operators: readonly {
    /** The operator's id. */
    readonly id: string;
    /** Their display name; `null` when the host has none for them, or names no one but the caller. */
    readonly name: string | null;
  }[];
}

/** `GET /operators/me`. */
export interface OperatorDto {
  /** The operator's id, from `authenticate`. */
  readonly id: string;
  /** Their display name, when the host gave one. */
  readonly name: string | null;
  /** The person acting on their behalf for this request (an admin impersonating them), from `authenticate`; `null` when it is the operator themselves. */
  readonly realActor: { readonly id: string; readonly name?: string } | null;
  /** Their roles: from bindings, or `owners`. Empty under a host's own `authorize`. A break-glass session holds none: see {@link OperatorDto.breakGlass}. */
  readonly roles: readonly {
    readonly role: SecurityRole;
    readonly scope: PolicyScopeId;
    readonly source: "binding" | "owners";
  }[];
  /**
   * Whether this is a break-glass session, which acts as owner on global
   * whatever `roles` says, under the built-in roles and a host's own
   * `authorize` alike; `false` for every other operator.
   */
  readonly breakGlass: boolean;
  /**
   * The request's client address as this API sees it (under its trust-proxy
   * rules), canonical; `null` when it has none. The manual-ban form warns
   * before banning a range that holds it.
   */
  readonly address: string | null;
}

/** `GET /meta`. */
export interface SecurityApiMetaDto {
  /** {@link SECURITY_API_PROTOCOL_VERSION}. */
  readonly protocolVersion: number;
  /** @bunnery/security's release (its package's version); the managed rule set ships with it. */
  readonly version: string;
  /** Where the API is mounted. */
  readonly basePath: string;
  /** The CSRF header mutations carry, or `null` with the check off. */
  readonly csrfHeader: string | null;
  /** How destructive changes are guarded. */
  readonly stepUp: "hook" | "approvals" | "none";
  /** `off` or `two-person`. */
  readonly approvals: "off" | "two-person";
  /** The bundle signing key in use (its id), for agents' configuration. */
  readonly signingKeyId: string;
  /** Whether role bindings are the built-in RBAC's (`false` under a host's own `authorize`). */
  readonly builtInRbac: boolean;
  /** Whether the break-glass account is configured (`POST /break-glass/session` is served). */
  readonly breakGlass: boolean;
  /** Whether an idle timeout can be turned on: the host can end a session (`sessions`). */
  readonly sessions: boolean;
  /** Whether partner clients are managed here (`/partners/*` is served). */
  readonly partners: boolean;
  /** The store's name and whether it is durable. */
  readonly store: { readonly name: string; readonly durable: boolean };
  /** Whether `POST /operators/lookup` can name operators other than the caller: the host gave `operatorNames`. */
  readonly operatorNames: boolean;
}

/** `GET /meta/permissions`: what the caller may do on a scope. */
export interface SecurityApiPermissionsDto {
  /** The scope asked about. */
  readonly scope: PolicyScopeId;
  /** Each permission, allowed or not. */
  readonly permissions: Readonly<Record<SecurityApiPermission, boolean>>;
}

/** One event on `GET /live`. */
export interface SecurityLiveEventDto {
  /** Its name. */
  readonly event: SecurityLiveEventName;
  /** The scope it concerns. */
  readonly scope: PolicyScopeId;
  /** What happened. */
  readonly data: Readonly<JsonObject>;
  /** When, epoch milliseconds. */
  readonly at: number;
}

/** Who an audit entry names. */
export interface AuditActorDto {
  /** The operator's id, `break-glass`, an agent's id, or `system` (a host's own call, a purge). */
  readonly id: string;
  /** What kind of actor. */
  readonly kind: "operator" | "break-glass" | "agent" | "system";
  /** The person acting on the operator's behalf (an admin impersonating them), when there was one; absent otherwise. */
  readonly realActor?: { readonly id: string; readonly name?: string };
}

/** Where an intent's change was to land, so a missing "done" can be reconciled. */
export interface AuditTargetDto {
  /** A document kind (`service`, `policyDraft`, …), or `version` for a policy version. */
  readonly kind: string;
  /** Its id (a version's id for `version`). */
  readonly id: string;
  /** The scope, for a version. */
  readonly scope?: string;
  /** The revision it would have once written; absent for a delete or a version. */
  readonly revision?: number;
  /** Whether the change deletes it. */
  readonly deleted?: boolean;
}

/**
 * One audit entry. A change is two: an `intent`
 * appended before it, and a `done` naming the intent after it; an `event`
 * (a break-glass login, an export, a purge) stands alone.
 */
export interface AuditEntryDto {
  /** Its number in the chain. */
  readonly n: number;
  /** When, epoch milliseconds. */
  readonly at: number;
  /** `SHA-256(prevHash || canonical JSON of entry)`, hex. */
  readonly hash: string;
  /** The entry before it's hash. */
  readonly prevHash: string;
  /** Who. */
  readonly actor: string;
  /** What (`service.put`, `policy.publish`, `approval.approve`, `breakGlass.login`, …). */
  readonly action: string;
  /** The scope it acted on. */
  readonly scope: string;
  /** `intent`, `done` or `event`. */
  readonly phase: "intent" | "done" | "event";
  /**
   * For an intent: `done` when its done entry exists; otherwise, reconciled
   * against the store, `completed-unconfirmed` (the change is there) or
   * `not-applied` (it is not). Never tampering.
   */
  readonly status?: "done" | "completed-unconfirmed" | "not-applied";
  /** The entry as hashed: actor, address, session, request id, permission, step-up, approval, target, before and after or a diff, outcome. */
  readonly entry: Readonly<JsonObject>;
}

/** A signed checkpoint of the chain. */
export interface AuditCheckpointDto {
  /** The entry it covers. */
  readonly n: number;
  /** That entry's hash. */
  readonly hash: string;
  /** When it was signed. */
  readonly at: number;
  /** The audit key's id. */
  readonly keyId: string;
  /** The Ed25519 signature, base64. */
  readonly signature: string;
}

/** Where `verify` found the chain broken. */
export interface AuditProblemDto {
  /** The first entry (or checkpoint) affected. */
  readonly n: number;
  /**
   * `hash-mismatch` (an entry edited), `gap` (one deleted), `order` (moved
   * or reordered), `anchor` (the oldest retained entry not covered by a
   * checkpoint), `truncated` (the end cut off), `checkpoint-signature` (a
   * forged checkpoint), `checkpoint-mismatch` (a checkpoint disagreeing
   * with the chain).
   */
  readonly reason:
    | "hash-mismatch"
    | "gap"
    | "order"
    | "anchor"
    | "truncated"
    | "checkpoint-signature"
    | "checkpoint-mismatch";
  /** What was found, for a person. */
  readonly detail: string;
  /** Where the checkpoint came from, for a checkpoint problem: `store` or a sink's name. */
  readonly source?: string;
}

/** `GET /audit/verify`: the chain recomputed and its checkpoints checked. */
export interface AuditVerifyDto {
  /** No problem found. */
  readonly ok: boolean;
  /** Entries checked. */
  readonly checked: number;
  /** The oldest retained entry's number, `null` with none. */
  readonly first: number | null;
  /** The last entry's number, `null` with none. */
  readonly last: number | null;
  /** Checkpoints checked, and the latest one's number. */
  readonly checkpoints: {
    readonly checked: number;
    readonly latest: number | null;
  };
  /** The external sinks: `none-configured`, `checked` (one or more read back), or `write-only` (none readable). */
  readonly external: "none-configured" | "checked" | "write-only";
  /** Every problem, the first one first. */
  readonly problems: readonly AuditProblemDto[];
  /** Intents with no done entry, reconciled against the store (never tampering). */
  readonly unconfirmed: readonly {
    readonly n: number;
    readonly action: string;
    readonly scope: string;
    readonly status: "completed-unconfirmed" | "not-applied";
  }[];
}

/** An alert raised through `onAlert`. */
export interface SecurityAlertDto {
  /** Which. */
  readonly kind: SecurityAlertKind;
  /** How bad. */
  readonly severity: "info" | "warning" | "critical";
  /** What happened, for a person. */
  readonly message: string;
  /** When, epoch milliseconds. */
  readonly at: number;
  /** Details: the scope, the audit entry's number, the sink. */
  readonly detail: Readonly<JsonObject>;
}

/** What `POST /break-glass/session` takes. */
export interface BreakGlassLoginInput {
  /** The break-glass password. */
  readonly password: string;
  /** The current TOTP code. */
  readonly code: string;
}

/** What `POST /break-glass/session` answers. */
export interface BreakGlassSessionDto {
  /** The token, to send in `x-bun-security-break-glass`. */
  readonly token: string;
  /** When it expires, epoch milliseconds (15 minutes). */
  readonly expiresAt: number;
  /** The header to send it in. */
  readonly header: string;
}

/**
 * An agent's state, as the control plane computes it. `unreadable`: its
 * key's sealed secret does not open (the store's sealing key changed or was
 * lost), so its requests are refused until its secret is rotated.
 */
export type AgentStatus =
  | "never-seen"
  | "ok"
  | "late"
  | "offline"
  | "signature-failing"
  | "revoked"
  | "unreadable";

/** An agent: its key's record and its health. Never its secret. */
export interface AgentDto {
  /** Its id, sent in `x-bun-security-agent`. */
  readonly id: string;
  /** The service it serves. */
  readonly service: string;
  /** Its display name. */
  readonly name: string;
  /** When its key was made, and by whom. */
  readonly createdAt: number;
  /** The operator who made it. */
  readonly createdBy: string;
  /** When its key was last rotated. */
  readonly rotatedAt: number | null;
  /** Until when the replaced secret is still accepted (the agent's first request with the new one ends it). */
  readonly previousAcceptedUntil: number | null;
  /** When it was revoked. */
  readonly revokedAt: number | null;
  /** Its state now: `late` after 3 missed heartbeats, `offline` after 10; `unreadable` when its key's secret does not open. */
  readonly status: AgentStatus;
  /** Its last heartbeat, epoch ms. */
  readonly lastSeen: number | null;
  /** What its last heartbeat said. */
  readonly reported: {
    readonly agentVersion: string;
    readonly bundleVersion: number | null;
    readonly bundleKeyId: string | null;
    readonly bundleExpired: boolean;
    readonly banSeq: string;
    readonly banCount: number;
    readonly health: "ok" | "signature-failing";
    readonly lastError?: string;
    /** The engine's IP feeds: size, last refresh, last attempt, last failure; at most 32. */
    readonly intel?: {
      readonly feeds: readonly {
        readonly id: string;
        readonly size: number;
        readonly refreshedAt: number | null;
        readonly attemptedAt: number | null;
        readonly error?: string;
      }[];
    };
    /**
     * The engine's crawler conflicts: each an
     * allowed crawler, the refusing list entry (its key, as the effective
     * policy's `lists[id=<key>]` names it) or manual ban (its id) covering
     * its published ranges, and one range covered; at most 32, and how many
     * the engine found. Absent from an older agent.
     */
    readonly crawlers?: {
      readonly conflicts: readonly {
        readonly crawler: string;
        readonly entry?: string;
        readonly ban?: string;
        readonly range: string;
      }[];
      readonly total: number;
    };
    /**
     * The engine's CAPTCHA providers: each its name, what it is, what its
     * answers carry, and its breaker in that process; at most 32. Absent
     * from an engine with none or an older agent.
     */
    readonly captcha?: {
      readonly providers: readonly {
        readonly provider: string;
        readonly kind: string;
        readonly score: boolean;
        readonly action: boolean;
        readonly state: "up" | "down" | "trial";
        readonly failures: number;
        readonly downUntil: number | null;
        readonly lastUnavailableAt: number | null;
        readonly lastError?: string;
      }[];
    };
    /** The engine's warnings in force: kind, since, share; at most 16. */
    readonly warnings?: readonly {
      readonly kind: string;
      readonly since: number;
      readonly share?: number;
    }[];
    /** Ban reports the agent dropped since its previous heartbeat (past its rate cap, or unsendable); absent from an older agent. */
    readonly bansDropped?: number;
  } | null;
  /**
   * The client certificates its signed requests must also arrive with,
   * each `x5t#S256:<43 base64url>`; absent when its key is not bound to one.
   */
  readonly certificate?: readonly string[];
  /** The record's revision, for rotate and revoke. */
  readonly revision: number;
}

/** `POST /agents`'s body. */
export interface AgentCreateInput {
  /** Its id (`[\w-]{1,64}`); made up when absent. */
  readonly id?: string;
  /** The service it serves. */
  readonly service: string;
  /** A display name. Default its id. */
  readonly name?: string;
  /**
   * Binds its key to client certificates: each `x5t#S256:` and the
   * certificate's SHA-256 in 43 base64url characters, 1 to 4 (two during a
   * rotation). Its signed requests are then refused unless they also arrive
   * with one of them, as `clientCertificate(req)` of `@bunnery/common/mtls`
   * reports it (behind a proxy, or through `serveMtls()`). Default: none.
   */
  readonly certificate?: readonly string[];
}

/** What creating or rotating answers: the agent and its secret, shown this once. */
export interface AgentSecretDto {
  /** The agent. */
  readonly agent: AgentDto;
  /** Its HMAC secret: configure the agent with it; it is never shown again. */
  readonly secret: string;
}

/** A ban, as the API answers it. */
export interface BanDto {
  /** Its id. */
  readonly id: string;
  /** Where it applies. */
  readonly scope: PolicyScopeId;
  /** What it refuses; an API key's or a user's `value` is its HMAC under the fleet's secret, never the id. */
  readonly subject: {
    readonly type: "ip" | "cidr" | "user" | "apiKey";
    readonly value: string;
  };
  /** `ban`, `challenge` or `captcha` (the subject's requests are asked for a CAPTCHA token). */
  readonly action: "ban" | "challenge" | "captcha";
  /** Why. */
  readonly reason: string;
  /** `manual` or `auto`. */
  readonly source: "auto" | "manual";
  /** When it (last) started. */
  readonly createdAt: number;
  /** When it ends; `null` until lifted. */
  readonly expiresAt: number | null;
  /** Who wrote it. */
  readonly createdBy?: string;
  /** The rule of an automatic ban. */
  readonly rule?: string;
  /** How many times it was written. */
  readonly count: number;
  /** When it was lifted. */
  readonly liftedAt: number | null;
  /** Who lifted it. */
  readonly liftedBy?: string;
  /** Whether it is in force now. */
  readonly active: boolean;
  /** Its revision. */
  readonly revision: number;
  /** What the operator typed, in the answer to `POST /bans` only (an API key's or a user's subject is its HMAC, never the id). */
  readonly entered?: { readonly apiKey?: string; readonly user?: string };
  /** The subject's country when the ban was written (ISO 3166-1 alpha-2), from its latest event; absent when none was known. */
  readonly country?: string;
  /** The subject's autonomous system number when the ban was written, from its latest event; absent when none was known. */
  readonly asn?: number;
  /** The escalation ladder's step that wrote an automatic ban (1 for the lowest), as its agent reported it. */
  readonly step?: number;
  /**
   * The route profiles a `captcha` ban asks on (`["login"]`), sorted: a
   * CAPTCHA rule that names a profile writes it. Absent, it applies to every
   * request of the subject; a `ban` or `challenge` applies everywhere
   * whatever it says.
   */
  readonly profiles?: readonly string[];
}

/** `GET /bans/:id`: a ban with what explains it. */
export interface BanDetailDto {
  /** The ban. */
  readonly ban: BanDto;
  /** Its audit entries (created, extended, widened, lifted), newest first, at most 50. */
  readonly history: readonly AuditEntryDto[];
  /** Whether it has more audit entries than `history` holds. */
  readonly historyTruncated: boolean;
  /**
   * The subject's latest events before the ban started, newest first, at
   * most 20: what led to it. Absent without `analytics:read` on the ban's
   * scope (and `events:read` for an account subject).
   */
  readonly events?: readonly SecurityEventViewDto[];
  /** The subject's events since the ban started, counted to at most 1,000; absent with `events`. */
  readonly hitsSince?: number;
  /** Whether `hitsSince` stopped at its bound (there were more). */
  readonly hitsSinceCapped?: boolean;
  /** The subject's bans in other scopes, at most 20. */
  readonly otherBans: readonly BanDto[];
  /** The escalation ladder's step that wrote it: absent until agents report their engines' bans. */
  readonly ladderStep?: number;
}

/** `POST /bans/:id/extend`'s body. */
export interface BanExtendInput {
  /** How long from now (`"7d"`), or `null` until lifted. It only lengthens a ban; a shorter one is a `409`. */
  readonly duration: string | null;
}

/** The filter of a bulk lift (`POST /bans/lift`): the active bans it lifts. */
export interface BanLiftFilter {
  /** The scope, and what is under it. Default `global`. */
  readonly scope?: PolicyScopeId;
  /** Only this kind of subject. */
  readonly kind?: "ip" | "cidr" | "user" | "apiKey";
  /** Only this source. */
  readonly source?: "auto" | "manual";
  /** Only bans this rule wrote. */
  readonly rule?: string;
  /** Only bans on this subject: an address (and the ranges holding it), a range or an account key. */
  readonly search?: string;
  /** Only bans started at or after this, epoch ms. */
  readonly createdFrom?: number;
  /** Only bans started before this, epoch ms. */
  readonly createdTo?: number;
}

/** `POST /bans/lift`'s body. */
export interface BanLiftInput extends BanLiftFilter {
  /** `true`: count what it would lift, change nothing. Default `false`. */
  readonly dryRun?: boolean;
}

/** `POST /bans/lift`'s answer. */
export interface BanLiftResultDto {
  /** Whether it was a dry run. */
  readonly dryRun: boolean;
  /** The active bans the filter matched. */
  readonly matched: number;
  /** How many it lifted (0 on a dry run). */
  readonly lifted: number;
}

/** `POST /bans`'s body. */
export interface BanCreateInput {
  /** Where it applies. Default `global`. */
  readonly scope?: PolicyScopeId;
  /** An address or CIDR range. Exactly one of `ip`, `user`, `apiKey`, `userHash`, `apiKeyHash`. */
  readonly ip?: string;
  /** A user id, as the services' `identify()` returns it (stored and sent as its HMAC). */
  readonly user?: string;
  /** An API key id (stored and sent as its HMAC). */
  readonly apiKey?: string;
  /** A user's key (32 hex characters, its HMAC under the fleet's secret, as the API reports it), used as it is. */
  readonly userHash?: string;
  /** An API key's key (32 hex characters, as the API reports it), used as it is. */
  readonly apiKeyHash?: string;
  /** `ban` (the default), `challenge` or `captcha`. */
  readonly action?: "ban" | "challenge" | "captcha";
  /** Why (shown to operators only). */
  readonly reason: string;
  /** How long (`"24h"`, the default), or `null` until lifted. */
  readonly duration?: string | null;
}

/**
 * What counts as an operator's activity: moving the pointer or touching,
 * typing, scrolling, opening another screen, loading data by hand (`read`),
 * and making a change (`write`, which the server sees itself).
 */
export type SessionActivityKind =
  "pointer" | "keyboard" | "scroll" | "navigation" | "read" | "write";

/** What unlocks a locked session. */
export type UnlockFactor = "password" | "totp";

/**
 * What the setting asks to unlock a locked session: the password, the
 * authenticator's code, both, or `totp-or-password`, which asks each
 * operator for their authenticator's code when they have one set up and
 * for their password when they do not (one or the other, never a choice:
 * the other is refused as a wrong try).
 */
export type UnlockWith = UnlockFactor | "password+totp" | "totp-or-password";

/** The idle timeout: one setting for the whole control plane. */
export interface SessionPolicy {
  /** Whether an inactive operator is signed out. Off until someone turns it on. */
  readonly enabled: boolean;
  /** How long an operator may be inactive: a duration from `1m` to `24h`. Default `15m`. */
  readonly timeout: string;
  /** How long before the end the operator is warned: from `10s` to half the timeout. Default `1m`. */
  readonly warnBefore: string;
  /** What counts as activity, at least one. Default all but `scroll` and `read`. */
  readonly activity: readonly SessionActivityKind[];
  /**
   * What happens at the end: sign out, or lock the screen until the operator
   * unlocks it (`POST /session/unlock`). `lock` is refused by a server whose
   * `sessions` has no `factors` and `verify`. Default `logout`.
   */
  readonly onExpire: "logout" | "lock";
  /** What unlocks a locked session. Default `password`. */
  readonly unlockWith: UnlockWith;
}

/** The calling operator's session (`GET /session`). */
export interface SessionStateDto {
  /** Who is signed in. */
  readonly operatorId: string;
  /** The idle timeout as it applies to them; `null` when it does not. */
  readonly idle: {
    /** Whether the session is open or locked. */
    readonly state: "active" | "locked";
    /**
     * How long the timeout is, ms: the setting in force, under the host's
     * `maxIdle`. `remainingMs` starts from this after activity that counts.
     */
    readonly timeoutMs: number;
    /** How long until it ends without activity, ms, when this was answered. */
    readonly remainingMs: number;
    /** How long before the end to warn, ms. In that time only a change and `confirm` count as activity. */
    readonly warnBeforeMs: number;
    /** What counts as activity. */
    readonly activity: readonly SessionActivityKind[];
    /** What happens at the end. */
    readonly onExpire: "logout" | "lock";
    /**
     * What unlocks this operator's session: the setting's `unlockWith`,
     * with `totp-or-password` resolved for them (`totp` when they have an
     * authenticator set up, else `password`), so a lock screen shows the
     * field they need.
     */
    readonly unlockWith: UnlockFactor | "password+totp";
  } | null;
}
