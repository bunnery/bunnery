/** The app: better-auth through `AuthModule`, and its signed-in routes. */
import type { DynamicModule } from "@nestjs/common";
import type { AuthModuleOptions } from "@bunnery/nest/auth";
import type { ExampleAuth } from "../../helpers/auth";
import { AuthModule } from "@bunnery/nest/auth";
import { Module } from "@nestjs/common";
import { MeModule } from "../me/me.module";

@Module({})
export class AppModule {
  /** The app over `auth`, refusing as `refusals` says. */
  static forRoot(
    auth: ExampleAuth,
    refusals?: AuthModuleOptions["refusals"],
  ): DynamicModule {
    return {
      module: AppModule,
      imports: [AuthModule.forRoot({ auth, refusals }), MeModule],
    };
  }
}
