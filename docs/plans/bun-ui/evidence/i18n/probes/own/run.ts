/** Formats every sample in en, fr and ar, and checks argument parity of the translations. */
import { argumentNames, createTranslator } from "./i18n";
import { en } from "./en";
import { fr } from "./fr";
import { ar } from "./ar";
const when = Date.UTC(2026, 11, 24, 12);
for (const [locale, messages] of [["en", en], ["fr", fr], ["ar", ar]] as const) {
  const i18n = createTranslator(locale, en, messages);
  console.log(`-- ${locale} (dir ${i18n.dir})`);
  console.log(i18n.t("greeting", { name: "Ada" }));
  for (const count of [0, 1, 2, 3, 11, 100, 12345]) console.log(i18n.t("jobs", { count, queue: "mail" }));
  for (const state of ["failed", "dead", "waiting"] as const) console.log(i18n.t("state", { state }));
  console.log(i18n.t("ran", { when }));
  for (const n of [1, 2, 3, 4, 11, 21]) console.log(i18n.t("place", { n }));
  console.log(i18n.t("plain"));
  const parity = Object.keys(en).filter(
    (k) => argumentNames(en[k as keyof typeof en]).join() !== argumentNames(messages[k as keyof typeof en]).join(),
  );
  console.log(`argument parity with en: ${parity.length === 0 ? "ok" : `differs in ${parity.join(", ")}`}`);
}
// a host overriding one string, on top of a translation
const host = createTranslator("fr", en, fr, { plain: "Passer au contenu" });
console.log("-- override:", host.t("plain"), "|", host.t("greeting", { name: "Ada" }));
// negative control: a translation that drops an argument is caught
const broken = { ...fr, jobs: "{count, plural, one {# tâche} other {# tâches}}" };
console.log("-- negative control, parity on a translation without {queue}:", argumentNames(en.jobs).join() === argumentNames(broken.jobs).join() ? "MISSED" : "caught");
try {
  const bad = createTranslator("en", { bad: "{count, plural, one {# job}}" });
  (bad.t as (key: string, args: object) => string)("bad", { count: 1 });
  console.log("-- negative control, plural without other: MISSED");
} catch (e) {
  console.log("-- negative control, plural without other:", (e as Error).message);
}
