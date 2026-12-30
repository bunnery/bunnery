/** A problem of the CAPTCHA tab's model, in words. */
import type { Text } from "../../../../kit/i18n/context";
import type {
  CaptchaProblem,
  CaptchaProblemKey,
  CaptchaProblemMap,
} from "./model";
import type { CAPTCHA_TEXT } from "./text";

/** The tab's text function. */
export type CaptchaText = Text<typeof CAPTCHA_TEXT.messages>;

/** `problem`'s message: its key, with the arguments that key's message names. */
function sayProblem<K extends CaptchaProblemKey>(
  t: CaptchaText,
  problem: CaptchaProblemMap[K],
): string {
  return t(problem.key, ...problem.args);
}

/** A problem's message. */
export function problemText(t: CaptchaText, problem: CaptchaProblem): string {
  return sayProblem(t, problem);
}
