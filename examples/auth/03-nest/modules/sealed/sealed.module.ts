/**
 * better-auth's routes encrypted: `AuthModule`'s `encrypted: true` takes the
 * decryptor of the app's `EncryptionModule`; `forRootAsync()` injects
 * `DECRYPTOR` and puts an `encryptedRoute()` of its own in `before`.
 */
import type { Decryptor } from "@bunnery/encryption/server";
import type { DynamicModule } from "@nestjs/common";
import type { SealedAppOptions } from "./sealed.interface";
import { encryptedRoute, memoryReplayStore } from "@bunnery/encryption/http";
import { AuthModule } from "@bunnery/nest/auth";
import { DECRYPTOR, EncryptionModule } from "@bunnery/nest/encryption";
import { Module } from "@nestjs/common";

@Module({})
export class SealedModule {
  /** `encrypted: true`: the module's own `encryptedRoute()`, with `before` ahead of it. */
  static forRoot({ auth, keys, before }: SealedAppOptions): DynamicModule {
    return {
      module: SealedModule,
      imports: [
        EncryptionModule.forRoot({
          keys,
          replay: { store: memoryReplayStore() },
        }),
        AuthModule.forRoot({ auth, encrypted: true, before }),
      ],
    };
  }

  /** `forRootAsync()` with `DECRYPTOR`: `before` holds the limit, then an `encryptedRoute()` of the app's own. */
  static forRootAsync({ auth, keys, before }: SealedAppOptions): DynamicModule {
    return {
      module: SealedModule,
      imports: [
        EncryptionModule.forRoot({ keys }),
        AuthModule.forRootAsync({
          inject: [DECRYPTOR],
          useFactory: (decryptor: Decryptor) => ({
            auth,
            before: [
              ...before,
              encryptedRoute(decryptor, {
                replay: { store: memoryReplayStore() },
              }),
            ],
          }),
        }),
      ],
    };
  }

  /** `encrypted: true` with no `EncryptionModule` to take the decryptor from. */
  static withoutKeys({ auth }: Pick<SealedAppOptions, "auth">): DynamicModule {
    return {
      module: SealedModule,
      imports: [AuthModule.forRoot({ auth, encrypted: true })],
    };
  }
}
