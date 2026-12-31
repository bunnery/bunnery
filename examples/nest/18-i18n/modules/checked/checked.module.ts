/** The schema-checked route (NestJS 12). */
import { Module } from "@nestjs/common";
import { CheckedController } from "./checked.controller";

@Module({ controllers: [CheckedController] })
export class CheckedModule {}
