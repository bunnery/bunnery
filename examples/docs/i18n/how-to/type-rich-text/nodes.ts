import { CHECKOUT, i18n } from "./messages";

/** A node of your own: a link, with the words inside it. */
interface Link {
  href: string;
  words: readonly (string | Link)[];
}

// A renderer that makes a Link: the result is a (string | Link)[].
const link = (words: readonly (string | Link)[]): Link => ({
  href: "/terms",
  words,
});

const { rich } = i18n.forLocale("en");
const parts = rich(CHECKOUT.terms, { link });
for (const part of parts) {
  if (typeof part === "string") console.log(`text: ${JSON.stringify(part)}`);
  else console.log(`link to ${part.href}: ${part.words.join("")}`);
}
