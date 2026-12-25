/**
 * Holding translations to the English. `createI18n()` refuses a translation
 * it could not show, and `checkMessages()` lists the same problems for a
 * test, one sentence each, naming the locale and the key.
 *
 * ```bash
 * bun 01-messages/checks.ts
 * ```
 *
 * - Refused: a key no catalogue has, ICU that does not parse, an argument or
 *   a tag the English does not have, and a plural without a category the
 *   language uses (Polish needs `few` and `many`).
 * - Allowed: a translation that leaves an argument out. The
 *   `bunnery-i18n check` command is stricter and reports that too (see
 *   `05-command-line/commands.ts`).
 */
import { checkMessages, createI18n, defineMessages } from "@bunnery/i18n";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("Checking translations");

const FILES = defineMessages("files", {
  /** How many files were uploaded. */
  uploaded: "{count, plural, one {# file uploaded} other {# files uploaded}}",
  /** Who shared a file; keep the tags around the name. */
  shared: "<b>{name}</b> shared a file",
});

/* ------------------------------------------------------------------ */
step("A whole translation has no problem");

const pl = {
  "files.uploaded":
    "{count, plural, one {Przesłano # plik} few {Przesłano # pliki} many {Przesłano # plików} other {Przesłano # pliku}}",
  "files.shared": "<b>{name}</b> udostępnia plik",
};
checkEqual("Polish is whole", checkMessages([FILES], { pl }), []);

/* ------------------------------------------------------------------ */
step("Each problem, named");

const problems = checkMessages([FILES], {
  pl: {
    "files.uploaded":
      "{count, plural, one {Przesłano # plik} other {Przesłano # pliku}}",
    "files.shared": "<strong>{imie}</strong> udostępnia plik",
    "files.deleted": "Usunięto plik",
  },
});
for (const problem of problems) show("problem", problem);
checkEqual("four problems", problems.length, 4);
check(
  "Polish needs few and many",
  problems.some((each) => each.includes('has no "few", "many" branch')),
  problems,
);
check(
  "a translated argument",
  problems.some((each) => each.includes("{imie} is not an argument")),
  problems,
);
check(
  "a key no catalogue has",
  problems.some((each) => each.includes("there is no message with this key")),
  problems,
);

/* ------------------------------------------------------------------ */
step("createI18n refuses the same, as it starts");

let refusal = "";
try {
  createI18n({
    catalogues: [FILES],
    messages: { pl: { "files.shared": "<i>{name}</i> udostępnia plik" } },
  });
} catch (error) {
  refusal = (error as Error).message;
}
show("refused", refusal);
check("a foreign tag stops it", refusal.includes("<i> is not a tag"), refusal);

/* ------------------------------------------------------------------ */
step("A left-out argument is shown as it is");

const i18n = createI18n({
  catalogues: [FILES],
  messages: { pl: { "files.shared": "Ktoś udostępnia plik" } },
});
checkEqual(
  "the server starts and shows it",
  i18n.forLocale("pl").t(FILES.shared, { name: "Ada" }),
  "Ktoś udostępnia plik",
);

summary();
