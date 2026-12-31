import type { BunRequest } from "@bunnery/nest";
import type { CanActivate, ExecutionContext } from "@nestjs/common";
import { jobsApiContextOf } from "@bunnery/nest/jobs";
import { Injectable, UnauthorizedException } from "@nestjs/common";
import { UsersService } from "./users.service";

/** Viewers may look; only admins may change anything. */
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly users: UsersService) {}

  canActivate(context: ExecutionContext) {
    const http = context.switchToHttp();
    const header = http.getRequest<BunRequest>().get("authorization");
    const user = this.users.fromHeader(header);
    if (!user) {
      throw new UnauthorizedException("Send a token");
    }
    // Whether the call would change anything; if unsure, yes.
    const asked = jobsApiContextOf(context);
    const changes = asked?.mutation ?? true;
    return !changes || user.role === "admin";
  }
}
