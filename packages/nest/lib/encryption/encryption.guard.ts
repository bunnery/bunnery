/**
 * The guard `@Encrypted()` puts on a route.
 */
import type { BunRequest, BunResponse } from "@bunnery/common";
import type { CanActivate, ExecutionContext } from "@nestjs/common";
import { ConfigError } from "@bunnery/common";
import { Inject, Injectable } from "@nestjs/common";
import { EncryptionService } from "./encryption.service";

/**
 * Opens the request of an HTTP route, so that pipes, interceptors and the
 * handler see an ordinary one, and has every answer to it encrypted. A guard
 * and not an interceptor: what a pipe or an exception filter answers is
 * produced outside every interceptor. Applied by `@Encrypted()`; not exported
 * from the entry.
 */
export class EncryptedGuard implements CanActivate {
  constructor(
    /** Opens requests with the module's decryptor. */
    private readonly service: EncryptionService,
  ) {}

  /**
   * Answers `true` once the request is opened, or let through in plain text.
   * A context that is not HTTP is an error, never let through: its message
   * would be taken for one that was encrypted.
   */
  canActivate(context: ExecutionContext): Promise<true> {
    const type = context.getType<string>();
    const controller = context.getClass();
    const handler = context.getHandler();
    if (type !== "http")
      throw new ConfigError(
        `@Encrypted() on ${controller.name}.${handler.name}: it covers HTTP routes only, not a "${type}" context`,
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
