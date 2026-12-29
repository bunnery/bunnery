import { BunJobsModule } from "@bunnery/nest/jobs";
import { Module } from "@nestjs/common";
import { MediaController } from "./media.controller";

@Module({
  imports: [
    BunJobsModule.forRoot({
      namespace: "my-app",
      driver: { type: "memory" },
    }),
    BunJobsModule.registerQueue({ name: "media" }),
    // The queue's jobs run on the executor, not here.
    BunJobsModule.registerRemoteWorker({
      queue: "media",
      target: {
        url: "http://127.0.0.1:4000/jobs",
        secret: Bun.env.EXECUTOR_SECRET!,
      },
    }),
  ],
  controllers: [MediaController],
})
export class AppModule {}
