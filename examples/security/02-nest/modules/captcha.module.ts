/**
 * CAPTCHA providers in `SecurityModule.forRoot()`: the proof of work
 * twice (the first is what a bare `@RequireCaptcha()` asks for; the second
 * is the policy's rule "signup"), and a scoring provider. The app's own
 * exception filter is global.
 */
import { SecurityModule } from "@bunnery/nest/security";
import { captchaProviders, powChallenge } from "@bunnery/security/challenge";
import { Module } from "@nestjs/common";
import { APP_FILTER } from "@nestjs/core";
import { SCORED } from "../helpers/scored-captcha";
import { CaptchaLogService } from "./captcha-log.service";
import { CaptchaController } from "./captcha.controller";
import { CaptchaFilter } from "./captcha.filter";

@Module({
  imports: [
    SecurityModule.forRoot({
      policy: {
        captcha: {
          rules: [{ id: "signup", profile: "signup", provider: "signupPow" }],
        },
      },
      captcha: captchaProviders({
        pow: powChallenge({
          secret: "pow-secret-for-the-example-0123456789",
          maxNumber: 2_000,
        }),
        signupPow: powChallenge({
          secret: "another-pow-secret-for-the-example-01",
          maxNumber: 2_000,
        }),
        scored: SCORED.provider,
      }),
      logger: () => {},
    }),
  ],
  controllers: [CaptchaController],
  providers: [
    CaptchaLogService,
    { provide: APP_FILTER, useClass: CaptchaFilter },
  ],
})
export class CaptchaModule {}
