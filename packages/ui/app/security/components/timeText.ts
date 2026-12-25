/** How a time reads on the screens (`when()` in `urlParams.ts`). */
import { defineMessages } from "../../kit/i18n";

/** The time's messages. */
export const TIME_TEXT = defineMessages("security.time", {
  /** A time as people read it: its date, then its time of day; `at` is the time. */
  at: "{at, date}, {at, time}",
  /** In place of a time that never happened. */
  never: "never",
});
