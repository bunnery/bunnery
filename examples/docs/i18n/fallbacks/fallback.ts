import { createI18n, defineMessages } from "@bunnery/i18n";

const SHOP = defineMessages("shop", {
  hello: "Hello!",
  basket: "Your basket",
  pay: "Pay now",
  help: "Need help? Write to us.",
});

const i18n = createI18n({
  catalogues: [SHOP],
  locales: ["en", "pt", "pt-BR"],
  messages: {
    // The English an editor reworded, in place of the catalogue's.
    en: { "shop.help": "Questions? Write to help@example.com." },
    // European Portuguese, all but help.
    pt: {
      "shop.hello": "Olá!",
      "shop.basket": "O seu cesto",
      "shop.pay": "Pagar agora",
    },
    // Brazilian Portuguese says only what differs.
    "pt-BR": { "shop.basket": "Seu carrinho" },
  },
});

for (const locale of ["pt-BR", "pt", "fr"]) {
  const { t, locale: shown } = i18n.forLocale(locale);
  const keys = [SHOP.hello, SHOP.basket, SHOP.pay, SHOP.help];
  console.log(`${locale} (${shown}): ${keys.map((key) => t(key)).join(" | ")}`);
}

// A key no catalogue has is shown as itself.
console.log(i18n.forLocale("pt").t("shop.nothing"));
