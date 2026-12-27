import { StandardValidationModule } from "@bunnery/nest";
import { Module } from "@nestjs/common";
import { SearchController } from "./search.controller";

@Module({
  imports: [StandardValidationModule],
  controllers: [SearchController],
})
export class AppModule {}
