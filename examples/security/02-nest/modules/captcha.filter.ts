/**
 * The app's own exception filter. It must leave a sent CAPTCHA refusal
 * alone (`sent: true`): the client's widget acts on that problem's `code`.
 * Anything else it answers as a 500 naming the exception.
 */
import type { BunResponse } from "@bunnery/common";
import type { ArgumentsHost, ExceptionFilter } from "@nestjs/common";
import { SecurityCaptchaException } from "@bunnery/nest/security";
import { Catch, HttpException } from "@nestjs/common";
import { CaptchaLogService } from "./captcha-log.service";

@Catch()
export class CaptchaFilter implements ExceptionFilter {
  constructor(
    /** Where what was caught is kept. */
    private readonly log: CaptchaLogService,
  ) {}

  catch(exception: Error, host: ArgumentsHost): void {
    const captcha =
      exception instanceof SecurityCaptchaException ? exception : undefined;
    this.log.caught.push({
      name: exception.name,
      sent: captcha?.sent,
      outcome: captcha?.check.outcome,
    });
    if (captcha?.sent === true) return;
    const res = host.switchToHttp().getResponse<BunResponse>();
    const status =
      exception instanceof HttpException ? exception.getStatus() : 500;
    res
      .status(status)
      .json({ error: exception.name, message: exception.message });
  }
}
