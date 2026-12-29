/**
 * How a management API route is declared and run: authentication, the
 * CSRF check on mutations, @bunnery/common's `validate()` both ways (which is
 * also what the OpenAPI document reads), the permission check, the
 * step-up, then the handler.
 */
import type {
  BunRequest,
  BunResponse,
  BunRouter,
  ResponseSchemas,
  RouterHandler,
} from "@bunnery/common";
import { validate } from "@bunnery/common";
import type { JsonValue } from "@bunnery/contract";
import type { CsrfGuard } from "../http/csrf";
import type { SecurityApiPermission } from "./contract/constants";
import type { PolicyScopeId } from "./contract/types";
import type { Operator, ResolvedSecurityApiOptions } from "./options";
import type { ControlPlane } from "./plane";
import type { Schema } from "./schema";
import { ApiProblem } from "./problems";
import { auditContext } from "./audit/context";
import {
  auditContextOf,
  auditRefusal,
  BREAK_GLASS_SESSIONS,
  callerOf,
  checkOnBehalfOf,
} from "./caller";
import { BREAK_GLASS_STEP_UP_MS } from "./audit/breakglass";
import { AUDIT_INCOMPLETE_HEADER } from "./contract/constants";
import { Problem } from "./schemas";
import { sessionsOf } from "./sessions";

/** What a handler gets. */
export interface RouteContext<P, Q, B> {
  /** The request. */
  readonly req: BunRequest;
  /** The response, for a handler that writes it itself (`/live`). */
  readonly res: BunResponse;
  /** Path parameters, checked. */
  readonly params: P;
  /** The query, checked. */
  readonly query: Q;
  /** The body, checked. */
  readonly body: B;
  /** Who is calling. */
  readonly operator: Operator;
  /** The control plane. */
  readonly plane: ControlPlane;
  /** Checks a permission on a scope: a `403` when missing. */
  readonly require: (
    permission: SecurityApiPermission,
    scope: PolicyScopeId,
  ) => Promise<void>;
  /**
   * The step-up check for a guarded action: `true` when it may go ahead
   * now; `false` under `approvals` with no hook (the caller opens an
   * approval instead); a `401` with the step-up URL when the hook says no.
   */
  readonly stepUp: () => Promise<boolean>;
}

/** What a handler answers: a status and a JSON body, or nothing when it wrote the response. */
export type RouteAnswer =
  | {
      readonly status: number;
      readonly body?: JsonValue | object;
      readonly headers?: Readonly<Record<string, string>>;
    }
  | undefined;

/** A route's declaration. */
export interface RouteSpec<P, Q, B> {
  /** The method. */
  readonly method: "get" | "post" | "put" | "delete";
  /** The path under the API's base. */
  readonly path: string;
  /** A one-line summary, for the document. */
  readonly summary: string;
  /** The document's tag. */
  readonly tag: string;
  /** Path parameters. */
  readonly params?: Schema<P>;
  /** The query. */
  readonly query?: Schema<Q>;
  /** The body. */
  readonly body?: Schema<B>;
  /** Every status it answers, with its body's schema (`null`: none). Problems are added. */
  readonly responses: ResponseSchemas;
  /** The problem statuses it may answer, besides 400, 401 and 500. */
  readonly problems?: readonly number[];
  /** Taken without an operator (the break-glass login); the CSRF check still applies. */
  readonly public?: boolean;
  /** A `post` that changes nothing (a rule test, an impact estimate): taken under `onBehalfOf: "read-only"` like a read. */
  readonly reads?: boolean;
  /** A route about the operator's own session: it checks the idle timeout itself. */
  readonly ownSession?: boolean;
  /** Handles it. */
  readonly handle: (context: RouteContext<P, Q, B>) => Promise<RouteAnswer>;
}

/** A route, ready to register: its declaration, its types kept inside. */
export interface Route {
  /** The method. */
  readonly method: RouteSpec<never, never, never>["method"];
  /** The path under the API's base. */
  readonly path: string;
  /** Registers it on `router`. */
  readonly add: (
    router: BunRouter,
    options: ResolvedSecurityApiOptions,
    plane: ControlPlane,
    csrf: CsrfGuard | undefined,
  ) => void;
}

/** Declares a route: its handler's params, query and body are typed from its schemas. */
export function route<P = undefined, Q = undefined, B = undefined>(
  spec: RouteSpec<P, Q, B>,
): Route {
  return {
    method: spec.method,
    path: spec.path,
    add: (router, options, plane, csrf) => {
      addRoute(router, spec, options, plane, csrf);
    },
  };
}

/** The operator authenticated for a request. */
const OPERATORS = new WeakMap<Request, Operator>();

/** The methods that change something. */
const MUTATIONS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/** Sends `problem`. */
export function sendProblem(res: BunResponse, problem: ApiProblem): void {
  for (const [name, value] of Object.entries(problem.headers))
    res.set(name, value);
  res
    .status(problem.status)
    .set("content-type", "application/problem+json")
    .send(JSON.stringify(problem.toBody()));
}

/** Registers `spec` on `router`. */
export function addRoute<P, Q, B>(
  router: BunRouter,
  spec: RouteSpec<P, Q, B>,
  options: ResolvedSecurityApiOptions,
  plane: ControlPlane,
  csrf: CsrfGuard | undefined,
): void {
  const authenticate: RouterHandler = async (req, res, next) => {
    let operator: Operator | null = null;
    // A public route has no operator: only the CSRF check below.
    if (spec.public !== true) {
      try {
        operator = await callerOf(req, options);
      } catch (error) {
        next(error instanceof Error ? error : new Error(String(error)));
        return;
      }
    }
    if (spec.public !== true && operator === null) {
      // Never in the audit chain (anonymous traffic must not grow it): the log only.
      plane.logger.info(
        "@bunnery/security api: refused an unauthenticated request",
        {
          method: req.method,
          path: req.path,
          address: req.ip ?? null,
        },
      );
      sendProblem(
        res,
        new ApiProblem(
          401,
          "unauthenticated",
          "sign in to use the security management API",
        ),
      );
      return;
    }
    if (operator !== null) OPERATORS.set(req.request, operator);
    if (MUTATIONS.has(req.method) && options.csrf !== false) {
      const refusal = csrf?.check(req);
      if (refusal !== undefined || !req.headersObj.has(options.csrf.header)) {
        // A forged request is not the operator's act: the log only, never the chain.
        plane.logger.info(
          "@bunnery/security api: refused a request as cross-site",
          {
            method: req.method,
            path: req.path,
            address: req.ip ?? null,
            reason: refusal ?? "no CSRF header",
          },
        );
        sendProblem(
          res,
          new ApiProblem(
            403,
            "csrf",
            refusal === undefined
              ? `a change needs the ${options.csrf.header} header`
              : `refused as a cross-site request (${refusal})`,
            refusal === undefined
              ? { params: { header: options.csrf.header } }
              : { params: { refusal } },
          ),
        );
        return;
      }
    }
    try {
      if (operator !== null && spec.ownSession !== true)
        await sessionsOf(plane)?.check(operator, { req, res });
    } catch (error) {
      next(error instanceof Error ? error : new Error(String(error)));
      return;
    }
    next();
  };

  const statuses = [400, 401, 403, 500, ...(spec.problems ?? [])];
  const responses: Record<number, ResponseSchemas[number]> = {
    ...spec.responses,
  };
  for (const status of statuses)
    responses[status] ??= { content: { "application/problem+json": Problem } };

  const handler: RouterHandler = async (req, res, next) => {
    const operator = OPERATORS.get(req.request) ?? { id: "anonymous" };
    const breakGlassAt = BREAK_GLASS_SESSIONS.get(operator)?.at;
    const audit = auditContextOf(req, operator, spec.public === true);
    /** The permission and scope a `require` refused, for the refusal's entry. */
    let denied: { permission: string; scope: string } | undefined;
    const context: RouteContext<P, Q, B> = {
      req,
      res,
      // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- a route's checked parts: validate() in the same chain checked each against the route's schema and stored its output
      params: req.params as P,
      // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- a route's checked parts: validate() in the same chain checked each against the route's schema and stored its output
      query: req.query as Q,
      // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- a route's checked parts: validate() in the same chain checked each against the route's schema and stored its output
      body: req.body as B,
      operator,
      plane,
      require: async (permission, scope) => {
        audit.permissions.push(`${permission} ${scope}`);
        if (!(await plane.can(operator, permission, scope))) {
          denied = { permission, scope };
          throw new ApiProblem(
            403,
            "forbidden",
            `this needs ${permission} on ${scope}`,
            { params: { permission, scope } },
          );
        }
      },
      stepUp: async () => {
        // A break-glass login is a fresh second factor (TOTP) for 5 minutes.
        if (
          breakGlassAt !== undefined &&
          options.now() - breakGlassAt <= BREAK_GLASS_STEP_UP_MS
        ) {
          audit.stepUp = true;
          return true;
        }
        if (options.guard === "none") return true;
        if (options.guard === "approvals") return false;
        if (await options.stepUp!.verify(req, operator)) {
          audit.stepUp = true;
          return true;
        }
        throw new ApiProblem(
          401,
          "step_up_required",
          "this change needs a fresh second factor",
          {
            stepUpUrl: options.stepUp!.challenge(req),
          },
        );
      },
    };
    try {
      const changes = MUTATIONS.has(req.method) && spec.reads !== true;
      checkOnBehalfOf(operator, options, changes);
      if (changes && OPERATORS.has(req.request))
        await sessionsOf(plane)?.active(operator, ["write"], { req, res });
      const answer = await auditContext.run(
        audit,
        async () => await spec.handle(context),
      );
      if (audit.incomplete) res.set(AUDIT_INCOMPLETE_HEADER, "incomplete");
      if (answer === undefined) return;
      for (const [name, value] of Object.entries(answer.headers ?? {}))
        res.set(name, value);
      if (answer.body === undefined) {
        res.status(answer.status).send("");
      } else {
        res.status(answer.status).json(answer.body);
      }
    } catch (error) {
      if (OPERATORS.has(req.request)) {
        await auditRefusal(plane, audit, error, {
          route: `${req.method} ${spec.path}`,
          target: checkedParams(req),
          ...(denied === undefined ? {} : { denied }),
        });
      }
      next(error instanceof Error ? error : new Error(String(error)));
    }
  };

  const checks: RouterHandler = validate(
    {
      ...(spec.params === undefined ? {} : { params: spec.params }),
      ...(spec.query === undefined ? {} : { query: spec.query }),
      ...(spec.body === undefined ? {} : { body: spec.body }),
    },
    { responses },
  );
  const handlers = [authenticate, checks, handler];
  const registered =
    spec.method === "get"
      ? router.get(spec.path, ...handlers)
      : spec.method === "post"
        ? router.post(spec.path, ...handlers)
        : spec.method === "put"
          ? router.put(spec.path, ...handlers)
          : router.delete(spec.path, ...handlers);
  registered.describe({ summary: spec.summary, tags: [spec.tag] });
}

/** A request's path parameters as its validator left them (`/audit/:n`'s `n` a number). */
function checkedParams(req: BunRequest): Readonly<Record<string, JsonValue>> {
  const params: Readonly<Record<string, JsonValue>> = req.params;
  return params;
}
