import { Module } from "@nestjs/common";
import { StandardValidationModule } from "@bunnery/nest";
import { AppController } from "./app.controller";
import { HelloController } from "./hello/hello.controller";
import { HelloService } from "./hello/hello.service";
// bunnery:imports

/** The app: its modules, then its own controllers. */
@Module({
  imports: [
    // `@Validate()` on every route, and the 400 answer a failed check gets.
    StandardValidationModule,
    // bunnery:install
  ],
  controllers: [AppController, HelloController],
  providers: [HelloService],
})
export class AppModule {}
