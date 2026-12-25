/** Exports the keys service, as a `ConfigModule` would its `ConfigService`. */
import { Module } from "@nestjs/common";
import { KeysService } from "./keys.service";

@Module({ providers: [KeysService], exports: [KeysService] })
export class KeysModule {}
