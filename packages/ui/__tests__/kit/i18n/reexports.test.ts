/**
 * The kit's message layer is @bunnery/i18n's: each module the kit imports
 * from re-exports the package's functions and constants, the same objects,
 * so a UI formats, negotiates and checks exactly as an app on the package
 * does. The translator is wrapped only to name its warnings for the UIs.
 */
import { describe, expect, it } from "bun:test";
import * as coreCheck from "@bunnery/i18n/lib/core/check";
import * as coreDefine from "@bunnery/i18n/lib/core/define";
import * as coreFormats from "@bunnery/i18n/lib/core/formats";
import * as coreFormatter from "@bunnery/i18n/lib/core/formatter";
import * as coreLocale from "@bunnery/i18n/lib/core/locale";
import * as coreParse from "@bunnery/i18n/lib/core/parse";
import * as corePseudo from "@bunnery/i18n/lib/core/pseudo";
import * as define from "../../../app/kit/i18n/define";
import * as check from "../../../lib/kit/browser/i18n/check";
import * as formats from "../../../lib/kit/browser/i18n/formats";
import * as locale from "../../../lib/kit/browser/i18n/locale";
import * as parse from "../../../lib/kit/browser/i18n/parse";
import * as pseudo from "../../../lib/kit/browser/i18n/pseudo";
import * as translate from "../../../lib/kit/browser/i18n/translate";

/** The names `kit` exports that are not the same object as `core`'s. */
function differing(
  kit: Record<string, unknown>,
  core: Record<string, unknown>,
): string[] {
  return Object.keys(kit).filter((name) => kit[name] !== core[name]);
}

describe("the kit's i18n modules", () => {
  it("re-export the package's, the same objects", () => {
    expect(differing(locale, coreLocale)).toEqual([]);
    expect(differing(parse, coreParse)).toEqual([]);
    expect(differing(formats, coreFormats)).toEqual([]);
    expect(differing(pseudo, corePseudo)).toEqual([]);
    expect(differing(define, coreDefine)).toEqual([]);
    expect(check.messagesProblems).toBe(coreCheck.messagesProblems);
    // The translator is wrapped, and its helpers are the package's.
    expect(differing(translate, coreFormatter)).toEqual(["createTranslator"]);
  });

  it("negative control: a module of the kit's own is caught", () => {
    expect(
      differing(
        { messagesProblems: () => [] },
        coreCheck as Record<string, unknown>,
      ),
    ).toEqual(["messagesProblems"]);
  });

  it("name the UIs in a translation's warning", () => {
    const warnings: string[] = [];
    const translator = translate.createTranslator({
      locale: "fr",
      layers: [{ "kit.fixture.hello": "Bonjour {nom}" }],
      warn: (message) => warnings.push(message),
    });
    expect(translator.text("kit.fixture.hello", "Hello {name}")).toBe(
      "Hello {name}",
    );
    expect(warnings).toEqual([
      "@bunnery/ui: the fr message kit.fixture.hello is not used: it names {nom}, which the English message does not have",
    ]);
  });
});
