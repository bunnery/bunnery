import { createI18n } from "@bunnery/i18n";
import { SHOP } from "./messages";

let calls = 0;

const i18n = createI18n({
  catalogues: [SHOP],
  locales: ["en", "es"],
  // A service that refuses the key. retryable: false says another try
  // would be refused too, so it is not retried.
  translate: async () => {
    calls++;
    throw Object.assign(new Error("the service answered 403"), {
      retryable: false,
    });
  },
  limits: { retries: 3, cooldownMs: 60_000, batchSize: 1, concurrency: 1 },
});

await i18n.ready("es");
console.log(`calls: ${calls}`);
console.log(i18n.forLocale("es").t(SHOP.pay));
i18n.close();
