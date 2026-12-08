import { StandardValidationModule } from "@bunnery/nest";
import { Module } from "@nestjs/common";
import { SignupsController } from "./signups.controller";

@Module({
  imports: [StandardValidationModule],
  controllers: [SignupsController],
})
export class AppModule {}
