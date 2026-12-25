/** Refuses a request whose signature does not verify, or was seen before. */
import type { BunRequest } from "@bunnery/common";
import { verifyRequestSignature } from "@bunnery/signatures/server";
import type { CanActivate, ExecutionContext } from "@nestjs/common";
import {
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from "@nestjs/common";
import { PUBLIC_ORIGIN } from "./webhooks.constants";
import { WebhookKeys } from "./webhooks.service";

@Injectable()
export class SignatureGuard implements CanActivate {
  constructor(
    /** The partner's keys and the replay store. */
    private readonly keys: WebhookKeys,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<BunRequest>();
    const result = verifyRequestSignature(
      {
        method: req.method,
        // The URL the partner addressed: the public origin, with the path
        // and query as received.
        url: `${PUBLIC_ORIGIN}${req.originalUrl}`,
        headers: req.headersObj,
        body: req.buffer ?? null,
      },
      { alg: "ed25519", keys: (keyId) => this.keys.lookup(keyId) },
    );
    if (!result.ok)
      throw new UnauthorizedException({
        code: result.code,
        detail: result.detail,
      });
    let first: boolean;
    try {
      first = await this.keys.replay.claim(
        `sig:${result.keyId}:${result.nonce}`,
        result.nonceTtlMs,
      );
    } catch {
      // A full store refuses rather than forgets: never let the request through.
      throw new ServiceUnavailableException({ code: "replay-store-full" });
    }
    if (!first) throw new UnauthorizedException({ code: "signature-replay" });
    return true;
  }
}
