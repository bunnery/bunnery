/**
 * Routes that stream or keep their reply, under `@Encrypted()`: an `@Sse()`
 * stream, a `StreamableFile`, `req.rawBody` and `BunCacheInterceptor`.
 */
import type { MessageEvent } from "@nestjs/common";
import type { Observable } from "rxjs";
import type { Price, RawEcho } from "./streams.interface";
import type { BunRequest } from "@bunnery/common";
import { Buffer } from "node:buffer";
import { BunCacheInterceptor, CacheTTL } from "@bunnery/nest/cache";
import { Encrypted } from "@bunnery/nest/encryption";
import {
  Controller,
  Get,
  Post,
  Req,
  Sse,
  StreamableFile,
  UseInterceptors,
} from "@nestjs/common";
import { interval, map, take } from "rxjs";
import { MARKER, PricesService } from "./streams.service";

@Controller()
@Encrypted()
export class StreamsController {
  constructor(private readonly prices: PricesService) {}

  /** Three events, each encrypted as it is sent. */
  @Sse("events")
  events(): Observable<MessageEvent> {
    return interval(20).pipe(
      take(3),
      map((n) => ({ data: { n, note: MARKER } })),
    );
  }

  /** A file, encrypted as it is sent; its name stays readable. */
  @Get("report")
  report(): StreamableFile {
    return new StreamableFile(Buffer.from(`report: ${MARKER}\n`), {
      type: "text/plain",
      disposition: 'attachment; filename="report.txt"',
    });
  }

  /** The opened bytes, on `req.rawBody`. */
  @Post("raw")
  raw(@Req() req: BunRequest): RawEcho {
    const raw = req.rawBody ?? Buffer.alloc(0);
    return { bytes: raw.byteLength, text: raw.toString() };
  }

  /** Kept in plain text on the server, encrypted anew for each reader. */
  @Get("price")
  @UseInterceptors(BunCacheInterceptor)
  @CacheTTL(60_000)
  price(): Price & { note: string } {
    return { ...this.prices.price("tea"), note: MARKER };
  }
}
