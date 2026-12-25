/** The proxied gateway, with `socketPath` saying what the client called. */
import type { DynamicModule } from "@nestjs/common";
import type { ProxiedAppOptions } from "./proxied.interface";
import { EncryptionModule } from "@bunnery/nest/encryption";
import { Module } from "@nestjs/common";
import { ProxiedSupportGateway } from "./proxied.gateway";
import { ClientsLog } from "./proxied.service";

@Module({})
export class ProxiedModule {
  /** The app over `keys`; with `prefix`, `socketPath` puts it back in front of the path that arrived. */
  static forRoot({ keys, prefix }: ProxiedAppOptions): DynamicModule {
    return {
      module: ProxiedModule,
      imports: [
        EncryptionModule.forRoot({
          keys,
          ...(prefix === undefined
            ? {}
            : { socketPath: ({ path }) => `${prefix}${path}` }),
        }),
      ],
      providers: [ClientsLog, ProxiedSupportGateway],
    };
  }
}
