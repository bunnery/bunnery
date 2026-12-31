/**
 * Who is calling the management API: one step for every way in, so the
 * HTTP routes (the SSE stream included) and the live WebSocket authenticate
 * an operator, apply `onBehalfOf` and audit a refusal alike.
 */
import type { JsonValue } from "@bunnery/contract";
import type { BunRequest } from "@bunnery/common";
import type { AuditRequestContext } from "./audit/context";
import type { Operator, ResolvedSecurityApiOptions } from "./options";
import type { ControlPlane } from "./plane";
import { auditContext, breakGlassOperators } from "./audit/context";
import { BREAK_GLASS_HEADER } from "./contract/constants";
import { ApiProblem } from "./problems";

/** Each break-glass operator object's session: when it signed in (for step-up) and its id. */
export const BREAK_GLASS_SESSIONS = new WeakMap<
  Operator,
  { readonly at: number; readonly id: string }
>();

/** Whether `value` is a well-formed `Operator.realActor`. */
function isRealActor(value: unknown): value is Operator["realActor"] {
  if (typeof value !== "object" || value === null) return false;
  const id = "id" in value ? value.id : undefined;
  const name = "name" in value ? value.name : undefined;
  return (
    typeof id === "string" &&
    id.length > 0 &&
    id.length <= 200 &&
    (name === undefined || typeof name === "string")
  );
}

/**
 * The operator making `req`: a break-glass session's when it carries one
 * (the host's identity provider is not asked), else whoever the host's
 * `authenticate` says; `null` for nobody. Throws what `authenticate` throws,
 * and for a malformed `realActor`.
 */
export async function callerOf(
  req: BunRequest,
  options: ResolvedSecurityApiOptions,
): Promise<Operator | null> {
  const token = req.headersObj.get(BREAK_GLASS_HEADER);
  if (token !== null && options.breakGlass !== undefined) {
    const session = options.breakGlass.session(token);
    if (session === undefined) return null;
    const operator = { id: options.breakGlass.id, name: "break-glass" };
    breakGlassOperators.add(operator);
    BREAK_GLASS_SESSIONS.set(operator, { at: session.iat, id: session.jti });
    return operator;
  }
  const operator = await options.authenticate(req);
  if (
    operator === null ||
    typeof operator?.id !== "string" ||
    operator.id === ""
  ) {
    return null;
  }
  if (operator.realActor !== undefined && !isRealActor(operator.realActor)) {
    throw new TypeError(
      "@bunnery/security api: authenticate() returned an operator whose realActor is not { id: string (1 to 200 characters); name?: string }",
    );
  }
  return operator;
}

/**
 * Throws the `403 acting_on_behalf` when `onBehalfOf` does not let
 * `operator` (someone acting on their behalf) make this request; `changes`
 * says whether it changes anything.
 */
export function checkOnBehalfOf(
  operator: Operator,
  options: ResolvedSecurityApiOptions,
  changes: boolean,
): void {
  if (operator.realActor === undefined) return;
  if (options.onBehalfOf === "refuse") {
    throw new ApiProblem(
      403,
      "acting_on_behalf",
      "this API is not open to someone acting on another operator's behalf",
    );
  }
  if (options.onBehalfOf === "read-only" && changes) {
    throw new ApiProblem(
      403,
      "acting_on_behalf",
      "someone acting on another operator's behalf may only read",
    );
  }
}

/**
 * For a live connection, whether `req` would still be let in as `operator`:
 * `false` when the host no longer accepts it, now says it is someone else (a
 * different session or real actor included), or `onBehalfOf` refuses it.
 * Throws when the host could not say.
 *
 * Each ask carries the headers that opened the connection in a native
 * `Request` of its own, so a host that remembers its answer per request
 * looks again; what its middleware put on `req` is still there.
 */
export function callerCheck(
  req: BunRequest,
  operator: Operator,
  options: ResolvedSecurityApiOptions,
): () => Promise<boolean> {
  const opening = req.request;
  const url = opening.url;
  const headers = new Headers(opening.headers);
  // Read while the request is live: it is kept from then on.
  void req.socketAddress;
  return async () => {
    req.request = new Request(url, { headers });
    let now: Operator | null;
    try {
      now = await callerOf(req, options);
    } finally {
      req.request = opening;
    }
    if (
      now === null ||
      now.id !== operator.id ||
      now.sessionId !== operator.sessionId ||
      now.realActor?.id !== operator.realActor?.id
    ) {
      return false;
    }
    try {
      checkOnBehalfOf(now, options, false);
      return true;
    } catch {
      return false;
    }
  };
}

/** The audit context of `operator`'s request; `open` for a route taken without one. */
export function auditContextOf(
  req: BunRequest,
  operator: Operator,
  open = false,
): AuditRequestContext {
  const realActor = operator.realActor;
  return {
    actor: {
      id: operator.id,
      kind: BREAK_GLASS_SESSIONS.has(operator)
        ? "break-glass"
        : open
          ? "system"
          : "operator",
      // Only when present, so an entry without one hashes as before.
      ...(realActor === undefined
        ? {}
        : {
            realActor: {
              id: realActor.id,
              ...(realActor.name === undefined ? {} : { name: realActor.name }),
            },
          }),
    },
    address: req.ip ?? null,
    sessionId: operator.sessionId ?? null,
    // `requestId()`'s id when the app uses it (an incoming one only from a
    // trusted proxy, and checked); otherwise one made for this request.
    // Never the raw header: a client could write anything into the log.
    requestId: req.id,
    permissions: [],
    stepUp: false,
    incomplete: false,
  };
}

/** The refusals recorded in the audit chain: a signed-in operator's own. */
const AUDITED_REFUSALS: ReadonlySet<string> = new Set([
  "forbidden",
  "step_up_required",
  "acting_on_behalf",
]);

/**
 * Records a signed-in operator's refusal (a permission, a step-up,
 * `onBehalfOf`) as `access.refused`; any other `error` is not recorded. A
 * failure to record is logged, never thrown.
 */
export async function auditRefusal<TError>(
  plane: ControlPlane,
  audit: AuditRequestContext,
  error: TError,
  refused: {
    /** The method and the route's path. */
    readonly route: string;
    /** The route's parameters, as checked. */
    readonly target: Readonly<Record<string, JsonValue>>;
    /** The permission and scope that were missing, when that was the reason. */
    readonly denied?: { readonly permission: string; readonly scope: string };
  },
): Promise<void> {
  if (!(error instanceof ApiProblem) || !AUDITED_REFUSALS.has(error.code))
    return;
  await auditContext
    .run(
      audit,
      async () =>
        await plane.audit.event(
          "access.refused",
          refused.denied?.scope ?? "global",
          {
            outcome: "refused",
            reason: error.code,
            permission: refused.denied?.permission ?? null,
            route: refused.route,
            target: { ...refused.target },
          },
        ),
    )
    .catch((failure: unknown) =>
      plane.logger.error(
        "@bunnery/security api: a refusal could not be audited",
        {
          error: failure,
        },
      ),
    );
}
