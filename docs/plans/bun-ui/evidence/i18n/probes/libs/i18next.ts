/** i18next: its own interpolation ({{name}}) and suffix plurals (_one, _other) over Intl.PluralRules. */
import i18next from "i18next";
const en = {
  greeting: "Hello {{name}}",
  jobs_zero: "No jobs in {{queue}}",
  jobs_one: "{{count}} job in {{queue}}",
  jobs_other: "{{count}} jobs in {{queue}}",
  state_failed: "Retrying",
  state_dead: "Dead",
  state_other: "Waiting",
  ran: "Ran on {{when, datetime}}",
  plain: "Skip to content",
} as const;
await i18next.init({ lng: "en", resources: { en: { translation: en } } });
export const out = [
  i18next.t("greeting", { name: "Ada" }),
  i18next.t("jobs", { count: 2, queue: "mail" }),
  i18next.t("state", { context: "failed" }),
  i18next.t("ran", { when: new Date(0) }),
  i18next.t("plain"),
];
