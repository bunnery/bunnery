/** react-intl's typed ids (FormatjsIntl.Message); its values are not checked against the message. */
import { useIntl } from "react-intl";
const messages = { greeting: "Hello {name}", plain: "Skip to content" } as const;
declare global {
  namespace FormatjsIntl {
    interface Message {
      ids: keyof typeof messages;
    }
  }
}
export function Probe() {
  const intl = useIntl();
  intl.formatMessage({ id: "greeting" }, { name: "Ada" });
  // @ts-expect-error unknown id
  intl.formatMessage({ id: "greting" });
  // NOT an error (reported by measure.ts): a missing value
  intl.formatMessage({ id: "greeting" });
  // NOT an error: a misspelled value
  intl.formatMessage({ id: "greeting" }, { nmae: "Ada" });
  return null;
}
