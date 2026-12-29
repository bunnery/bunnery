import { CHECKOUT, i18n } from "./messages";

/** Markup a renderer made, told apart from text that must be escaped. */
interface Html {
  readonly html: string;
}

function escape(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

/** Joins rich()'s parts: text is escaped, a renderer's markup is not. */
function toHtml(parts: readonly (string | Html)[]): string {
  return parts
    .map((part) => (typeof part === "string" ? escape(part) : part.html))
    .join("");
}

const link = (words: readonly (string | Html)[]): Html => ({
  html: `<a href="/terms">${toHtml(words)}</a>`,
});
const b = (words: readonly (string | Html)[]): Html => ({
  html: `<strong>${toHtml(words)}</strong>`,
});

const { rich } = i18n.forLocale("fr");
console.log(toHtml(rich(CHECKOUT.terms, { link })));
// A name is the reader's own text: it is escaped like any other.
console.log(toHtml(rich(CHECKOUT.cancel, { b, name: "<Ada>" })));
