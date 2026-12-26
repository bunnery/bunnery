/**
 * `AuthGuard`: a better-auth session required on a Nest route or gateway
 * message, refused with a `401` without one and a `403` without a role
 * `@RequireRoles()` asks for, unless the handler is `@AllowAnonymous()`.
 */
import type { CanActivate, ExecutionContext } from "@nestjs/common";
import type { SessionRefusal } from "@bunnery/auth/lib/session";
import { sessionProblem, sessionRefusal } from "@bunnery/auth/lib/session";
import {
  ForbiddenException,
  Inject,
  Injectable,
  UnauthorizedException,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { markProblemBody } from "../problemBody";
import {
  ALLOW_ANONYMOUS_METADATA,
  REQUIRE_ROLES_METADATA,
} from "./auth.constants";
import { AuthService } from "./auth.service";

/** The refusal of a gateway's message: `@nestjs/websockets`' `WsException`, loaded once a gateway runs. */
function wsRefusal(refusal: SessionRefusal): Error {
  let websockets: { WsException: new (error: object) => Error };
  // A constant `require` in a `try`: `bun build` bundles it where the package
  // is installed and still builds an app without it, which a `require`
  // outside a `try` fails. The catch only rethrows, on purpose.
  // eslint-disable-next-line no-useless-catch
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    websockets = require("@nestjs/websockets") as typeof websockets;
  } catch (error) {
    throw error;
  }
  const { WsException } = websockets;
  return new WsException({
    status: refusal.status,
    code: refusal.code,
    message: refusal.detail,
  });
}

/**
 * Lets an HTTP request or a gateway's message through only with a
 * better-auth session, looked up once with the app's instance:
 *
 * - no session: `401` (`UnauthorizedException`; on a gateway, a
 *   `WsException` with `{ status: 401, code: "UNAUTHORIZED", message }`),
 *   unless the handler or its controller is `@AllowAnonymous()`;
 * - `@RequireRoles(...)` on the handler or its controller (the handler's
 *   wins) and the user has none of them (better-auth admin's `user.role`,
 *   one or several separated by commas): `403` (`ForbiddenException`, or a
 *   `WsException` with `status: 403`).
 *
 * An HTTP refusal's body is Nest's own, or with the module's
 * `refusals: "problem"` the Problem Details body of @bunnery/auth's
 * `requireSession()`, sent as `application/problem+json`; exception filters
 * see the same exceptions either way.
 *
 * The session it looks up is on `req.session` and `req.user`, and read by
 * `@Session()` and `@CurrentUser()`, also on an `@AllowAnonymous()` handler
 * (`null` there without one). On a gateway the session is the one the
 * client's WebSocket handshake carried. Other contexts (microservices) pass.
 *
 * Use it per controller or gateway, `@UseGuards(AuthGuard)`, or on every
 * route, `{ provide: APP_GUARD, useClass: AuthGuard }` in a module; whether a
 * global guard also reaches gateways is Nest's (Nest 12's does, Nest 11's
 * does not), so guard a gateway with `@UseGuards(AuthGuard)`.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    /** Mounts better-auth and looks sessions up. */
    @Inject(AuthService) private readonly service: AuthService,
    /** Reads `@AllowAnonymous()` and `@RequireRoles()`. */
    @Inject(Reflector) private readonly reflector: Reflector,
  ) {}

  /** Looks the session up and lets the request or message through, or refuses it. */
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const session = await this.service.sessionOf(context);
    if (session === undefined) return true;
    const targets = [context.getHandler(), context.getClass()];
    if (
      this.reflector.getAllAndOverride<boolean | undefined>(
        ALLOW_ANONYMOUS_METADATA,
        targets,
      ) === true
    ) {
      return true;
    }
    const roles = this.reflector.getAllAndOverride<
      readonly string[] | undefined
    >(REQUIRE_ROLES_METADATA, targets);
    const refusal = sessionRefusal(session, { roles });
    if (refusal === undefined) return true;
    if (context.getType() === "ws") throw wsRefusal(refusal);
    // With `refusals: "problem"`, the exception carries requireSession()'s
    // own body, which the adapter sends as application/problem+json when
    // Nest's exception layer replies with it.
    const body =
      this.service.refusals === "problem"
        ? markProblemBody(sessionProblem(refusal))
        : refusal.detail;
    throw refusal.status === 401
      ? new UnauthorizedException(body)
      : new ForbiddenException(body);
  }
}
