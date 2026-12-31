import type { BunRequest } from "@bunnery/nest";
import type { CanActivate, ExecutionContext } from "@nestjs/common";
import { Injectable } from "@nestjs/common";

/** Every HTTP request needs the API key. */
@Injectable()
export class ApiKeyGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    // A job, a WebSocket message: not this guard's business.
    if (context.getType() !== "http") return true;
    const request = context.switchToHttp().getRequest<BunRequest>();
    return request.getHeader("x-api-key") === "demo-key";
  }
}
