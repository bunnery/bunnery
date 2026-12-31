import type { MessageEvent } from "@nestjs/common";
import type { Observable } from "rxjs";
import { channelObservable } from "@bunnery/nest";
import {
  Body,
  Controller,
  Headers,
  Post,
  Sse,
  SseSignal,
} from "@nestjs/common";
import { prices, setPrice } from "./prices.channel";

@Controller("prices")
export class PricesController {
  @Sse()
  listen(
    @Headers("last-event-id") lastEventId: string | undefined,
    @SseSignal() signal: AbortSignal,
  ): Observable<MessageEvent> {
    return channelObservable(prices, { lastEventId, signal });
  }

  @Post()
  change(@Body() body: { price: number }) {
    return { listeners: setPrice(body.price) };
  }
}
