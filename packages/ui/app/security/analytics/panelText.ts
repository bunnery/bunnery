/** The words every analytics panel's frame shares. */
import { defineMessages } from "../../kit/i18n";

/** An analytics panel's frame. */
export const ANALYTICS_PANEL_TEXT = defineMessages("security.analyticsPanel", {
  /** Shown in a panel when the deployment does not keep what it reads. */
  absent: "Not recorded by this deployment.",
  /** The error's heading when a panel's read failed; `title` is the panel's title. */
  loadFailed: "{title} could not be read",
  /** The spinner's label while a panel loads, when the panel names none of its own; `title` is the panel's title. */
  loading: "Loading {title}",
});
