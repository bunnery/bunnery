import { DevTypesModule } from "@bunnery/nest";
import { Module } from "@nestjs/common";
import { UsersController } from "./users.controller";

@Module({
  imports: [
    // Serves the app's API documents to `bun-client`, in development only.
    DevTypesModule.forRoot({ enabled: Bun.env.NODE_ENV !== "production" }),
  ],
  controllers: [UsersController],
})
export class AppModule {}
