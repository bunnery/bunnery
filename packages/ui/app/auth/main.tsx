import { boot } from "./boot";
/**
 * The browser entry point `Bun.build` bundles: the stylesheets (emitted as
 * CSS files) and the pages. Everything else lives in `boot.tsx`, so tests
 * can start the pages without this module's import-time side effect.
 */
import "../kit/styles/tokens.css";
import "../kit/styles/base.css";
import "../kit/components/components.css";
import "./styles/auth.css";

boot();
