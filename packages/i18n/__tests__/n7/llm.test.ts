/**
 * `@bunnery/i18n/llm` over a fake completion function: the conformance
 * suite, the prompt it writes, how it reads an answer and how it fails. No
 * model is called.
 */
import { describe, expect, it } from "bun:test";
import { createI18n, defineMessages } from "../../lib/index";
import { warnings } from "../n2/helpers";
import { llmTranslator } from "../../lib/llm/index";
import { answerOf, promptFor } from "../../lib/llm/prompt";
import { runTranslatorConformance } from "../../lib/testing/index";

/** The messages a prompt holds, read back from its JSON. */
function messagesIn(
  prompt: string,
): { key: string; english: string; note?: string }[] {
  return JSON.parse(prompt.slice(prompt.indexOf("\n["))) as {
    key: string;
    english: string;
    note?: string;
  }[];
}

/**
 * A model that "translates" by putting the language before each English
 * message and adding the plural categories the prompt asks for, answering
 * inside a code fence as models do.
 */
function fakeModel(lang: string) {
  const prompts: string[] = [];
  const signals: AbortSignal[] = [];
  const complete = async (
    prompt: string,
    options: { readonly signal: AbortSignal },
  ): Promise<string> => {
    prompts.push(prompt);
    signals.push(options.signal);
    const wanted = /a branch for each of these categories: ([\w, ]+);/
      .exec(prompt)![1]!
      .split(", ");
    const out = messagesIn(prompt).map(
      (message) =>
        `${lang}: ${message.english.replace(
          /other \{([^}]*)\}/,
          (all, branch: string) =>
            [
              all,
              ...wanted
                .filter(
                  (c) => c !== "other" && !message.english.includes(`${c} {`),
                )
                .map((c) => `${c} {${branch}}`),
            ].join(" "),
        )}`,
    );
    return `Here you are:\n\`\`\`json\n${JSON.stringify(out)}\n\`\`\``;
  };
  return { complete, prompts, signals };
}

runTranslatorConformance(
  llmTranslator({ name: "fake-model", complete: fakeModel("fr").complete }),
  "fr",
);
runTranslatorConformance(
  llmTranslator({ complete: fakeModel("pl").complete }),
  "pl",
);

/** A request for `enValue` into `lang`. */
function request(
  enValue: string,
  lang = "fr",
  note?: string,
  signal = new AbortController().signal,
) {
  return {
    lang,
    message: `test.${enValue.length}`,
    enValue,
    signal,
    ...(note === undefined ? {} : { note }),
  };
}

describe("the prompt", () => {
  it("names the language, the rules, the plural categories and the messages", () => {
    const prompt = promptFor("pl", [
      request("Hello, {name}", "pl", "a greeting"),
      request("{count, plural, one {# file} other {# files}}", "pl"),
    ]);
    expect(prompt).toStartWith(
      "Translate each user interface message below from English into Polish (pl).",
    );
    expect(prompt).toContain("Keep every placeholder such as {name}");
    expect(prompt).toContain("Keep every tag such as <b>…</b>");
    expect(prompt).toContain(
      "A plural must have a branch for each of these categories: one, few, many; an ordinal (selectordinal) for each of: other.",
    );
    expect(prompt).toContain("Answer with a JSON array of 2 strings");
    expect(messagesIn(prompt)).toEqual([
      { key: "test.13", english: "Hello, {name}", note: "a greeting" },
      {
        key: "test.45",
        english: "{count, plural, one {# file} other {# files}}",
      },
    ]);
  });
});

describe("reading the answer", () => {
  it("takes the array out of a fence or prose", () => {
    expect(answerOf('```json\n["a", "b"]\n```', 2)).toEqual(["a", "b"]);
    expect(answerOf('Sure! ["un [x]"] Hope it helps.', 1)).toEqual(["un [x]"]);
  });

  it("refuses an answer it cannot use", () => {
    expect(() => answerOf("no idea", 1)).toThrow(
      "llmTranslator: the model's answer holds no JSON array of strings",
    );
    expect(() => answerOf('["a"]', 2)).toThrow(
      "llmTranslator: the model answered 1 strings for 2 messages",
    );
    expect(() => answerOf("[1, 2]", 2)).toThrow(
      "llmTranslator: the model answered 2 strings for 2 messages",
    );
    expect(() => answerOf('{"a": 1}', 1)).toThrow(
      "llmTranslator: the model's answer holds no JSON array of strings",
    );
  });
});

describe("llmTranslator", () => {
  it("sends one prompt per language, keeps the order, and passes the signal on", async () => {
    const model = fakeModel("xx");
    const translator = llmTranslator({ complete: model.complete });
    const controller = new AbortController();
    const answers = await translator.translateMany!([
      request("One", "fr", undefined, controller.signal),
      request("Two", "de"),
      request("Three", "fr"),
    ]);
    expect(answers).toEqual(["xx: One", "xx: Two", "xx: Three"]);
    expect(
      model.prompts.map((p) => messagesIn(p).map((m) => m.english)),
    ).toEqual([["One", "Three"], ["Two"]]);
    expect(model.signals[0]!.aborted).toBe(false);
    controller.abort();
    expect(model.signals[0]!.aborted).toBe(true);
    expect(translator.name).toBe("llm");
  });

  it("rejects at once when the request is aborted", async () => {
    const model = fakeModel("fr");
    const controller = new AbortController();
    controller.abort(new Error("stop"));
    await expect(
      llmTranslator({ complete: model.complete }).translate(
        request("Save", "fr", undefined, controller.signal),
      ),
    ).rejects.toThrow("stop");
    expect(model.prompts).toHaveLength(0);
  });

  it("translates an instance's missing keys, and its checks refuse a broken answer", async () => {
    const SHOP = defineMessages("shop", {
      hello: "Hello, {name}",
      items: "{count, plural, one {# item} other {# items}}",
    });
    const broken = llmTranslator({
      name: "careless",
      complete: async (prompt) =>
        JSON.stringify(
          messagesIn(prompt).map((m) =>
            m.english === "Hello, {name}"
              ? "Bonjour, {nom}"
              : `fr: ${m.english}`,
          ),
        ),
    });
    const i18n = createI18n({
      catalogues: [SHOP],
      locales: ["en", "fr"],
      translate: broken,
    });
    try {
      await i18n.ready("fr");
      const fr = i18n.forLocale("fr");
      expect(fr.t(SHOP.items, { count: 2 })).toBe("fr: 2 items");
      expect(fr.t(SHOP.hello, { name: "Ada" })).toBe("Hello, Ada");
      expect(i18n.provenance("fr", "shop.items")?.translator).toBe("careless");
    } finally {
      i18n.close();
    }
  });

  it("passes retryable: false through from complete: one call for a refused key", async () => {
    const C = defineMessages("retry", { pay: "Pay now" });
    const callsFor = async (error: Error): Promise<number> => {
      let calls = 0;
      const i18n = createI18n({
        catalogues: [C],
        locales: ["en", "fr"],
        limits: { retries: 2, cooldownMs: 60_000 },
        translate: llmTranslator({
          complete: async () => {
            calls++;
            throw error;
          },
        }),
      });
      try {
        await warnings(() => i18n.ready("fr"));
        expect(i18n.forLocale("fr").t(C.pay)).toBe("Pay now");
      } finally {
        i18n.close();
      }
      return calls;
    };
    expect(
      await callsFor(
        Object.assign(new Error("model API answered 401"), {
          retryable: false,
        }),
      ),
    ).toBe(1);
    // Negative control: unmarked, it is tried retries + 1 times.
    expect(
      await callsFor(
        Object.assign(new Error("model API answered 503"), { retryAfterMs: 0 }),
      ),
    ).toBe(3);
  });

  it("refuses options it cannot use", () => {
    expect(() =>
      llmTranslator({ complete: "no" as unknown as () => Promise<string> }),
    ).toThrow(new TypeError("llmTranslator: complete must be a function"));
    expect(() =>
      llmTranslator({ complete: async () => "[]", name: " " }),
    ).toThrow(new TypeError("llmTranslator: name must be a non-empty string"));
  });
});
