import type { Duration } from "@bunnery/common";
import type {
  BunThrottlerGenerateKey,
  BunThrottlerGetTracker,
  Resolvable,
} from "./options";
import {
  classOrMethodDecorator,
  metadataLoaded,
  readMetadataEntries,
} from "../reflection";

/** Where `@Throttle()` keeps its overrides: one record per target, by throttler name. */
export const THROTTLE_METADATA = "bun-nest:throttle";
/** Where `@SkipThrottle()` keeps its flags: one record per target, by throttler name. */
export const SKIP_THROTTLE_METADATA = "bun-nest:skip-throttle";

/**
 * What `@Throttle()` sets for one named throttler, on a controller or a
 * route: each field given overrides the module's value for that throttler
 * there, each field left out keeps it (`@nestjs/throttler` 6's
 * `@Throttle({ default: { limit, ttl } })`). A route's field wins over its
 * controller's.
 *
 * A name the module does not define declares a throttler for these routes
 * alone; it then needs both {@link limit} and {@link ttl} (from the route,
 * its controller, or the two together), or the application refuses to
 * start. `@nestjs/throttler` ignores an unknown name silently.
 */
export interface ThrottleDecoratorOptions {
  /** The most requests per {@link ttl}: a positive integer, or a function of the request's context. */
  readonly limit?: Resolvable<number>;
  /**
   * The window: a duration string (`"1m"`, `"30s"`) or object
   * (`seconds(30)`, `{ minutes: 1 }`), or a function of the request's
   * context answering one. **Never a bare number**: `ttl: 60_000` is a type
   * error and a startup error.
   */
  readonly ttl?: Resolvable<Duration>;
  /** Allows a {@link ttl} under one second (usually a unit mistake). Default the module throttler's, else `false`. */
  readonly allowSubSecond?: boolean;
  /** Who a request counts against under this throttler here; see `BunThrottlerOptions.getTracker`. */
  readonly getTracker?: BunThrottlerGetTracker;
  /** The counter key under this throttler here; see `BunThrottlerOptions.generateKey`. */
  readonly generateKey?: BunThrottlerGenerateKey;
  /** Gives a successful request's count back here (only failures count); see `BunThrottlerOptions.skipSuccessfulRequests`. Default the throttler's. */
  readonly skipSuccessfulRequests?: boolean;
  /** Gives a failed request's count back here (only successes count); see `BunThrottlerOptions.skipFailedRequests`. Default the throttler's. */
  readonly skipFailedRequests?: boolean;
  /**
   * Not supported: `@nestjs/throttler`'s block after a refusal has no
   * equivalent yet (a refused client is refused only until its count falls
   * back under the limit). A type error, and refused at startup.
   */
  readonly blockDuration?: never;
}

/** Defines `value` under `key` on `target`, or throws a clear error when `reflect-metadata` is missing. */
function define(
  key: string,
  value: Readonly<Record<string, ThrottleDecoratorOptions | boolean>>,
  target: object,
  who: string,
): void {
  if (!metadataLoaded()) {
    throw new TypeError(
      `${who}: reflect-metadata is not loaded — import "reflect-metadata" (Nest applications always do) before the controllers`,
    );
  }
  Reflect.defineMetadata(key, value, target);
}

/** Whether `value` is one throttler's `@Throttle()` fields (an object; each field is checked when the route's plan is built). */
function isThrottleOptions(value: unknown): value is ThrottleDecoratorOptions {
  return typeof value === "object" && value !== null;
}

/** Whether `value` is a boolean. */
function isFlag(value: unknown): value is boolean {
  return typeof value === "boolean";
}

/** The metadata of `target` alone, read as present only once `reflect-metadata` is loaded. */
const OWN = { own: true } as const;

/**
 * Sets one or more named throttlers' limit and window on a controller (every
 * route in it) or a route, as `@nestjs/throttler` 6's `@Throttle()`: each
 * field given overrides the module's throttler of that name there.
 *
 * ```ts
 * @Throttle({ default: { limit: 5, ttl: "1m" } })
 * @Post("codes/verify")
 * verify() {}
 * ```
 *
 * A name the module does not define declares a throttler for these routes
 * only (see {@link ThrottleDecoratorOptions}); two names give a route two
 * limits, each with its own tracker if need be:
 *
 * ```ts
 * @Throttle({
 *   account: { limit: 10, ttl: "1m", getTracker: (req) => `${req.clientAddress}|${req.body?.email}` },
 *   address: { limit: 30, ttl: "1m" },
 * })
 * @Post("sign-in")
 * signIn() {}
 * ```
 *
 * Applied twice to one target, the records merge by name and field, the
 * later call winning.
 */
export function Throttle(
  options: Readonly<Record<string, ThrottleDecoratorOptions>>,
): MethodDecorator & ClassDecorator {
  if (options === null || typeof options !== "object") {
    throw new TypeError(
      '@Throttle(): pass a record of throttler names, such as { default: { limit: 5, ttl: "1m" } }',
    );
  }
  return classOrMethodDecorator((on) => {
    const own = metadataLoaded()
      ? readMetadataEntries(isThrottleOptions, THROTTLE_METADATA, on, OWN)
      : {};
    const merged: Record<string, ThrottleDecoratorOptions> = { ...own };
    for (const [name, spec] of Object.entries(options)) {
      merged[name] = { ...own[name], ...spec };
    }
    define(THROTTLE_METADATA, merged, on, "@Throttle()");
  });
}

/**
 * Turns named throttlers off (`true`) or back on (`false`) for a controller
 * or a route, as `@nestjs/throttler` 6's `@SkipThrottle()`. With no argument
 * it skips the throttler named `default` only — not every throttler — as
 * there. A route's flag wins over its controller's, so
 * `@SkipThrottle({ default: false })` on a route re-enables what its
 * controller's `@SkipThrottle()` turned off.
 *
 * ```ts
 * @SkipThrottle()
 * @Controller("health")
 * class HealthController {}
 * ```
 */
export function SkipThrottle(
  skip: Readonly<Record<string, boolean>> = { default: true },
): MethodDecorator & ClassDecorator {
  if (skip === null || typeof skip !== "object") {
    throw new TypeError(
      "@SkipThrottle(): pass a record of throttler names, such as { default: true }",
    );
  }
  return classOrMethodDecorator((on) => {
    const own = metadataLoaded()
      ? readMetadataEntries(isFlag, SKIP_THROTTLE_METADATA, on, OWN)
      : {};
    define(SKIP_THROTTLE_METADATA, { ...own, ...skip }, on, "@SkipThrottle()");
  });
}

/** What `@Throttle()` set on `target` (a method or a class), inherited metadata included. */
export function throttleMetadataOf(
  target: object,
): Readonly<Record<string, ThrottleDecoratorOptions>> {
  return metadataLoaded()
    ? readMetadataEntries(isThrottleOptions, THROTTLE_METADATA, target)
    : {};
}

/** What `@SkipThrottle()` set on `target` (a method or a class), inherited metadata included. */
export function skipThrottleMetadataOf(
  target: object,
): Readonly<Record<string, boolean>> {
  return metadataLoaded()
    ? readMetadataEntries(isFlag, SKIP_THROTTLE_METADATA, target)
    : {};
}
