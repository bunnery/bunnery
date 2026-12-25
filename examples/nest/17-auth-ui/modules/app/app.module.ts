/** The app: better-auth through `AuthModule`, and its own routes behind `AuthGuard`. */
import type { DynamicModule } from "@nestjs/common";
import type { ExampleAuth } from "../../helpers/auth";
import { AuthGuard, AuthModule } from "@bunnery/nest/auth";
import { Module } from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";
import { AccountModule } from "../account/account.module";

@Module({})
export class AppModule {
  /** The app over `auth`, the app's own `betterAuth()` instance. */
  static forRoot(auth: ExampleAuth): DynamicModule {
    return {
      module: AppModule,
      imports: [AuthModule.forRoot({ auth }), AccountModule],
      providers: [{ provide: APP_GUARD, useClass: AuthGuard }],
    };
  }
}
