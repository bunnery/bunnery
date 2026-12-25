/** The account routes. */
import { Module } from "@nestjs/common";
import { AccountController } from "./account.controller";

/** The account routes, behind the app's global `AuthGuard`. */
@Module({ controllers: [AccountController] })
export class AccountModule {}
