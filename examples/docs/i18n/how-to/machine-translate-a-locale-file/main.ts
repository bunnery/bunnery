import { createI18n } from "@bunnery/i18n";
import { CART } from "./messages";

export const i18n = createI18n({ catalogues: [CART] });
console.log(i18n.forLocale("en").t(CART.title));
