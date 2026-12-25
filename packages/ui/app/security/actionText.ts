/**
 * An action as the screens show it: the API's value, but for `captcha`,
 * shown as the acronym it is.
 */

/** `action` for people: `CAPTCHA` for `captcha`, any other action as it is. */
export function actionText(action: string): string {
  return action === "captcha" ? "CAPTCHA" : action;
}
