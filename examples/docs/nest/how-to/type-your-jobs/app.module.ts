import { BunJobsModule } from "@bunnery/nest/jobs";
import { Module } from "@nestjs/common";
import { HeardService } from "./heard.service";
import { PaymentSchema } from "./payment.schema";
import { PaymentsController } from "./payments.controller";
import { PaymentsProcessor } from "./payments.processor";
import { ReportJobs } from "./report.jobs";

@Module({
  imports: [
    BunJobsModule.forRoot({ namespace: "my-app", driver: { type: "memory" } }),
    BunJobsModule.registerQueue({
      name: "payments",
      options: { schema: { data: PaymentSchema } },
    }),
  ],
  controllers: [PaymentsController],
  providers: [HeardService, PaymentsProcessor, ReportJobs],
})
export class AppModule {}
