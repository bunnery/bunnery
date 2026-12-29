import { BunJobsModule } from "@bunnery/nest/jobs";
import { Module } from "@nestjs/common";
import { InvoiceSchema } from "./invoice.schema";
import { InvoicesController } from "./invoices.controller";
import { InvoicesProcessor } from "./invoices.processor";

@Module({
  imports: [
    BunJobsModule.forRoot({
      namespace: "my-app",
      driver: { type: "file", root: "./jobs" },
    }),
    // Every job added to this queue is checked first.
    BunJobsModule.registerQueue({
      name: "invoices",
      options: { schema: { data: InvoiceSchema } },
    }),
  ],
  controllers: [InvoicesController],
  providers: [InvoicesProcessor],
})
export class AppModule {}
