/** The scope picker's words, and how a scope reads (`scope.ts`). */
import { defineMessages } from "../../kit/i18n";

/** The scope picker's messages. */
export const SCOPE_TEXT = defineMessages("security.scope", {
  /** The picker's label. */
  label: "Scope",
  /** The filter's placeholder and name, shown once there are many scopes. */
  filter: "Filter scopes",
  /** The select's empty first option. */
  choose: "Choose a scope",
  /** The whole fleet's scope. */
  global: "Global",
  /** A group's scope; `id` is the group's id. */
  group: "Group {id}",
  /** A service's scope; `id` is the service's id. */
  service: "Service {id}",
});
