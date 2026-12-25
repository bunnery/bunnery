/**
 * The translator conformance kit run against `llmTranslator` over the
 * stand-in model: what an app's own test does for its adapter. Run by
 * `04-machine/llm.ts` with `bun test`, never on its own by the runner.
 */
import { llmTranslator } from "@bunnery/i18n/llm";
import { runTranslatorConformance } from "@bunnery/i18n/testing";
import { standInModel } from "./model";

const { complete } = standInModel("de");
runTranslatorConformance(llmTranslator({ name: "stand-in", complete }), "de");
