import { BunJobsModule } from "@bunnery/nest/jobs";
import { Module } from "@nestjs/common";
import { PhotosController } from "./photos.controller";

const processor = new URL("./resize.processor.ts", import.meta.url);

@Module({
  imports: [
    BunJobsModule.forRoot({
      namespace: "my-app",
      driver: { type: "memory" },
    }),
    BunJobsModule.registerQueue({ name: "images" }),
    BunJobsModule.registerWorker({
      queue: "images",
      processor,
      options: { target: "worker-thread" },
    }),
  ],
  controllers: [PhotosController],
})
export class AppModule {}
