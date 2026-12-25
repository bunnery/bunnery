/**
 * The app of `module-options.ts`: `EncryptionModule.forRootAsync()` taking
 * the keys from the app's own provider, with the module's defaults for every
 * `@Encrypted()` (a replay store) and the path the client called through a
 * proxy that strips `/shop`.
 */
import type { BunRequest } from "@bunnery/common";
import { memoryReplayStore } from "@bunnery/encryption/http";
import { EncryptionModule } from "@bunnery/nest/encryption";
import { Module } from "@nestjs/common";
import { KeysModule } from "../keys/keys.module";
import { KeysService } from "../keys/keys.service";
import { NotesModule } from "../notes/notes.module";

@Module({
  imports: [
    EncryptionModule.forRootAsync({
      imports: [KeysModule],
      inject: [KeysService],
      useFactory: (keys: KeysService) => ({
        keys: keys.privateKeys(),
        replay: { store: memoryReplayStore() },
        // The client calls /shop/notes; the proxy in front sends /notes.
        path: (req: BunRequest) => `/shop${req.path}`,
      }),
    }),
    KeysModule,
    NotesModule,
  ],
})
export class OptionsAppModule {}
