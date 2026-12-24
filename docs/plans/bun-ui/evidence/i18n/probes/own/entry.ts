/** The own layer formatting the sample messages in English only (the size probe). */
import { createTranslator } from "./i18n";
import { en } from "./en";
const i18n = createTranslator("en", en);
export const out = [
  i18n.t("greeting", { name: "Ada" }),
  i18n.t("jobs", { count: 2, queue: "mail" }),
  i18n.t("state", { state: "failed" }),
  i18n.t("ran", { when: 0 }),
  i18n.t("plain"),
];
