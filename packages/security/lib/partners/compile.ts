/**
 * A partner client compiled once per revision into one fixed-shape object:
 * keys imported, secrets as bytes, the allowlist in a CIDR trie, the
 * credential windows as numbers. A call then costs a map lookup and a
 * revision compare.
 */
import type { KeyObject } from "node:crypto";
import { readError } from "@bunnery/contract";
import type { PartnerClient } from "./types";
import { createPublicKey } from "node:crypto";
import { parseCidr } from "../ip/address";
import { CidrTrie } from "../ip/trie";
import {
  belowFloor,
  partnerClientError,
  validatePartnerClient,
} from "./validate";

/** A live signing credential, with its window. */
export interface CompiledKey {
  /** The Ed25519 public key, or the HMAC secret's bytes. */
  readonly key: KeyObject | Uint8Array;
  /** Accepted from (ms since the epoch); `-Infinity` when always. */
  readonly notBefore: number;
  /** Accepted until, exclusive (ms since the epoch); `Infinity` until removed. */
  readonly notAfter: number;
}

/** A live client-authentication credential, with its window. */
export interface CompiledCredential {
  /** Its key id. */
  readonly keyId: string;
  /** The secret's SHA-256 (32 bytes), the assertion key, or the certificate thumbprint. */
  readonly key: Uint8Array | KeyObject | string;
  /** Accepted from (ms since the epoch); `-Infinity` when always. */
  readonly notBefore: number;
  /** Accepted until, exclusive (ms since the epoch); `Infinity` until removed. */
  readonly notAfter: number;
}

/** A client, compiled. Every member is present on every object. */
export interface CompiledClient {
  /** The client as the callback answered it. */
  readonly client: PartnerClient;
  /** Its id. */
  readonly id: string;
  /** Its revision, compared on every call. */
  readonly revision: number | string;
  /** Whether it may call, read once per revision. */
  readonly active: boolean;
  /** Whether it is below the production floor. */
  readonly belowFloor: boolean;
  /** How it authenticates at the token endpoint. */
  readonly authMethod: "client_secret" | "private_key_jwt" | "tls_client_auth";
  /** Its client-authentication credentials, in the order registered. */
  readonly credentials: readonly CompiledCredential[];
  /** The allowlist, or `undefined` when any address may call. */
  readonly allowlist: CidrTrie<true> | undefined;
  /** The signing algorithm, or `undefined` when calls are not signed. */
  readonly signing: "hmac-sha256" | "ed25519" | undefined;
  /** The signing keys by key id. Empty when calls are not signed. */
  readonly keys: ReadonlyMap<string, CompiledKey>;
  /** The tag that picks the signature, if any. */
  readonly tag: string | undefined;
  /** Components the policy adds to the required ones. */
  readonly components: readonly string[];
  /** What tokens are bound to. */
  readonly binding: "none" | "certificate" | "dpop";
  /** Tokens issued before it are refused once binding is required (ms since the epoch); `-Infinity` when none. */
  readonly since: number;
}

/** A client that cannot be compiled: the error, kept so it is not rebuilt per call. */
interface Refused {
  /** The revision refused. */
  readonly revision: number | string;
  /** The error the callback's answer gets, each time. */
  readonly error: Error;
}

/** How many compiled clients are kept, least recently used dropped first. */
export const COMPILED_CLIENTS_MAX = 1_024;

/** Compiles `client`, or throws a `ConfigError` naming it and each rule it breaks. */
export function compileClient(
  client: PartnerClient,
  now: number,
): CompiledClient {
  const issues = validatePartnerClient(client, now);
  if (issues.length > 0) throw partnerClientError(client, issues);
  let allowlist: CidrTrie<true> | undefined;
  if (client.ipAllowlist.length > 0) {
    allowlist = new CidrTrie<true>();
    for (const entry of client.ipAllowlist)
      // Each entry was checked above: a range parseCidr reads.
      allowlist.insert(parseCidr(entry)!, true);
  }
  const credentials: CompiledCredential[] = [];
  const auth = client.clientAuth;
  if (auth.method === "client_secret") {
    for (const entry of auth.secrets)
      credentials.push({
        keyId: entry.keyId,
        key: Uint8Array.fromHex(entry.sha256.replace(/^sha256:/i, "")),
        notBefore: entry.notBefore ?? -Infinity,
        notAfter: entry.notAfter ?? Infinity,
      });
  } else if (auth.method === "private_key_jwt") {
    for (const entry of auth.keys)
      credentials.push({
        keyId: entry.keyId,
        key: createPublicKey({ key: { ...entry.jwk }, format: "jwk" }),
        notBefore: entry.notBefore ?? -Infinity,
        notAfter: entry.notAfter ?? Infinity,
      });
  } else {
    for (const entry of auth.thumbprints)
      credentials.push({
        keyId: entry.keyId,
        key: entry.thumbprint,
        notBefore: entry.notBefore ?? -Infinity,
        notAfter: entry.notAfter ?? Infinity,
      });
  }
  const keys = new Map<string, CompiledKey>();
  const signing = client.requestSigning;
  let alg: CompiledClient["signing"];
  let tag: string | undefined;
  let components: readonly string[] = [];
  if (signing.alg === "ed25519") {
    alg = "ed25519";
    for (const entry of signing.keys)
      keys.set(entry.keyId, {
        key: createPublicKey({ key: { ...entry.jwk }, format: "jwk" }),
        notBefore: entry.notBefore ?? -Infinity,
        notAfter: entry.notAfter ?? Infinity,
      });
    tag = signing.tag;
    components = Object.freeze([...(signing.components ?? [])]);
  } else if (signing.alg === "hmac-sha256") {
    alg = "hmac-sha256";
    for (const entry of signing.secrets)
      keys.set(entry.keyId, {
        // A copy: the caller's array may be reused or zeroed.
        key: new Uint8Array(entry.secret),
        notBefore: entry.notBefore ?? -Infinity,
        notAfter: entry.notAfter ?? Infinity,
      });
    tag = signing.tag;
    components = Object.freeze([...(signing.components ?? [])]);
  }
  return {
    client,
    id: client.id,
    revision: client.revision,
    active: client.active,
    belowFloor: belowFloor(client),
    authMethod: auth.method,
    credentials,
    allowlist,
    signing: alg,
    keys,
    tag,
    components,
    binding: client.tokenBinding.mode,
    since: client.tokenBinding.since ?? -Infinity,
  };
}

/**
 * The compiled clients, by id: a bounded map, least recently used dropped
 * first. A client answered with a revision already compiled is reused; a
 * new revision is compiled again. A revision that was refused throws the
 * same error again without being checked again.
 */
export class CompiledClients {
  /** By id, in order of use (the oldest first). */
  readonly #byId = new Map<string, CompiledClient | Refused>();
  /** The most kept. */
  readonly #max: number;

  constructor(
    /** The most kept. Default {@link COMPILED_CLIENTS_MAX}. */
    max: number = COMPILED_CLIENTS_MAX,
  ) {
    this.#max = max;
  }

  /** How many are kept. */
  get size(): number {
    return this.#byId.size;
  }

  /** `client` compiled, from the cache when its revision is. */
  get(client: PartnerClient, now: number): CompiledClient {
    const id = client.id;
    const found = this.#byId.get(id);
    if (found !== undefined && found.revision === client.revision) {
      // Most recently used goes last.
      this.#byId.delete(id);
      this.#byId.set(id, found);
      if ("error" in found) throw found.error;
      return found;
    }
    let entry: CompiledClient | Refused;
    try {
      entry = compileClient(client, now);
    } catch (error) {
      entry = { revision: client.revision, error: readError(error) };
    }
    this.#byId.delete(id);
    this.#byId.set(id, entry);
    if (this.#byId.size > this.#max)
      this.#byId.delete(this.#byId.keys().next().value!);
    if ("error" in entry) throw entry.error;
    return entry;
  }
}
