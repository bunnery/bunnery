/**
 * `PartnerGuard`: @bunnery/security's partner verification as a Nest guard.
 */
import type { BunRequest, BunResponse } from "@bunnery/common";
import type { PartnerVerification } from "@bunnery/security/partners";
import type { CanActivate, ExecutionContext } from "@nestjs/common";
import type { PartnerRouteMetadata } from "./partner.interface";
import { ConfigError } from "@bunnery/common";
import { readError } from "@bunnery/common/contract";
import { Inject, Injectable, Optional } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { BUN_PARTNERS, PARTNER_ROUTE_METADATA } from "./security.constants";

/** A route's verification middleware. */
type PartnerMiddleware = ReturnType<PartnerVerification["requests"]>;

/**
 * Verifies each partner call to the routes it guards, with the
 * `partnerVerification()` given to `SecurityModule` (`partners`): the
 * token, the client, the floor, the address, the certificate binding,
 * DPoP, the request signature (with the route's `@PartnerRoute()`
 * components) and the replay claims, in that order. A call that passes
 * goes on, and `@Partner()` reads what was verified.
 *
 * A refusal is answered by @bunnery/security itself, as problem+json with
 * the `code` the partner acts on, and the guard's promise then stays
 * pending, so no exception filter can answer it in another form. Only
 * HTTP routes: any other context is a `ConfigError`.
 *
 * @example
 * ```ts
 * @Controller("partner")
 * @UseGuards(PartnerGuard)
 * export class OrdersController {
 *   @Get("orders") list(@Partner() partner: VerifiedPartner) {}
 * }
 * ```
 */
export class PartnerGuard implements CanActivate {
  /** Each route's middleware, by controller and handler. */
  readonly #middleware = new WeakMap<
    object,
    WeakMap<object, PartnerMiddleware>
  >();

  constructor(
    /** The verification `SecurityModule` provides; `undefined` without `partners`. */
    private readonly partners: PartnerVerification | undefined,
    /** Reads `@PartnerRoute()`. */
    private readonly reflector: Reflector,
  ) {}

  /** Answers `true` for a verified call; a refused one has been answered, and the promise never settles. */
  canActivate(context: ExecutionContext): Promise<true> {
    const controller = context.getClass();
    const handler = context.getHandler();
    if (context.getType<string>() !== "http") {
      throw new ConfigError(
        `PartnerGuard on ${controller.name}.${handler.name}: partner calls are HTTP requests, not a "${context.getType<string>()}" context`,
      );
    }
    const middleware = this.#middlewareOf(controller, handler);
    const http = context.switchToHttp();
    const req = http.getRequest<BunRequest>();
    const res = http.getResponse<BunResponse>();
    return new Promise((resolve, reject) => {
      middleware(req, res, (error) => {
        if (error === undefined || error === null) resolve(true);
        else reject(readError(error));
      }).catch((error: unknown) => {
        reject(readError(error));
      });
    });
  }

  /** The middleware of `controller.handler`, made once, with its `@PartnerRoute()` components. */
  #middlewareOf(
    controller: ReturnType<ExecutionContext["getClass"]>,
    handler: ReturnType<ExecutionContext["getHandler"]>,
  ): PartnerMiddleware {
    let ofClass = this.#middleware.get(controller);
    if (ofClass === undefined)
      this.#middleware.set(controller, (ofClass = new WeakMap()));
    let middleware = ofClass.get(handler);
    if (middleware === undefined) {
      const partners = this.partners;
      if (partners === undefined) {
        throw new ConfigError(
          "PartnerGuard: SecurityModule has no partners: pass partnerVerification()'s result as SecurityModule.forRoot({ partners })",
        );
      }
      const route = this.reflector.getAllAndOverride<
        PartnerRouteMetadata | undefined
      >(PARTNER_ROUTE_METADATA, [handler, controller]);
      middleware =
        route === undefined || route.components.length === 0
          ? partners.requests()
          : partners.requests({ components: route.components });
      ofClass.set(handler, middleware);
    }
    return middleware;
  }
}

// `@Injectable()` and the parameters' `@Inject()` by call: Bun reads the
// decorator options from the working directory's tsconfig
// (oven-sh/bun#28605), and the call behaves the same under either decorator
// semantics. Nest builds this guard in the module of each controller it is
// on, from the global SecurityModule's providers.
Injectable()(PartnerGuard);
Inject(BUN_PARTNERS)(PartnerGuard, undefined, 0);
Optional()(PartnerGuard, undefined, 0);
Inject(Reflector)(PartnerGuard, undefined, 1);
