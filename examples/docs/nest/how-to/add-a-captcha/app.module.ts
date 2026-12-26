import { SecurityModule } from "@bunnery/nest/security";
import { captchaProviders, powChallenge } from "@bunnery/security/challenge";
import { Module } from "@nestjs/common";
import { SignupController } from "./signup.controller";

const secret = Bun.env.POW_SECRET ?? "replace-me-with-32-random-characters";

@Module({
  imports: [
    SecurityModule.forRoot({
      policy: {},
      captcha: captchaProviders({ pow: powChallenge({ secret }) }),
    }),
  ],
  controllers: [SignupController],
})
export class AppModule {}
