/**
 * The decorators of `@bunnery/nest/encryption`: which routes take encrypted
 * requests, and the injection of the decryptor.
 */
import type { EncryptedOptions } from "./encryption.interface";
import { Inject, SetMetadata, UseGuards } from "@nestjs/common";
import { DECRYPTOR, ENCRYPTED_METADATA } from "./encryption.constants";
import { EncryptedGuard } from "./encryption.guard";

/**
 * Takes encrypted requests on a route, or on every route of a controller, and
 * encrypts what it answers. The handler, its pipes and its interceptors see
 * an ordinary request: JSON, a form, an upload.
 *
 * ```ts
 * @Post("payments")
 * @Encrypted()
 * pay(@Body() body: PaymentDto) { return { ok: true }; } // encrypted on the way out
 * ```
 *
 * The client is `encryptedFetch()` or `encryptRoutes()`, from
 * `@bunnery/encryption`. Once a request is opened, every answer to it is
 * encrypted: the handler's, a pipe's `400`, an exception filter's. A request
 * that is refused here gets a plain JSON body with a `code`, written at once:
 * exception filters do not see it, since the client reads that `code`.
 *
 * It is a guard, so it runs after global guards, and before pipes and
 * interceptors. Among the guards of one controller or one handler, the
 * decorator nearest to the class or the method comes first. So put
 * `@Encrypted()` **above** `@UseGuards(AuthGuard)`: nothing is then decrypted
 * for a caller who is not signed in, and that refusal is a plain one. A guard
 * that reads the body goes above `@Encrypted()`.
 *
 * In an OpenAPI document, of `generateOpenApi()` or of `@nestjs/swagger`, the
 * route has `x-bunnery-encryption`, which `bun-client generate` writes in the
 * client's manifest as `encrypted: true`.
 *
 * For HTTP routes of controllers only: on a gateway, a message handler or
 * another provider it is refused while the application starts.
 *
 * @param options What to accept, over the controller's and the module's.
 * @throws {TypeError} for options that are not an object, and on an accessor
 *   or a field.
 */
export function Encrypted(
  options: EncryptedOptions = {},
): ClassDecorator & MethodDecorator {
  if (typeof options !== "object" || options === null || Array.isArray(options))
    throw new TypeError("@Encrypted(): the options must be an object");
  const record = SetMetadata(ENCRYPTED_METADATA, { ...options });
  const guard = UseGuards(EncryptedGuard);
  return (
    target: object,
    key?: string | symbol,
    descriptor?: PropertyDescriptor,
  ): void => {
    if (key === undefined) {
      record(target as new () => object);
      guard(target as new () => object);
      return;
    }
    if (typeof descriptor?.value !== "function")
      throw new TypeError(
        `@Encrypted() on ${String(key)}: only methods are routes, not accessors or fields`,
      );
    record(target, key, descriptor);
    guard(target, key, descriptor);
  };
}

/**
 * Injects the decryptor of `EncryptionModule`, to open single values with
 * `decryptor.decrypt(value, { purpose })`, or to read `decryptor.stats()`:
 *
 * ```ts
 * constructor(@InjectDecryptor() private readonly decryptor: Decryptor) {}
 * ```
 */
export function InjectDecryptor(): PropertyDecorator & ParameterDecorator {
  return Inject(DECRYPTOR);
}
