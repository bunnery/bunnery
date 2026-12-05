import { SecurityModule } from "@kingsleyweb/bun-nest/security";
import { Module } from "@nestjs/common";
import { LoginController } from "./login.controller";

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
export class AppModule {}
