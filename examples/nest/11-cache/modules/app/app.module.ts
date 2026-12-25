/**
 * The application: a default cache and one named "keys", and
 * `BunIdempotencyInterceptor` applied to every route, where it acts only on
 * those marked `@Idempotent()`.
 */
import { memoryDriver } from "@bunnery/cache";
import { BunCacheModule, BunIdempotencyInterceptor } from "@bunnery/nest/cache";
import { Module } from "@nestjs/common";
import { APP_INTERCEPTOR } from "@nestjs/core";
import { PaymentsModule } from "../payments/payments.module";

@Module({
  imports: [
    BunCacheModule.forRoot({ driver: memoryDriver(), sweepInterval: 0 }),
    BunCacheModule.forRoot({
      name: "keys",
      driver: memoryDriver(),
      sweepInterval: 0,
    }),
    PaymentsModule,
  ],
  providers: [
    { provide: APP_INTERCEPTOR, useClass: BunIdempotencyInterceptor },
  ],
})
export class AppModule {}
