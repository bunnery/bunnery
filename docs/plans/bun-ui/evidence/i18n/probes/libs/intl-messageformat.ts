/** intl-messageformat (FormatJS's core): ICU strings parsed at run time. */
import { IntlMessageFormat } from "intl-messageformat";
const en = {
  greeting: "Hello {name}",
  jobs: "{count, plural, =0 {No jobs} one {# job} other {# jobs}} in {queue}",
  state: "{state, select, failed {Retrying} dead {Dead} other {Waiting}}",
  ran: "Ran on {when, date, medium}",
  plain: "Skip to content",
};
const f = (k: keyof typeof en, v?: Record<string, unknown>) => new IntlMessageFormat(en[k], "en").format(v as never) as string;
export const out = [f("greeting", { name: "Ada" }), f("jobs", { count: 2, queue: "mail" }), f("state", { state: "failed" }), f("ran", { when: 0 }), f("plain")];
