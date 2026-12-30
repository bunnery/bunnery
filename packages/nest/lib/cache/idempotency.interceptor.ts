/**
 * `BunIdempotencyInterceptor`: @bunnery/cache's `idempotency()` for the
 * Nest routes marked `@Idempotent()`.
 *
 * It runs the public middleware from inside Nest's pipeline, on the route's
 * own `BunRequest` and `BunResponse`, as `BunCacheInterceptor` runs
 * `cacheResponse()`: one implementation, so keys, fingerprints, replays,
 * problems and the response capture are the router's.
 *
 * - **A first run**: the middleware claims the key and hands on, and the
 *   interceptor returns `next.handle()`. What answers on the response, the
 *   handler's value, an exception filter's answer or a `@Res()` handler's
 *   own, is captured by the middleware's response transform and kept or not
 *   by its `store` rule (a 5xx is released for a retry).
 * - **A replay, or a problem** (a missing, invalid or reused key, one still
 *   running, a 401 for a request without a scope): the middleware answers on
 *   the response, and the interceptor returns `of(undefined)`; Nest's
 *   `reply()` finds the response sent.
 * - **The cache failing**: the middleware's error is thrown, for Nest's
 *   exception filters; the route does not run.
 *
 * It runs after Nest's guards, which no router middleware does: that is what
 * lets `scope` read the user a guard authenticated.
 */
import type { Cache } from "@bunnery/cache";
import type { BunRequest, BunResponse, RouterHandler } from "@bunnery/common";
import type {
  CallHandler,
  ExecutionContext,
  NestInterceptor,
} from "@nestjs/common";
import type { Observable } from "rxjs";
import type { IdempotentMetadata } from "./idempotent.decorator";
import { idempotency } from "@bunnery/cache/http";
import { Inject, Injectable } from "@nestjs/common";
import { ModuleRef } from "@nestjs/core";
import { of } from "rxjs";
import { readError } from "@bunnery/common/contract";
import { isObjectLike, methodOf, readMetadata } from "../reflection";
import { CacheNotReadyError } from "./errors";
import { IDEMPOTENT_METADATA } from "./idempotent.decorator";
import { getCacheToken } from "./tokens";

/** Whether `res` is @bunnery/common's `BunResponse` (@bunnery/nest's adapter's response), structurally. */
function isBunResponse(res: object | undefined): res is BunResponse {
  return (
    res !== undefined && methodOf(res, "addResponseTransform") !== undefined
  );
}

/** Whether `value` is what `@Idempotent()` records (it checked the options it froze). */
function isIdempotentMetadata(value: unknown): value is IdempotentMetadata {
  return (
    isObjectLike(value) &&
    "scope" in value &&
    (typeof value.scope === "function" || value.scope === "global")
  );
}

/** `ClassName.method` of a context's route, for messages. */
function routeName(context: ExecutionContext): string {
  return `${context.getClass().name}.${context.getHandler().name}`;
}

/**
 * Answers duplicates of the routes marked `@Idempotent()` from the first
 * response, through @bunnery/cache's `idempotency()`. Apply it with
 * `@UseInterceptors(BunIdempotencyInterceptor)` on a handler or a
 * controller, or globally (`APP_INTERCEPTOR`): a route without
 * `@Idempotent()` passes through untouched, as does any context but HTTP.
 *
 * ```ts
 * @Post("payments")
 * @Idempotent({ scope: (req) => (req as AuthedRequest).user.id })
 * @UseInterceptors(BunIdempotencyInterceptor)
 * create(@Body() dto: CreatePaymentDto) { … }
 * ```
 *
 * The cache comes from `BunCacheModule.forRoot` (the default cache, or the
 * one `@Idempotent({ cache })` names), and must be one whose driver locks.
 * Needs @bunnery/nest's adapter: it throws on another platform's response.
 */
export class BunIdempotencyInterceptor implements NestInterceptor {
  /** The middleware of each `@Idempotent()` (its recorded options), built on the route's first request. */
  readonly #middlewares = new WeakMap<IdempotentMetadata, RouterHandler>();

  constructor(
    /** Resolves the caches, by their tokens, anywhere in the application. */
    private readonly moduleRef: ModuleRef,
  ) {}

  async intercept<T>(
    context: ExecutionContext,
    next: CallHandler<T>,
  ): Promise<Observable<T | undefined>> {
    if (context.getType() !== "http") {
      return next.handle();
    }
    const options =
      readMetadata(
        isIdempotentMetadata,
        IDEMPOTENT_METADATA,
        context.getHandler(),
      ) ??
      readMetadata(
        isIdempotentMetadata,
        IDEMPOTENT_METADATA,
        context.getClass(),
      );
    if (options === undefined) {
      return next.handle();
    }
    const http = context.switchToHttp();
    const req = http.getRequest<BunRequest>();
    const res = http.getResponse<object | undefined>();
    if (!isBunResponse(res)) {
      throw new TypeError(
        `BunIdempotencyInterceptor (${routeName(context)}) needs @bunnery/nest's BunHttpAdapter: the response is not a BunResponse`,
      );
    }
    const middleware = this.#middleware(context, options);
    const outcome = await new Promise<"next" | "answered">(
      (resolve, reject) => {
        const done = middleware(req, res, (error) => {
          if (error !== undefined && error !== null) reject(readError(error));
          else resolve("next");
        });
        void Promise.resolve(done).then(() => {
          // The middleware answers without calling `next` (a replay, a
          // problem); a claim calls it first, so this then settles nothing.
          if (res.headersSent) resolve("answered");
        }, reject);
      },
    );
    return outcome === "next" ? next.handle() : of(undefined);
  }

  /** The middleware for `options`, built once with the cache they name. */
  #middleware(
    context: ExecutionContext,
    options: IdempotentMetadata,
  ): RouterHandler {
    const existing = this.#middlewares.get(options);
    if (existing !== undefined) {
      return existing;
    }
    // `idempotency()` reads only its own options, so `cache` can stay on them.
    const name = options.cache;
    let cache: Cache | undefined;
    try {
      cache = this.moduleRef.get<Cache>(getCacheToken(name), {
        strict: false,
      });
    } catch {
      cache = undefined;
    }
    if (cache === undefined || cache === null) {
      throw new CacheNotReadyError(
        name,
        routeName(context),
        name === undefined
          ? "its application registers no default cache; import `BunCacheModule.forRoot()` without a `name`"
          : `its application registers no cache named "${name}"; import \`BunCacheModule.forRoot({ name: "${name}", … })\``,
      );
    }
    const middleware = idempotency(cache, options);
    this.#middlewares.set(options, middleware);
    return middleware;
  }
}

// `@Injectable()` and `@Inject(ModuleRef)` on the constructor's parameter,
// by call: Bun reads the decorator options from the working directory's
// tsconfig (oven-sh/bun#28605), as `BunCacheInterceptor` does.
Injectable()(BunIdempotencyInterceptor);
Inject(ModuleRef)(BunIdempotencyInterceptor, undefined, 0);
