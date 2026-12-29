import { i18n, SHOP } from "./messages";

const { t } = i18n.forLocale("en");

console.log(t(SHOP.hello, { name: "Ada" }));
console.log(t(SHOP.basket, { count: 3 }));
console.log(t(SHOP.title));
