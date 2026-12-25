/** A problem of the CAPTCHA tab's model, in words. */
import type { Text } from "../../../../kit/i18n/context";
import type { CaptchaProblem } from "./model";
import type { CAPTCHA_TEXT, CaptchaTextKey } from "./text";

/** The tab's text function. */
export type CaptchaText = Text<typeof CAPTCHA_TEXT.messages>;

/** A problem's message. */
export function problemText(t: CaptchaText, problem: CaptchaProblem): string {
  // The model gives each problem's arguments as a record; every key's
  // arguments are the ones its message names.
  const say = t as unknown as (
    key: CaptchaTextKey,
    args?: Readonly<Record<string, string | number>>,
  ) => string;
  return say(problem.key, problem.args);
}
