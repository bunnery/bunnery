import type { BunRequest } from "@bunnery/nest";
import type { ExecutionContext } from "@nestjs/common";

/** API tokens and the plan each account pays for. */
const plans = new Map([
  ["token-ada", "pro"],
  ["token-grace", "free"],
]);

/** Who a request counts against: its token, else its address. */
export function trackerOf(req: BunRequest) {
  return req.get("authorization") ?? req.clientAddress;
}

/** The plan of the account that sent the request. */
export function planOf(context: ExecutionContext) {
  const req = context.switchToHttp().getRequest<BunRequest>();
  const token = req.get("authorization")?.replace(/^Bearer /, "");
  return (token && plans.get(token)) || "free";
}
