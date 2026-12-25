/** The application for the cookie examples: a default cache and the pages. */
import { memoryDriver } from "@bunnery/cache";
import { BunCacheModule } from "@bunnery/nest/cache";
import { Module } from "@nestjs/common";
import { PagesModule } from "../pages/pages.module";

@Module({
  imports: [
    BunCacheModule.forRoot({ driver: memoryDriver(), sweepInterval: 0 }),
    PagesModule,
  ],
})
export class CookiesAppModule {}
