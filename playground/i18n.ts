/**
 * The playground's languages: one @bunnery/i18n instance that the jobs and
 * security UIs take as their `i18n`, offering English, French, German and
 * Arabic, with a stand-in machine translator that makes no request. Its
 * "translation" is the English behind a `[<lang>]` mark, so every message
 * it fills is easy to spot, and the arguments, plurals and tags stay as the
 * English has them. `PLAYGROUND_I18N=off` leaves the UIs in English alone.
 */
import type { I18n, MachineTranslator } from "@bunnery/i18n";
import { createI18n } from "@bunnery/i18n";
import process from "node:process";

/** The stand-in translator: `[fr] Language` for French, and so on. */
export const markTranslator: MachineTranslator = {
  name: "playground-mark",
  translate: async (request) => `[${request.lang}] ${request.enValue}`,
};

/** The playground's instance, or `undefined` with `PLAYGROUND_I18N=off`. */
export function playgroundI18n(
  env: Record<string, string | undefined> = process.env,
): I18n | undefined {
  if (env.PLAYGROUND_I18N === "off") return undefined;
  return createI18n({
    locales: ["en", "fr", "de", "ar"],
    translate: markTranslator,
  });
}
