/**
 * The decorators of `@bunnery/nest/auth`: the session and the user as
 * handler parameters, what `AuthGuard` lets through, and the instance's
 * injection.
 */
import type { ExecutionContext } from "@nestjs/common";
import { createParamDecorator, Inject, SetMetadata } from "@nestjs/common";
import {
  ALLOW_ANONYMOUS_METADATA,
  AUTH,
  REQUIRE_ROLES_METADATA,
} from "./auth.constants";
import type { ParamDecorator, ParamDecoratorOptions } from "../paramDecorator";
import { paramDecorator } from "../paramDecorator";
import { readSession } from "./auth.service";

/**
 * The request's (or gateway client's) better-auth session as a handler
 * parameter: `{ session, user }`, typed by you as
 * `AuthSession<typeof auth> | null`, `null` on an `@AllowAnonymous()`
 * handler without one. `AuthGuard` must guard the handler, as it looks the
 * session up; without it the parameter throws a `TypeError` (a `500`).
 *
 * It takes pipes, `@Session(SessionViewPipe)`, or one
 * `ParamDecoratorOptions` object, `@Session({ pipes: [SessionViewPipe] })`,
 * whose pipes run on NestJS 11 and 12; its `schema` needs NestJS 12, and on
 * 11 the decorator throws a `TypeError` where it is applied.
 *
 * @example
 * ```ts
 * @Get("me") @UseGuards(AuthGuard)
 * me(@Session() found: AuthSession<typeof auth>) { return found.session.expiresAt; }
 * ```
 */
export const Session: ParamDecorator = paramDecorator(
  createParamDecorator<ParamDecoratorOptions | undefined>(
    (_data: ParamDecoratorOptions | undefined, context: ExecutionContext) =>
      readSession(context),
  ),
  "@Session()",
);

/**
 * The signed-in user as a handler parameter (`session.user`), typed by you
 * as `AuthSession<typeof auth>["user"]`, `null` on an `@AllowAnonymous()`
 * handler without a session. Needs `AuthGuard` on the handler, as
 * {@link Session} does. It takes pipes or one `ParamDecoratorOptions`
 * object, as {@link Session} does: `@CurrentUser({ pipes: [UserViewPipe] })`.
 *
 * @example
 * ```ts
 * @Get("me") @UseGuards(AuthGuard)
 * me(@CurrentUser() user: AuthSession<typeof auth>["user"]) { return user.email; }
 * ```
 */
export const CurrentUser: ParamDecorator = paramDecorator(
  createParamDecorator<ParamDecoratorOptions | undefined>(
    (_data: ParamDecoratorOptions | undefined, context: ExecutionContext) =>
      readSession(context)?.user ?? null,
  ),
  "@CurrentUser()",
);

/**
 * Lets a request without a session through `AuthGuard`, on a handler or a
 * controller; the guard still looks the session up, so {@link Session} and
 * {@link CurrentUser} read it (`null` without one). For public routes under
 * a global guard (`APP_GUARD`). better-auth's own routes need none: they are
 * answered before Nest's guards run.
 */
export function AllowAnonymous(): ClassDecorator & MethodDecorator {
  return SetMetadata(ALLOW_ANONYMOUS_METADATA, true);
}

/**
 * The roles of which `AuthGuard` requires the signed-in user to have one
 * (better-auth admin plugin's `user.role`, which may list several separated
 * by commas), on a handler or a controller (the handler's wins); `403`
 * otherwise. Throws a `TypeError` for no role or an empty one.
 *
 * @example
 * ```ts
 * @Delete("users/:id") @RequireRoles("admin") remove() {}
 * ```
 */
export function RequireRoles(
  ...roles: string[]
): ClassDecorator & MethodDecorator {
  if (
    roles.length === 0 ||
    roles.some((role) => typeof role !== "string" || role === "")
  ) {
    throw new TypeError(
      `@RequireRoles(): give one or more role names (got ${JSON.stringify(roles)})`,
    );
  }
  return SetMetadata(REQUIRE_ROLES_METADATA, Object.freeze([...roles]));
}

/** Injects the app's `betterAuth()` instance `AuthModule` provides (`AUTH`). */
export function InjectAuth(): PropertyDecorator & ParameterDecorator {
  return Inject(AUTH);
}
