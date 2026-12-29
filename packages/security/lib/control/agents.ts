/**
 * Agents' keys and health on the control plane (control-plane.md §7,
 * PR-CP4): an agent has its own HMAC key, bound to one service, made by an
 * operator and shown once; a rotation makes a new one and keeps the old
 * one (sealed, `agentKey.previous.secret`) until the agent first signs
 * with the new one or the grace ends; a revocation is at once. Its health
 * is a document of its own (`agentHealth`), written by its heartbeats.
 */
import { bodyOf } from "../store/bodies";
import { randomBytes } from "node:crypto";
import type { JsonObject, JsonValue } from "@bunnery/contract";
import { isJsonObject } from "../policy/unchecked";
import type { StoredDoc } from "../store/types";
import type { AgentHeartbeat } from "../agent/protocol";
import { AGENT_ID_PATTERN, BAN_REPORT_LIMITS } from "../agent/protocol";
import type {
  AgentCreateInput,
  AgentDto,
  AgentSecretDto,
  AgentStatus,
} from "./contract/types";
import type { Operator, ResolvedAgentsOptions } from "./options";
import type { ControlPlane } from "./plane";
import { ApiProblem, conflict, notFound } from "./problems";
import { serviceScope } from "./scopes";

/** An agent key's stored body. Its `secret` and `previous.secret` are sealed by default. */
export interface AgentKeyBody {
  /** The service it serves. */
  service: string;
  /** Its display name. */
  name: string;
  /** Its HMAC secret. */
  secret: string;
  /** The secret a rotation replaced, while it is still accepted. */
  previous: { secret: string; until: number } | null;
  /** When it was made. */
  createdAt: number;
  /** Who made it. */
  createdBy: string;
  /** When it was last rotated. */
  rotatedAt: number | null;
  /** When it was revoked. */
  revokedAt: number | null;
  /**
   * The client certificates' thumbprints (43 base64url characters, no
   * prefix) its signed requests must arrive with; absent when unbound.
   */
  certificate?: string[];
}

/** An agent's stored health. */
export interface AgentHealthBody {
  /** Its first signed request, epoch ms. */
  firstSeen: number;
  /** Its last heartbeat; `null` before the first. */
  lastSeen: number | null;
  /** What its last heartbeat said. */
  reported: AgentDto["reported"];
}

/** What an agent certificate's thumbprint starts with in the API. */
const CERTIFICATE_PREFIX = "x5t#S256:";

/** A new secret: 32 random bytes, base64url. */
function newSecret(): string {
  return randomBytes(32).toString("base64url");
}

/**
 * Whether `error` is the sealing codec's `SealedFieldError`: a sealed field
 * that did not open. Matched by name, not by class, so the control plane
 * never loads `./sealing` (it needs the optional peer @bunnery/cache).
 */
function isSealedFieldError(error: unknown): error is Error {
  return error instanceof Error && error.name === "SealedFieldError";
}

/** `value` when it is a number or `null`; `undefined` otherwise. */
function numberOrNull(value: JsonValue | undefined): number | null | undefined {
  return value === null || typeof value === "number" ? value : undefined;
}

/**
 * The fields of an agent key a closed read answers when its secret does not
 * open: every field but the secrets, which stay sealed and are never read.
 * `undefined` when one of them is not what it should be (sealed too, by a
 * field map that seals more than the secrets): such a key cannot be listed.
 */
function unsealedFieldsOf(
  stored: JsonValue,
): Omit<AgentKeyBody, "secret" | "previous"> | undefined {
  if (!isJsonObject(stored)) return undefined;
  const body = stored;
  const rotatedAt = numberOrNull(body.rotatedAt);
  const revokedAt = numberOrNull(body.revokedAt);
  if (
    typeof body.service !== "string" ||
    typeof body.name !== "string" ||
    typeof body.createdAt !== "number" ||
    typeof body.createdBy !== "string" ||
    rotatedAt === undefined ||
    revokedAt === undefined
  ) {
    return undefined;
  }
  const certificate = Array.isArray(body.certificate)
    ? body.certificate.filter((value) => typeof value === "string")
    : undefined;
  return {
    service: body.service,
    name: body.name,
    createdAt: body.createdAt,
    createdBy: body.createdBy,
    rotatedAt,
    revokedAt,
    ...(certificate === undefined ? {} : { certificate }),
  };
}

/**
 * An agent key as {@link AgentRegistry} reads it: opened, or, when its
 * sealed secret does not open, its unsealed fields from a closed read.
 */
type KeyRead =
  | {
      /** The key opened. */
      readonly readable: true;
      /** The stored document, its body an {@link AgentKeyBody}. */
      readonly doc: StoredDoc;
    }
  | {
      /** The key's secret did not open. */
      readonly readable: false;
      /** The stored document from a closed read: its revision and dates. */
      readonly doc: StoredDoc;
      /** Its fields but the secrets. */
      readonly fields: Omit<AgentKeyBody, "secret" | "previous">;
    };

/** Agents' keys and health; see the module's description. */
export class AgentRegistry {
  /**
   * @param plane The control plane.
   * @param options The agents' options.
   */
  constructor(
    private readonly plane: ControlPlane,
    private readonly options: ResolvedAgentsOptions,
  ) {}

  /**
   * The unreadable keys already warned about, as `id@revision`: the warning
   * is logged once per key and revision in a process, not on every list.
   */
  readonly #warned = new Set<string>();

  /** The control plane's clock. */
  get #now(): number {
    return this.plane.now();
  }

  /** The heartbeat interval, ms. */
  get heartbeatIntervalMs(): number {
    return this.options.heartbeatIntervalMs;
  }

  /** An agent's key record, or `undefined`. */
  async key(id: string): Promise<StoredDoc | undefined> {
    return AGENT_ID_PATTERN.test(id)
      ? await this.plane.store.get("agentKey", id)
      : undefined;
  }

  /**
   * Reads `id`'s key. When its sealed secret does not open (the sealing key
   * changed or was lost), reads it again without opening it, logs a warning
   * (unless `warn` is `false`) and answers its other fields; any other error
   * propagates, and so does a key whose other fields are sealed too.
   *
   * @param warn Whether an unreadable key logs the warning that asks for a
   *   rotation: `false` for a change that replaces the key (`rotate()`,
   *   `revoke()`), where that advice would already be followed.
   */
  async #read(id: string, warn = true): Promise<KeyRead | undefined> {
    if (!AGENT_ID_PATTERN.test(id)) return undefined;
    try {
      const doc = await this.plane.store.get("agentKey", id);
      return doc === undefined ? undefined : { readable: true, doc };
    } catch (error) {
      if (!isSealedFieldError(error)) throw error;
      const closed = await this.plane.store.get("agentKey", id, {
        open: false,
      });
      return closed === undefined
        ? undefined
        : this.#unreadable(closed, error, warn);
    }
  }

  /**
   * A key from a closed read whose secret did not open (`error`), with a
   * warning unless it is revoked or `warn` is `false`; rethrows `error` when
   * its other fields cannot be read either.
   */
  #unreadable(closed: StoredDoc, error: Error, warn: boolean): KeyRead {
    const fields = unsealedFieldsOf(closed.doc);
    if (fields === undefined) throw error;
    // A revoked key accepts nothing anyway: listed as revoked, no warning.
    if (fields.revokedAt !== null || !warn)
      return { readable: false, doc: closed, fields };
    const seen = `${closed.id}@${closed.revision}`;
    if (this.#warned.has(seen)) return { readable: false, doc: closed, fields };
    this.#warned.add(seen);
    this.plane.logger.warn(
      `@bunnery/security agents: agent "${closed.id}"'s key did not open, so it is listed as unreadable and its requests are refused; rotate its secret to replace it`,
      {
        agent: closed.id,
        reason:
          "reason" in error && typeof error.reason === "string"
            ? error.reason
            : null,
        field:
          "path" in error && typeof error.path === "string" ? error.path : null,
      },
    );
    return { readable: false, doc: closed, fields };
  }

  /**
   * Writes `id`'s key if its stored revision is `ifRevision` (`null`: if it
   * does not exist); whether it did. A refusal whose current key does not
   * open (the store reads it to answer the conflict) is still a refusal.
   */
  async #put(
    id: string,
    body: AgentKeyBody,
    ifRevision: number | null,
  ): Promise<boolean> {
    try {
      return (await this.plane.store.put("agentKey", id, body, ifRevision)).ok;
    } catch (error) {
      if (isSealedFieldError(error)) return false;
      throw error;
    }
  }

  /** The secrets a request from this agent may be signed with: the current, then the replaced one while accepted. */
  secretsOf(body: AgentKeyBody): string[] {
    return body.previous !== null && body.previous.until > this.#now
      ? [body.secret, body.previous.secret]
      : [body.secret];
  }

  /** An agent's status from its key and health. */
  #status(
    body: AgentKeyBody,
    health: AgentHealthBody | undefined,
  ): AgentStatus {
    if (body.revokedAt !== null) return "revoked";
    if (health === undefined || health.lastSeen === null) return "never-seen";
    if (health.reported?.health === "signature-failing")
      return "signature-failing";
    const missed =
      (this.#now - health.lastSeen) / this.options.heartbeatIntervalMs;
    return missed > 10 ? "offline" : missed > 3 ? "late" : "ok";
  }

  /** An agent as the API answers it. */
  async dto(doc: StoredDoc): Promise<AgentDto> {
    return await this.#dtoOf({ readable: true, doc });
  }

  /**
   * An agent as the API answers it, from a {@link KeyRead}: one whose
   * secret did not open is `unreadable` (`revoked` once revoked), with no
   * replaced secret accepted.
   */
  async #dtoOf(read: KeyRead): Promise<AgentDto> {
    const { doc } = read;
    const stored = await this.plane.store.get("agentHealth", doc.id);
    const health =
      stored === undefined ? undefined : bodyOf("agentHealth", stored);
    const body = read.readable ? bodyOf("agentKey", doc) : undefined;
    const fields = read.readable ? bodyOf("agentKey", doc) : read.fields;
    return {
      id: doc.id,
      service: fields.service,
      name: fields.name,
      createdAt: fields.createdAt,
      createdBy: fields.createdBy,
      rotatedAt: fields.rotatedAt,
      previousAcceptedUntil:
        body !== undefined &&
        body.previous !== null &&
        body.previous.until > this.#now
          ? body.previous.until
          : null,
      revokedAt: fields.revokedAt,
      status:
        body !== undefined
          ? this.#status(body, health)
          : fields.revokedAt === null
            ? "unreadable"
            : "revoked",
      lastSeen: health?.lastSeen ?? null,
      reported: health?.reported ?? null,
      ...(fields.certificate === undefined
        ? {}
        : {
            certificate: fields.certificate.map(
              (thumbprint) => `${CERTIFICATE_PREFIX}${thumbprint}`,
            ),
          }),
      revision: doc.revision,
    };
  }

  /** Makes an agent's key for a service. Audited; the secret is never in the entry. */
  async create(
    input: AgentCreateInput,
    operator: Operator,
  ): Promise<AgentSecretDto> {
    const id = input.id ?? `agent_${randomBytes(8).toString("hex")}`;
    if (!AGENT_ID_PATTERN.test(id)) {
      throw new ApiProblem(
        400,
        "invalid_request",
        `"${id}" is not an agent id ([\\w-]{1,64})`,
        { params: { id } },
      );
    }
    if (input.certificate?.length === 0) {
      throw new ApiProblem(
        400,
        "invalid_request",
        "certificate must hold 1 to 4 thumbprints, or be left out",
      );
    }
    await this.plane.getService(input.service);
    const secret = newSecret();
    const body: AgentKeyBody = {
      service: input.service,
      name: input.name ?? id,
      secret,
      previous: null,
      createdAt: this.#now,
      createdBy: operator.id,
      rotatedAt: null,
      revokedAt: null,
      ...(input.certificate === undefined
        ? {}
        : {
            certificate: input.certificate.map((thumbprint) =>
              thumbprint.slice(CERTIFICATE_PREFIX.length),
            ),
          }),
    };
    const doc = await this.plane.audited(
      {
        action: "agent.create",
        scope: serviceScope(input.service),
        target: { kind: "agentKey", id, revision: 1 },
        after: {
          service: body.service,
          name: body.name,
          ...(input.certificate === undefined
            ? {}
            : { certificate: [...input.certificate] }),
        },
      },
      async () => {
        if (!(await this.#put(id, body, null))) {
          throw conflict(`agent "${id}" exists`, null, { kind: "agent", id });
        }
        return (await this.plane.store.get("agentKey", id))!;
      },
    );
    return { agent: await this.dto(doc), secret };
  }

  /**
   * The key of `id` for a change at `revision`, readable or not; a 404, or
   * a 409 for a revoked one. An unreadable key logs no warning here: every
   * change replaces its secret, which is what the warning asks for.
   */
  async #forChange(id: string, revision: number): Promise<KeyRead> {
    const read = await this.#read(id, false);
    if (read === undefined)
      throw notFound(`agent "${id}"`, { kind: "agent", id });
    const revokedAt = read.readable
      ? bodyOf("agentKey", read.doc).revokedAt
      : read.fields.revokedAt;
    if (revokedAt !== null) {
      throw new ApiProblem(409, "conflict", `agent "${id}" is revoked`, {
        params: { id },
      });
    }
    if (read.doc.revision !== revision) {
      throw conflict(
        `agent "${id}" changed since revision ${revision}`,
        await this.#dtoOf(read),
        { kind: "agent", id, revision },
      );
    }
    return read;
  }

  /**
   * A new secret for `id`, shown once; the old one stays accepted until the
   * agent first signs with the new one, or the grace ends. Audited. For a
   * key whose secret does not open (`unreadable`), the new secret replaces
   * it with none kept: the agent is refused until it uses the new one.
   */
  async rotate(id: string, revision: number): Promise<AgentSecretDto> {
    const read = await this.#forChange(id, revision);
    const secret = newSecret();
    let body: AgentKeyBody;
    let after: JsonObject;
    if (read.readable) {
      const old = bodyOf("agentKey", read.doc);
      const until = this.#now + this.options.rotationGraceMs;
      body = {
        ...old,
        secret,
        previous: { secret: old.secret, until },
        rotatedAt: this.#now,
      };
      after = { previousAcceptedUntil: until };
    } else {
      // Built field by field: nothing of the closed read's sealed values is
      // written back.
      body = { ...read.fields, secret, previous: null, rotatedAt: this.#now };
      after = { previousAcceptedUntil: null, replacedUnreadable: true };
    }
    const written = await this.plane.audited(
      {
        action: "agent.rotate",
        scope: serviceScope(body.service),
        target: { kind: "agentKey", id, revision: revision + 1 },
        after,
      },
      async () => {
        if (!(await this.#put(id, body, revision)))
          throw conflict(
            `agent "${id}" changed since revision ${revision}`,
            null,
            { kind: "agent", id, revision },
          );
        return (await this.plane.store.get("agentKey", id))!;
      },
    );
    return { agent: await this.dto(written), secret };
  }

  /** Revokes `id` at once: no secret of it is accepted again. Audited. */
  async revoke(
    id: string,
    revision: number,
    operator: Operator,
  ): Promise<AgentDto> {
    const read = await this.#forChange(id, revision);
    const body: AgentKeyBody = read.readable
      ? {
          ...bodyOf("agentKey", read.doc),
          previous: null,
          revokedAt: this.#now,
        }
      : // A secret that does not open is not written back: a fresh one,
        // never shown, takes its place (a revoked key accepts none anyway).
        {
          ...read.fields,
          secret: newSecret(),
          previous: null,
          revokedAt: this.#now,
        };
    const written = await this.plane.audited(
      {
        action: "agent.revoke",
        scope: serviceScope(body.service),
        target: { kind: "agentKey", id, revision: revision + 1 },
        after: read.readable
          ? { revokedBy: operator.id }
          : { revokedBy: operator.id, replacedUnreadable: true },
      },
      async () => {
        if (!(await this.#put(id, body, revision)))
          throw conflict(
            `agent "${id}" changed since revision ${revision}`,
            null,
            { kind: "agent", id, revision },
          );
        return (await this.plane.store.get("agentKey", id))!;
      },
    );
    return await this.dto(written);
  }

  /** A page of agents by id. */
  async list(
    limit: number,
    cursor?: string,
  ): Promise<{ items: AgentDto[]; next?: string }> {
    const query = {
      limit,
      sort: "id",
      ...(cursor === undefined ? {} : { cursor }),
    } as const;
    const items: AgentDto[] = [];
    let page;
    try {
      page = await this.plane.store.list("agentKey", query);
    } catch (error) {
      if (!isSealedFieldError(error)) throw error;
      // A key on the page does not open: the same page read closed, each
      // key then read on its own, so only the unreadable ones are marked.
      page = await this.plane.store.list("agentKey", query, { open: false });
      for (const closed of page.items) {
        const read = await this.#read(closed.id);
        if (read !== undefined) items.push(await this.#dtoOf(read));
      }
      return { items, ...(page.next === undefined ? {} : { next: page.next }) };
    }
    for (const doc of page.items) items.push(await this.dto(doc));
    return { items, ...(page.next === undefined ? {} : { next: page.next }) };
  }

  /** One agent; `unreadable` when its secret does not open. */
  async get(id: string): Promise<AgentDto> {
    const read = await this.#read(id);
    if (read === undefined)
      throw notFound(`agent "${id}"`, { kind: "agent", id });
    return await this.#dtoOf(read);
  }

  /**
   * After a verified request: records the first contact, and ends a
   * rotation when the agent signed with its new secret. Both are audit
   * events (the user's decision); a race loses quietly.
   */
  async verified(doc: StoredDoc, keyIndex: number): Promise<void> {
    const body = bodyOf("agentKey", doc);
    const now = this.#now;
    const first = await this.plane.store.put(
      "agentHealth",
      doc.id,
      {
        firstSeen: now,
        lastSeen: null,
        reported: null,
      } satisfies AgentHealthBody,
      null,
    );
    if (first.ok) {
      await this.plane.audit.event(
        "agent.firstContact",
        serviceScope(body.service),
        {
          target: { kind: "agentKey", id: doc.id },
        },
      );
    }
    if (keyIndex === 0 && body.previous !== null) {
      const put = await this.plane.store.put(
        "agentKey",
        doc.id,
        { ...body, previous: null } satisfies AgentKeyBody,
        doc.revision,
      );
      if (put.ok) {
        await this.plane.audit.event(
          "agent.keyRotated",
          serviceScope(body.service),
          {
            target: { kind: "agentKey", id: doc.id },
          },
        );
      }
    }
  }

  /**
   * Records a heartbeat; a change of `signature-failing` is an audit event
   * (and its start an alert). Retries a raced write once.
   */
  async heartbeat(doc: StoredDoc, beat: AgentHeartbeat): Promise<void> {
    const body = bodyOf("agentKey", doc);
    const reported: NonNullable<AgentDto["reported"]> = {
      agentVersion: beat.agentVersion,
      bundleVersion: beat.bundle?.version ?? null,
      bundleKeyId: beat.bundle?.keyId ?? null,
      bundleExpired: beat.bundle?.expired ?? false,
      banSeq: beat.bans.seq,
      banCount: beat.bans.count,
      health: beat.health,
      ...(beat.lastError === undefined ? {} : { lastError: beat.lastError }),
      ...(beat.intel === undefined
        ? {}
        : {
            intel: {
              feeds: beat.intel.feeds.map((feed) => ({
                id: feed.id,
                size: feed.size,
                refreshedAt: feed.refreshedAt,
                attemptedAt: feed.attemptedAt,
                ...(feed.error === undefined ? {} : { error: feed.error }),
              })),
            },
          }),
      ...(beat.crawlers === undefined
        ? {}
        : {
            crawlers: {
              conflicts: beat.crawlers.conflicts.map((c) => ({
                crawler: c.crawler,
                ...(c.entry === undefined ? {} : { entry: c.entry }),
                ...(c.ban === undefined ? {} : { ban: c.ban }),
                range: c.range,
              })),
              total: beat.crawlers.total,
            },
          }),
      ...(beat.captcha === undefined
        ? {}
        : {
            captcha: {
              providers: beat.captcha.providers.map((p) => ({
                provider: p.provider,
                kind: p.kind,
                score: p.score,
                action: p.action,
                state: p.state,
                failures: p.failures,
                downUntil: p.downUntil,
                lastUnavailableAt: p.lastUnavailableAt,
                ...(p.lastError === undefined
                  ? {}
                  : { lastError: p.lastError }),
              })),
            },
          }),
      ...(beat.warnings === undefined
        ? {}
        : {
            warnings: beat.warnings.map((w) => ({
              kind: w.kind,
              since: w.since,
              ...(w.share === undefined ? {} : { share: w.share }),
            })),
          }),
      ...(beat.bansDropped === undefined
        ? {}
        : { bansDropped: beat.bansDropped }),
    };
    if (beat.bansDropped !== undefined && beat.bansDropped > 0) {
      // Never silent: the operators hear of every report an agent dropped.
      this.plane.alert({
        kind: "agent.banReportsDropped",
        severity: "warning",
        message: `agent "${doc.id}" of ${serviceScope(body.service)} dropped ${beat.bansDropped} ban report${beat.bansDropped === 1 ? "" : "s"} since its last heartbeat (past its cap of ${BAN_REPORT_LIMITS.perMinute} a minute, or unsendable); its engine still enforces them`,
        detail: {
          agent: doc.id,
          service: body.service,
          dropped: beat.bansDropped,
        },
      });
    }
    for (let attempt = 0; attempt < 2; attempt++) {
      const current = await this.plane.store.get("agentHealth", doc.id);
      const previous =
        current === undefined ? undefined : bodyOf("agentHealth", current);
      const next: AgentHealthBody = {
        firstSeen: previous?.firstSeen ?? this.#now,
        lastSeen: this.#now,
        reported,
      };
      const put = await this.plane.store.put(
        "agentHealth",
        doc.id,
        next,
        current?.revision ?? null,
      );
      if (!put.ok) continue;
      const was = previous?.reported?.health === "signature-failing";
      const is = beat.health === "signature-failing";
      if (was !== is) {
        const scope = serviceScope(body.service);
        await this.plane.audit.event(
          is ? "agent.signatureFailing" : "agent.signatureRecovered",
          scope,
          {
            target: { kind: "agentKey", id: doc.id },
            ...(beat.lastError === undefined
              ? {}
              : { lastError: beat.lastError }),
          },
        );
        if (is) {
          this.plane.alert({
            kind: "agent.signatureFailing",
            severity: "critical",
            message: `agent "${doc.id}" of ${scope} refuses every bundle or ban batch it fetches: their signatures fail; it keeps enforcing its last good bundle`,
            detail: {
              agent: doc.id,
              service: body.service,
              lastError: beat.lastError ?? null,
            },
          });
        }
      }
      return;
    }
  }
}
