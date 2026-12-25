/**
 * better-auth's routes under `SecurityModule`'s route stage: `AuthModule`
 * finds the app's `SecurityModule`, in either import order, and runs it on
 * better-auth's base path, after `encrypted`, so `identify` reads the
 * decrypted body.
 */
import type { BunRequest } from "@bunnery/common";
import type { DynamicModule } from "@nestjs/common";
import type { DefendedAppOptions } from "./defended.interface";
import { AuthModule } from "@bunnery/nest/auth";
import { EncryptionModule } from "@bunnery/nest/encryption";
import { SecurityModule } from "@bunnery/nest/security";
import { captchaProviders, powChallenge } from "@bunnery/security/challenge";
import { Module } from "@nestjs/common";
import { DEFENDED_POLICY } from "./defended.constants";

@Module({})
export class DefendedModule {
  /** The app, its modules in the order `authFirst` says. */
  static forRoot({
    auth,
    signIn,
    authFirst,
    keys,
  }: DefendedAppOptions): DynamicModule {
    const security = SecurityModule.forRoot({
      policy: DEFENDED_POLICY,
      secret: "a-secret-for-the-example-of-32-bytes-or-more",
      identify: async (req: BunRequest) => await signIn.identify(req),
      captcha: captchaProviders({
        pow: powChallenge({
          secret: "pow-secret-for-the-example-0123456789",
          maxNumber: 2_000,
        }),
      }),
      logger: () => {},
    });
    const authModule = AuthModule.forRoot({
      auth,
      ...(keys === undefined ? {} : { encrypted: true as const }),
    });
    return {
      module: DefendedModule,
      imports: [
        ...(keys === undefined ? [] : [EncryptionModule.forRoot({ keys })]),
        ...(authFirst ? [authModule, security] : [security, authModule]),
      ],
    };
  }
}
