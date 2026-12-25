/** Checks the pages make before sending, matching better-auth's own rules. */

/** The shape of an e-mail address, as the field checks read it: loose enough never to refuse what better-auth accepts. */
const EMAIL = /^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/;

/** Whether `text` reads as an e-mail address. */
export function isEmail(text: string): boolean {
  return EMAIL.test(text.trim());
}

/** The length of `text` in characters as better-auth counts them (UTF-16 units, its `password.length`). */
export function passwordLength(text: string): number {
  return text.length;
}

/** Moves focus to the first field `wrong` names, in the form's order. */
export function focusFirstWrong(
  form: HTMLFormElement | null,
  wrong: readonly string[],
): void {
  if (form === null || wrong.length === 0) return;
  for (const element of Array.from(form.elements)) {
    const name = (element as HTMLInputElement).name;
    if (name !== "" && wrong.includes(name)) {
      (element as HTMLElement).focus();
      return;
    }
  }
}
