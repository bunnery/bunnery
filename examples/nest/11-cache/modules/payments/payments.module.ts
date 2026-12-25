/** The payments routes and the service counting their runs. */
import { Module } from "@nestjs/common";
import { PaymentsController } from "./payments.controller";
import { PaymentsService } from "./payments.service";

@Module({ controllers: [PaymentsController], providers: [PaymentsService] })
export class PaymentsModule {}
