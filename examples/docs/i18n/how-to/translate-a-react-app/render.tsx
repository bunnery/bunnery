import { I18nProvider } from "@bunnery/i18n/react";
import { renderToString } from "react-dom/server";
import { App } from "./App";
import { i18n } from "./messages";

// What a server sends a reader whose browser asks for French.
const locale = i18n.negotiate("fr-FR,fr;q=0.9");
const html = renderToString(
  <I18nProvider
    i18n={i18n}
    locale={locale}
  >
    <App />
  </I18nProvider>,
);
console.log(html.replaceAll("><", ">\n<"));
