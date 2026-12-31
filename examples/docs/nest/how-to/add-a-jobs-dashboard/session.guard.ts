import type { BunRequest } from "@bunnery/nest";
import type { JobsUiAuthorizeContext } from "@bunnery/ui/jobs";
import type { CanActivate, ExecutionContext } from "@nestjs/common";
import { jobsApiContextOf } from "@bunnery/nest/jobs";
import { Injectable, UnauthorizedException } from "@nestjs/common";
import { OperatorsService } from "./operators.service";

type Asked = JobsUiAuthorizeContext;

/** Who may open the dashboard, and call the API behind it. */
@Injectable()
export class SessionGuard implements CanActivate {
  constructor(private readonly operators: OperatorsService) {}

  canActivate(context: ExecutionContext) {
    // The page's scripts hold no data, so anyone may load them.
    if (jobsApiContextOf<Asked>(context)?.asset) return true;
    const req = context.switchToHttp().getRequest<BunRequest>();
    if (this.operators.operatorOf(req.cookies?.sid)) return true;
    throw new UnauthorizedException("Sign in to see the jobs");
  }
}
