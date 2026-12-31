import { BunJobsModule } from "@bunnery/nest/jobs";
import { Module } from "@nestjs/common";
import { InvoicesProcessor } from "./invoices.processor";
import { Sent } from "./sent.service";
import { TenantDatabase } from "./tenant-database.service";

@Module({
  imports: [
    BunJobsModule.forRoot({ namespace: "my-app", driver: { type: "memory" } }),
    BunJobsModule.registerQueue({ name: "invoices" }),
  ],
  providers: [InvoicesProcessor, TenantDatabase, Sent],
})
export class AppModule {}
