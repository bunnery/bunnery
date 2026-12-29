import { I18nProvider } from "@bunnery/i18n/react";
import { renderToStaticMarkup } from "react-dom/server";
import { i18n } from "./messages";
import { Notice } from "./Notice";

for (const locale of ["en", "fr"]) {
  const html = renderToStaticMarkup(
    <I18nProvider
      i18n={i18n}
      locale={locale}
    >
      <Notice name="Ada" />
    </I18nProvider>,
  );
  console.log(`${locale}: ${html}`);
}
