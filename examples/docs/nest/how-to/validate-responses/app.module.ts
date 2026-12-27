import { StandardValidationModule } from "@bunnery/nest";
import { Module } from "@nestjs/common";
import { UsersController } from "./users.controller";

@Module({
  imports: [StandardValidationModule],
  controllers: [UsersController],
})
export class AppModule {}
