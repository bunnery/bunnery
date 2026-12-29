import type { BunRequest } from "@bunnery/common";
import type { CanActivate, ExecutionContext } from "@nestjs/common";
import { verifyRequestSignature } from "@bunnery/signatures/server";
import {
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from "@nestjs/common";
import { KeysService } from "./keys.service";

/** The address senders sign, in front of the app. */
const PUBLIC_ORIGIN = "https://hooks.example.com";

/** Refuses a request whose signature does not verify, or was seen before. */
@Injectable()
export class SignatureGuard implements CanActivate {
  constructor(private readonly keys: KeysService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<BunRequest>();
    const result = verifyRequestSignature(
      {
        method: req.method,
        // The URL the sender addressed: the public origin, then the path.
        url: `${PUBLIC_ORIGIN}${req.originalUrl}`,
        headers: req.headersObj,
        body: req.buffer ?? null,
      },
      { alg: "ed25519", keys: (keyId) => this.keys.lookup(keyId) },
    );
    if (!result.ok) throw new UnauthorizedException({ code: result.code });
    let first: boolean;
    try {
      first = await this.keys.replay.claim(
        `sig:${result.keyId}:${result.nonce}`,
        result.nonceTtlMs,
      );
    } catch {
      // A full store refuses rather than forgets: never let the call through.
      throw new ServiceUnavailableException({ code: "replay-store-full" });
    }
    if (!first) throw new UnauthorizedException({ code: "signature-replay" });
    return true;
  }
}
