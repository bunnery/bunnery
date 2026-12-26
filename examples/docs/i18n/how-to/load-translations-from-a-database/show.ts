import { i18n } from "./i18n";
import { SHOP } from "./messages";

for (const locale of ["fr", "de"]) {
  await i18n.ready(locale);
  const { t } = i18n.forLocale(locale);
  console.log(`${locale}: ${t(SHOP.hello, { name: "Ada" })}`);
}
i18n.close();
