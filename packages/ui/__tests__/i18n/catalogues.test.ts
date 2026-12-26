/**
 * The catalogues: the generated files current (`bun run check:messages`),
 * the translators' English current (`bun run i18n:check`), every built-in
 * translation whole and true to its English, the pseudo-locales made from
 * the English, and each check failing on a planted fault.
 */
import { beforeAll, describe, expect, it } from "bun:test";
import { join } from "node:path";
import jobsMirrored from "../../app/jobs/locales/locale.ar-XB";
import jobsAccented from "../../app/jobs/locales/locale.en-XA";
import securityMirrored from "../../app/security/locales/locale.ar-XB";
import securityAccented from "../../app/security/locales/locale.en-XA";
import docsMirrored from "../../app/docs/locales/locale.ar-XB";
import docsAccented from "../../app/docs/locales/locale.en-XA";
import idleMirrored from "../../app/idle/locales/locale.ar-XB";
import idleAccented from "../../app/idle/locales/locale.en-XA";
import authMirrored from "../../app/auth/locales/locale.ar-XB";
import authAccented from "../../app/auth/locales/locale.en-XA";
import { messageShape, parseMessage } from "../../lib/kit/browser/i18n/parse";
import type { CatalogueMessage } from "../../scripts/i18n";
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
 * Reading the catalogues walks every UI's import graph with the TypeScript
 * compiler, so the file reads them once, before its tests, rather than once
 * in each test. Read in each test it was 280 ms a test alone, 1.9 s for the
 * file, and the pseudo-locale test took 5.35 s in a 16-worker run, past
 * bun:test's 5 s (2026-12-27). The first two tests also format the
 * generated files with `bun fmt`: the first took 6.2 s in a 16-worker run
 * beside other suites.
 */
const GENERATE_TIMEOUT_MS = 30_000;

/**
 * Each UI's generated pseudo-locale modules. A UI of `UIS` missing here
 * fails the type check.
 */
const PSEUDO_LOCALES = {
  jobs: { "en-XA": jobsAccented, "ar-XB": jobsMirrored },
  security: { "en-XA": securityAccented, "ar-XB": securityMirrored },
  docs: { "en-XA": docsAccented, "ar-XB": docsMirrored },
  idle: { "en-XA": idleAccented, "ar-XB": idleMirrored },
  auth: { "en-XA": authAccented, "ar-XB": authMirrored },
} as const satisfies Record<
  (typeof UIS)[number]["ui"],
  Record<"en-XA" | "ar-XB", Readonly<Record<string, string>>>
>;

/** Every UI's messages, read once before the tests. */
const scanned = new Map<string, Map<string, CatalogueMessage>>();

/** A UI's messages, as `beforeAll` read them. */
function messagesOf(ui: string): Map<string, CatalogueMessage> {
  const messages = scanned.get(ui);
  if (messages === undefined) throw new Error(`${ui}'s messages were not read`);
  return messages;
}

beforeAll(() => {
  for (const { ui } of UIS) scanned.set(ui, uiMessages(ui));
}, GENERATE_TIMEOUT_MS);

describe("the catalogues", () => {
  it(
    "have their generated files current (bun run gen:messages)",
    async () => {
      expect(await staleOf(generatedFiles(messagesOf))).toEqual([]);
    },
    GENERATE_TIMEOUT_MS,
  );

  it(
    "have the translators' English current (bun run i18n:extract)",
    async () => {
      expect(await staleOf(extractedFiles(messagesOf))).toEqual([]);
    },
    GENERATE_TIMEOUT_MS,
  );

  it("have every built-in translation whole, parsing, and true to its English", () => {
    expect(translationsProblems(messagesOf)).toEqual([]);
  });

  it("make each pseudo-locale message take the English's arguments and tags, and pass a translation's checks", () => {
    for (const { ui } of UIS) {
      // Each English message's shape, once for both pseudo-locales.
      const englishes = [...messagesOf(ui)].map(([key, message]) => {
        const shape = messageShape(parseMessage(message.english));
        return {
          key,
          english: message.english,
          args: [...shape.args.keys()].toSorted(),
          tags: [...shape.tags].toSorted(),
        };
      });
      for (const locale of ["en-XA", "ar-XB"] as const) {
        const table: Readonly<Record<string, string>> =
          PSEUDO_LOCALES[ui][locale];
        for (const { key, english, args, tags } of englishes) {
          const pseudo = table[key];
          expect(pseudo, `${ui} ${locale} ${key}`).toBeString();
          const got = messageShape(parseMessage(pseudo ?? ""));
          expect([...got.args.keys()].toSorted()).toEqual(args);
          expect([...got.tags].toSorted()).toEqual(tags);
          // A translation's checks, plural categories included: ar-XB is
          // read as Arabic, so its plurals need zero, two, few and many.
          expect(translationProblems(locale, key, english, pseudo)).toEqual([]);
        }
      }
    }
  });

  it("give each message one namespace's catalogue, with a note", () => {
    for (const { ui } of UIS) {
      for (const message of messagesOf(ui).values()) {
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
