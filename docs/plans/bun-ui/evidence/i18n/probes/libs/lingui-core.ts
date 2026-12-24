/** @lingui/core with catalogues compiled ahead of time (compiled.json, made by measure.ts with @lingui/message-utils), as `lingui compile` would: no parser at run time. */
import { i18n } from "@lingui/core";
import compiled from "./lingui-compiled.json";
i18n.load("en", compiled as never);
i18n.activate("en");
export const out = [
  i18n._("greeting", { name: "Ada" }),
  i18n._("jobs", { count: 2, queue: "mail" }),
  i18n._("state", { state: "failed" }),
  i18n._("ran", { when: new Date(0) }),
  i18n._("plain"),
];
