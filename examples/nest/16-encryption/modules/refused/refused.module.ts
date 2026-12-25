/** An app over the given gateways or controllers, with the keys. */
import type { DynamicModule } from "@nestjs/common";
import type { RefusedAppOptions } from "./refused.interface";
import { EncryptionModule } from "@bunnery/nest/encryption";
import { Module } from "@nestjs/common";

@Module({})
export class RefusedModule {
  /** The app: `EncryptionModule.forRoot({ keys })` and what `options` names. */
  static forRoot({
    keys,
    gateways = [],
    controllers = [],
  }: RefusedAppOptions): DynamicModule {
    return {
      module: RefusedModule,
      imports: [EncryptionModule.forRoot({ keys })],
      providers: gateways,
      controllers,
    };
  }
}
