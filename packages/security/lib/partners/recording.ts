/**
 * What `partnerVerification({ record })` records: each refusal, each
 * verified call, and a client's call from an address it has not called
 * from before.
 *
 * The address memory works the way the API key anomalies remember a key's
 * networks: one counter per client (its addresses learned) and one per
 * client and address key, each created with the memory's lifetime by an
 * atomic `increment` in the engine's shared store when `security` is given,
 * so a fleet learns each address once. A client's first address is
 * learned; a later one whose counter is new is a `partner.newAddress`.
 * A process that saw the pair within the last hour does not ask the store
 * again, and when the store fails, this process's own memory answers,
 * logged at most every ten seconds. Nothing here delays a call: the memory
 * is read after the call went on.
 */
import type { BunRequest } from "@bunnery/common";
import type { SharedStateStore } from "../engine/shared";
import type {
  PartnerClient,
  PartnerEvent,
  PartnerVerificationOptions,
} from "./types";
import { createHash } from "node:crypto";
import { ConfigError } from "@bunnery/common";
import { SHARED_STATES } from "../engine/internal";
import type { Unchecked } from "../policy/unchecked";
import { addressKey, parseAddress } from "../ip/address";

/** How long a client's addresses are remembered: 90 days. */
export const ADDRESS_MEMORY_MS = 90 * 86_400_000;

/** How long a process trusts its own word that a pair is known before asking the shared store again. */
const LOCAL_TRUST_MS = 3_600_000;

/** The most clients, and pairs, a process remembers itself. */
const MAX_LOCAL = 10_000;

/** The least time between two logs of the same failure. */
const LOG_INTERVAL_MS = 10_000;

/** What a refusal or a success is recorded with. */
export interface Outcome {
  /** Where. */
  readonly endpoint: PartnerEvent["endpoint"];
  /** The client, once known. */
  readonly client: PartnerClient | undefined;
  /** The address, once read. */
  readonly address: string | undefined;
}

/** The recorder of one verification. */
export interface Recording {
  /** Records a refusal. */
  readonly refused: (
    req: BunRequest,
    outcome: Outcome,
    code: NonNullable<PartnerEvent["code"]>,
    status: number,
    reason: string | undefined,
  ) => void;
  /** Records a verified call (or a client the token endpoint authenticated), then checks its address. */
  readonly verified: (
    req: BunRequest,
    endpoint: PartnerEvent["endpoint"],
    client: PartnerClient,
    address: string,
    keyId: string | undefined,
  ) => void;
}

/** A bounded map of expiries: the oldest entry goes first when it is full. */
class Expiries {
  readonly #entries = new Map<string, number>();

  /** Whether `key` holds at `now`. */
  has(key: string, now: number): boolean {
    const until = this.#entries.get(key);
    if (until === undefined) return false;
    if (until > now) return true;
    this.#entries.delete(key);
    return false;
  }

  /** Sets `key` until `until`. */
  set(key: string, until: number): void {
    this.#entries.delete(key);
    if (this.#entries.size >= MAX_LOCAL) {
      const oldest = this.#entries.keys().next();
      if (oldest.done !== true) this.#entries.delete(oldest.value);
    }
    this.#entries.set(key, until);
  }
}

/** A client id as a store key part: fixed length, whatever the id. */
function clientPart(id: string): string {
  return createHash("sha256").update(id).digest("base64url").slice(0, 22);
}

/** What a client's address is to its memory. */
type AddressVerdict = "learned" | "known" | "new";

/** The request's path as received, without its query. */
function pathOf(req: BunRequest): string {
  const url = req.originalUrl;
  const query = url.indexOf("?");
  return query === -1 ? url : url.slice(0, query);
}

/**
 * The recording of `options`, or `undefined` when nothing is recorded.
 * Throws a `ConfigError` for a `record` or `security` it cannot use.
 */
export function createRecording(
  options: Pick<PartnerVerificationOptions, "record" | "security">,
): Recording | undefined {
  const { record, security } = options;
  if (record !== undefined && typeof record !== "function")
    throw new ConfigError(
      "partnerVerification(): record must be a function that takes each partner event",
    );
  // A caller without the types (JavaScript) still gets the refusal.
  const given: Unchecked<"policy"> | null | undefined = security;
  if (
    given !== undefined &&
    (typeof given !== "object" ||
      given === null ||
      typeof given.policy !== "object")
  )
    throw new ConfigError(
      "partnerVerification(): security must be the engine createSecurity() made",
    );
  if (record === undefined) return undefined;

  const sharedOf =
    security === undefined ? undefined : SHARED_STATES.get(security);
  const store: SharedStateStore | undefined =
    typeof sharedOf === "function" ? sharedOf() : undefined;
  /** Clients with an address learned, in this process. */
  const clientsSeen = new Expiries();
  /** Pairs of a client and an address key known, in this process. */
  const pairs = new Expiries();
  /** Pairs this process asked the store about lately. */
  const asked = new Expiries();
  let recordLoggedAt = -Infinity;
  let storeLoggedAt = -Infinity;

  const emit = (req: BunRequest, event: PartnerEvent, now: number): void => {
    try {
      record(Object.freeze(event));
    } catch (error) {
      if (now - recordLoggedAt < LOG_INTERVAL_MS) return;
      recordLoggedAt = now;
      req.log.error(
        "partnerVerification(): record threw; the event was dropped",
        {
          error,
        },
      );
    }
  };

  const keyOf = (address: string): string => {
    const parsed = parseAddress(address);
    if (parsed === null) return address;
    return addressKey(parsed, security?.policy.source.keys?.ipv6Prefix ?? 64);
  };

  /** {@link AddressVerdict} in this process. */
  const local = (client: string, key: string, now: number): AddressVerdict => {
    const pair = `${client}\u0000${key}`;
    if (pairs.has(pair, now)) return "known";
    pairs.set(pair, now + ADDRESS_MEMORY_MS);
    if (!clientsSeen.has(client, now)) {
      clientsSeen.set(client, now + ADDRESS_MEMORY_MS);
      return "learned";
    }
    return "new";
  };

  /** {@link AddressVerdict} in the shared store, this process's memory kept current. */
  const shared = async (
    req: BunRequest,
    client: string,
    key: string,
    now: number,
  ): Promise<AddressVerdict> => {
    // Asked only with a store (see the caller).
    const store_ = store!;
    const part = clientPart(client);
    try {
      const [count, uses] = await Promise.all([
        store_.increment(`pa:c:${part}`, 1, ADDRESS_MEMORY_MS),
        store_.increment(
          `pa:a:${part}:${createHash("sha256").update(key).digest("base64url").slice(0, 22)}`,
          1,
          ADDRESS_MEMORY_MS,
        ),
      ]);
      local(client, key, now);
      if (uses > 1) return "known";
      return count <= 1 ? "learned" : "new";
    } catch (error) {
      if (now - storeLoggedAt >= LOG_INTERVAL_MS) {
        storeLoggedAt = now;
        req.log.warn(
          "@bunnery/security: the shared store failed a partner address check; this process's memory answers",
          { error },
        );
      }
      return local(client, key, now);
    }
  };

  return {
    refused: (req, outcome, code, status, reason) => {
      const now = Date.now();
      const address = outcome.address ?? "";
      const client = outcome.client;
      emit(
        req,
        {
          type: "partner.refused",
          at: now,
          endpoint: outcome.endpoint,
          ...(client === undefined ? {} : { client: client.id }),
          ...(client?.partner === undefined ? {} : { partner: client.partner }),
          code,
          ...(reason === undefined ? {} : { reason }),
          status,
          address,
          addressKey: address === "" ? "" : keyOf(address),
          method: req.method,
          path: pathOf(req),
        },
        now,
      );
    },
    verified: (req, endpoint, client, address, keyId) => {
      const now = Date.now();
      const key = keyOf(address);
      const base = {
        at: now,
        endpoint,
        client: client.id,
        ...(client.partner === undefined ? {} : { partner: client.partner }),
        address,
        addressKey: key,
        method: req.method,
        path: pathOf(req),
        ...(keyId === undefined ? {} : { keyId }),
      } as const;
      emit(req, { type: "partner.request", ...base }, now);
      if (address === "") return;
      const pair = `${client.id}\u0000${key}`;
      if (store === undefined || asked.has(pair, now)) {
        if (local(client.id, key, now) === "new")
          emit(req, { type: "partner.newAddress", ...base }, now);
        return;
      }
      asked.set(pair, now + LOCAL_TRUST_MS);
      void shared(req, client.id, key, now).then((verdict) => {
        if (verdict === "new")
          emit(
            req,
            { type: "partner.newAddress", ...base, at: Date.now() },
            now,
          );
      });
    },
  };
}
