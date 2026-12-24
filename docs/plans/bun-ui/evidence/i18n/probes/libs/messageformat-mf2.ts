/** messageformat 4: the MessageFormat 2 implementation the Intl.MessageFormat proposal points at (its syntax is MF2, not ICU). */
import { MessageFormat } from "messageformat";
const en = {
  greeting: "Hello {$name}",
  jobs: ".input {$count :number} .match $count 0 {{No jobs in {$queue}}} one {{{$count} job in {$queue}}} * {{{$count} jobs in {$queue}}}",
  plain: "Skip to content",
};
const f = (k: keyof typeof en, v?: Record<string, unknown>) => new MessageFormat("en", en[k]).format(v);
export const out = [f("greeting", { name: "Ada" }), f("jobs", { count: 2, queue: "mail" }), f("plain")];
