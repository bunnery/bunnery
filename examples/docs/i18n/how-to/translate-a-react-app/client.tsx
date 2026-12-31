import { I18nProvider } from "@bunnery/i18n/react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { i18n } from "./messages";

// The browser's own languages choose, until the reader picks one, which
// is kept in localStorage under "lang". <html> gets its lang and dir.
createRoot(document.getElementById("root")!).render(
  <I18nProvider
    i18n={i18n}
    storageKey="lang"
    root={document.documentElement}
  >
    <App />
  </I18nProvider>,
);
