/** What the app's own exception filter saw of the CAPTCHA refusals. */
import { Injectable } from "@nestjs/common";

/** One exception the filter caught. */
export interface CaughtException {
  /** Its class's name. */
  name: string;
  /** `SecurityCaptchaException`'s `sent`: the refusal was already answered. */
  sent: boolean | undefined;
  /** `SecurityCaptchaException`'s `check.outcome`. */
  outcome: string | undefined;
}

@Injectable()
export class CaptchaLogService {
  /** Every exception the filter caught, in order. */
  readonly caught: CaughtException[] = [];
}
