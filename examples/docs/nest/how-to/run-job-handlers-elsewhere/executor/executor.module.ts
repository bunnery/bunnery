import { BunRemoteExecutorModule } from "@bunnery/nest/jobs";
import { Module } from "@nestjs/common";
import { MediaHandlers } from "./media.handlers";

@Module({
  imports: [
    BunRemoteExecutorModule.forRoot({
      path: "/jobs",
      secret: Bun.env.EXECUTOR_SECRET!,
    }),
  ],
  providers: [MediaHandlers],
})
export class ExecutorModule {}
