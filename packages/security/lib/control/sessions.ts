/**
 * The idle timeout: an operator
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
 * - **A lock** (`onExpire: "lock"`) keeps the live document, `locked`, and
 *   the host's session: every request is refused with `session_locked`
 *   until the operator unlocks it (`POST /session/unlock`) or signs out.
 *   Only a browser that asked about its session (the UI that shows a lock
 *   screen) is locked, and only someone the host can check; anyone else is
 *   signed out. Each unlock try is counted in the document before it is
 *   checked, so five tries are five across instances; a code works once.
 *
 * Internal, never exported from `./control`: a host reaches it through
 * `createSecurityApi`'s answer (`api.sessions`).
 */
import { bodyOf } from "../store/bodies";
import type { BunRequest, BunResponse } from "@bunnery/common";
import type {
  ProblemDto,
  SessionActivityKind,
  SessionPolicy,
  SessionStateDto,
  UnlockFactor,
  UnlockWith,
} from "./contract/types";
import type { Operator, ResolvedSecurityApiOptions } from "./options";
import type { ControlPlane } from "./plane";
import type { StoredDoc } from "../store/types";
import { ConfigError, parseDuration, withTimeout } from "@bunnery/common";
import { breakGlassOperators } from "./audit/context";
import { BREAK_GLASS_SESSIONS, callerOf } from "./caller";
import type { ProblemParams } from "./problems";
import { ApiProblem, conflict } from "./problems";

/** The request an operator's session ends with, when there is one. */
export interface SessionExchange {
  /** The request. */
  readonly req: BunRequest;
  /** Its response, for a host clearing cookies. */
  readonly res: BunResponse;
}

/**
 * What {@link SecurityApiSessions.check} finds of a request's session: the
 * idle timeout's answer for the host's own routes.
 */
export interface SessionCheck {
  /**
   * `active`: open. `locked`: locked until its operator unlocks it; refuse
   * the request. `expired`: signed out by the idle timeout; refuse it.
   * `untracked`: the timeout does not apply (it is off, nobody is signed in,
   * or the sign-in has no session id).
   */
  readonly state: "active" | "locked" | "expired" | "untracked";
  /** Who is calling, as the host's `authenticate` says; `null` when nobody is signed in. */
  readonly operator: Operator | null;
  /** How long until the timeout ends an active session, ms; `null` otherwise. */
  readonly remainingMs: number | null;
  /**
   * What unlocks a locked session, resolved for its operator (`totp`,
   * `password` or `password+totp`); `null` otherwise.
   */
  readonly unlockWith: UnlockFactor | "password+totp" | null;
  /**
   * The problem to answer a `locked` or `expired` request with: a `401`
   * whose `code` is `session_locked` or `session_expired`, as the
   * management API answers. `null` otherwise.
   */
  readonly problem: ProblemDto | null;
}

/**
 * The idle timeout for the host's own routes, on
 * {@link SecurityApi.sessions}. Neither method marks the session as one
 * whose browser shows a lock screen: only the browser's own
 * `GET /session` and `POST /session/activity` do, so a check from the
 * host's middleware never turns a sign-out into a lock.
 */
export interface SecurityApiSessions {
  /**
   * The session `req` is made with, as the idle timeout sees it. Never
   * extends it and never counts as activity, so polling it cannot keep a
   * session open. A session whose time is up ends (or locks) here, as on
   * the management API, and starts being tracked on first sight. Answers
   * the same on every instance sharing the store. `res` lets the host's
   * `sessions.end` clear cookies when the session ends now.
   */
  readonly check: (req: BunRequest, res?: BunResponse) => Promise<SessionCheck>;
  /**
   * Reports activity on the host's own routes, for a host whose people
   * work outside the management API: `write` for a change they made, or
   * the browser's kinds. Extends the session only for the kinds the
   * setting counts (in the warning, only `write`), as `POST
   * /session/activity` does; a read never extends it. A locked or expired
   * session is answered as such, not extended.
   */
  readonly activity: (
    req: BunRequest,
    kinds: readonly SessionActivityKind[],
    res?: BunResponse,
  ) => Promise<SessionCheck>;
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

/** How long the host may take to end its session, or to answer `factors` or `verify`, ms. */
const HOOK_TIMEOUT_MS = 10_000;

/** How long after a try to end a host session another instance may try, ms. */
const END_RETRY_MS = 30_000;

/** How often ending a host session is tried. */
const END_TRIES = 5;

/** How long an ended session is remembered, ms. */
const ENDED_KEPT_MS = 90 * 86_400_000;

/** How often a lost compare-and-set is tried again. */
const MAX_RACES = 10;

/** How many tries unlock a session; the last wrong one signs the operator out. */
export const UNLOCK_TRIES = 5;

/** How often an unlock tries its compare-and-set: parallel guesses all race for one document. */
const UNLOCK_RACES = 100;

/** How long a code that was tried stays used, ms: longer than any authenticator accepts one. */
const CODE_KEPT_MS = 10 * 60_000;

/** How long an instance uses what it read of an active operator's factors (for `totp-or-password`), ms. */
const FACTORS_CACHE_MS = 30_000;

/** The kinds a host may report: the browser's, `write`, and `confirm`. */
const REPORTABLE: ReadonlySet<string> = new Set([
  "pointer",
  "keyboard",
  "scroll",
  "navigation",
  "read",
  "write",
  "confirm",
]);

/** The setting's document id. */
const POLICY_ID = "global";

/** The setting as stored. */
export interface PolicyBody {
  /** The setting. */
  readonly policy: SessionPolicy;
  /** When it was saved: no session counts as idle from before. */
  readonly savedAt: number;
}

/** A session as stored, while it is live. */
export interface SessionBody {
  /** `locked` until it is unlocked; `ended` while the host has yet to end its own session. */
  readonly state: "active" | "locked" | "ended";
  /** Who, as the host's `end` is given them. */
  readonly operator: Operator;
  /** A break-glass session: the host has none to end. */
  readonly breakGlass: boolean;
  /** The last real activity, epoch ms. */
  readonly lastActivityAt: number;
  /** How often ending the host's session was tried. */
  readonly tries: number;
  /**
   * Whether its browser understands locking: it asked about its session
   * (`GET /session`) or reported activity. An older UI never does, and would
   * take `session_locked` for a sign-out, so it is signed out instead.
   * Absent on a document from before locking.
   */
  readonly locks?: boolean;
  /** The unlock tries since it locked, each counted before it is checked. */
  readonly unlockTries?: number;
  /**
   * What unlocks it, resolved for its operator when it locked under
   * `totp-or-password`. Absent otherwise: the setting's own value applies.
   */
  readonly unlockWith?: Resolved;
}

/** A session's document as read: its id, body and revision. */
interface LiveDoc {
  /** `live:<hash>`. */
  readonly id: string;
  /** Its body. */
  readonly body: SessionBody;
  /** Its revision. */
  readonly revision: number;
}

/** How {@link OperatorSessions.check} treats a session. */
export interface CheckHow {
  /** Answer a locked session rather than refuse it: the routes about the operator's own session. */
  readonly locked?: boolean;
  /** The browser understands locking: it asks about its session. */
  readonly locks?: boolean;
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
  /** Whether it is open or locked. */
  readonly state: "active" | "locked";
  /** How long until it ends, ms; zero while it is locked. */
  readonly remainingMs: number;
}

/** What unlocks one operator's session: the setting's `unlockWith`, resolved for them. */
type Resolved = Exclude<UnlockWith, "totp-or-password">;

/** Whether `value` lists kinds of activity a setting or a host may name (not `confirm`). */
function isActivityKinds(
  value: unknown,
): value is readonly SessionActivityKind[] {
  return (
    Array.isArray(value) &&
    value.every(
      (kind) =>
        typeof kind === "string" && kind !== "confirm" && REPORTABLE.has(kind),
    )
  );
}

/** What a resolved `unlockWith` asks for. */
function unlockFactors(unlockWith: Resolved): readonly UnlockFactor[] {
  return unlockWith === "password+totp" ? ["password", "totp"] : [unlockWith];
}

/**
 * What `unlockWith` asks of an operator who can unlock with `has`:
 * `totp-or-password` is their authenticator's code when they have one, else
 * their password. `undefined` when they lack what it asks.
 */
function resolveUnlock(
  unlockWith: UnlockWith,
  has: readonly UnlockFactor[],
): Resolved | undefined {
  if (unlockWith === "totp-or-password") {
    if (has.includes("totp")) return "totp";
    return has.includes("password") ? "password" : undefined;
  }
  return unlockFactors(unlockWith).every((factor) => has.includes(factor))
    ? unlockWith
    : undefined;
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

/** The refusal of a locked session. */
function lockedProblem(): ApiProblem {
  return new ApiProblem(
    401,
    "session_locked",
    "the screen locked after a time without activity; unlock it to go on",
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
  /** The setting while none is saved: the default, with the host's `sessions.policy`. */
  readonly #default: SessionPolicy;
  /** What each operator's `totp-or-password` resolved to, and when, for an active session. */
  readonly #resolved = new Map<
    string,
    { readonly at: number; readonly unlockWith: Resolved }
  >();

  /** Throws a `ConfigError` for a host's `sessions.policy` that could not hold. */
  constructor(plane: ControlPlane, options: ResolvedSecurityApiOptions) {
    this.#plane = plane;
    this.#options = options;
    this.#default = this.#hostDefault();
  }

  /** The default setting with the host's own fields, checked as a saved one would be. */
  #hostDefault(): SessionPolicy {
    const sessions = this.#options.sessions;
    const given = sessions?.policy;
    const ceiling = sessions?.maxIdleMs;
    if (given === undefined) return DEFAULT_SESSION_POLICY;
    const timeout =
      given.timeout ??
      (ceiling === undefined
        ? DEFAULT_SESSION_POLICY.timeout
        : durationText(ceiling));
    // A host's value may be anything: checkPolicy below names what is wrong.
    const timeoutMs =
      typeof timeout === "string" ? (parseDuration(timeout) ?? 0) : 0;
    const merged: SessionPolicy = {
      ...DEFAULT_SESSION_POLICY,
      enabled: ceiling !== undefined,
      warnBefore:
        given.warnBefore ??
        durationText(
          Math.max(
            IDLE_LIMITS.minWarn,
            Math.min(
              parseDuration(DEFAULT_SESSION_POLICY.warnBefore)!,
              Math.floor(timeoutMs / 2 / 1_000) * 1_000,
            ),
          ),
        ),
      ...given,
      timeout,
    };
    try {
      return Object.freeze(this.checkPolicy(merged));
    } catch (error) {
      if (error instanceof ApiProblem) {
        throw new ConfigError(
          `createSecurityApi(): sessions.policy: ${error.message}`,
          { policy: given },
        );
      }
      throw error;
    }
  }

  // ── The setting ───────────────────────────────────────────────────────────

  /** A stored setting under the ceiling. */
  #ruleOf(doc: StoredDoc | undefined): Rule {
    const stored = doc === undefined ? undefined : bodyOf("sessionPolicy", doc);
    const policy = stored?.policy ?? this.#default;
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
    const refuse = (detail: string, params?: ProblemParams): never => {
      throw new ApiProblem(
        422,
        "invalid_request",
        detail,
        params === undefined ? {} : { params },
      );
    };
    const { sessions } = this.#options;
    // A host's `sessions.policy` comes here unchecked by the routes' schema.
    if (typeof input.enabled !== "boolean")
      refuse("enabled must be true or false");
    if (
      typeof input.timeout !== "string" ||
      typeof input.warnBefore !== "string"
    )
      refuse("timeout and warnBefore must be durations, such as 15m");
    if (!isActivityKinds(input.activity))
      refuse(
        "activity must list kinds of pointer, keyboard, scroll, navigation, read and write",
      );
    if (input.onExpire !== "logout" && input.onExpire !== "lock")
      refuse('onExpire must be "logout" or "lock"');
    if (
      !["password", "totp", "password+totp", "totp-or-password"].includes(
        input.unlockWith,
      )
    )
      refuse(
        'unlockWith must be "password", "totp", "password+totp" or "totp-or-password"',
      );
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
        refuse(`this server requires a timeout of at most ${ceiling}`, {
          limit: ceiling,
        });
      if (timeoutMs > sessions.maxIdleMs)
        refuse(`this server allows a timeout of at most ${ceiling}`, {
          limit: ceiling,
        });
    }
    if (input.enabled && sessions === undefined) {
      refuse(
        "this server cannot sign anyone out: set createSecurityApi's `sessions` option",
      );
    }
    if (
      input.onExpire === "lock" &&
      (sessions?.factors === undefined || sessions.verify === undefined)
    ) {
      refuse(
        'this server cannot check an unlock: set `sessions.factors` and `sessions.verify`, or choose "logout"',
      );
    }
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
   * ended, or ends now because its time is up, and a `401 session_locked`
   * while it is locked (unless `how.locked`). `undefined` when it is not
   * tracked (the setting is off, or the caller has no session). Never
   * extends it.
   */
  async check(
    operator: Operator,
    exchange?: SessionExchange,
    how: CheckHow = {},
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
    const live = `live:${id.key}`;
    for (let race = 0; race < MAX_RACES; race++) {
      const doc = await store.get("operatorSession", live);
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
          locks: how.locks === true,
        };
        const written = await store.put("operatorSession", live, body, null);
        if (!written.ok) continue;
        return {
          rule,
          doc: { body, revision: written.revision },
          state: "active",
          remainingMs: rule.timeoutMs,
        };
      }
      let body = bodyOf("operatorSession", doc);
      let { revision } = doc;
      if (body.state === "ended") throw expired();
      if (how.locks === true && body.locks !== true) {
        // Written once: from now on its browser shows a lock screen.
        const marked: SessionBody = { ...body, locks: true };
        const written = await store.put(
          "operatorSession",
          live,
          marked,
          revision,
        );
        if (!written.ok) continue;
        body = marked;
        revision = written.revision;
      }
      if (body.state === "locked") {
        if (how.locked !== true) throw lockedProblem();
        return {
          rule,
          doc: { body, revision },
          state: "locked",
          remainingMs: 0,
        };
      }
      const remainingMs = this.#remaining(body, rule);
      if (remainingMs > 0) {
        return { rule, doc: { body, revision }, state: "active", remainingMs };
      }
      // Ended or locked now (or by another instance first): read it again.
      await this.#expire({ id: live, body, revision }, rule, exchange);
    }
    throw new Error("@bunnery/security: the session's record keeps changing");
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
   * does not dismiss it. A locked one is refused.
   */
  async active(
    operator: Operator,
    kinds: readonly (SessionActivityKind | "confirm")[],
    exchange?: SessionExchange,
    how: Pick<CheckHow, "locks"> = {},
  ): Promise<Tracked | undefined> {
    for (let race = 0; race < MAX_RACES; race++) {
      const found = await this.check(operator, exchange, how);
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
          state: "active",
          remainingMs: rule.timeoutMs,
        };
      }
    }
    throw new Error("@bunnery/security: the session's record keeps changing");
  }

  /**
   * What `GET /session` answers about a session {@link check} or
   * {@link active} found, `unlockWith` resolved for the operator.
   */
  async state(
    operator: Operator,
    found: Tracked | undefined,
  ): Promise<SessionStateDto> {
    return {
      operatorId: operator.id,
      idle:
        found === undefined
          ? null
          : {
              state: found.state,
              timeoutMs: found.rule.timeoutMs,
              remainingMs: found.remainingMs,
              warnBeforeMs: found.rule.warnBeforeMs,
              activity: found.rule.policy.activity,
              onExpire: found.rule.policy.onExpire,
              unlockWith: await this.#shown(found),
            },
    };
  }

  /**
   * What unlocks the session, as its operator is told: the setting's own
   * value, or `totp-or-password` resolved for them. A locked session says
   * what it locked with; an open one what the host says now (read at most
   * every 30 s; the password when the host cannot say, as that session
   * would then be signed out, not locked).
   */
  async #shown(found: Tracked): Promise<Resolved> {
    const { unlockWith } = found.rule.policy;
    if (unlockWith !== "totp-or-password") return unlockWith;
    const { body } = found.doc;
    if (found.state === "locked" && body.unlockWith !== undefined)
      return body.unlockWith;
    const now = this.#options.now();
    const known = this.#resolved.get(body.operator.id);
    if (known !== undefined && Math.abs(now - known.at) < FACTORS_CACHE_MS)
      return known.unlockWith;
    let resolved: Resolved = "password";
    try {
      resolved =
        resolveUnlock(unlockWith, await this.#factorsOf(body.operator)) ??
        "password";
    } catch (error) {
      this.#plane.logger.error(
        "@bunnery/security api: could not read what unlocks a session",
        { error, operator: body.operator.id },
      );
    }
    if (this.#resolved.size >= 10_000) this.#resolved.clear();
    this.#resolved.set(body.operator.id, { at: now, unlockWith: resolved });
    return resolved;
  }

  /** What `operator` can unlock with, from the host; throws when it cannot say in time. */
  async #factorsOf(operator: Operator): Promise<readonly UnlockFactor[]> {
    const { factors } = this.#options.sessions!;
    if (factors === undefined) return [];
    return await withTimeout(
      async () => await factors(operator),
      HOOK_TIMEOUT_MS,
    );
  }

  // ── Its end, or its lock ──────────────────────────────────────────────────

  /**
   * Whether a session whose time is up locks rather than ends: the setting
   * says `lock`, its browser shows a lock screen, it is the person's own
   * (not break-glass, nobody acting for them), and the host can check what
   * unlocks it for them.
   */
  async #locks(body: SessionBody, rule: Rule): Promise<Resolved | undefined> {
    if (
      rule.policy.onExpire !== "lock" ||
      body.locks !== true ||
      body.breakGlass ||
      body.operator.realActor !== undefined
    ) {
      return undefined;
    }
    const { factors, verify } = this.#options.sessions!;
    if (factors === undefined || verify === undefined) return undefined;
    try {
      return resolveUnlock(
        rule.policy.unlockWith,
        await this.#factorsOf(body.operator),
      );
    } catch (error) {
      this.#plane.logger.error(
        "@bunnery/security api: could not read what unlocks a session; signing it out instead",
        { error, operator: body.operator.id },
      );
      return undefined;
    }
  }

  /** Ends or locks a session whose time is up; `false` when another instance changed it first. */
  async #expire(
    doc: LiveDoc,
    rule: Rule,
    exchange?: SessionExchange,
  ): Promise<boolean> {
    const { store, audit, logger } = this.#plane;
    const what = {
      target: { kind: "operator", id: doc.body.operator.id },
      operatorSession: doc.body.operator.sessionId ?? null,
      timeout: rule.policy.timeout,
    };
    const resolved = await this.#locks(doc.body, rule);
    if (resolved !== undefined) {
      const locked: SessionBody = {
        ...doc.body,
        state: "locked",
        unlockTries: 0,
        ...(rule.policy.unlockWith === "totp-or-password"
          ? { unlockWith: resolved }
          : {}),
      };
      const written = await store.put(
        "operatorSession",
        doc.id,
        locked,
        doc.revision,
      );
      if (!written.ok) return false;
      await audit
        .event("session.lock", "global", what)
        .catch((error: unknown) =>
          logger.error(
            "@bunnery/security api: a session's lock could not be audited",
            { error },
          ),
        );
      return true;
    }
    const body: SessionBody = { ...doc.body, state: "ended", tries: 1 };
    const written = await store.put(
      "operatorSession",
      doc.id,
      body,
      doc.revision,
    );
    if (!written.ok) return false;
    await audit
      .event("session.expire", "global", what)
      .catch((error: unknown) =>
        logger.error(
          "@bunnery/security api: a session's expiry could not be audited",
          { error },
        ),
      );
    await this.#finish(doc.id, body, written.revision, exchange).catch(
      (error: unknown) =>
        logger.error(
          "@bunnery/security api: the host could not end an expired session; trying again",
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
      HOOK_TIMEOUT_MS,
    );
  }

  /**
   * Ends the live session `live`, whatever its state, and has the host end
   * its own; `false` when there is none. `once` leaves one another call is
   * ending already (`ended`) to it, as the parallel tries of an unlock do;
   * without it the host is asked again (`POST /session/end`, which clears
   * cookies).
   */
  async #endLive(
    live: string,
    exchange?: SessionExchange,
    once = false,
  ): Promise<boolean> {
    const { store } = this.#plane;
    for (let race = 0; race < UNLOCK_RACES; race++) {
      const doc = await store.get("operatorSession", live);
      if (doc === undefined) return false;
      if (once && bodyOf("operatorSession", doc).state === "ended") return true;
      const body: SessionBody = {
        ...bodyOf("operatorSession", doc),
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
      return true;
    }
    throw new Error("@bunnery/security: the session's record keeps changing");
  }

  /** Signs `operator` out now, also after their session expired or while it is locked; a `404` when there is no session to end. */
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
    if (id.breakGlass || (await this.#rule()) !== undefined) {
      if (await this.#endLive(`live:${id.key}`, exchange)) return;
      await this.#plane.store.put(
        "operatorSession",
        `ended:${id.key}`,
        { operator: operator.id, endedAt: this.#options.now() },
        null,
      );
    }
    if (!id.breakGlass) await this.#endHost(operator, exchange);
  }

  // ── Unlocking ─────────────────────────────────────────────────────────────

  /**
   * Unlocks `operator`'s locked session with what the setting asks for
   * (`unlockWith`). The try is counted before it is checked; a code is
   * claimed once, so it never unlocks twice. A wrong try is a
   * `422 unlock_failed` with the tries left, and the fifth signs them out
   * (`401 session_expired`). An open session is answered as it is: another
   * tab unlocked it.
   */
  async unlock(
    operator: Operator,
    given: { readonly password?: string; readonly code?: string },
    exchange: SessionExchange,
  ): Promise<Tracked | undefined> {
    const { store, audit, logger } = this.#plane;
    for (let race = 0; race < UNLOCK_RACES; race++) {
      const found = await this.check(operator, exchange, {
        locked: true,
        locks: true,
      });
      if (found === undefined || found.state === "active") return found;
      const { rule, doc } = found;
      const asks = unlockFactors(await this.#shown(found));
      const wants = {
        ...(asks.includes("password") ? { password: given.password } : {}),
        ...(asks.includes("totp") ? { code: given.code } : {}),
      };
      const missing = Object.entries(wants)
        .filter(([, value]) => value === undefined)
        .map(([name]) => name);
      // Under totp-or-password the factor is the operator's own, not theirs
      // to choose: the other one given instead is a wrong try, counted.
      const otherGiven =
        rule.policy.unlockWith === "totp-or-password" &&
        (given.password !== undefined || given.code !== undefined);
      if (missing.length > 0 && !otherGiven) {
        throw new ApiProblem(
          422,
          "invalid_request",
          `unlocking this session needs ${missing.join(" and ")}`,
          { params: { factors: missing.join(", ") } },
        );
      }
      const live = `live:${identify(operator)!.key}`;
      const tries = (doc.body.unlockTries ?? 0) + 1;
      const counted = await store.put(
        "operatorSession",
        live,
        { ...doc.body, unlockTries: tries },
        doc.revision,
      );
      if (!counted.ok) continue;
      let right = tries <= UNLOCK_TRIES && missing.length === 0;
      if (right && wants.code !== undefined) {
        right = await store.claimKey(
          `unlockCode:${new Bun.CryptoHasher("sha256")
            .update(JSON.stringify([operator.id, wants.code]))
            .digest("hex")}`,
          CODE_KEPT_MS,
        );
      }
      if (right) {
        const { verify } = this.#options.sessions!;
        right =
          verify !== undefined &&
          (await withTimeout(
            async () => await verify(exchange.req, operator, wants),
            HOOK_TIMEOUT_MS,
          )) === true;
      }
      const what = {
        target: { kind: "operator", id: operator.id },
        operatorSession: operator.sessionId ?? null,
      };
      if (right) {
        const opened = await this.#open(live, rule);
        await audit
          .event("session.unlock", "global", what)
          .catch((error: unknown) =>
            logger.error(
              "@bunnery/security api: a session's unlock could not be audited",
              { error },
            ),
          );
        return opened;
      }
      const attemptsLeft = Math.max(0, UNLOCK_TRIES - tries);
      await audit
        .event("session.unlockFailed", "global", { ...what, attemptsLeft })
        .catch((error: unknown) =>
          logger.error(
            "@bunnery/security api: a failed unlock could not be audited",
            { error },
          ),
        );
      if (attemptsLeft === 0) {
        await this.#endLive(live, exchange, true).catch((error: unknown) =>
          logger.error(
            "@bunnery/security api: the host could not end a session after its last unlock try; trying again",
            { error, operator: operator.id },
          ),
        );
        throw expired();
      }
      throw new ApiProblem(
        422,
        "unlock_failed",
        asks.length > 1
          ? "the password or the code did not match"
          : asks[0] === "password"
            ? "the password did not match"
            : "the code did not match, or was already used",
        { attemptsLeft },
      );
    }
    throw new Error("@bunnery/security: the session's record keeps changing");
  }

  /** Opens a locked session after a right unlock: active, from now. */
  async #open(live: string, rule: Rule): Promise<Tracked> {
    const { store } = this.#plane;
    for (let race = 0; race < UNLOCK_RACES; race++) {
      const doc = await store.get("operatorSession", live);
      const body =
        doc === undefined ? undefined : bodyOf("operatorSession", doc);
      // Signed out meanwhile: by the last of parallel wrong tries, say.
      if (doc === undefined || body === undefined || body.state === "ended")
        throw expired();
      const opened: SessionBody = {
        ...body,
        state: "active",
        unlockTries: 0,
        lastActivityAt: this.#options.now(),
      };
      const written = await store.put(
        "operatorSession",
        live,
        opened,
        doc.revision,
      );
      if (!written.ok) continue;
      return {
        rule,
        doc: { body: opened, revision: written.revision },
        state: "active",
        remainingMs: rule.timeoutMs,
      };
    }
    throw new Error("@bunnery/security: the session's record keeps changing");
  }

  // ── The passes ────────────────────────────────────────────────────────────

  /**
   * Every 10 s on each instance: ends (or locks) the sessions whose time is
   * up, and tries again to end a host session that could not be ended. A
   * locked session waits for its operator.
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
        const body = bodyOf("operatorSession", doc);
        try {
          if (body.state === "active") {
            if (this.#remaining(body, rule) <= 0)
              await this.#expire(
                { id: doc.id, body, revision: doc.revision },
                rule,
              );
          } else if (
            body.state === "ended" &&
            now - doc.updatedAt >= END_RETRY_MS
          ) {
            if (body.tries >= END_TRIES) {
              logger.error(
                "@bunnery/security api: the host did not end an expired session; it is refused here, and may still be open in the host's app",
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
          logger.error("@bunnery/security api: could not end an idle session", {
            error,
            operator: body.operator.id,
          });
        }
      }
      cursor = page.next;
    } while (cursor !== undefined);
  }

  /**
   * Once an hour: forgets the sessions that ended more than 90 days ago,
   * and signs out one locked that long (the host's session included), so
   * its cookie can never come back as a new session.
   */
  async purge(): Promise<void> {
    const { store, logger } = this.#plane;
    const before = this.#options.now() - ENDED_KEPT_MS;
    for (;;) {
      const { items } = await store.list("operatorSession", {
        sort: "updatedAt",
        limit: 500,
      });
      const old = items.filter((doc) => doc.updatedAt < before);
      let gone = 0;
      for (const doc of old) {
        if (
          doc.id.startsWith("live:") &&
          bodyOf("operatorSession", doc).state === "locked"
        ) {
          const ended = await this.#endLive(doc.id, undefined, true).catch(
            (error: unknown) => {
              logger.error(
                "@bunnery/security api: the host could not end a long-locked session; trying again",
                { error, operator: bodyOf("operatorSession", doc).operator.id },
              );
              return true;
            },
          );
          if (ended) gone++;
        } else if (await store.delete("operatorSession", doc.id, doc.revision))
          gone++;
      }
      if (old.length < items.length || items.length === 0 || gone === 0) return;
    }
  }
}

/** The idle timeout for the host's own routes: {@link SecurityApiSessions}. */
export function hostSessions(
  sessions: OperatorSessions,
  options: ResolvedSecurityApiOptions,
): SecurityApiSessions {
  const answer = async (
    req: BunRequest,
    res: BunResponse | undefined,
    find: (
      operator: Operator,
      exchange: SessionExchange | undefined,
    ) => Promise<Tracked | undefined>,
  ): Promise<SessionCheck> => {
    const operator = await callerOf(req, options);
    const none = {
      operator,
      remainingMs: null,
      unlockWith: null,
      problem: null,
    } as const;
    if (operator === null) return { state: "untracked", ...none };
    let found: Tracked | undefined;
    try {
      found = await find(
        operator,
        res === undefined ? undefined : { req, res },
      );
    } catch (error) {
      if (error instanceof ApiProblem && error.code === "session_expired")
        return { ...none, state: "expired", problem: error.toBody() };
      if (error instanceof ApiProblem && error.code === "session_locked") {
        // Reported activity on a locked session: answered as locked.
        found = await sessions.check(operator, undefined, { locked: true });
      } else throw error;
    }
    if (found === undefined) return { state: "untracked", ...none };
    if (found.state === "locked") {
      return {
        ...none,
        state: "locked",
        unlockWith: (await sessions.state(operator, found)).idle!.unlockWith,
        problem: lockedProblem().toBody(),
      };
    }
    return { ...none, state: "active", remainingMs: found.remainingMs };
  };
  return Object.freeze({
    check: async (req: BunRequest, res?: BunResponse) =>
      await answer(
        req,
        res,
        async (operator, exchange) =>
          await sessions.check(operator, exchange, { locked: true }),
      ),
    activity: async (
      req: BunRequest,
      kinds: readonly SessionActivityKind[],
      res?: BunResponse,
    ) => {
      if (!isActivityKinds(kinds)) {
        throw new TypeError(
          "@bunnery/security api: sessions.activity() takes kinds of pointer, keyboard, scroll, navigation, read and write",
        );
      }
      return await answer(
        req,
        res,
        async (operator, exchange) =>
          await sessions.active(operator, kinds, exchange),
      );
    },
  });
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
