import type { DynamicModule } from "@nestjs/common";
import { Module } from "@nestjs/common";
import { HttpAdapterHost } from "@nestjs/core";
import { AppAuthService } from "../auth/auth.service";
import { AdminService } from "./admin.service";

/**
 * The admin pages' common part: @bunnery/ui's sign-in pages at `/auth`,
 * over the app's better-auth, which the consoles send a signed-out browser
 * to. Global, so each console's module can inject {@link AdminService}.
 */
@Module({})
export class AdminModule {
  /** The module, landing a sign-in with no page to go back to on `afterSignIn` (the first console). */
  static forRoot(afterSignIn: string): DynamicModule {
    return {
      module: AdminModule,
      global: true,
      providers: [
        {
          provide: AdminService,
          useFactory: (auth: AppAuthService, host: HttpAdapterHost) =>
            new AdminService(auth, host, afterSignIn),
          inject: [AppAuthService, HttpAdapterHost],
        },
      ],
      exports: [AdminService],
    };
  }
}
