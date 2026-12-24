import { boot } from "./boot";
/**
 * The browser entry point `Bun.build` bundles: the stylesheets (emitted as
 * CSS files) and the viewer. Everything else lives in `boot.tsx`, so tests
 * can start the app without this module's import-time side effect.
 *
 * The screens' stylesheets are imported here and by `./embed.ts` (the
 * `./docs/embed` entry), not by the screens: the jobs and security UIs
 * render these screens, and their host-React embeds must bring no
 * stylesheet. The order is the one the screens' own imports gave.
 */
import "./screens/docs/schema/schema.css";
import "./screens/docs/http/http.css";
import "./screens/docs/ws/ws.css";
import "../kit/styles/tokens.css";
import "../kit/styles/base.css";
import "./styles/viewer.css";
import "../kit/components/components.css";

boot();
