import { i18n, ORDER } from "./messages";

const day = new Date("2026-03-14T12:00:00Z");

for (const locale of ["en", "pl"]) {
  const { t, rich, format } = i18n.forLocale(locale);
  console.log(`--- ${locale}`);
  for (const count of [0, 1, 3, 5, 22]) {
    console.log(t(ORDER.items, { count }));
  }
  console.log(t(ORDER.shipped, { role: "driver" }));
  const amount = format.number(19.99, { style: "currency", currency: "EUR" });
  console.log(t(ORDER.total, { amount }));
  console.log(t(ORDER.bought, { people: 12_400 }));
  console.log(t(ORDER.arrives, { day }));
  const link = (words: readonly unknown[]) => `[${words.join("")}](/terms)`;
  console.log(rich(ORDER.terms, { link }).join(""));
}
