/** The caller, as an authentication guard would set it. */
import type { CanActivate, ExecutionContext } from "@nestjs/common";
import type { AuthedRequest } from "./payments.interface";
import { Injectable } from "@nestjs/common";

/**
 * Puts the `x-user` header's value on `req.user`, and lets every request
 * through: a request with no user reaches `@Idempotent()`'s `scope` with
 * none, which answers it `401`.
 */
@Injectable()
export class UserGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<AuthedRequest>();
    const user = req.headersObj.get("x-user");
    if (user !== null) req.user = user;
    return true;
  }
}
