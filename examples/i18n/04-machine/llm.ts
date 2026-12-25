/**
 * Machine translation by a language model, through the completion function
 * the app passes, and the conformance kit run against the adapter. Each
 * step is asserted. No real model is called: `helpers/model.ts` answers the
 * way a model is asked to.
 *
 * ```bash
 * bun 04-machine/llm.ts
 * ```
 *
 * - The messages of one language go in one prompt, which asks for a JSON
 *   array of strings in order. The array is read out of a code fence or any
 *   text around it.
 * - An answer without an array, or with the wrong number of strings, fails
 *   the batch: the text falls back to English, with a warning.
 * - `runTranslatorConformance()` registers `bun:test` tests, so an app runs
 *   it in its own test file against a recorded or fake service.
 */
import { join } from "node:path";
import process from "node:process";
import { createI18n, defineMessages } from "@bunnery/i18n";
import { llmTranslator } from "@bunnery/i18n/llm";
import { check, checkEqual, checkRejects, summary } from "../shared/check";
import { show, step, title } from "../shared/console";
import { standInModel } from "./helpers/model";
import type { ModelMode } from "./helpers/model";

title("Translation by a language model");

const SHOP = defineMessages("shop", {
  /** The page's heading. */
  heading: "Your basket",
  /** Greets the reader; name is a first name. */
  hello: "Hello {name}",
});

const warnings: string[] = [];
const originalWarn = console.warn;
console.warn = (message: unknown) => void warnings.push(String(message));

/* ------------------------------------------------------------------ */
step("One prompt per language, the answer read out of a code fence");

let mode: ModelMode = "fenced";
const model = standInModel("nl", () => mode);
const i18n = createI18n({
  catalogues: [SHOP],
  locales: ["en", "nl", "sv"],
  limits: { retries: 0, cooldownMs: 0 },
  translate: llmTranslator({
    name: "stand-in-model",
    complete: model.complete,
  }),
});

await i18n.ready("nl");
const nl = i18n.forLocale("nl");
checkEqual("translated", nl.t(SHOP.heading), "NL Your basket");
checkEqual(
  "an argument kept",
  nl.t(SHOP.hello, { name: "Ada" }),
  "NL Hello Ada",
);
checkEqual("one prompt for the language", model.prompts.length, 1);
check(
  "the prompt names the language",
  model.prompts[0].includes("Dutch (nl)"),
  model.prompts[0],
);
check(
  "the prompt asks for a JSON array",
  model.prompts[0].includes("Answer with a JSON array of 2 strings"),
);
checkEqual(
  "provenance names the model",
  i18n.provenance("nl", "shop.heading")?.translator,
  "stand-in-model",
);

/* ------------------------------------------------------------------ */
step("An answer without an array fails the batch");

mode = "no-array";
warnings.length = 0;
await i18n.ready("sv");
const sv = i18n.forLocale("sv");
checkEqual("the text falls back to English", sv.t(SHOP.heading), "Your basket");
checkEqual(
  "nothing recorded as a translation",
  i18n.provenance("sv", "shop.heading"),
  undefined,
);
show("warnings", warnings.length);
check("a warning was given", warnings.length > 0, warnings);

/* ------------------------------------------------------------------ */
step("Refusals");

await checkRejects(
  "complete is not a function",
  () => llmTranslator({ complete: "x" as never }),
  {
    name: "TypeError",
    message: /complete must be a function/,
  },
);
await checkRejects(
  "an empty name",
  () => llmTranslator({ name: " ", complete: model.complete }),
  { name: "TypeError", message: /name must be a non-empty string/ },
);

const short = standInModel("fr", () => "short");
const shortTranslator = llmTranslator({ complete: short.complete });
await checkRejects(
  "the wrong number of strings",
  () =>
    shortTranslator.translateMany!([
      {
        lang: "fr",
        message: "a",
        enValue: "A",
        signal: AbortSignal.timeout(5_000),
      },
      {
        lang: "fr",
        message: "b",
        enValue: "B",
        signal: AbortSignal.timeout(5_000),
      },
    ]),
  { message: /the model answered 1 strings for 2 messages/ },
);

/* ------------------------------------------------------------------ */
step("The conformance kit, in an app's own test");

const run = Bun.spawnSync(
  [
    process.execPath,
    "test",
    join(import.meta.dir, "helpers", "llm.conformance.test.ts"),
  ],
  { cwd: import.meta.dir, stderr: "pipe", stdout: "pipe" },
);
const report = run.stderr.toString();
const passed = Number(/(\d+) pass/.exec(report)?.[1] ?? 0);
show("the kit's tests", `${passed} passed`);
checkEqual("bun test passed", run.exitCode, 0);
check("several tests ran", passed >= 5, report.slice(-600));
checkEqual("none failed", /(\d+) fail/.exec(report)?.[1], "0");

i18n.close();
console.warn = originalWarn;
summary();
