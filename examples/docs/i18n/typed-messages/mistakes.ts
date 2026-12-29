import { i18n, SHOP } from "./messages";

const { t } = i18n.forLocale("en");

// Each line is a mistake TypeScript catches. Remove a @ts-expect-error
// to see its error.

// @ts-expect-error: the argument is {name}, not {nom}.
t(SHOP.hello, { nom: "Ada" });

// @ts-expect-error: count is a number in a plural.
t(SHOP.basket, { count: "three" });

// @ts-expect-error: the message needs its argument.
t(SHOP.hello);

// @ts-expect-error: there is no such message.
t(SHOP.helo, { name: "Ada" });
