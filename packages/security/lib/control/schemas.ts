/**
 * The management API's request and response schemas: what each route's
 * `validate()` checks and the OpenAPI document publishes. Each is typed
 * against the contract's wire type (`./contract/types`), so the two cannot
 * drift.
 */
import type { JsonValue } from "@bunnery/contract";
import type { IdentityInput } from "./plane";
import type { Schema } from "./schema";
import type {
  AgentCreateInput,
  AgentDto,
  AgentSecretDto,
  BanCreateInput,
  BanDto,
  BanExtendInput,
  BanLiftInput,
  BanLiftResultDto,
  ApprovalDecisionInput,
  AuditCheckpointDto,
  AuditEntryDto,
  AuditVerifyDto,
  BreakGlassLoginInput,
  BreakGlassSessionDto,
  ApprovalDto,
  EffectivePolicyDto,
  GroupEffectivePolicyDto,
  GroupDto,
  GroupInput,
  OperatorDto,
  OperatorLookupDto,
  OperatorLookupInput,
  PolicyDiffDto,
  PolicyDraftDto,
  PolicyDraftInput,
  PolicyDto,
  PolicyVersionDto,
  ProblemDto,
  PublishInput,
  PublishResultDto,
  RoleBindingDto,
  RoleBindingInput,
  RollbackInput,
  SecurityApiMetaDto,
  ServiceDto,
  ServiceIdentityDto,
  ServiceInput,
  SessionPolicy,
  SessionStateDto,
} from "./contract/types";
import {
  MAX_API_PAGE_LIMIT,
  OPERATOR_LOOKUP_MAX_IDS,
  SECURITY_API_ERROR_CODES,
  SECURITY_API_PERMISSIONS,
  SECURITY_ROLES,
} from "./contract/constants";
import { s } from "./schema";
import { inlinePolicyJsonSchema } from "../policy/jsonSchema";
import { CERTIFICATE_RE } from "../policy/schema";

/** An entity id. */
const Id = s.string({
  min: 1,
  max: 64,
  pattern: /^[a-z\d][\w.-]{0,63}$/i,
  description: "letters, digits, _, . and -",
});

/** A scope id. */
const Scope = s.string({
  min: 1,
  max: 80,
  pattern: /^(?:global|(?:group|service):[a-z\d][\w.-]{0,63})$/i,
  description: "global, group:<id> or service:<id>",
});

/** Labels. */
const Labels = s.record(s.string({ max: 200 }), 50);

/**
 * A policy (partial, layered): checked here as an object, since its own
 * validator (securityPolicySchema) runs in the handlers, and documented by
 * the policy's JSON Schema, which the OpenAPI document lifts into its
 * `SecurityPolicy` component (PR-AN2).
 */
const PolicyObject = s.documented(
  s.anyObject(
    "a @bunnery/security policy (a partial one at a scope, layered over the scopes above it)",
  ),
  inlinePolicyJsonSchema(),
);

/** Path parameters with an `id`. */
export const IdParams = s.object({ id: Id });

/** Path parameters with a `scope`. */
export const ScopeParams = s.object({ scope: Scope });

/** Path parameters with a `scope` and a version `id`. */
export const ScopeVersionParams = s.object({
  scope: Scope,
  id: s.string({ min: 1, max: 200 }),
});

/** A list's query. */
export const PageQuery = s.query({
  limit: s.optional(
    s.int({
      min: 1,
      max: MAX_API_PAGE_LIMIT,
      description: "the page size (default 50)",
    }),
  ),
  cursor: s.optional(
    s.string({ max: 2_000, description: "the previous page's next" }),
  ),
});

/** `DELETE`'s query: the revision read. */
export const RevisionQuery = s.query({
  revision: s.int({ min: 1, description: "the revision read" }),
});

/** `GET /meta/permissions`'s query. */
export const PermissionsQuery = s.query({ scope: s.optional(Scope) });

/** `GET /policies/:scope/diff`'s query. */
export const DiffQuery = s.query({
  from: s.optional(
    s.string({
      min: 1,
      max: 200,
      description: "a version id, head or draft (default head)",
    }),
  ),
  to: s.optional(
    s.string({
      min: 1,
      max: 200,
      description: "a version id, head or draft (default draft)",
    }),
  ),
});

/** A page of `item`. */
export function page<T>(item: Schema<T>): Schema<{
  readonly items: T[];
  readonly next?: string;
  readonly totalEstimate?: number;
}> {
  return s.object({
    items: s.array(item, MAX_API_PAGE_LIMIT),
    next: s.optional(s.string()),
    totalEstimate: s.optional(s.int({ min: 0 })),
  });
}

/** A problem. */
export const Problem: Schema<ProblemDto> = s.object({
  type: s.string(),
  title: s.string(),
  status: s.int({ min: 100, max: 599 }),
  code: s.enum(SECURITY_API_ERROR_CODES),
  detail: s.optional(s.string()),
  params: s.optional(s.record(s.scalar("a value the detail names"), 20)),
  issues: s.optional(
    s.array(
      s.object({
        message: s.string(),
        path: s.array(
          s.checked<string | number>(
            { description: "a key or an index" },
            isKeyOrIndex,
          ),
        ),
      }),
    ),
  ),
  stepUpUrl: s.optional(s.string()),
  current: s.optional(s.json("the current state of what the request raced")),
  dangerous: s.optional(s.array(s.string())),
  attemptsLeft: s.optional(s.int({ min: 0 })),
  clients: s.optional(s.array(s.string(), 20)),
});

/** A service. */
export const Service: Schema<ServiceDto> = s.object({
  id: Id,
  name: s.string({ min: 1, max: 200 }),
  groups: s.array(Id, 20),
  environment: s.string({ min: 1, max: 64 }),
  hosts: s.array(s.string({ max: 253 }), 100),
  topology: s.enum(["a", "b", "c"]),
  labels: Labels,
  requireStepUp: s.boolean(),
  revision: s.int({ min: 1 }),
  updatedAt: s.int({ min: 0 }),
});

/** A service to create or update. */
export const ServiceBody: Schema<ServiceInput> = s.object({
  id: s.optional(Id),
  name: s.string({ min: 1, max: 200 }),
  groups: s.optional(s.array(Id, 20)),
  environment: s.optional(s.string({ min: 1, max: 64 })),
  hosts: s.optional(s.array(s.string({ max: 253 }), 100)),
  topology: s.optional(s.enum(["a", "b", "c"])),
  labels: s.optional(Labels),
  requireStepUp: s.optional(s.boolean()),
  revision: s.optional(s.int({ min: 1 })),
});

/** A group. */
export const Group: Schema<GroupDto> = s.object({
  id: Id,
  name: s.string({ min: 1, max: 200 }),
  parent: s.nullable(Id),
  labels: Labels,
  revision: s.int({ min: 1 }),
  updatedAt: s.int({ min: 0 }),
});

/** A group to create or update. */
export const GroupBody: Schema<GroupInput> = s.object({
  id: s.optional(Id),
  name: s.string({ min: 1, max: 200 }),
  parent: s.optional(s.nullable(Id)),
  labels: s.optional(Labels),
  revision: s.optional(s.int({ min: 1 })),
});

/** Whether `value` is an issue path's segment: a key or an index. */
function isKeyOrIndex(value: JsonValue): value is string | number {
  return typeof value === "string" || typeof value === "number";
}

/** What a verifier is: one or several. */
const VERIFIER =
  "sha256:<hex of the token>, or a list of them during a rotation";

/** Whether `value` is a verifier as an identity holds it: text, or a list of text. */
function isVerifier(value: JsonValue): value is string | string[] {
  return (
    typeof value === "string" ||
    (Array.isArray(value) && value.every((each) => typeof each === "string"))
  );
}

/** A verifier, as an identity holds it. */
const Verifier = s.checked<string | string[]>(
  { description: VERIFIER },
  isVerifier,
);

/** A service identity's client certificates: `x5t#S256:` thumbprints. */
const Certificates = s.array(
  s.string({
    max: 200,
    description:
      "x5t#S256: and the certificate's SHA-256 in 43 base64url characters",
  }),
  4,
);

/** A service identity. */
export const Identity: Schema<ServiceIdentityDto> = s.object({
  id: Id,
  verifier: s.optional(Verifier),
  certificate: s.optional(Certificates),
  forwardsClientIp: s.boolean(),
  exempt: s.array(s.string({ max: 64 }), 10),
  services: s.array(Id, 1_000),
  revision: s.int({ min: 1 }),
  updatedAt: s.int({ min: 0 }),
});

/** A service identity to create or update. */
export const IdentityBody: Schema<IdentityInput> = s.object({
  id: s.optional(Id),
  // Any JSON: the policy's validator checks it, as the rest of the identity.
  verifier: s.optional(s.json(VERIFIER)),
  certificate: s.optional(Certificates),
  forwardsClientIp: s.optional(s.boolean()),
  exempt: s.optional(s.array(s.string({ max: 64 }), 10)),
  services: s.optional(s.array(Id, 1_000)),
  revision: s.optional(s.int({ min: 1 })),
});

/** A draft. */
export const Draft: Schema<PolicyDraftDto> = s.object({
  policy: PolicyObject,
  baseHead: s.nullable(s.string()),
  revision: s.int({ min: 1 }),
  updatedBy: s.string(),
  updatedAt: s.int({ min: 0 }),
  entered: s.optional(
    s.array(
      s.object({
        section: s.optional(s.enum(["canaries", "requestRules"])),
        index: s.int({ min: 0 }),
        path: s.optional(s.string()),
        user: s.optional(s.string()),
        apiKey: s.optional(s.string()),
      }),
      1_000_000,
    ),
  ),
});

/** A scope's draft and head. */
export const Policy: Schema<PolicyDto> = s.object({
  scope: Scope,
  draft: s.nullable(Draft),
  head: s.nullable(s.object({ id: s.string(), number: s.int({ min: 1 }) })),
});

/** A draft to save. */
export const DraftBody: Schema<PolicyDraftInput> = s.object({
  policy: PolicyObject,
  revision: s.nullable(s.int({ min: 1 })),
});

/** A version. */
export const Version: Schema<PolicyVersionDto> = s.object({
  scope: Scope,
  id: s.string(),
  number: s.int({ min: 1 }),
  policy: PolicyObject,
  createdAt: s.int({ min: 0 }),
  createdBy: s.nullable(s.string()),
  message: s.nullable(s.string()),
  status: s.enum(["published", "superseded"]),
});

/** A diff. */
export const Diff: Schema<PolicyDiffDto> = s.object({
  from: s.string(),
  to: s.string(),
  changes: s.array(
    s.object({
      path: s.string(),
      before: s.optional(s.json("the value before")),
      after: s.optional(s.json("the value after")),
    }),
    10_000,
  ),
});

/** A publish. */
export const PublishBody: Schema<PublishInput> = s.object({
  expectedHead: s.nullable(s.string({ min: 1, max: 200 })),
  message: s.optional(s.string({ max: 1_000 })),
  confirm: s.optional(s.string({ max: 80 })),
  emergency: s.optional(s.boolean()),
});

/** A rollback. */
export const RollbackBody: Schema<RollbackInput> = s.object({
  versionId: s.string({ min: 1, max: 200 }),
  expectedHead: s.nullable(s.string({ min: 1, max: 200 })),
  message: s.optional(s.string({ max: 1_000 })),
  confirm: s.optional(s.string({ max: 80 })),
  emergency: s.optional(s.boolean()),
});

/** Someone acting on an operator's behalf (an admin impersonating them). */
const RealActor = s.object({
  id: s.string(),
  name: s.optional(s.string()),
});

/** An approval. */
export const Approval: Schema<ApprovalDto> = s.object({
  id: s.string(),
  action: s.enum([
    "policy.publish",
    "policy.rollback",
    "roleBinding.create",
    "roleBinding.delete",
    "serviceIdentity.put",
    "serviceIdentity.delete",
    "bans.lift",
    "sessionPolicy.update",
    "partnerSettings.update",
  ]),
  scope: Scope,
  status: s.enum([
    "pending",
    "review",
    "approved",
    "rejected",
    "expired",
    "stale",
  ]),
  author: s.string(),
  authorRealActor: s.nullable(RealActor),
  createdAt: s.int({ min: 0 }),
  expiresAt: s.int({ min: 0 }),
  decidedBy: s.nullable(s.string()),
  decidedByRealActor: s.nullable(RealActor),
  decidedAt: s.nullable(s.int({ min: 0 })),
  reason: s.nullable(s.string()),
  dangerous: s.array(s.string(), 10_000),
  summary: s.anyObject("what the change does"),
  revision: s.int({ min: 1 }),
});

/** What a publish answers. */
export const PublishResult: Schema<PublishResultDto> = s.object({
  version: Version,
  bundles: s.array(
    s.object({ service: Id, version: s.int({ min: 1 }) }),
    100_000,
  ),
  review: s.optional(Approval),
});

/** What a decided approval answers. */
export const Decision = s.object({
  approval: Approval,
  result: s.optional(s.json("what carrying it out answered")),
});

/** An approval decision. */
export const DecisionBody: Schema<ApprovalDecisionInput> = s.object({
  revision: s.int({ min: 1 }),
  reason: s.optional(s.string({ max: 1_000 })),
});

/** The effective policy. */
export const Effective: Schema<EffectivePolicyDto> = s.object({
  service: Id,
  policyVersions: s.array(s.string(), 100),
  policy: PolicyObject,
  origins: s.record(Scope, 100_000),
  locked: s.record(Scope, 100_000),
});

/** A group's effective policy. */
export const GroupEffective: Schema<GroupEffectivePolicyDto> = s.object({
  group: Id,
  policyVersions: s.array(s.string(), 100),
  policy: PolicyObject,
  origins: s.record(Scope, 100_000),
  locked: s.record(Scope, 100_000),
});

/** A signed bundle, documented as an object (`bun-security.bundle/1`). */
export const Bundle = s.anyObject(
  "a signed bundle, bun-security.bundle/1: a service's compiled policy, signed, as its agents fetch it (see the @bunnery/security README's Agents section)",
);

/** A role binding. */
export const Binding: Schema<RoleBindingDto> = s.object({
  id: s.string(),
  operator: s.string({ min: 1, max: 200 }),
  role: s.enum(SECURITY_ROLES),
  scope: Scope,
  createdBy: s.string(),
  createdAt: s.int({ min: 0 }),
  revision: s.int({ min: 1 }),
});

/** A role binding to create. */
export const BindingBody: Schema<RoleBindingInput> = s.object({
  operator: s.string({ min: 1, max: 200 }),
  role: s.enum(SECURITY_ROLES),
  scope: Scope,
});

/** The calling operator. */
export const Me: Schema<OperatorDto> = s.object({
  id: s.string(),
  name: s.nullable(s.string()),
  realActor: s.nullable(RealActor),
  roles: s.array(
    s.object({
      role: s.enum(SECURITY_ROLES),
      scope: Scope,
      source: s.enum(["binding", "owners"]),
    }),
    1_000,
  ),
  breakGlass: s.boolean(
    "a break-glass session, which acts as owner on global whatever its roles say",
  ),
  address: s.nullable(
    s.string({
      description:
        "the request's client address as this API sees it (its trust-proxy rules)",
    }),
  ),
});

/** `POST /operators/lookup`'s body. */
export const OperatorLookupBody: Schema<OperatorLookupInput> = s.object({
  ids: s.array(s.string({ min: 1, max: 200 }), OPERATOR_LOOKUP_MAX_IDS),
  scope: s.optional(Scope),
});

/** `POST /operators/lookup`. */
export const OperatorLookup: Schema<OperatorLookupDto> = s.object({
  operators: s.array(
    s.object({
      id: s.string(),
      name: s.nullable(s.string({ max: 200 })),
    }),
    OPERATOR_LOOKUP_MAX_IDS,
  ),
});

/** `/meta`. */
export const Meta: Schema<SecurityApiMetaDto> = s.object({
  protocolVersion: s.int({ min: 1 }),
  version: s.string({ min: 1, max: 64 }),
  basePath: s.string(),
  csrfHeader: s.nullable(s.string()),
  stepUp: s.enum(["hook", "approvals", "none"]),
  approvals: s.enum(["off", "two-person"]),
  signingKeyId: s.string(),
  builtInRbac: s.boolean(),
  breakGlass: s.boolean(),
  sessions: s.boolean(),
  partners: s.boolean(),
  store: s.object({ name: s.string(), durable: s.boolean() }),
  operatorNames: s.boolean(),
});

/** Each permission's flag, by its name. */
const PERMISSION_FLAGS: Readonly<Record<string, Schema<boolean>>> =
  Object.fromEntries(
    SECURITY_API_PERMISSIONS.map((name) => [name, s.boolean()]),
  );

/** `/meta/permissions`: every permission's flag. */
export const Permissions = s.object({
  scope: Scope,
  permissions: s.object(PERMISSION_FLAGS),
});

/** Pages. */
export const Services = page(Service);
/** A page of groups. */
export const Groups = page(Group);
/** A page of identities. */
export const Identities = page(Identity);
/** A page of versions. */
export const Versions = page(Version);
/** A page of approvals. */
export const Approvals = page(Approval);
/** A page of bindings. */
export const Bindings = page(Binding);

// ── Audit (PR-CP3) ──────────────────────────────────────────────────────────

/** `GET /audit`'s query. */
export const AuditQuery = s.query({
  limit: s.optional(
    s.int({
      min: 1,
      max: MAX_API_PAGE_LIMIT,
      description: "the page size (default 50)",
    }),
  ),
  cursor: s.optional(
    s.string({ max: 2_000, description: "the previous page's next" }),
  ),
  direction: s.optional(
    s.enum(["asc", "desc"], "newest first (desc, the default) or oldest first"),
  ),
  actor: s.optional(
    s.string({ min: 1, max: 200, description: "only this operator's entries" }),
  ),
  realActor: s.optional(
    s.string({
      min: 1,
      max: 200,
      description:
        "only entries made by this person on an operator's behalf (an admin impersonating them)",
    }),
  ),
  action: s.optional(
    s.string({
      min: 1,
      max: 200,
      description: "only this action (service.put)",
    }),
  ),
  scope: s.optional(Scope),
  since: s.optional(
    s.int({ min: 0, description: "only entries at or after (ms)" }),
  ),
  until: s.optional(s.int({ min: 0, description: "only entries before (ms)" })),
});

/** `GET /audit/export`'s query. */
export const ExportQuery = s.query({
  since: s.optional(
    s.int({ min: 0, description: "only entries at or after (ms)" }),
  ),
  until: s.optional(s.int({ min: 0, description: "only entries before (ms)" })),
});

/** `GET /audit/:n`'s parameters. */
export const EntryParams = s.query({
  n: s.int({ min: 1, description: "the entry's number" }),
});

/** An audit entry. */
export const AuditEntry: Schema<AuditEntryDto> = s.object({
  n: s.int({ min: 1 }),
  at: s.int({ min: 0 }),
  hash: s.string(),
  prevHash: s.string(),
  actor: s.string(),
  action: s.string(),
  scope: s.string(),
  phase: s.enum(["intent", "done", "event"]),
  status: s.optional(s.enum(["done", "completed-unconfirmed", "not-applied"])),
  entry: s.anyObject(
    "the hashed entry: who, from where, what, before and after",
  ),
});

/** A page of audit entries. */
export const AuditEntries = page(AuditEntry);

/** A signed checkpoint. */
export const Checkpoint: Schema<AuditCheckpointDto> = s.object({
  n: s.int({ min: 1 }),
  hash: s.string(),
  at: s.int({ min: 0 }),
  keyId: s.string(),
  signature: s.string(),
});

/** A page of checkpoints. */
export const Checkpoints = page(Checkpoint);

/** What `verify` answers. */
export const AuditVerify: Schema<AuditVerifyDto> = s.object({
  ok: s.boolean(),
  checked: s.int({ min: 0 }),
  first: s.nullable(s.int({ min: 1 })),
  last: s.nullable(s.int({ min: 1 })),
  checkpoints: s.object({
    checked: s.int({ min: 0 }),
    latest: s.nullable(s.int({ min: 1 })),
  }),
  external: s.enum(["none-configured", "checked", "write-only"]),
  problems: s.array(
    s.object({
      n: s.int({ min: 1 }),
      reason: s.enum([
        "hash-mismatch",
        "gap",
        "order",
        "anchor",
        "truncated",
        "checkpoint-signature",
        "checkpoint-mismatch",
      ]),
      detail: s.string(),
      source: s.optional(s.string()),
    }),
    1_000_000,
  ),
  unconfirmed: s.array(
    s.object({
      n: s.int({ min: 1 }),
      action: s.string(),
      scope: s.string(),
      status: s.enum(["completed-unconfirmed", "not-applied"]),
    }),
    1_000_000,
  ),
});

/** The break-glass login's body. */
export const BreakGlassBody: Schema<BreakGlassLoginInput> = s.object({
  password: s.string({
    min: 1,
    max: 1_000,
    description: "the break-glass password",
  }),
  code: s.string({
    min: 6,
    max: 6,
    description: "the authenticator's current code",
  }),
});

/** A break-glass session. */
export const BreakGlassSession: Schema<BreakGlassSessionDto> = s.object({
  token: s.string({
    description: "send it back in the header named by header",
  }),
  expiresAt: s.int({ min: 0 }),
  header: s.string(),
});

// ── Agents and bans (PR-CP4) ────────────────────────────────────────────────

/** An agent id. */
const AgentId = s.string({
  min: 1,
  max: 64,
  pattern: /^[\w-]{1,64}$/,
  description: "an agent id",
});

/** The client certificates an agent's key is bound to. */
const AgentCertificates = s.array(
  s.string({
    pattern: CERTIFICATE_RE,
    description:
      "x5t#S256: and the certificate's SHA-256 in 43 base64url characters",
  }),
  4,
);

/** `POST /agents`'s body. */
export const AgentCreateBody: Schema<AgentCreateInput> = s.object({
  id: s.optional(AgentId),
  service: Id,
  name: s.optional(s.string({ min: 1, max: 200 })),
  certificate: s.optional(AgentCertificates),
});

/** An agent. */
export const Agent: Schema<AgentDto> = s.object({
  id: s.string(),
  service: s.string(),
  name: s.string(),
  createdAt: s.int({ min: 0 }),
  createdBy: s.string(),
  rotatedAt: s.nullable(s.int({ min: 0 })),
  previousAcceptedUntil: s.nullable(s.int({ min: 0 })),
  revokedAt: s.nullable(s.int({ min: 0 })),
  status: s.enum(
    [
      "never-seen",
      "ok",
      "late",
      "offline",
      "signature-failing",
      "revoked",
      "unreadable",
    ],
    "late after 3 missed heartbeats, offline after 10; unreadable when its key's sealed secret does not open (rotate it to replace the secret)",
  ),
  lastSeen: s.nullable(s.int({ min: 0 })),
  reported: s.nullable(
    s.object({
      agentVersion: s.string(),
      bundleVersion: s.nullable(s.int({ min: 0 })),
      bundleKeyId: s.nullable(s.string()),
      bundleExpired: s.boolean(),
      banSeq: s.string(),
      banCount: s.int({ min: 0 }),
      health: s.enum(["ok", "signature-failing"]),
      lastError: s.optional(s.string()),
      intel: s.optional(
        s.object({
          feeds: s.array(
            s.object({
              id: s.string(),
              size: s.int({ min: 0 }),
              refreshedAt: s.nullable(s.int({ min: 0 })),
              attemptedAt: s.nullable(s.int({ min: 0 })),
              error: s.optional(s.string()),
            }),
            32,
          ),
        }),
      ),
      crawlers: s.optional(
        s.object({
          conflicts: s.array(
            s.object({
              crawler: s.string(),
              entry: s.optional(s.string()),
              ban: s.optional(s.string()),
              range: s.string(),
            }),
            32,
          ),
          total: s.int({ min: 0 }),
        }),
      ),
      captcha: s.optional(
        s.object({
          providers: s.array(
            s.object({
              provider: s.string({
                description: "its name in captchaProviders()",
              }),
              kind: s.string({
                description: "its own id (recaptcha, turnstile, pow, …)",
              }),
              score: s.boolean("whether its answers carry a score"),
              action: s.boolean("whether its answers name the widget's action"),
              state: s.enum(
                ["up", "down", "trial"],
                "its breaker in that process: down while not called, trial while one call decides",
              ),
              failures: s.int({
                min: 0,
                description: "unavailable answers in a row",
              }),
              downUntil: s.nullable(
                s.int({
                  min: 0,
                  description: "when a down provider is tried again (ms)",
                }),
              ),
              lastUnavailableAt: s.nullable(
                s.int({
                  min: 0,
                  description: "when it last could not answer (ms)",
                }),
              ),
              lastError: s.optional(
                s.string({
                  description:
                    "why it last could not answer: the provider's error code",
                }),
              ),
            }),
            32,
          ),
        }),
      ),
      warnings: s.optional(
        s.array(
          s.object({
            kind: s.string(),
            since: s.int({ min: 0 }),
            share: s.optional(s.number()),
          }),
          16,
        ),
      ),
      bansDropped: s.optional(
        s.int({
          min: 0,
          description:
            "ban reports dropped since the previous heartbeat (past the agent's cap, or unsendable)",
        }),
      ),
    }),
  ),
  certificate: s.optional(AgentCertificates),
  revision: s.int({ min: 1 }),
});

/** A page of agents. */
export const Agents = page(Agent);

/** An agent and its secret, shown once. */
export const AgentSecret: Schema<AgentSecretDto> = s.object({
  agent: Agent,
  secret: s.string({ description: "the agent's HMAC secret: shown this once" }),
});

/** A rotation's or revocation's body: the revision read. */
export const RevisionBody = s.object({
  revision: s.int({ min: 1, description: "the revision read" }),
});

/** An account's key: its HMAC under the fleet's secret, 32 hex characters. */
const ACCOUNT_KEY = /^[\da-f]{32}$/;

/** A ban. */
export const Ban: Schema<BanDto> = s.object({
  id: s.string(),
  scope: s.string(),
  subject: s.object({
    type: s.enum(["ip", "cidr", "user", "apiKey"]),
    value: s.string(),
  }),
  action: s.enum(["ban", "challenge", "captcha"]),
  reason: s.string(),
  source: s.enum(["auto", "manual"]),
  createdAt: s.int({ min: 0 }),
  expiresAt: s.nullable(s.int({ min: 0 })),
  createdBy: s.optional(s.string()),
  rule: s.optional(s.string()),
  count: s.int({ min: 1 }),
  liftedAt: s.nullable(s.int({ min: 0 })),
  liftedBy: s.optional(s.string()),
  active: s.boolean(),
  revision: s.int({ min: 1 }),
  entered: s.optional(
    s.object({ apiKey: s.optional(s.string()), user: s.optional(s.string()) }),
  ),
  country: s.optional(
    s.string({
      description: "the subject's country when written, from its latest event",
    }),
  ),
  asn: s.optional(
    s.int({
      min: 0,
      description: "the subject's ASN when written, from its latest event",
    }),
  ),
  step: s.optional(
    s.int({
      min: 1,
      max: 100,
      description: "the ladder's step that wrote an automatic ban",
    }),
  ),
  profiles: s.optional(
    s.array(
      s.string({
        min: 1,
        max: 200,
        description:
          "a route profile a captcha ban asks on (the list is sorted; absent, every request of the subject)",
      }),
      16,
    ),
  ),
});

/** A page of bans. */
export const Bans = page(Ban);

/** `POST /bans`'s body. */
export const BanCreateBody: Schema<BanCreateInput> = s.object({
  scope: s.optional(Scope),
  ip: s.optional(
    s.string({ min: 1, max: 64, description: "an address or CIDR range" }),
  ),
  user: s.optional(s.string({ min: 1, max: 512 })),
  apiKey: s.optional(s.string({ min: 1, max: 512 })),
  userHash: s.optional(
    s.string({
      pattern: ACCOUNT_KEY,
      description: "a user's key as the API reports it, used as it is",
    }),
  ),
  apiKeyHash: s.optional(
    s.string({
      pattern: ACCOUNT_KEY,
      description: "an API key's key as the API reports it, used as it is",
    }),
  ),
  action: s.optional(s.enum(["ban", "challenge", "captcha"])),
  reason: s.string({ min: 1, max: 500 }),
  duration: s.optional(
    s.nullable(
      s.string({
        min: 1,
        max: 20,
        description: 'a duration with its unit ("24h"), or null until lifted',
      }),
    ),
  ),
});

/** `GET /bans`'s query. */
export const BansQuery = s.query({
  limit: s.optional(
    s.int({
      min: 1,
      max: MAX_API_PAGE_LIMIT,
      description: "the page size (default 50)",
    }),
  ),
  cursor: s.optional(
    s.string({ max: 2_000, description: "the previous page's next" }),
  ),
  scope: s.optional(Scope),
  active: s.optional(s.boolean("true: in force now; false: lifted or expired")),
  kind: s.optional(s.enum(["ip", "cidr", "user", "apiKey"])),
  source: s.optional(s.enum(["auto", "manual"])),
  rule: s.optional(
    s.string({ min: 1, max: 200, description: "the rule that wrote it" }),
  ),
  search: s.optional(
    s.string({
      min: 1,
      max: 64,
      description:
        "an address (and every range holding it), a CIDR range (and every range holding it) or an account key",
    }),
  ),
  sort: s.optional(
    s.enum(
      ["id", "created", "expires"],
      "the order (default id; expires puts a permanent ban last)",
    ),
  ),
  direction: s.optional(s.enum(["asc", "desc"])),
});

/** `POST /bans/:id/extend`'s body. */
export const BanExtendBody: Schema<BanExtendInput> = s.object({
  duration: s.nullable(
    s.string({
      min: 1,
      max: 20,
      description:
        'how long from now ("7d"), or null until lifted; only lengthens',
    }),
  ),
});

/** `POST /bans/lift`'s body: a filter of active bans. */
export const BanLiftBody: Schema<BanLiftInput> = s.object({
  scope: s.optional(Scope),
  kind: s.optional(s.enum(["ip", "cidr", "user", "apiKey"])),
  source: s.optional(s.enum(["auto", "manual"])),
  rule: s.optional(s.string({ min: 1, max: 200 })),
  search: s.optional(s.string({ min: 1, max: 64 })),
  createdFrom: s.optional(
    s.int({ min: 0, description: "started at or after (ms)" }),
  ),
  createdTo: s.optional(s.int({ min: 0, description: "started before (ms)" })),
  dryRun: s.optional(s.boolean("true: count, change nothing")),
});

/** `POST /bans/lift`'s answer. */
export const BanLiftResult: Schema<BanLiftResultDto> = s.object({
  dryRun: s.boolean(),
  matched: s.int({ min: 0 }),
  lifted: s.int({ min: 0 }),
});

/** What counts as activity. */
const ActivityKinds = [
  "pointer",
  "keyboard",
  "scroll",
  "navigation",
  "read",
  "write",
] as const;

/** What happens when an operator's time is up. */
const OnExpire = s.enum(["logout", "lock"]);

/** What the setting asks to unlock a locked session. */
const UnlockWith = s.enum([
  "password",
  "totp",
  "password+totp",
  "totp-or-password",
]);

/** What unlocks one operator's session: the setting's, resolved for them. */
const UnlockWithResolved = s.enum(["password", "totp", "password+totp"]);

/** The idle timeout. */
const IdlePolicy: Schema<SessionPolicy> = s.object({
  enabled: s.boolean(),
  timeout: s.string({ min: 2, max: 20 }),
  warnBefore: s.string({ min: 2, max: 20 }),
  activity: s.array(s.enum(ActivityKinds), 6),
  onExpire: OnExpire,
  unlockWith: UnlockWith,
});

/** The idle timeout as stored, and the server's ceiling. */
export const SessionPolicyView = s.object({
  policy: IdlePolicy,
  revision: s.nullable(s.int({ min: 1 })),
  maxIdle: s.nullable(s.string()),
});

/** A change of the idle timeout, at the revision read (`null`: none saved yet). */
export const SessionPolicyBody = s.object({
  policy: IdlePolicy,
  revision: s.nullable(s.int({ min: 1 })),
});

/** The calling operator's session. */
export const SessionState: Schema<SessionStateDto> = s.object({
  operatorId: s.string(),
  idle: s.nullable(
    s.object({
      state: s.enum(["active", "locked"]),
      timeoutMs: s.int({ min: 1 }),
      remainingMs: s.int({ min: 0 }),
      warnBeforeMs: s.int({ min: 0 }),
      activity: s.array(s.enum(ActivityKinds), 6),
      onExpire: OnExpire,
      unlockWith: UnlockWithResolved,
    }),
  ),
});

/** What a browser reports: the kinds of activity since its last report; `confirm` is "Stay signed in". */
export const SessionActivityBody = s.object({
  kinds: s.array(
    s.enum(["pointer", "keyboard", "scroll", "navigation", "read", "confirm"]),
    6,
  ),
});

/** What unlocks a locked session: what the setting's `unlockWith` asks for. */
export const SessionUnlockBody = s.object({
  password: s.optional(
    s.string({ min: 1, max: 1_000, description: "the operator's password" }),
  ),
  code: s.optional(
    s.string({
      min: 6,
      max: 8,
      pattern: /^\d+$/,
      description: "the authenticator's current code",
    }),
  ),
});
