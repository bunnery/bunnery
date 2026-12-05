import type { MessageEvent } from "@nestjs/common";
import type { Observable } from "rxjs";
import { Controller, Sse } from "@nestjs/common";
import { interval, map, take } from "rxjs";

@Controller("events")
export class EventsController {
  // Three ticks, a tenth of a second apart, then the end.
  @Sse("ticks")
  ticks(): Observable<MessageEvent> {
    return interval(100).pipe(
      take(3),
      map((n) => ({ type: "tick", data: { n } })),
    );
  }
}
