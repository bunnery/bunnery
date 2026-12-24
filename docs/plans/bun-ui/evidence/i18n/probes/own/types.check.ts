/**
 * The own layer's typing, checked by `tsc --noEmit` (measure.ts runs it):
 * each `@ts-expect-error` line must be an error, and every other line must
 * compile. Flip one (remove a `@ts-expect-error`) and the check fails.
 */
import { createTranslator, type Translation } from "./i18n";
import { en, type EnMessages } from "./en";

const i18n = createTranslator("en", en);

// compiles
i18n.t("plain");
i18n.t("greeting", { name: "Ada" });
i18n.t("jobs", { count: 3, queue: "mail" });
i18n.t("state", { state: "failed" });
i18n.t("state", { state: "anything else: select has an other branch" });
i18n.t("ran", { when: new Date() });
i18n.t("place", { n: 2 });

// @ts-expect-error a key that does not exist
i18n.t("greting", { name: "Ada" });
// @ts-expect-error a missing argument
i18n.t("greeting");
// @ts-expect-error a misspelled argument
i18n.t("greeting", { nmae: "Ada" });
// @ts-expect-error a plural's count must be a number
i18n.t("jobs", { count: "3", queue: "mail" });
// @ts-expect-error the nested argument of a plural branch is required too
i18n.t("jobs", { count: 3 });
// @ts-expect-error a message with no argument takes none
i18n.t("plain", { x: 1 });
// @ts-expect-error a date argument is a Date or a number
i18n.t("ran", { when: "today" });

// @ts-expect-error a translation missing a key fails where it is declared
export const partial = { greeting: "Hallo {name}" } satisfies Translation<EnMessages>;

// overrides are partial and keyed
createTranslator("en", en, { plain: "Skip" });
// @ts-expect-error an override of an unknown key
createTranslator("en", en, { plian: "Skip" });
