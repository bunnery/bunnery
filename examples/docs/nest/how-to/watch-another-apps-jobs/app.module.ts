import { BunJobsLiveModule } from "@bunnery/nest/jobs";
import { Module } from "@nestjs/common";
import { FailureAlertsService } from "./failure-alerts.service";

// The mail service's token. Read it from your secrets in an app.
const token = "demo-token-not-a-real-one";

@Module({
  imports: [
    BunJobsLiveModule.forRoot({
      url: "ws://localhost:4000/admin/jobs/ws",
      // Bun's WebSocket sends headers, which the mail service's authorize reads.
      createSocket: (url, protocols) =>
        new WebSocket(url, {
          protocols: [...protocols],
          headers: { authorization: `Bearer ${token}` },
        }),
    }),
  ],
  providers: [FailureAlertsService],
})
export class AppModule {}
