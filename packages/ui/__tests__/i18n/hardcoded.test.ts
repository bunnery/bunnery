/**
 * The hard-coded-text guard: no text a person reads or hears is written
 * into a UI's code; it comes from a catalogue (`defineMessages`), so every
 * language can replace it. Scans every TS and TSX file of the apps
 * (`app/{jobs,security,docs,idle,kit,auth}`) with TypeScript's parser: JSX
 * text with a letter, and a string or template literal in an attribute a
 * person sees or hears (`title`, `aria-label`, `placeholder`, `label`, …),
 * fail. Allowed: catalogue modules (`text.ts`, `locales/`, generated
 * files), `<code>`, `<kbd>`, `<pre>`, `<samp>` and `<var>` content, and the
 * reviewed words of `ALLOWED_TEXT` (`scan.ts`).
 *
 * While the screens move onto messages, the files not yet moved are listed
 * in {@link KNOWN_HARDCODED}. **The list may only shrink**: a file not on
 * it fails on its first hard-coded string (so the kit and every new file
 * are covered now), and a listed file that has become clean fails until it
 * is taken off the list, which is how a migration records its progress.
 * To move a screen: put its text in a catalogue beside it, run this test,
 * and delete the file's line here.
 */
import { describe, expect, it } from "bun:test";
import { join } from "node:path";
import { hardcodedText } from "./scan";

const ROOT = join(import.meta.dir, "..", "..");

/** The files still holding hard-coded text, measured when the guard landed (2,649 strings in 180 files). Only shrinks. */
const KNOWN_HARDCODED: readonly string[] = [];

/** Catalogue and generated modules: their strings are the messages. */
const CATALOGUE = /(?:^|\/)text\.ts$|\/locales\/|\.gen\.ts$/;

/** Every app source the guard reads, relative to the package. */
function appSources(): string[] {
  return [
    ...new Bun.Glob(
      "app/{jobs,security,docs,idle,kit,auth}/**/*.{ts,tsx}",
    ).scanSync({
      cwd: ROOT,
    }),
  ]
    .filter((file) => !CATALOGUE.test(file))
    .toSorted();
}

describe("the hard-coded-text guard", () => {
  // Reads every source file: the three guard files take 2.8 s together alone,
  // and the hard-coded-text case went past bun:test's 5 s once in the parallel suite.
  it("finds no hard-coded text outside the files still listed", async () => {
    const known = new Set(KNOWN_HARDCODED);
    const fresh: string[] = [];
    const cleaned: string[] = [];
    for (const file of appSources()) {
      const found = hardcodedText(
        file,
        await Bun.file(join(ROOT, file)).text(),
      );
      if (found.length > 0 && !known.has(file)) {
        fresh.push(
          ...found.map(
            (each) =>
              `${file}:${each.line} ${each.where}: ${JSON.stringify(each.text)}`,
          ),
        );
      }
      if (found.length === 0 && known.has(file)) cleaned.push(file);
    }
    expect(
      fresh,
      "text written into the code: move it into a catalogue (defineMessages) and show it with useText",
    ).toEqual([]);
    expect(
      cleaned,
      "these files hold no hard-coded text any more: delete them from KNOWN_HARDCODED",
    ).toEqual([]);
  }, 60_000);

  it("lists only files that exist", async () => {
    const missing: string[] = [];
    for (const file of KNOWN_HARDCODED) {
      if (!(await Bun.file(join(ROOT, file)).exists())) missing.push(file);
    }
    expect(missing, "delete these from KNOWN_HARDCODED").toEqual([]);
  });

  describe("its scanner (negative controls)", () => {
    const planted = `export function Planted() {
  return (
    <section title="Queue details">
      <p>Nothing is running</p>
      <button aria-label="Close the panel" />
      <input placeholder={\`Search \${"jobs"}\`} />
      {busy ? "Saving" : "Saved"}
      <code>retry.backoff</code>
      <span>bunnery</span>
      <span>{"  "}·{" "}</span>
    </section>
  );
}`;
    const translated = `export function Planted() {
  const t = useText(TEXT);
  return (
    <section title={t("title")}>
      <p>{t("idle")}</p>
      <button aria-label={t("close")} />
      <input placeholder={t("search", { what: "jobs" })} />
      {busy ? t("saving") : t("saved")}
    </section>
  );
}`;

    it("finds each kind of hard-coded text", () => {
      expect(
        hardcodedText("planted.tsx", planted).map((each) => [
          each.where,
          each.text,
        ]),
      ).toEqual([
        ["title", "Queue details"],
        ["text", "Nothing is running"],
        ["aria-label", "Close the panel"],
        ["placeholder", "Search {x}"],
        ["text", "Saving"],
        ["text", "Saved"],
      ]);
    });

    it("finds none once the text comes from a catalogue", () => {
      expect(hardcodedText("planted.tsx", translated)).toEqual([]);
    });
  });
});
