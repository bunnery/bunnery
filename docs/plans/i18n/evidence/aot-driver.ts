// Driver for `bun check --aot --explain`: sets the message core up as a
// server would (negotiate a header, make a translator) and translates one
// plural message at the top level, so the check analyses that path.
// Run from a folder without a `check` script (Bun runs the script instead):
//   cp docs/plans/i18n/evidence/aot-driver.ts <scratch>/ && cd <scratch> &&
//   bun check --aot --explain aot-driver.ts
// with CORE below pointed at packages/ui/lib/kit/browser/i18n.
import { lookupLocale, parseAcceptLanguage } from "../../../../packages/ui/lib/kit/browser/i18n/locale";
import { createTranslator } from "../../../../packages/ui/lib/kit/browser/i18n/translate";

const offered = new Set(["en", "fr", "pt-BR"]);
const tag = lookupLocale(parseAcceptLanguage("pt-BR,pt;q=0.9,en;q=0.5"), offered) ?? "en";
const t = createTranslator({
  locale: tag,
  layers: [{ "jobs.count": "{count, plural, one {# tarefa} other {# tarefas}} em {queue}" }],
});
console.log(t.text("jobs.count", "{count, plural, one {# job} other {# jobs}} in {queue}", { count: 3, queue: "mail" }));
