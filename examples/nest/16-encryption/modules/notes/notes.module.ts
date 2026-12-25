/** The notes routes, and a provider built from the module's decryptor with `inject: [DECRYPTOR]`. */
import type { Decryptor } from "@bunnery/encryption/server";
import type { KeyReport } from "./notes.interface";
import { DECRYPTOR } from "@bunnery/nest/encryption";
import { Module } from "@nestjs/common";
import { KEY_REPORT } from "./notes.constants";
import { NotesController } from "./notes.controller";

@Module({
  controllers: [NotesController],
  providers: [
    {
      provide: KEY_REPORT,
      inject: [DECRYPTOR],
      useFactory: (decryptor: Decryptor): KeyReport => ({
        opened: () =>
          decryptor.stats().reduce((sum, key) => sum + key.opened, 0),
      }),
    },
  ],
})
export class NotesModule {}
