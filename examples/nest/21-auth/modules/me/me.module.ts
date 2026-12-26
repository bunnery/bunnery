/** The signed-in routes. */
import { Module } from "@nestjs/common";
import { MeController } from "./me.controller";

/** The signed-in routes, guarded by `AuthGuard`. */
@Module({ controllers: [MeController] })
export class MeModule {}
