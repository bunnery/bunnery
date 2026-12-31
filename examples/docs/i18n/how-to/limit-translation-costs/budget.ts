import type { TranslateRequest } from "@bunnery/i18n";
import { createI18n } from "@bunnery/i18n";
import { SHOP } from "./messages";

const sent: string[] = [];

/** A stand-in service that counts what it is sent. */
async function service({ enValue }: TranslateRequest): Promise<string> {
  sent.push(enValue);
  return `[it] ${enValue}`;
}

const i18n = createI18n({
  catalogues: [SHOP],
  locales: ["en", "it"],
  translate: service,
  limits: {
    // At most 20 characters of English a day: "Your basket" (11) and
    // "Pay now" (7) fit, "Hello {name}" (12) does not.
    charactersPerDay: 20,
    // One message a request, one request at a time, so the order is plain.
    batchSize: 1,
    concurrency: 1,
  },
});

await i18n.ready("it");
console.log("sent:", sent.join(", "));
const { t } = i18n.forLocale("it");
console.log(
  t(SHOP.heading),
  "|",
  t(SHOP.pay),
  "|",
  t(SHOP.hello, { name: "Ada" }),
);
i18n.close();
