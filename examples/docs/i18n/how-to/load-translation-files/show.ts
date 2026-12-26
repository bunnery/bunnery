import { i18n } from "./i18n";
import { SHOP } from "./messages";

for (const locale of ["en", "fr", "de"]) {
  const { t } = i18n.forLocale(locale);
  const hello = t(SHOP.hello, { name: "Ada" });
  console.log(`${locale}: ${hello} ${t(SHOP.basket, { count: 3 })}`);
}
