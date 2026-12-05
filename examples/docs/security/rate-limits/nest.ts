import { BunHttpAdapter } from "@kingsleyweb/bun-nest";
import { SecurityModule } from "@kingsleyweb/bun-nest/security";
import { Controller, Module, Post } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";

@Controller()
class LoginController {
  @Post("login")
  login() {
    return "Welcome!\n";
  }
}

@Module({
  imports: [
    SecurityModule.forRoot({
      policy: {
        internal: false,
        limits: [
          {
            id: "login",
            limit: 3,
            window: "1m",
            routes: ["POST /login"],
          },
        ],
      },
    }),
  ],
  controllers: [LoginController],
})
class AppModule {}

const app = await NestFactory.create(AppModule, new BunHttpAdapter());
await app.listen(3000);
