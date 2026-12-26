import type { BunRequest, BunResponse } from "@bunnery/nest";
import type { NestMiddleware } from "@nestjs/common";
import { Injectable } from "@nestjs/common";

@Injectable()
export class AuditMiddleware implements NestMiddleware {
  use(req: BunRequest, res: BunResponse, next: () => void) {
    res.setHeader("x-audited", `${req.method} ${req.path}`);
    next();
  }
}
