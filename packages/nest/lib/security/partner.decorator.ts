/**
 * The decorators of `@bunnery/nest/security`'s partner verification: what
 * a route requires of partner calls, the verified partner as a handler
 * parameter, and the verification's injection.
 */
import type { BunRequest } from "@bunnery/common";
import type { VerifiedPartner } from "@bunnery/security/partners";
import type { ExecutionContext } from "@nestjs/common";
import type { PartnerRouteMetadata } from "./partner.interface";
import { ConfigError } from "@bunnery/common";
import { partnerOf } from "@bunnery/security/partners";
import { createParamDecorator, Inject, SetMetadata } from "@nestjs/common";
import { BUN_PARTNERS, PARTNER_ROUTE_METADATA } from "./security.constants";

/** A component name: a lower-case field name or a derived component. */
const COMPONENT = /^(?:@[a-z-]{1,32}|[\da-z!#$%&'*+.^_`|~-]{1,64})$/;

/** Whether `name` is a component a signature may be asked to cover (JavaScript callers may pass anything). */
function isComponent(name: unknown): name is string {
  return (
    typeof name === "string" &&
    COMPONENT.test(name) &&
    name !== "@signature-params"
  );
}

/**
 * Requires more of partner calls on a handler or a controller (the
 * handler's wins): `components` every call's signature must cover there,
 * besides the client's own, such as `"idempotency-key"` or `"@query"`. A
 * client that does not sign is refused there. Read by `PartnerGuard`.
 * Throws a `TypeError` for a name that is not a lower-case field name or a
 * derived component, or for more than 16.
 *
 * @example
 * ```ts
 * @Post("payments") @PartnerRoute({ components: ["idempotency-key"] }) pay() {}
 * ```
 */
export function PartnerRoute(options: {
  /** Components every call's signature must cover, besides the client's own. Default: none. */
  readonly components?: readonly string[];
}): ClassDecorator & MethodDecorator {
  const components = options?.components ?? [];
  if (
    !Array.isArray(components) ||
    components.length > 16 ||
    !components.every(isComponent)
  ) {
    throw new TypeError(
      '@PartnerRoute(): components must be a list of at most 16 lower-case field names or derived components such as "@authority" (not "@signature-params")',
    );
  }
  const metadata: PartnerRouteMetadata = Object.freeze({
    components: Object.freeze([...new Set(components)]),
  });
  return SetMetadata(PARTNER_ROUTE_METADATA, metadata);
}

/**
 * The partner `PartnerGuard` verified for this request: its client, the
 * key that signed, its address and how its token is bound. A route that
 * `PartnerGuard` does not guard has none, and the parameter throws a
 * `ConfigError` (an error answer) rather than hand the handler nothing.
 *
 * @example
 * ```ts
 * @UseGuards(PartnerGuard)
 * @Get("orders") list(@Partner() partner: VerifiedPartner) {}
 * ```
 */
export const Partner: () => ParameterDecorator = createParamDecorator(
  (_data: undefined, context: ExecutionContext): VerifiedPartner => {
    const verified = partnerOf(context.switchToHttp().getRequest<BunRequest>());
    if (verified === undefined) {
      throw new ConfigError(
        `@Partner() on ${context.getClass().name}.${context.getHandler().name}: no partner was verified for this request; guard the route with @UseGuards(PartnerGuard)`,
      );
    }
    return verified;
  },
);

/** Injects the partner verification `SecurityModule` was given (`partners`), or `undefined`. */
export function InjectPartners(): PropertyDecorator & ParameterDecorator {
  return Inject(BUN_PARTNERS);
}
