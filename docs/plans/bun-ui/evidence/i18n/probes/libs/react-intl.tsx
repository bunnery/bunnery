/** react-intl: the provider and a hook formatting the samples. */
import { IntlProvider, useIntl } from "react-intl";
const messages = {
  greeting: "Hello {name}",
  jobs: "{count, plural, =0 {No jobs} one {# job} other {# jobs}} in {queue}",
  state: "{state, select, failed {Retrying} dead {Dead} other {Waiting}}",
  ran: "Ran on {when, date, medium}",
  plain: "Skip to content",
};
function Greeting() {
  const intl = useIntl();
  return <p>{intl.formatMessage({ id: "jobs" }, { count: 2, queue: "mail" })} {intl.formatMessage({ id: "greeting" }, { name: "Ada" })}</p>;
}
export function Demo() {
  return <IntlProvider locale="en" messages={messages}><Greeting /></IntlProvider>;
}
