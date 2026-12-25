/**
 * The host's own React app: a page with a language menu of its own, and the
 * jobs UI rendered inside it by `<JobsConsole>`, with the host's React. The
 * host owns the language: it passes `locale`, and a new value switches the
 * UI as a mount's `setLocale()` does. `03-embed/embed-languages.ts` bundles
 * this file with `Bun.build` and serves it. A published app imports
 * `@bunnery/ui/jobs/mount.css` here; in this repository, where the UI is not
 * prebuilt, the page links the same stylesheet from the UI's server.
 */
import { createRoot } from "react-dom/client";
import { App } from "./App";

createRoot(document.getElementById("root")!).render(<App />);
