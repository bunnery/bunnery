import { BunRemoteExecutorModule } from "@bunnery/nest/jobs";
import { Module } from "@nestjs/common";
import { MediaHandlers } from "./media.handlers";
import { OrdersController } from "./orders.controller";

@Module({
  imports: [
    // No path: nothing is mounted on the public adapter.
    BunRemoteExecutorModule.forRoot({
      secret: Bun.env.EXECUTOR_SECRET!,
      drainOnShutdown: true,
    }),
  ],
  controllers: [OrdersController],
  providers: [MediaHandlers],
})
export class AppModule {}
