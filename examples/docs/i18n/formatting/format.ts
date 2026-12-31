import { createI18n } from "@bunnery/i18n";

const i18n = createI18n({
  catalogues: [],
  locales: ["en", "de", "fr", "ja"],
});

const price = { style: "currency", currency: "EUR" } as const;
const shipped = new Date("2026-03-14T12:00:00Z");
const now = Date.now();

for (const locale of ["en", "de", "fr", "ja"]) {
  const { format } = i18n.forLocale(locale);
  console.log(`--- ${locale}`);
  console.log("number:  ", format.number(1234567.5));
  console.log("price:   ", format.number(19.99, price));
  console.log("percent: ", format.percent(0.255, 1));
  console.log("size:    ", format.bytes(1536));
  console.log("date:    ", format.date(shipped, "long"));
  console.log("when:    ", format.relative(now - 86_400_000, now));
  console.log("list:    ", format.list(["Ada", "Grace", "Alan"]));
  console.log("speed:   ", format.unit(80, "kilometer-per-hour"));
}
