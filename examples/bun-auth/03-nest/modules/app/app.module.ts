/**
 * The root module: better-auth mounted by `AuthModule.forRoot()`, and
 * `AuthGuard` on every route as `APP_GUARD`.
 */
import type { DynamicModule } from "@nestjs/common";
import type { ExampleAuth } from "../../../shared/auth";
import type { AppModuleOptions } from "./app.interface";
import { AuthGuard, AuthModule } from "@kingsleyweb/bun-nest/auth";
import { Module } from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";
import { AccountsModule } from "../accounts/accounts.module";
import { AppController } from "./app.controller";

@Module({})
export class AppModule {
  /** The app over `auth`, the app's own `betterAuth()` instance. */
  static forRoot(
    auth: ExampleAuth,
    options: AppModuleOptions = {},
  ): DynamicModule {
    return {
      module: AppModule,
      imports: [AuthModule.forRoot({ auth }), AccountsModule],
      controllers: [AppController],
      providers:
        options.globalGuard === false
          ? []
          : [{ provide: APP_GUARD, useClass: AuthGuard }],
    };
  }
}
