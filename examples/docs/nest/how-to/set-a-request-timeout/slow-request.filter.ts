import type { BunResponse } from "@bunnery/nest";
import type { ArgumentsHost, ExceptionFilter } from "@nestjs/common";
import { isRequestTimeoutError } from "@bunnery/common";
import { Catch, RequestTimeoutException } from "@nestjs/common";

/** Answers a request the timeout ended: busy, try again soon. */
@Catch(RequestTimeoutException)
export class SlowRequestFilter implements ExceptionFilter {
  catch(exception: RequestTimeoutException, host: ArgumentsHost) {
    const response = host.switchToHttp().getResponse<BunResponse>();
    // The adapter's timeout is its cause; a controller's own has none.
    if (!isRequestTimeoutError(exception.cause)) {
      response.status(408).json({ error: "Request timeout" });
      return;
    }
    response.setHeader("retry-after", "5");
    response.status(503).json({ error: "Busy, try again soon" });
  }
}
