/**
 * A failed submit moves focus to the first field that needs fixing.
 *
 * Every kit `Field` inside a `<form>` watches it: when the form is submitted
 * and, once the submit handler has run and React has drawn its errors, a
 * control is `aria-invalid`, the first one in the form gets focus (the first
 * focusable control inside it, for a group such as a `<fieldset>`). A screen
 * reader then reads that control's label, that it is invalid, and its error,
 * which the field ties to it with `aria-describedby`. Focus already on that
 * control stays put, and a form with no invalid control is left alone.
 *
 * Only the errors the submit itself draws are looked at: errors that arrive
 * later (a server's answer) do not take focus from where the person is.
 */
/** What can take focus: an invalid control itself, or the first in a group. */
const CONTROL = "input:not([type='hidden']),select,textarea,button,[tabindex]";

/**
 * Focuses the first invalid control in `form`, unless focus is already on
 * it, and returns it; `null` when none is invalid or none can take focus.
 */
export function focusFirstInvalid(form: HTMLFormElement): HTMLElement | null {
  const invalid = form.querySelector<HTMLElement>('[aria-invalid="true"]');
  const target = invalid?.matches(CONTROL)
    ? invalid
    : (invalid?.querySelector<HTMLElement>(CONTROL) ?? null);
  if (target && target !== document.activeElement) {
    target.focus();
  }
  return target ?? null;
}

/**
 * Watches `form` for a failed submit (see the module's description) and
 * returns the release, which also drops a check still queued. Each field
 * watches its form; the check is the same for all, so the first to run
 * moves focus and the rest find it in place.
 */
export function watchInvalidSubmit(form: HTMLFormElement): () => void {
  let pending: ReturnType<typeof setTimeout> | undefined;
  // The form's own listener runs before React's, which listens at the root:
  // the check waits for the handler and the render it causes.
  const listener = () => {
    clearTimeout(pending);
    pending = setTimeout(() => {
      if (form.isConnected) {
        focusFirstInvalid(form);
      }
    }, 0);
  };
  form.addEventListener("submit", listener);
  return () => {
    clearTimeout(pending);
    form.removeEventListener("submit", listener);
  };
}
