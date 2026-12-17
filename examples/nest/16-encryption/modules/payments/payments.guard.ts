/**
 * Two guards, which differ in when they must run: before the request is
 * opened, or after.
 */
import type { BunRequest } from "@bunnery/common";
import type { CanActivate, ExecutionContext } from "@nestjs/common";
import {
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from "@nestjs/common";

/** The account that the request is signed in to, from its header. A real app reads a session. */
const accountOf = (req: BunRequest): string | null =>
  req.request.headers.get("x-account");

/** Refuses a stranger. It needs no body, so it runs **before** `@Encrypted()`. */
@Injectable()
export class SignedInGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<BunRequest>();
    if (accountOf(req) === null) throw new UnauthorizedException();
    return true;
  }
}

/**
 * Refuses a payment for another account than the one signed in. Headers and
 * cookies are not encrypted, and anyone on the way can change them: the
 * account in the encrypted body says whose page sent it. It reads the body, so
 * it runs **after** `@Encrypted()`.
 */
@Injectable()
export class OwnAccountGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<BunRequest>();
    const { account } = new Object(req.body) as { account?: unknown };
    if (account !== accountOf(req))
      throw new ForbiddenException("This page is signed in to another account");
    return true;
  }
}
