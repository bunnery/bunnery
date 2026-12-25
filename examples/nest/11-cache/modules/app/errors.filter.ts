/** Answers any exception with its class name, so the example can read which one it was. */
import type { BunResponse } from "@bunnery/common";
import type { ArgumentsHost, ExceptionFilter } from "@nestjs/common";
import { Catch } from "@nestjs/common";

@Catch()
export class NamedErrorsFilter implements ExceptionFilter {
  catch(exception: Error, host: ArgumentsHost): void {
    host
      .switchToHttp()
      .getResponse<BunResponse>()
      .status(500)
      .json({ error: exception.name, message: exception.message });
  }
}
