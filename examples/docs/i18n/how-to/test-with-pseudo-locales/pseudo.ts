import { createI18n } from "@bunnery/i18n";
import { pseudoMessages } from "@bunnery/i18n/pseudo";
import { SHOP } from "./messages";

// The English by full key, as bunnery-i18n extract writes it to en.json.
const english = Object.fromEntries(
  Object.entries(SHOP.messages).map(([key, message]) => [
    `${SHOP.namespace}.${key}`,
    message,
  ]),
);

const i18n = createI18n({
  catalogues: [SHOP],
  locales: ["en", "en-XA", "ar-XB"],
  messages: {
    "en-XA": pseudoMessages(english, "en-XA"),
    "ar-XB": pseudoMessages(english, "ar-XB"),
  },
});

/** A page, with one piece of text someone wrote straight into the code. */
function page(locale: string): string {
  const { t, dir } = i18n.forLocale(locale);
  return `[${dir}] ${t(SHOP.title)} · ${t(SHOP.basket, { count: 2 })} · Check out`;
}

// ar-XB writes the English right to left between the invisible marks
// U+202E (RLO) and U+202C (PDF): here they are written out by name.
const marks = new Map([
  ["\u202E", "<RLO>"],
  ["\u202C", "<PDF>"],
]);
for (const locale of ["en", "en-XA", "ar-XB"]) {
  console.log(
    page(locale).replaceAll(
      /[\u202C\u202E]/g,
      (mark) => marks.get(mark) ?? mark,
    ),
  );
}
