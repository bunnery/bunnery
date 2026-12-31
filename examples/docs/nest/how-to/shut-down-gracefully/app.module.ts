import { Module } from "@nestjs/common";
import { MetricsService } from "./metrics.service";
import { ReportsController } from "./reports.controller";

@Module({
  controllers: [ReportsController],
  providers: [MetricsService],
})
export class AppModule {}
