import { CHECKOUT, i18n } from "./messages";

// Renderers with typed parameters: the result is a string[].
const link = (words: readonly string[]): string =>
  `[${words.join("")}](/terms)`;
const b = (words: readonly string[]): string => `**${words.join("")}**`;

for (const locale of ["en", "fr"]) {
  const { rich } = i18n.forLocale(locale);
  const terms = rich(CHECKOUT.terms, { link });
  const ships = rich(CHECKOUT.ships, { b, day: "12 May" });
  console.log(terms.join(""));
  console.log(ships.join(""));
}
