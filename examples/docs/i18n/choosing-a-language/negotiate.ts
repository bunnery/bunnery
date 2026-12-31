import { createI18n, parseAcceptLanguage } from "@bunnery/i18n";

// The languages this app offers. Each needs no messages for this.
const i18n = createI18n({
  catalogues: [],
  locales: ["en", "fr", "pt-BR"],
});

/** What a browser's header asks for, and what the app answers in. */
function choose(header: string, stored?: string) {
  const asked = parseAcceptLanguage(header).join(", ");
  const chosen = i18n.negotiate(header, { stored });
  const saved = stored ? `, saved ${stored}` : "";
  console.log(`${header}${saved}: asks ${asked} → ${chosen}`);
}

choose("fr-CA");
choose("fr-CA,fr;q=0.9,en;q=0.8");
choose("de-DE,de;q=0.9,fr;q=0.5");
choose("pt-br");
choose("pt-PT,pt;q=0.9");
choose("ja");
choose("fr-CA,fr;q=0.9", "en");
choose("fr-CA,fr;q=0.9", "it");
