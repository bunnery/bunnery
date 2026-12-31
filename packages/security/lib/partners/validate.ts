/**
 * The rules a partner client's policy must keep, checked wherever one comes
 * from: the `clients` callback (on every new revision) and, as a Standard
 * Schema, any place that saves one. Every problem is reported, not only the
 * first.
 */
import type { StandardSchemaV1 } from "@bunnery/common";
import type { PolicyIssue } from "../policy/errors";
import type { PartnerClient } from "./types";
import { ConfigError } from "@bunnery/common";
import { isRecord } from "../policy/unchecked";
import type { Unchecked } from "../policy/unchecked";
import { formatIssuePath } from "../policy/errors";
import {
  isWholeFamilyRange,
  parseCidr,
  WHOLE_FAMILY_RANGE,
} from "../ip/address";

/** A key id: letters, digits, `_`, `.` and `-`, 1 to 64 of them. */
export const KEY_ID = /^[\w.-]{1,64}$/;

/** A thumbprint in its one form: SHA-256, base64url, unpadded. */
const THUMBPRINT = /^[\w-]{43}$/;

/** A client secret's stored hash: hex SHA-256, optionally prefixed. */
const SECRET_HASH = /^(?:sha256:)?[\da-f]{64}$/i;

/** An Ed25519 public key's `x`: 32 bytes as base64url. */
const ED25519_X = /^[\w-]{42}[AEIMQUYcgkosw048]$/;

/** A component name a policy may require: a derived component or a field name, lower case. */
const COMPONENT = /^(?:@[a-z-]{1,32}|[\da-z!#$%&'*+.^_`|~-]{1,64})$/;

/** The most live credentials of one kind. */
export const MAX_CREDENTIALS = 3;

/** The furthest an overlapped credential may end: 30 days. */
export const MAX_OVERLAP_MS = 30 * 86_400_000;

/** The most entries in a client's allowlist. */
export const MAX_ALLOWLIST = 1_000;

/** The most components a policy may add. */
const MAX_COMPONENTS = 16;

/** The most characters of a client id, a partner name or a tag. */
const MAX_NAME = 256;

const METHODS = new Set([
  "client_secret",
  "private_key_jwt",
  "tls_client_auth",
]);
const SIGNING = new Set(["off", "hmac-sha256", "ed25519"]);
const BINDINGS = new Set(["none", "certificate", "dpop"]);

/** A path from the client's root, and the problem there. */
type Issues = PolicyIssue[];

/** Whether `value` is a non-empty string of at most {@link MAX_NAME} characters. */
function isName(value: unknown): value is string {
  return (
    typeof value === "string" && value.length > 0 && value.length <= MAX_NAME
  );
}

/** Whether `value` is a time in milliseconds since the epoch. */
function isTime(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

/** Checks an Ed25519 public JWK. */
function checkJwk<TJwk>(
  jwk: TJwk,
  path: (string | number)[],
  issues: Issues,
): void {
  if (!isRecord(jwk)) {
    issues.push({ path, message: "must be an Ed25519 public key as a JWK" });
    return;
  }
  if ("d" in jwk) {
    issues.push({
      path,
      message: "holds a private key (`d`): register the public key alone",
    });
  }
  if (jwk.kty !== "OKP" || jwk.crv !== "Ed25519") {
    issues.push({
      path,
      message: 'must be an Ed25519 key: `kty` "OKP" and `crv` "Ed25519"',
    });
  }
  if (typeof jwk.x !== "string" || !ED25519_X.test(jwk.x)) {
    issues.push({
      path: [...path, "x"],
      message: "must be the 32-byte public key, base64url (43 characters)",
    });
  }
}

/** The credentials of one list: their windows, ids, count and overlap. */
function checkCredentials<TList>(
  list: TList,
  path: (string | number)[],
  what: string,
  check: (entry: Unchecked<string>, at: (string | number)[]) => void,
  keyIds: Map<string, string>,
  now: number,
  issues: Issues,
): void {
  if (!Array.isArray(list)) {
    issues.push({ path, message: `must be a list of ${what}` });
    return;
  }
  if (list.length === 0) {
    issues.push({
      path,
      message: `needs at least one ${what.replace(/s$/, "")}`,
    });
    return;
  }
  if (list.length > MAX_CREDENTIALS) {
    issues.push({
      path,
      message: `may hold at most ${MAX_CREDENTIALS} ${what}, the current one and those it overlaps`,
    });
  }
  const ends: number[] = [];
  list.forEach((entry, index) => {
    const at = [...path, index];
    if (!isRecord(entry)) {
      issues.push({ path: at, message: "must be an object" });
      return;
    }
    const keyId = entry.keyId;
    if (typeof keyId !== "string" || !KEY_ID.test(keyId)) {
      issues.push({
        path: [...at, "keyId"],
        message: "must be 1 to 64 letters, digits, `_`, `.` or `-`",
      });
    } else {
      const other = keyIds.get(keyId);
      if (other !== undefined) {
        issues.push({
          path: [...at, "keyId"],
          message: `${JSON.stringify(keyId)} is already the id of ${other}: a key id names one credential of the client`,
        });
      } else {
        keyIds.set(keyId, formatIssuePath(at));
      }
    }
    if (entry.notBefore !== undefined && !isTime(entry.notBefore)) {
      issues.push({
        path: [...at, "notBefore"],
        message: "must be milliseconds since the epoch",
      });
    }
    if (entry.notAfter !== undefined && !isTime(entry.notAfter)) {
      issues.push({
        path: [...at, "notAfter"],
        message: "must be milliseconds since the epoch",
      });
    }
    if (entry.registeredAt !== undefined && !isTime(entry.registeredAt)) {
      issues.push({
        path: [...at, "registeredAt"],
        message: "must be milliseconds since the epoch",
      });
    }
    if (
      isTime(entry.notBefore) &&
      isTime(entry.notAfter) &&
      entry.notAfter <= entry.notBefore
    ) {
      issues.push({
        path: [...at, "notAfter"],
        message: "must be later than notBefore",
      });
    }
    ends.push(isTime(entry.notAfter) ? entry.notAfter : Infinity);
    check(entry, at);
  });
  // An overlap stays an overlap: every credential but the one that ends
  // last must end within 30 days.
  if (ends.length > 1) {
    const last = Math.max(...ends);
    let lastSeen = false;
    ends.forEach((end, index) => {
      if (end === last && !lastSeen) {
        lastSeen = true;
        return;
      }
      if (end > now + MAX_OVERLAP_MS) {
        issues.push({
          path: [...path, index, "notAfter"],
          message:
            "a credential with a successor must end within 30 days: set its notAfter",
        });
      }
    });
  }
}

/** Checks a requestSigning's `tag` and `components`. */
function checkSigningExtras(
  signing: Unchecked<string>,
  path: (string | number)[],
  issues: Issues,
): void {
  if (signing.tag !== undefined && !isName(signing.tag)) {
    issues.push({
      path: [...path, "tag"],
      message: "must be a non-empty string of at most 256 characters",
    });
  }
  const components = signing.components;
  if (components === undefined) return;
  if (!Array.isArray(components) || components.length > MAX_COMPONENTS) {
    issues.push({
      path: [...path, "components"],
      message: `must be a list of at most ${MAX_COMPONENTS} component names`,
    });
    return;
  }
  components.forEach((name, index) => {
    if (
      typeof name !== "string" ||
      !COMPONENT.test(name) ||
      name === "@signature-params"
    ) {
      issues.push({
        path: [...path, "components", index],
        message:
          "must be a lower-case field name or a derived component such as `@authority`",
      });
    }
  });
}

/**
 * Every problem with `value` as a partner client, checked at `now`
 * (milliseconds since the epoch, for the overlap rule). An empty list
 * means it is coherent. The production floor is not one of these rules:
 * see {@link belowFloor}.
 */
export function validatePartnerClient<TValue>(
  value: TValue,
  now: number = Date.now(),
): PolicyIssue[] {
  const issues: Issues = [];
  if (!isRecord(value)) {
    issues.push({ path: [], message: "a partner client must be an object" });
    return issues;
  }
  if (!isName(value.id)) {
    issues.push({
      path: ["id"],
      message:
        "must be the client_id: a non-empty string of at most 256 characters",
    });
  }
  if (value.partner !== undefined && !isName(value.partner)) {
    issues.push({
      path: ["partner"],
      message: "must be a non-empty string of at most 256 characters",
    });
  }
  if (typeof value.active !== "boolean") {
    issues.push({ path: ["active"], message: "must be true or false" });
  }
  if (
    !(typeof value.revision === "number" && Number.isFinite(value.revision)) &&
    !isName(value.revision)
  ) {
    issues.push({
      path: ["revision"],
      message: "must be a number or a string that changes on every write",
    });
  }

  const keyIds = new Map<string, string>();
  const auth = value.clientAuth;
  let method: string | undefined;
  if (
    !isRecord(auth) ||
    typeof auth.method !== "string" ||
    !METHODS.has(auth.method)
  ) {
    issues.push({
      path: ["clientAuth", "method"],
      message:
        'must be "client_secret", "private_key_jwt" or "tls_client_auth"',
    });
  } else {
    method = auth.method;
    if (method === "client_secret") {
      checkCredentials(
        auth.secrets,
        ["clientAuth", "secrets"],
        "secrets",
        (entry, at) => {
          if (
            typeof entry.sha256 !== "string" ||
            !SECRET_HASH.test(entry.sha256)
          ) {
            issues.push({
              path: [...at, "sha256"],
              message:
                "must be the secret's SHA-256 as 64 hex digits, optionally prefixed `sha256:`",
            });
          }
        },
        keyIds,
        now,
        issues,
      );
    } else if (method === "private_key_jwt") {
      checkCredentials(
        auth.keys,
        ["clientAuth", "keys"],
        "keys",
        (entry, at) => {
          checkJwk(entry.jwk, [...at, "jwk"], issues);
        },
        keyIds,
        now,
        issues,
      );
    } else {
      checkCredentials(
        auth.thumbprints,
        ["clientAuth", "thumbprints"],
        "thumbprints",
        (entry, at) => {
          if (
            typeof entry.thumbprint !== "string" ||
            !THUMBPRINT.test(entry.thumbprint)
          ) {
            issues.push({
              path: [...at, "thumbprint"],
              message:
                "must be the certificate's SHA-256 thumbprint: 43 base64url characters",
            });
          }
        },
        keyIds,
        now,
        issues,
      );
    }
  }

  const signing = value.requestSigning;
  if (
    !isRecord(signing) ||
    typeof signing.alg !== "string" ||
    !SIGNING.has(signing.alg)
  ) {
    issues.push({
      path: ["requestSigning", "alg"],
      message: 'must be "off", "hmac-sha256" or "ed25519"',
    });
  } else if (signing.alg === "hmac-sha256") {
    checkCredentials(
      signing.secrets,
      ["requestSigning", "secrets"],
      "secrets",
      (entry, at) => {
        if (!(entry.secret instanceof Uint8Array) || entry.secret.length < 32) {
          issues.push({
            path: [...at, "secret"],
            message: "must be the secret's bytes, at least 32 of them",
          });
        }
      },
      keyIds,
      now,
      issues,
    );
    checkSigningExtras(signing, ["requestSigning"], issues);
  } else if (signing.alg === "ed25519") {
    checkCredentials(
      signing.keys,
      ["requestSigning", "keys"],
      "keys",
      (entry, at) => {
        checkJwk(entry.jwk, [...at, "jwk"], issues);
      },
      keyIds,
      now,
      issues,
    );
    checkSigningExtras(signing, ["requestSigning"], issues);
  }

  const binding = value.tokenBinding;
  if (
    !isRecord(binding) ||
    typeof binding.mode !== "string" ||
    !BINDINGS.has(binding.mode)
  ) {
    issues.push({
      path: ["tokenBinding", "mode"],
      message: 'must be "none", "certificate" or "dpop"',
    });
  } else {
    if (binding.since !== undefined && !isTime(binding.since)) {
      issues.push({
        path: ["tokenBinding", "since"],
        message: "must be milliseconds since the epoch",
      });
    }
    if (
      binding.mode === "certificate" &&
      method !== undefined &&
      method !== "tls_client_auth"
    ) {
      issues.push({
        path: ["tokenBinding", "mode"],
        message:
          'binding tokens to the certificate needs clientAuth.method "tls_client_auth": the token endpoint must have seen the certificate',
      });
    }
  }

  const allowlist = value.ipAllowlist;
  if (!Array.isArray(allowlist) || allowlist.length > MAX_ALLOWLIST) {
    issues.push({
      path: ["ipAllowlist"],
      message: `must be a list of at most ${MAX_ALLOWLIST} addresses and ranges; empty means any`,
    });
  } else {
    allowlist.forEach((entry, index) => {
      if (isWholeFamilyRange(entry)) {
        issues.push({
          path: ["ipAllowlist", index],
          message: `${WHOLE_FAMILY_RANGE}: leave the list empty to allow any address`,
        });
      } else if (parseCidr(entry) === null) {
        issues.push({
          path: ["ipAllowlist", index],
          message: "must be an address or a range such as 203.0.113.0/24",
        });
      }
    });
  }
  return issues;
}

/**
 * Whether `client` is below the production floor: none of a client
 * certificate, request signing and DPoP, so a copied bearer token alone
 * would pass. The allowlist does not count.
 */
export function belowFloor(client: PartnerClient): boolean {
  return (
    client.clientAuth.method !== "tls_client_auth" &&
    client.requestSigning.alg === "off" &&
    client.tokenBinding.mode !== "dpop"
  );
}

/** A refusal of a partner client, naming it and every rule it breaks. */
export function partnerClientError<TValue>(
  value: TValue,
  issues: readonly PolicyIssue[],
): ConfigError {
  const id = isRecord(value) && isName(value.id) ? value.id : "(no id)";
  const lines = issues
    .slice(0, 20)
    .map((issue) => `  ${formatIssuePath(issue.path)}: ${issue.message}`);
  if (issues.length > 20) lines.push(`  … and ${issues.length - 20} more`);
  return new ConfigError(
    `partner client ${JSON.stringify(id)} refused (${issues.length} ${issues.length === 1 ? "issue" : "issues"}):\n${lines.join("\n")}`,
    { client: id, issues: issues.length },
  );
}

/** Whether a value the rules found no issue with is a partner client: what they check. */
function checksOut<TValue>(
  _value: TValue,
  issues: readonly PolicyIssue[],
): _value is TValue & PartnerClient {
  return issues.length === 0;
}

/**
 * A partner client's rules as a Standard Schema (https://standardschema.dev),
 * for a form, a control plane's save or any validator that takes one. The
 * output is the input, unchanged, typed. The production floor is checked
 * where clients are used, not here.
 */
export const partnerClientSchema: StandardSchemaV1<PartnerClient> = {
  "~standard": {
    version: 1,
    vendor: "bun-security",
    validate(value) {
      const issues = validatePartnerClient(value);
      return checksOut(value, issues)
        ? { value }
        : {
            issues: issues.map((issue) => ({
              message: issue.message,
              path: issue.path,
            })),
          };
    },
  },
};
