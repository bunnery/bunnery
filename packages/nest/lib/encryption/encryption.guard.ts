/**
 * The guard `@Encrypted()` puts on a route or a gateway.
 */
import type { BunRequest, BunResponse } from "@bunnery/common";
import type { CanActivate, ExecutionContext } from "@nestjs/common";
import { ConfigError } from "@bunnery/common";
import { Inject, Injectable } from "@nestjs/common";
import { isEncryptedClient } from "../gatewayEncryption";
import { EncryptionService } from "./encryption.service";

/**
 * Opens the request of an HTTP route, so that pipes, interceptors and the
 * handler see an ordinary one, and has every answer to it encrypted. A guard
 * and not an interceptor: what a pipe or an exception filter answers is
 * produced outside every interceptor. On a gateway it only checks: the adapter
 * has opened the message by then. Applied by `@Encrypted()`; not exported
 * from the entry.
 */
export class EncryptedGuard implements CanActivate {
  constructor(
    /** Opens requests with the module's decryptor. Read by `EncryptionService` too, to find which one covers a gateway. */
    readonly service: EncryptionService,
  ) {}

  /**
   * Answers `true` once the request is opened, or let through in plain text,
   * and for a message of an encrypted connection. Any other context is an
   * error, never let through: its message would be taken for one that was
   * encrypted.
   */
  canActivate(context: ExecutionContext): true | Promise<true> {
    const type = context.getType<string>();
    const controller = context.getClass();
    const handler = context.getHandler();
    if (type === "ws" && isEncryptedClient(context.switchToWs().getClient()))
      return true;
    if (type !== "http")
      throw new ConfigError(
        `@Encrypted() on ${controller.name}.${handler.name}: it covers HTTP routes and the encrypted connections of gateways only, not a ${type === "ws" ? "message in plain text" : `"${type}" context`}`,
      );
    const http = context.switchToHttp();
    return this.service.open(
      controller,
      handler,
      http.getRequest<BunRequest>(),
      http.getResponse<BunResponse>(),
    );
  }
}

// `@Injectable()` and `@Inject()` on the constructor's parameter, by call: Bun
// reads the decorator options from the working directory's tsconfig
// (oven-sh/bun#28605), and the call behaves the same under either decorator
// semantics. Nest builds this guard in the module of each controller it is on.
Injectable()(EncryptedGuard);
Inject(EncryptionService)(EncryptedGuard, undefined, 0);
