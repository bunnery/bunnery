/** The streaming routes and the prices behind them. */
import { Module } from "@nestjs/common";
import { StreamsController } from "./streams.controller";
import { PricesService } from "./streams.service";

@Module({
  controllers: [StreamsController],
  providers: [PricesService],
})
export class StreamsModule {}
