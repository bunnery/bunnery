/** The shown-once secret's words (`SecretOnce.tsx`). */
import { defineMessages } from "../../kit/i18n";

/** The shown-once secret's messages. */
export const SECRET_ONCE_TEXT = defineMessages("security.secretOnce", {
  /** The warning above the secret; `label` is what it is ("The agent's secret"), `use` where it goes ("Configure the agent with it"). */
  shown: "<strong>{label}</strong>: {use}. It is shown this once: copy it now.",
  /** The copy button's name for screen readers; `label` is what the secret is, in lower case. */
  copyLabel: "Copy {label}",
  /** The button that dismisses the secret once it is stored. */
  done: "I have stored it",
});
