/**
 * The catalogues: the generated files current (`bun run check:messages`),
 * the translators' English current (`bun run i18n:check`), every built-in
 * translation whole and true to its English, the pseudo-locales made from
 * the English, and each check failing on a planted fault.
 */
import { describe, expect, it } from "bun:test";
import { join } from "node:path";
import { messageShape, parseMessage } from "../../lib/kit/browser/i18n/parse";
import {
  extractedFiles,
  generatedFiles,
  PACKAGE_DIR,
  translationProblems,
  translationsProblems,
  uiMessages,
  UIS,
} from "../../scripts/i18n";

/** The paths of `files` whose text on disk differs. */
async function staleOf(files: Map<string, string>): Promise<string[]> {
  const stale: string[] = [];
  for (const [path, text] of files) {
    const file = Bun.file(join(PACKAGE_DIR, path));
    if (!(await file.exists()) || (await file.text()) !== text) {
      stale.push(path);
    }
  }
  return stale;
}

/**
 * The first two tests build every UI's catalogues with the TypeScript
 * compiler: the whole file takes 1.6 s alone, and the first test took 6.2 s
 * in a 16-worker run beside other suites, past bun:test's 5 s.
 */
const GENERATE_TIMEOUT_MS = 30_000;

describe("the catalogues", () => {
  it(
    "have their generated files current (bun run gen:messages)",
    async () => {
      expect(await staleOf(generatedFiles())).toEqual([]);
    },
    GENERATE_TIMEOUT_MS,
  );

  it(
    "have the translators' English current (bun run i18n:extract)",
    async () => {
      expect(await staleOf(extractedFiles())).toEqual([]);
    },
    GENERATE_TIMEOUT_MS,
  );

  it("have every built-in translation whole, parsing, and true to its English", () => {
    expect(translationsProblems()).toEqual([]);
  });

  it("make each pseudo-locale message take the English's arguments and tags, and pass a translation's checks", async () => {
    for (const { ui } of UIS) {
      // Read once per UI: walking its import graph is most of this test's time.
      const messages = uiMessages(ui);
      for (const locale of ["en-XA", "ar-XB"]) {
        const module = (await import(
          join(PACKAGE_DIR, "app", ui, "locales", `locale.${locale}.ts`)
        )) as { default: Readonly<Record<string, string>> };
        for (const [key, message] of messages) {
          const pseudo = module.default[key];
          expect(pseudo, `${ui} ${locale} ${key}`).toBeString();
          const want = messageShape(parseMessage(message.english));
          const got = messageShape(parseMessage(pseudo!));
          expect([...got.args.keys()].toSorted()).toEqual(
            [...want.args.keys()].toSorted(),
          );
          expect([...got.tags].toSorted()).toEqual([...want.tags].toSorted());
          // A translation's checks, plural categories included: ar-XB is
          // read as Arabic, so its plurals need zero, two, few and many.
          expect(
            translationProblems(locale, key, message.english, pseudo),
          ).toEqual([]);
        }
      }
    }
  });

  it("give each message one namespace's catalogue, with a note", () => {
    for (const { ui } of UIS) {
      for (const message of uiMessages(ui).values()) {
        expect(message.note, `${message.key}'s JSDoc`).not.toBe("");
      }
    }
  });
});

describe("a translation's checks (negative controls)", () => {
  const english =
    "{count, plural, one {# job} other {# jobs}} in <b>{queue}</b>";

  it("passes a faithful translation", () => {
    expect(
      translationProblems(
        "fr",
        "k",
        english,
        "{count, plural, one {# tâche} many {# tâches} other {# tâches}} dans <b>{queue}</b>",
      ),
    ).toEqual([]);
  });

  it("names a missing or empty message", () => {
    expect(translationProblems("fr", "k", english, undefined)).toEqual([
      "fr k: missing or empty",
    ]);
    expect(translationProblems("fr", "k", english, " ")).toEqual([
      "fr k: missing or empty",
    ]);
  });

  it("names an argument or a tag that differs from the English", () => {
    expect(
      translationProblems(
        "fr",
        "k",
        english,
        "{count, plural, one {# tâche} many {# tâches} other {# tâches}} dans <i>{file}</i>",
      ),
    ).toEqual([
      "fr k: {file} is not an argument of the English",
      "fr k: {queue} of the English is missing",
      "fr k: <i> is not a tag of the English",
      "fr k: <b> of the English is missing",
    ]);
  });

  it("names a plural category the language uses and the message lacks", () => {
    expect(
      translationProblems(
        "pl",
        "k",
        english,
        "{count, plural, one {# zadanie} other {# zadań}} w <b>{queue}</b>",
      ),
    ).toEqual(["pl k: {count} has no few, many branch, which pl uses"]);
  });

  it("names ICU that does not parse", () => {
    expect(
      translationProblems("fr", "k", english, "{count, plural, one {x}"),
    ).toHaveLength(1);
  });

  it("names an ar-XB plural with only the English's categories", () => {
    expect(
      translationProblems(
        "ar-XB",
        "k",
        english,
        "{count, plural, one {# job} other {# jobs}} in <b>{queue}</b>",
      ),
    ).toEqual([
      "ar-XB k: {count} has no zero, two, few, many branch, which ar-XB uses",
    ]);
  });

  it("names a message past three times its English", () => {
    expect(translationProblems("de", "k", "Save", "S".repeat(40))[0]).toContain(
      "past three times the English",
    );
  });
});
