import { memoryDriver } from "@bunnery/cache";
import { StandardValidationModule } from "@bunnery/nest";
import { BunCacheModule } from "@bunnery/nest/cache";
import { Module } from "@nestjs/common";
import { PaymentsController } from "./payments.controller";
import { PaymentsService } from "./payments.service";

@Module({
  imports: [
    BunCacheModule.forRoot({ driver: memoryDriver() }),
    StandardValidationModule,
  ],
  controllers: [PaymentsController],
  providers: [PaymentsService],
})
export class AppModule {}
