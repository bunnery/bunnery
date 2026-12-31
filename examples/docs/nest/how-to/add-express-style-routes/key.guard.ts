import type { BunRequest } from "@bunnery/nest";
import type { CanActivate, ExecutionContext } from "@nestjs/common";
import { Injectable } from "@nestjs/common";

/** Lets a request through only with the x-api-key header. */
@Injectable()
export class KeyGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<BunRequest>();
    return req.get("x-api-key") === "demo-key-not-a-real-one";
  }
}
