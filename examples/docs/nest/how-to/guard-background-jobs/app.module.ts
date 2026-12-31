import { BunJobsModule } from "@bunnery/nest/jobs";
import { Module } from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";
import { ApiKeyGuard } from "./api-key.guard";
import { ReportsController } from "./reports.controller";
import { ReportsProcessor } from "./reports.processor";

@Module({
  imports: [
    BunJobsModule.forRoot({
      namespace: "my-app",
      driver: { type: "memory" },
    }),
    BunJobsModule.registerQueue({ name: "reports" }),
  ],
  controllers: [ReportsController],
  providers: [ReportsProcessor, { provide: APP_GUARD, useClass: ApiKeyGuard }],
})
export class AppModule {}
