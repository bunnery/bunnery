// Probe: the minified and gzipped bytes of the message core as it sits in
// @bunnery/ui's kit today, the pieces an app would import from @bunnery/i18n,
// and intl-messageformat (the comparison library) under the same bundler.
// Run from the repository root: bun docs/plans/i18n/evidence/size.probe.ts
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const CORE = resolve(import.meta.dir, "../../../../packages/ui/lib/kit/browser/i18n");
const UI = resolve(import.meta.dir, "../../../../packages/ui");
const APPS: Record<string, string> = {
  "everything (translator, negotiation, formats, checks)": `
export { createTranslator } from "${CORE}/translate";
export { parseAcceptLanguage, lookupLocale, localeChain, localeDirection, canonicalLocale } from "${CORE}/locale";
export { createFormats } from "${CORE}/formats";
export { messagesProblems } from "${CORE}/check";`,
  "the translator alone": `import { createTranslator } from "${CORE}/translate"; console.log(createTranslator);`,
  "negotiation alone": `import { parseAcceptLanguage, lookupLocale } from "${CORE}/locale"; console.log(parseAcceptLanguage, lookupLocale);`,
  "intl-messageformat": `import { IntlMessageFormat } from "intl-messageformat"; console.log(IntlMessageFormat);`,
};
// Inside @bunnery/ui, where intl-messageformat is a devDependency.
const work = mkdtempSync(join(UI, ".size-probe-"));
try {
  for (const [name, code] of Object.entries(APPS)) {
    const entry = join(work, "app.ts");
    writeFileSync(entry, code);
    const result = await Bun.build({ entrypoints: [entry], target: "browser", minify: true });
    const text = await result.outputs[0]!.text();
    const gzip = Bun.gzipSync(new TextEncoder().encode(text)).byteLength;
    console.log(`${name}: ${text.length} B minified, ${gzip} B gzipped`);
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}
console.log(`bun ${Bun.revision}`);
