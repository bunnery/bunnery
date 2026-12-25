/**
 * Machine translation of what a language lacks. A translator is called for
 * a key no person has translated; its answer is checked against the English
 * before it is shown, and cached by the English's hash, so a second
 * instance, or the next deploy, does not pay for it again.
 *
 * ```bash
 * bun 04-machine/translator.ts
 * ```
 *
 * - A person's translation always wins, and is never sent.
 * - A translation that fails the checks (here, one that translates a
 *   placeholder) is dropped with one warning, and the English shows.
 * - `provenance()` says which text is a machine's, and whose.
 * - `fakeTranslator()` from `@bunnery/i18n/testing` stands in for a real
 *   service: it puts the language before the English.
 */
import { createI18n, defineMessages } from "@bunnery/i18n";
import { fakeTranslator, memoryStore } from "@bunnery/i18n/testing";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("Machine translation, checked and cached");

const HELP = defineMessages("help", {
  /** The help page's heading. */
  heading: "How can we help?",
  /** Greets the reader by first name. */
  hello: "Hello, {name}",
  /** A button that opens the chat. */
  chat: "Chat with us",
});

const sent: string[] = [];
const translator = fakeTranslator((request) => {
  sent.push(request.message);
  // A careless service that translates the placeholder too.
  if (request.message === "help.hello") return "Hallo, {Name}";
  return `${request.lang}: ${request.enValue}`;
});
const store = memoryStore();
const warnings: string[] = [];
const { warn } = console;
console.warn = (message: unknown) => void warnings.push(String(message));

const options = {
  catalogues: [HELP],
  locales: ["en", "de"],
  messages: { de: { "help.heading": "Wie können wir helfen?" } },
  translate: translator,
  cache: { store },
};
const i18n = createI18n(options);

/* ------------------------------------------------------------------ */
step("What a language lacks is translated");

await i18n.ready("de");
const de = i18n.forLocale("de");
checkEqual(
  "a person's translation",
  de.t(HELP.heading),
  "Wie können wir helfen?",
);
checkEqual("a machine's", de.t(HELP.chat), "de: Chat with us");
check("the person's was never sent", !sent.includes("help.heading"), sent);
show("provenance", i18n.provenance("de", "help.chat"));
checkEqual(
  "provenance names the translator",
  i18n.provenance("de", "help.chat")?.translator,
  "fake",
);

/* ------------------------------------------------------------------ */
step("A translation that fails the checks is dropped");

checkEqual(
  "the English shows",
  de.t(HELP.hello, { name: "Ada" }),
  "Hello, Ada",
);
show("warning", warnings[0]);
check(
  "one warning names the key and the problem",
  warnings[0]?.includes(
    "the machine translation of help.hello into de is not used",
  ) === true,
  warnings,
);

/* ------------------------------------------------------------------ */
step("The store keeps it for the next instance");

const before = sent.length;
const next = createI18n(options);
await next.ready("de");
checkEqual(
  "the same text",
  next.forLocale("de").t(HELP.chat),
  "de: Chat with us",
);
checkEqual(
  "from the store; only the refused one is asked again",
  sent.slice(before),
  ["help.hello"],
);

console.warn = warn;
i18n.close();
next.close();
summary();
