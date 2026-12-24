/** typesafe-i18n's smallest function: its own syntax ({name}, {{job|jobs}}), not ICU. */
import { i18nString } from "typesafe-i18n";
const LL = i18nString("en");
export const out = [
  LL("Hello {name}", { name: "Ada" }),
  LL("{count} {{job|jobs}} in {queue}", { count: 2, queue: "mail" }),
  LL("{state|{failed: Retrying, dead: Dead, *: Waiting}}", { state: "failed" }),
  LL("Skip to content"),
];
