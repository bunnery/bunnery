/**
 * Fills the `idleText` option's placeholders (`lib/security/idleText.ts`
 * checked which each string may use): `{app}` is the UI's title,
 * `{duration}` the timeout in words.
 */

/** What the placeholders stand for. */
export interface IdleTextValues {
  /** The UI's title (`{app}`). */
  app: string;
  /** The timeout in words (`{duration}`, from `GET /session`'s `idle.timeoutMs`), "a while" when the page has not seen it. */
  duration?: string;
}

/** `template` with its placeholders filled; an unknown one is left as written. */
export function fillIdleText(template: string, values: IdleTextValues): string {
  return template.replaceAll(/\{(app|duration)\}/g, (whole, name: string) =>
    name === "app" ? values.app : (values.duration ?? whole),
  );
}
