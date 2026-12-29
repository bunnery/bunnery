import { createI18n, defineMessages, localeDirection } from "@bunnery/i18n";

for (const tag of ["ar", "he", "fa", "ur", "en", "fr"]) {
  console.log(`${tag}: ${localeDirection(tag)}`);
}

const ORDER = defineMessages("order", {
  /** Says who ordered and the order's number. */
  placed: "{name} placed order {id}",
});

const i18n = createI18n({
  catalogues: [ORDER],
  messages: { ar: { "order.placed": "قدّم {name} الطلب {id}" } },
});

const arabic = i18n.forLocale("ar");
const line = arabic.t(ORDER.placed, { name: "Ada", id: "A-1042" });
console.log(`dir: ${arabic.dir}`);
// Each value is wrapped in the isolation marks U+2068 (FSI) and U+2069
// (PDI), so "Ada" and "A-1042" keep their own order in the Arabic. They
// are invisible: here they are written out by name.
const marks = new Map([
  ["\u2068", "<FSI>"],
  ["\u2069", "<PDI>"],
]);
console.log(
  line.replaceAll(/[\u2068\u2069]/g, (mark) => marks.get(mark) ?? mark),
);
