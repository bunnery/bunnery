/**
 * `@Invalidates`: when a controller route's handler succeeds, the tags its call
 * invalidates are published to the live channel (@bunnery/common's
 * `publishTags()`, `@bunnery/common/live`), so every client
 * observing a query filed under one of them refetches it (@bunnery/client's
 * `live()`).
 *
 * ```ts
 * @Patch(":id")
 * @Validate({ params: IdParams, body: UserPatch, responses: { 200: User } })
 * @Invalidates("user:{id}", "users")
 * update(@Param("id") id: string, @Body() body: UserPatch) { … }
 * ```
 *
 * The tags are `@CacheTags`' vocabulary — strings, or one function of the
 * `ExecutionContext` — with the live channel's templates: a `{name}` is
 * filled from the request's params (`"user:{id}"` → `"user:42"`), and a
 * template naming a param the request lacks is skipped. String templates are
 * also the route's documented `cache.invalidates` (`x-bun-cache`), so the
 * typed client invalidates its own queries on the same call.
 *
 * **It follows the handler, not the status**: the tags are published when
 * the handler's observable completes without an error, before the response
 * is written. A handler that throws publishes nothing, even when an
 * exception filter turns the error into a `2xx`. @bunnery/common's live route
 * source (which publishes a route's `cache.invalidates` on any `2xx` once
 * `liveInvalidation()` is mounted) leaves a route carrying `@Invalidates` to
 * it — the `"bun:invalidates"` metadata on the handler says so — so each
 * success publishes once.
 */
import type {
  CallHandler,
  ExecutionContext,
  NestInterceptor,
} from "@nestjs/common";
import type { BunRequest } from "@bunnery/common";
import type { RouteDoc } from "@bunnery/common/lib/docs";
import type { Observable } from "rxjs";
import { Injectable, Logger, UseInterceptors } from "@nestjs/common";
import { tap } from "rxjs";
import { publishTags } from "@bunnery/common/live";
import { fillTagTemplates } from "@bunnery/common/lib/live/server";
import { setRouteInvalidates } from "./describe";
import {
  metadataLoaded,
  readList,
  readMetadata,
  readObject,
} from "./reflection";

/**
 * The metadata key the decorator marks the method with: the function form's
 * function, or `true` for templates (read from the route's doc). @bunnery/common's
 * live route source reads the same string, and leaves the route to this
 * interceptor.
 */
const INVALIDATES_METADATA = "bun:invalidates";

/** `@Describe`'s key, where the templates are read from at run time. */
const DESCRIBE_METADATA = "bun:describe";

/** Tags computed from the request's execution context, as `@CacheTags` takes them. */
type InvalidatesFunction = (context: ExecutionContext) => readonly string[];

/** What `@Invalidates` records on a method: its function, or `true` for templates. */
type InvalidatesSpec = InvalidatesFunction | true;

/** Metadata read on a handler; a value of another shape is absent. */
const LENIENT = { mismatch: "ignore" } as const;

/** Whether `value` is what `@Invalidates` records. */
function isInvalidatesSpec(value: unknown): value is InvalidatesSpec {
  return value === true || typeof value === "function";
}

/** Whether `value` is a doc `@Describe` wrote (an object). */
function isRouteDoc(value: unknown): value is RouteDoc {
  return typeof value === "object" && value !== null;
}

/** Whether `value` is a usable tag: a non-empty string. */
function isTag(value: unknown): value is string {
  return typeof value === "string" && value !== "";
}

/**
 * Publishes a route's invalidations once its handler's observable completes.
 * Internal: `@Invalidates` applies it.
 */
class InvalidatesInterceptor implements NestInterceptor {
  /** Where a failing tags function is reported. */
  readonly #logger = new Logger("Invalidates");

  /** Passes the handler's values through and publishes on its completion. */
  intercept<T>(context: ExecutionContext, next: CallHandler<T>): Observable<T> {
    if (context.getType<string>() !== "http") return next.handle();
    const handler = context.getHandler();
    const spec = metadataLoaded()
      ? readMetadata(isInvalidatesSpec, INVALIDATES_METADATA, handler, LENIENT)
      : undefined;
    if (spec === undefined) return next.handle();
    let published = false;
    return next.handle().pipe(
      tap({
        complete: () => {
          if (published) return;
          published = true;
          this.#publish(context, handler, spec);
        },
      }),
    );
  }

  /** The tags of one successful call, published; a tags function that throws is logged, never the request's failure. */
  #publish(
    context: ExecutionContext,
    handler: object,
    spec: InvalidatesSpec,
  ): void {
    let tags: string[];
    try {
      if (typeof spec === "function") {
        // A function written in JavaScript may answer anything: only the
        // non-empty strings of a list are tags.
        const computed = readList(spec(context));
        tags = computed.filter(isTag);
      } else {
        const doc = readMetadata(
          isRouteDoc,
          DESCRIBE_METADATA,
          handler,
          LENIENT,
        );
        const templates = doc?.cache?.invalidates ?? [];
        const req = context.switchToHttp().getRequest<BunRequest>();
        tags = fillTagTemplates(templates, req.params);
      }
    } catch (error) {
      this.#logger.error(
        `computing the tags to invalidate failed: ${String(error)}`,
      );
      return;
    }
    if (tags.length > 0) publishTags(tags);
  }
}

// `@Injectable()` by call: Bun reads the decorator options from the working
// directory's tsconfig (oven-sh/bun#28605), and the call behaves the same
// under either decorator semantics (validation.ts has the same pattern).
Injectable()(InvalidatesInterceptor);

/**
 * Publishes the tags a successful call to the route invalidates, to the live
 * channel @bunnery/common's `liveInvalidation()` serves (mount it on the adapter,
 * first). The tags, in `@CacheTags`' vocabulary:
 *
 * - **Templates** — `@Invalidates("user:{id}", "users")`: each `{name}`
 *   filled from the request's params, a template naming a param the request
 *   lacks skipped. They are also the route's documented
 *   `cache.invalidates` (`x-bun-cache`, what the typed client invalidates on
 *   its side), whatever a `@Describe({ cache: { invalidates } })` on the
 *   same method says.
 * - **None** — `@Invalidates()`: the route's `@Describe({ cache: {
 *   invalidates } })` templates.
 * - **A function** of the `ExecutionContext` —
 *   `@Invalidates((ctx) => [\`org:${…}\`])`: the tags, computed after the
 *   handler succeeded; nothing is documented for them. A function that
 *   throws is logged, and nothing is published.
 *
 * Published when the handler's observable completes without an error (before
 * the response is written), once per call: a handler that throws publishes
 * nothing, even when an exception filter answers `2xx`. The route is left
 * out of `liveInvalidation()`'s route source, which would otherwise publish
 * its `cache.invalidates` on the `2xx` a second time. On a method only.
 *
 * @param tags Templates (non-empty strings), or one function; anything else
 *   throws a `TypeError` at decoration.
 */
export function Invalidates(...tags: string[]): MethodDecorator;
export function Invalidates(tags: InvalidatesFunction): MethodDecorator;
export function Invalidates(
  ...tags: (string | InvalidatesFunction)[]
): MethodDecorator {
  const fn =
    tags.length === 1 && typeof tags[0] === "function" ? tags[0] : undefined;
  if (
    fn === undefined &&
    tags.some((tag) => typeof tag !== "string" || tag === "")
  ) {
    throw new TypeError(
      "@Invalidates(): pass tag templates (non-empty strings), or one function of the ExecutionContext",
    );
  }
  const templates = fn === undefined ? tags.filter(isTag) : [];
  return (target, key, descriptor) => {
    const method = readObject(descriptor.value);
    if (typeof method !== "function") {
      throw new TypeError(
        `@Invalidates() on ${String(key)}: only methods are routes, not accessors or fields`,
      );
    }
    if (!metadataLoaded()) {
      throw new TypeError(
        '@Invalidates(): reflect-metadata is not loaded — import "reflect-metadata" (Nest applications always do) before the controllers',
      );
    }
    if (templates.length > 0) {
      setRouteInvalidates(method, Object.freeze([...templates]));
    }
    Reflect.defineMetadata(INVALIDATES_METADATA, fn ?? true, method);
    UseInterceptors(InvalidatesInterceptor)(target, key, descriptor);
  };
}
