/**
 * The root module: better-auth mounted by `AuthModule`, from a ready instance
 * (`forRoot()`) or one built on an injected pool (`forRootAsync()`), and
 * `AuthGuard` on every route as `APP_GUARD`.
 */
import type { DynamicModule } from "@nestjs/common";
import type { ExampleAuth } from "../../../shared/auth";
import type { AppModuleOptions } from "./app.interface";
import { bunSqlAdapter } from "@kingsleyweb/bun-auth/sql";
import { AuthGuard, AuthModule } from "@kingsleyweb/bun-nest/auth";
import { Module } from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";
import { makeAuth } from "../../../shared/auth";
import { AccountsModule } from "../accounts/accounts.module";
import { DatabaseModule } from "../database/database.module";
import { DatabaseService } from "../database/database.service";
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

  /** The app with its instance built on `DatabaseService`'s pool. */
  static forRootAsync(): DynamicModule {
    return {
      module: AppModule,
      imports: [
        AuthModule.forRootAsync({
          imports: [DatabaseModule],
          inject: [DatabaseService],
          useFactory: ({ pool }: DatabaseService) => ({
            auth: makeAuth(bunSqlAdapter({ sql: pool, syncSchema: true })),
          }),
        }),
        AccountsModule,
      ],
      controllers: [AppController],
      providers: [{ provide: APP_GUARD, useClass: AuthGuard }],
    };
  }
}
