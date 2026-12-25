/**
 * A host page that mounts the sign-in pages with `mountAuthUi`, the
 * prebuilt mount's entry, under its own header. It records where
 * `onSignedIn` sends the person, and when the page was loaded, so a test
 * can tell a move inside the mount from a page load.
 */
import { mountAuthUi } from "../../../../app/auth/mount";

/** What the test reads back. */
interface HostRecord {
  /** When this page was loaded. */
  loadedAt: number;
  /** Each `onSignedIn` target, in order. */
  signedIn: string[];
}

const record: HostRecord = { loadedAt: Date.now(), signedIn: [] };
(window as unknown as { __host: HostRecord }).__host = record;

mountAuthUi(document.getElementById("pages")!, {
  configUrl: "/auth/config.json",
  basePath: "/fixture/mount",
  onSignedIn: ({ target }) => {
    record.signedIn.push(target);
  },
});
