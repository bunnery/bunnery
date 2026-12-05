/**
 * The idle timeout (docs/plans/bun-security/idle-timeout.md): an operator
 * who is inactive too long is signed out, by the server, whatever their
 * browser does.
 *
 * - **The setting** is one document (`sessionPolicy`), off until someone
 *   turns it on, or `sessions.maxIdle` does.
 * - **Each session** has a small document of its own (`operatorSession`,
 *   `live:<hash>`) with the time of its last real activity: a change, or
 *   what the browser reports. An ordinary request, a refresh and the live
 *   stream never extend it.
 * - **The end** is written as `ended:<hash>` and kept for 90 days, so an old
 *   cookie cannot come back as a new session. One instance wins the write,
 *   audits it and has the host end its own session; the live document stays
 *   until the host has, and the next pass tries again.
 *
 * Internal, never exported from `./control`.
 */
import type { BunRequest, BunResponse } from "@kingsleyweb/bun-common";
import type {
  SessionActivityKind,
  SessionPolicy,
  SessionStateDto,
} from "./contract/types";
import type { Operator, ResolvedSecurityApiOptions } from "./options";
import type { ControlPlane } from "./plane";
import type { StoredDoc } from "../store/types";
import { parseDuration, withTimeout } from "@kingsleyweb/bun-common";
import { breakGlassOperators } from "./audit/context";
import { BREAK_GLASS_SESSIONS } from "./caller";
import { ApiProblem, conflict } from "./problems";

/** The request an operator's session ends with, when there is one. */
export interface SessionExchange {
  /** The request. */
  readonly req: BunRequest;
  /** Its response, for a host clearing cookies. */
  readonly res: BunResponse;
}

/** The setting before anyone saves one. */
export const DEFAULT_SESSION_POLICY: SessionPolicy = Object.freeze({
  enabled: false,
  timeout: "15m",
  warnBefore: "1m",
  activity: ["pointer", "keyboard", "navigation", "write"],
  onExpire: "logout",
  unlockWith: "password",
} as const);

/** The shortest and the longest timeout, ms. */
export const IDLE_LIMITS = Object.freeze({
  min: 60_000,
  max: 86_400_000,
  minWarn: 10_000,
});

/** How long an instance uses the setting it read, ms. */
const POLICY_CACHE_MS = 5_000;

/** Activity this soon after the last one recorded is not written again, ms. */
const ACTIVITY_STEP_MS = 5_000;

/** How long the host may take to end its session, ms. */
const END_TIMEOUT_MS = 10_000;

/** How long after a try to end a host session another instance may try, ms. */
const END_RETRY_MS = 30_000;

/** How often ending a host session is tried. */
const END_TRIES = 5;

/** How long an ended session is remembered, ms. */
const ENDED_KEPT_MS = 90 * 86_400_000;

/** How often a lost compare-and-set is tried again. */
const MAX_RACES = 10;

/** The setting's document id. */
const POLICY_ID = "global";

/** The setting as stored. */
interface PolicyBody {
  /** The setting. */
  readonly policy: SessionPolicy;
  /** When it was saved: no session counts as idle from before. */
  readonly savedAt: number;
}

/** A session as stored, while it is live. */
interface SessionBody {
  /** `ended` while the host has yet to end its own session. */
  readonly state: "active" | "ended";
  /** Who, as the host's `end` is given them. */
  readonly operator: Operator;
  /** A break-glass session: the host has none to end. */
  readonly breakGlass: boolean;
  /** The last real activity, epoch ms. */
  readonly lastActivityAt: number;
  /** How often ending the host's session was tried. */
  readonly tries: number;
}

/** The setting in force. */
interface Rule {
  /** The setting, its ceiling applied. */
  readonly policy: SessionPolicy;
  /** The stored document's revision; `null` for none. */
  readonly revision: number | null;
  /** In milliseconds. */
  readonly timeoutMs: number;
  /** In milliseconds. */
  readonly warnBeforeMs: number;
  /** When the setting was saved, epoch ms. */
  readonly since: number;
}

/** A session being tracked. */
interface Tracked {
  /** The setting in force. */
  readonly rule: Rule;
  /** Its document. */
  readonly doc: { readonly body: SessionBody; readonly revision: number };
  /** How long until it ends, ms. */
  readonly remainingMs: number;
}

/** Milliseconds as a duration to read: `15m`, `90s`. */
export function durationText(ms: number): string {
  for (const [unit, size] of [
    ["h", 3_600_000],
    ["m", 60_000],
    ["s", 1_000],
  ] as const) {
    if (ms % size === 0) return `${ms / size}${unit}`;
  }
  return `${ms}ms`;
}

/** The refusal of an ended session. */
function expired(): ApiProblem {
  return new ApiProblem(
    401,
    "session_expired",
    "you were signed out after a time without activity; sign in again",
  );
}

/** A session's key, and whether it is a break-glass one; `undefined` for a caller without one. */
function identify(
  operator: Operator,
): { readonly key: string; readonly breakGlass: boolean } | undefined {
  const breakGlass = BREAK_GLASS_SESSIONS.get(operator);
  const session = breakGlass?.id ?? operator.sessionId;
  if (session === undefined || session === "") return undefined;
  return {
    key: new Bun.CryptoHasher("sha256")
      .update(JSON.stringify([breakGlass !== undefined, operator.id, session]))
      .digest("hex"),
    breakGlass: breakGlass !== undefined,
  };
}

/** The sessions of a control plane's operators; see the module's description. */
export class OperatorSessions {
  readonly #plane: ControlPlane;
  readonly #options: ResolvedSecurityApiOptions;
  /** The setting as last read. */
  #cached: { readonly at: number; readonly rule: Rule } | undefined;

  constructor(plane: ControlPlane, options: ResolvedSecurityApiOptions) {
    this.#plane = plane;
    this.#options = options;
  }

  // ── The setting ───────────────────────────────────────────────────────────

  /** A stored setting under the ceiling. */
  #ruleOf(doc: StoredDoc | undefined): Rule {
    const stored = doc?.doc as PolicyBody | undefined;
    const policy = stored?.policy ?? DEFAULT_SESSION_POLICY;
    const ceiling = this.#options.sessions?.maxIdleMs;
    const chosen = parseDuration(policy.timeout)!;
    const timeoutMs =
      ceiling === undefined
        ? chosen
        : policy.enabled
          ? Math.min(chosen, ceiling)
          : ceiling;
    const warnBeforeMs = Math.min(
      parseDuration(policy.warnBefore)!,
      timeoutMs / 2,
    );
    return {
      policy: {
        ...policy,
        enabled: policy.enabled || ceiling !== undefined,
        timeout: durationText(timeoutMs),
        warnBefore: durationText(warnBeforeMs),
      },
      revision: doc?.revision ?? null,
      timeoutMs,
      warnBeforeMs,
      since: stored?.savedAt ?? 0,
    };
  }

  /** The setting as it is now, for reading and changing it. */
  async policy(): Promise<{
    policy: SessionPolicy;
    revision: number | null;
    maxIdle: string | null;
  }> {
    const { policy, revision } = this.#ruleOf(
      await this.#plane.store.get("sessionPolicy", POLICY_ID),
    );
    const ceiling = this.#options.sessions?.maxIdleMs;
    return {
      policy,
      revision,
      maxIdle: ceiling === undefined ? null : durationText(ceiling),
    };
  }

  /**
   * The setting in force, read at most every 5 s; `undefined` while it is
   * off, and on an instance that could not end a session.
   */
  async #rule(): Promise<Rule | undefined> {
    if (this.#options.sessions === undefined) return undefined;
    const now = this.#options.now();
    if (
      this.#cached === undefined ||
      Math.abs(now - this.#cached.at) >= POLICY_CACHE_MS
    ) {
      this.#cached = {
        at: now,
        rule: this.#ruleOf(
          await this.#plane.store.get("sessionPolicy", POLICY_ID),
        ),
      };
    }
    const { rule } = this.#cached;
    return rule.policy.enabled ? rule : undefined;
  }

  /**
   * Checks a setting to save: a `422` with why it cannot hold. `operator`
   * is who turns it on, when they do so themselves.
   */
  checkPolicy(input: SessionPolicy, operator?: Operator): SessionPolicy {
    const refuse = (detail: string): never => {
      throw new ApiProblem(422, "invalid_request", detail);
    };
    const { sessions } = this.#options;
    const timeoutMs = parseDuration(input.timeout) ?? 0;
    const warnMs = parseDuration(input.warnBefore) ?? 0;
    if (timeoutMs < IDLE_LIMITS.min || timeoutMs > IDLE_LIMITS.max)
      refuse("timeout must be a duration from 1m to 24h");
    if (warnMs < IDLE_LIMITS.minWarn || warnMs > timeoutMs / 2)
      refuse("warnBefore must be from 10s to half the timeout");
    if (input.activity.length === 0)
      refuse("choose at least one kind of activity");
    if (sessions?.maxIdleMs !== undefined) {
      const ceiling = durationText(sessions.maxIdleMs);
      if (!input.enabled)
        refuse(`this server requires a timeout of at most ${ceiling}`);
      if (timeoutMs > sessions.maxIdleMs)
        refuse(`this server allows a timeout of at most ${ceiling}`);
    }
    if (input.enabled && sessions === undefined) {
      refuse(
        "this server cannot sign anyone out: set createSecurityApi's `sessions` option",
      );
    }
    if (input.onExpire === "lock")
      refuse('this server cannot lock a session: choose "logout"');
    if (
      input.enabled &&
      operator !== undefined &&
      !breakGlassOperators.has(operator) &&
      identify(operator) === undefined
    ) {
      refuse(
        "this server's sign-ins have no session id, so none could be signed out",
      );
    }
    return {
      enabled: input.enabled,
      timeout: durationText(timeoutMs),
      warnBefore: durationText(warnMs),
      activity: [...new Set(input.activity)],
      onExpire: input.onExpire,
      unlockWith: input.unlockWith,
    };
  }

  /** Saves the setting at `revision` (`null`: the first). Audited. */
  async savePolicy(
    input: SessionPolicy,
    revision: number | null,
  ): Promise<Awaited<ReturnType<OperatorSessions["policy"]>>> {
    const policy = this.checkPolicy(input);
    const before = await this.policy();
    await this.#plane.audited(
      {
        action: "sessionPolicy.update",
        scope: "global",
        target: {
          kind: "sessionPolicy",
          id: POLICY_ID,
          revision: (revision ?? 0) + 1,
        },
        before: before.policy,
        after: policy,
      },
      async () => {
        const body: PolicyBody = { policy, savedAt: this.#options.now() };
        const written = await this.#plane.store.put(
          "sessionPolicy",
          POLICY_ID,
          body,
          revision,
        );
        if (!written.ok)
          throw conflict(
            "the session setting changed since it was read",
            await this.policy(),
          );
      },
    );
    this.#cached = undefined;
    return await this.policy();
  }

  // ── A session ─────────────────────────────────────────────────────────────

  /**
   * The session `operator` calls with: a `401 session_expired` when it has
   * ended, or ends now because its time is up. `undefined` when it is not
   * tracked (the setting is off, or the caller has no session). Never
   * extends it.
   */
  async check(
    operator: Operator,
    exchange?: SessionExchange,
  ): Promise<Tracked | undefined> {
    const id = identify(operator);
    if (id === undefined) return undefined;
    const { store } = this.#plane;
    const rule = await this.#rule();
    if (rule === undefined) {
      // A break-glass token ends by being refused, whatever the setting.
      if (
        id.breakGlass &&
        (await store.get("operatorSession", `ended:${id.key}`)) !== undefined
      ) {
        throw expired();
      }
      return undefined;
    }
    for (let race = 0; race < MAX_RACES; race++) {
      const doc = await store.get("operatorSession", `live:${id.key}`);
      if (doc === undefined) {
        if (
          (await store.get("operatorSession", `ended:${id.key}`)) !== undefined
        )
          throw expired();
        const body: SessionBody = {
          state: "active",
          operator: {
            id: operator.id,
            ...(operator.name === undefined ? {} : { name: operator.name }),
            ...(operator.sessionId === undefined
              ? {}
              : { sessionId: operator.sessionId }),
            ...(operator.realActor === undefined
              ? {}
              : { realActor: operator.realActor }),
          },
          breakGlass: id.breakGlass,
          lastActivityAt: this.#options.now(),
          tries: 0,
        };
        const written = await store.put(
          "operatorSession",
          `live:${id.key}`,
          body,
          null,
        );
        if (!written.ok) continue;
        return {
          rule,
          doc: { body, revision: written.revision },
          remainingMs: rule.timeoutMs,
        };
      }
      const body = doc.doc as SessionBody;
      if (body.state === "ended") throw expired();
      const remainingMs = this.#remaining(body, rule);
      if (remainingMs > 0)
        return { rule, doc: { body, revision: doc.revision }, remainingMs };
      if (await this.#expire(doc, rule, exchange)) throw expired();
    }
    throw new Error("bun-security: the session's record keeps changing");
  }

  /** How long a session has left, ms; zero or less when its time is up. */
  #remaining(body: SessionBody, rule: Rule): number {
    return (
      Math.max(body.lastActivityAt, rule.since) +
      rule.timeoutMs -
      this.#options.now()
    );
  }

  /**
   * The session after `kinds` of activity. Near its end only a change and
   * `confirm` ("Stay signed in") count, so moving the mouse over the warning
   * does not dismiss it.
   */
  async active(
    operator: Operator,
    kinds: readonly (SessionActivityKind | "confirm")[],
    exchange?: SessionExchange,
  ): Promise<Tracked | undefined> {
    for (let race = 0; race < MAX_RACES; race++) {
      const found = await this.check(operator, exchange);
      if (found === undefined) return undefined;
      const { rule, doc, remainingMs } = found;
      const warned = remainingMs <= rule.warnBeforeMs;
      const counts = kinds.some(
        (kind) =>
          kind === "confirm" ||
          (rule.policy.activity.includes(kind) &&
            (!warned || kind === "write")),
      );
      if (!counts || rule.timeoutMs - remainingMs < ACTIVITY_STEP_MS)
        return found;
      const body: SessionBody = {
        ...doc.body,
        lastActivityAt: this.#options.now(),
      };
      const written = await this.#plane.store.put(
        "operatorSession",
        `live:${identify(operator)!.key}`,
        body,
        doc.revision,
      );
      if (written.ok) {
        return {
          rule,
          doc: { body, revision: written.revision },
          remainingMs: rule.timeoutMs,
        };
      }
    }
    throw new Error("bun-security: the session's record keeps changing");
  }

  /** What `GET /session` answers about a session {@link check} or {@link active} found. */
  state(operator: Operator, found: Tracked | undefined): SessionStateDto {
    return {
      operatorId: operator.id,
      idle:
        found === undefined
          ? null
          : {
              state: "active",
              remainingMs: found.remainingMs,
              warnBeforeMs: found.rule.warnBeforeMs,
              activity: found.rule.policy.activity,
              onExpire: found.rule.policy.onExpire,
              unlockWith: found.rule.policy.unlockWith,
            },
    };
  }

  // ── Its end ───────────────────────────────────────────────────────────────

  /** Ends a session whose time is up; `false` when another instance changed it first. */
  async #expire(
    doc: StoredDoc,
    rule: Rule,
    exchange?: SessionExchange,
  ): Promise<boolean> {
    const body: SessionBody = {
      ...(doc.doc as SessionBody),
      state: "ended",
      tries: 1,
    };
    const { store, audit, logger } = this.#plane;
    const written = await store.put(
      "operatorSession",
      doc.id,
      body,
      doc.revision,
    );
    if (!written.ok) return false;
    await audit
      .event("session.expire", "global", {
        target: { kind: "operator", id: body.operator.id },
        operatorSession: body.operator.sessionId ?? null,
        timeout: rule.policy.timeout,
      })
      .catch((error: unknown) =>
        logger.error(
          "bun-security api: a session's expiry could not be audited",
          { error },
        ),
      );
    await this.#finish(doc.id, body, written.revision, exchange).catch(
      (error: unknown) =>
        logger.error(
          "bun-security api: the host could not end an expired session; trying again",
          { error, operator: body.operator.id },
        ),
    );
    return true;
  }

  /** Remembers that a session ended, has the host end its own, and drops the live record. */
  async #finish(
    id: string,
    body: SessionBody,
    revision: number,
    exchange?: SessionExchange,
  ): Promise<void> {
    const { store } = this.#plane;
    await store.put(
      "operatorSession",
      id.replace("live:", "ended:"),
      { operator: body.operator.id, endedAt: this.#options.now() },
      null,
    );
    if (!body.breakGlass) await this.#endHost(body.operator, exchange);
    await store.delete("operatorSession", id, revision);
  }

  /** Has the host end its session. */
  async #endHost(operator: Operator, exchange?: SessionExchange) {
    await withTimeout(
      async () => await this.#options.sessions!.end(operator, exchange),
      END_TIMEOUT_MS,
    );
  }

  /** Signs `operator` out now, also after their session expired; a `404` when there is no session to end. */
  async end(operator: Operator, exchange: SessionExchange): Promise<void> {
    const id = identify(operator);
    if (
      id === undefined ||
      (!id.breakGlass && this.#options.sessions === undefined)
    ) {
      throw new ApiProblem(
        404,
        "not_found",
        "this sign-in has no session the API can end",
      );
    }
    const { store } = this.#plane;
    const live = `live:${id.key}`;
    if (id.breakGlass || (await this.#rule()) !== undefined) {
      for (let race = 0; race < MAX_RACES; race++) {
        const doc = await store.get("operatorSession", live);
        if (doc === undefined) break;
        const body: SessionBody = {
          ...(doc.doc as SessionBody),
          state: "ended",
          tries: 1,
        };
        const written = await store.put(
          "operatorSession",
          live,
          body,
          doc.revision,
        );
        if (!written.ok) continue;
        await this.#finish(live, body, written.revision, exchange);
        return;
      }
      await store.put(
        "operatorSession",
        `ended:${id.key}`,
        { operator: operator.id, endedAt: this.#options.now() },
        null,
      );
    }
    if (!id.breakGlass) await this.#endHost(operator, exchange);
  }

  /**
   * Every 10 s on each instance: ends the sessions whose time is up, and
   * tries again to end a host session that could not be ended.
   */
  async sweep(): Promise<void> {
    const rule = await this.#rule();
    if (rule === undefined) return;
    const { store, logger } = this.#plane;
    const now = this.#options.now();
    let cursor: string | undefined;
    do {
      const page = await store.list("operatorSession", {
        prefix: "live:",
        limit: 500,
        ...(cursor === undefined ? {} : { cursor }),
      });
      for (const doc of page.items) {
        const body = doc.doc as SessionBody;
        try {
          if (body.state === "active") {
            if (this.#remaining(body, rule) <= 0) await this.#expire(doc, rule);
          } else if (now - doc.updatedAt >= END_RETRY_MS) {
            if (body.tries >= END_TRIES) {
              logger.error(
                "bun-security api: the host did not end an expired session; it is refused here, and may still be open in the host's app",
                { operator: body.operator.id },
              );
              await store.delete("operatorSession", doc.id, doc.revision);
              continue;
            }
            const again: SessionBody = { ...body, tries: body.tries + 1 };
            const claimed = await store.put(
              "operatorSession",
              doc.id,
              again,
              doc.revision,
            );
            if (claimed.ok) await this.#finish(doc.id, again, claimed.revision);
          }
        } catch (error) {
          logger.error("bun-security api: could not end an idle session", {
            error,
            operator: body.operator.id,
          });
        }
      }
      cursor = page.next;
    } while (cursor !== undefined);
  }

  /** Once an hour: forgets the sessions that ended more than 90 days ago. */
  async purge(): Promise<void> {
    const { store } = this.#plane;
    const before = this.#options.now() - ENDED_KEPT_MS;
    for (;;) {
      const { items } = await store.list("operatorSession", {
        sort: "updatedAt",
        limit: 500,
      });
      const old = items.filter((doc) => doc.updatedAt < before);
      for (const doc of old)
        await store.delete("operatorSession", doc.id, doc.revision);
      if (old.length < items.length || items.length === 0) return;
    }
  }
}

/** Each control plane's sessions. */
const SESSIONS = new WeakMap<object, OperatorSessions>();

/** Sets `plane`'s sessions. */
export function setSessions(plane: object, sessions: OperatorSessions): void {
  SESSIONS.set(plane, sessions);
}

/** `plane`'s sessions; `undefined` for a plane without an API. */
export function sessionsOf(plane: object): OperatorSessions | undefined {
  return SESSIONS.get(plane);
}
