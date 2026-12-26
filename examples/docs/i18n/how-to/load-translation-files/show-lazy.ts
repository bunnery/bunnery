import { i18n } from "./lazy";
import { SHOP } from "./messages";

const before = i18n.forLocale("fr").t(SHOP.hello, { name: "Ada" });
console.log("at once:", before);

await i18n.ready("fr");
const after = i18n.forLocale("fr").t(SHOP.hello, { name: "Ada" });
console.log("once read:", after);
i18n.close();
