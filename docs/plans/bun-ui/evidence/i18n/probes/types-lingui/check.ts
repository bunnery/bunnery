/** @lingui/core without its macro: ids and values are plain strings and objects. */
import { i18n } from "@lingui/core";
// NOT errors (reported by measure.ts): an unknown id, a missing and a misspelled value
i18n._("greting");
i18n._("greeting");
i18n._("greeting", { nmae: "Ada" });
