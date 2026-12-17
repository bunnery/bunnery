/** The root module: `EncryptionModule` with the private keys, and the features. */
import type { DynamicModule } from "@nestjs/common";
import { memoryReplayStore } from "@bunnery/encryption/http";
import { EncryptionModule } from "@bunnery/nest/encryption";
import { Module } from "@nestjs/common";
import { DocumentsModule } from "../documents/documents.module";
import { PaymentsModule } from "../payments/payments.module";
import { SupportModule } from "../support/support.module";

@Module({})
export class AppModule {
  /** The app with `keys`. A real one reads them from its secret store, with `forRootAsync()`. */
  static forRoot(keys: string): DynamicModule {
    return {
      module: AppModule,
      imports: [
        EncryptionModule.forRoot({
          keys,
          // For every `@Encrypted()` that does not say otherwise.
          replay: { store: memoryReplayStore() },
          // `GET /encryption-keys` answers the public key.
          publicKeysPath: "/encryption-keys",
        }),
        PaymentsModule,
        DocumentsModule,
        SupportModule,
      ],
    };
  }
}
