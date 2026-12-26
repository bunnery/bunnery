import { i18n } from "./i18n";
import { SHOP } from "./messages";

await i18n.ready("fr");
const { t } = i18n.forLocale("fr");
console.log(t(SHOP.hello, { name: "Ada" }));

await i18n.refresh("fr"); // what a timer or a webhook would do
console.log(t(SHOP.hello, { name: "Ada" }));
i18n.close();
