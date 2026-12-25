/** A new agent's form's text. */
import { defineMessages } from "../../../kit/i18n";

/** A new agent's form's messages. */
export const AGENT_NEW_TEXT = defineMessages("security.agentNew", {
  /** The error when no service is given. */
  serviceRequired: "Choose the service the agent serves.",
  /** The error when the id is not of the allowed form. */
  idInvalid: "An id is 1 to 64 letters, digits, _ and -.",
  /** The error when the agent could not be made and the API gave no reason. */
  failed: "The agent was not made.",
  /** The breadcrumb back to the agents list. */
  breadcrumb: "Agents",
  /** The screen's title, and the form's name read by screen readers. */
  title: "New agent",
  /** The label of the new secret, shown once. */
  secretLabel: "The agent's secret",
  /** What to do with the new secret; `id` is the agent's id. */
  secretUse: 'Configure agent "{id}" with it (connectAgent\'s secret)',
  /** The link to the new agent's page; `id` is its id. */
  open: "Open agent {id}",
  /** The form's card title. */
  card: "Its key",
  /** The service field's label. */
  service: "Service",
  /** The service field's example. */
  servicePlaceholder: "e.g. checkout",
  /** The id field's label. */
  id: "Id (optional)",
  /** The id field's example. */
  idPlaceholder: "e.g. checkout-eu-1",
  /** The name field's label. */
  name: "Name (optional)",
  /** The name field's example. */
  namePlaceholder: "e.g. Checkout, eu-west-1",
  /** The submit button while the key is made. */
  making: "Making…",
  /** The submit button. */
  make: "Make the key",
});
