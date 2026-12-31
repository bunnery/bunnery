import "reflect-metadata";
import type { BunQueue } from "@bunnery/jobs";
import type { InvoiceJob } from "./invoice.interface";
import { getQueueToken } from "@bunnery/nest/jobs";
import { ContextIdFactory, NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module";
import { Sent } from "./sent.service";
import { tenantStrategy } from "./tenant.strategy";

// Global: it applies to every request and every job of the app.
ContextIdFactory.apply(tenantStrategy);
// (Leave the line out, and every job opens a connection of its own.)

const app = await NestFactory.createApplicationContext(AppModule, {
  logger: ["error", "warn"],
});
const invoices = app.get<BunQueue<InvoiceJob>>(getQueueToken("invoices"));
const sent = app.get(Sent);

await invoices.add("send", { tenant: "acme", number: 1 });
await invoices.add("send", { tenant: "acme", number: 2 });
await invoices.add("send", { tenant: "bluepine", number: 3 });
await sent.until(3);

for (const line of sent.lines) console.log(line);
await app.close();
