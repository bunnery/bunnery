import { MulterModule } from "@bunnery/nest";
import { Module } from "@nestjs/common";
import { UploadsController } from "./uploads.controller";

const oneMegabyte = 1024 * 1024;

@Module({
  imports: [MulterModule.register({ limits: { fileSize: oneMegabyte } })],
  controllers: [UploadsController],
})
export class AppModule {}
