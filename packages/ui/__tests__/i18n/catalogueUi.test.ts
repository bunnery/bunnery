/**
 * The translators' English is written beside the UI a catalogue belongs to,
 * read from the catalogue's path, which the scan gives in the system's own
 * form: `app\jobs\…` on Windows.
 */
import { posix, win32 } from "node:path";
import { describe, expect, it } from "bun:test";
import { catalogueUi } from "../../scripts/i18n";

describe("the UI of a catalogue file", () => {
  it("is read from a Windows path and a POSIX one alike", () => {
    expect(
      catalogueUi(win32.join("app", "jobs", "screens", "x.messages.ts")),
    ).toBe("jobs");
    expect(catalogueUi(posix.join("app", "security", "x.messages.ts"))).toBe(
      "security",
    );
    // The negative control: the `/`-only split it had.
    expect(win32.join("app", "jobs", "x.ts").split("/")[1]).toBeUndefined();
  });
});
