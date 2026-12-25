/** The same routes, with no `BunCacheModule`: the first marked request fails with `CacheNotReadyError`. */
import { BunIdempotencyInterceptor } from "@bunnery/nest/cache";
import { Module } from "@nestjs/common";
import { APP_FILTER, APP_INTERCEPTOR } from "@nestjs/core";
import { PaymentsModule } from "../payments/payments.module";
import { NamedErrorsFilter } from "./errors.filter";

@Module({
  imports: [PaymentsModule],
  providers: [
    { provide: APP_INTERCEPTOR, useClass: BunIdempotencyInterceptor },
    { provide: APP_FILTER, useClass: NamedErrorsFilter },
  ],
})
export class NoCacheModule {}
