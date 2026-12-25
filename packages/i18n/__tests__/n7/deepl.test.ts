/**
 * `@bunnery/i18n/deepl` against a fake of DeepL's API on a local port: the
 * conformance suite, the XML a message travels as, the requests it makes,
 * and how it fails. No request reaches DeepL.
 */
import { afterAll, describe, expect, it } from "bun:test";
import { parseMessage, printMessage } from "../../lib/core/parse";
import { deeplTranslator } from "../../lib/deepl/index";
import {
  endpointFor,
  retryAfter,
  targetLanguage,
} from "../../lib/deepl/service";
import { decodeMessage, encodeMessage } from "../../lib/deepl/xml";
import { createI18n, defineMessages } from "../../lib/index";
import { warnings } from "../n2/helpers";
import { runTranslatorConformance } from "../../lib/testing/index";
import { startFakeDeepl } from "./fakeDeepl";

/** A key that is plainly not one. */
const KEY = "test-key-not-a-secret:fx";

const fake = startFakeDeepl();
afterAll(() => fake.stop());

const deepl = deeplTranslator({ apiKey: KEY, endpoint: fake.url });

runTranslatorConformance(deepl, "fr");
runTranslatorConformance(deepl, "pl");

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

/** The many-forms messages the XML must carry intact. */
const MESSAGES = [
  "Save",
  "Hello, {name}",
  "{n, number, percent} done at {at, time, short} on {at, date, long}",
  "{count, plural, =0 {no files} one {# file} other {# files}}",
  "{place, selectordinal, one {#st} two {#nd} few {#rd} other {#th}}",
  "{role, select, admin {Admin <b>{name}</b>} other {{name}}}",
  "Read the <link>terms & <b>conditions</b></link> < now >",
  "It's '{'literal'}' braces and a # sign",
  "{count, plural, one {<b>#</b> item in {box}} other {# items in {box}}}",
];

describe("the XML a message travels as", () => {
  it("comes back as the same message when nothing is translated", () => {
    for (const english of MESSAGES) {
      const encoded = encodeMessage(english, "fr");
      expect(encoded.xml, english).not.toMatch(
        /, (?:plural|selectordinal|select|number|date|time)\b/,
      );
      expect(decodeMessage(encoded.xml, encoded), english).toBe(
        printMessage(parseMessage(english)),
      );
    }
  });

  it("gives a plural every category the target language uses, from other", () => {
    const encoded = encodeMessage(
      "{count, plural, one {# file} other {# files}}",
      "pl",
    );
    expect(decodeMessage(encoded.xml, encoded)).toBe(
      "{count, plural, one {# file} other {# files} few {# files} many {# files}}",
    );
    expect(
      decodeMessage(
        encodeMessage("{s, select, a {A} other {B}}", "pl").xml,
        encodeMessage("{s, select, a {A} other {B}}", "pl"),
      ),
    ).toBe("{s, select, a {A} other {B}}");
  });

  it("reads what DeepL may change: spacing, entities, an element written open and closed", () => {
    const encoded = encodeMessage("Hi {name}, <b>it's</b> 5 > 4", "fr");
    expect(encoded.xml).toBe('Hi <x i="0"/>, <t i="1">it\'s</t> 5 &gt; 4');
    expect(
      decodeMessage(
        'Salut <x i="0"></x>, <t i="1">c&apos;est</t> 5 &#62; 4 &#x26;',
        encoded,
      ),
    ).toBe("Salut {name}, <b>c''est</b> 5 '>' 4 &");
  });

  it("refuses markup it did not send", () => {
    const encoded = encodeMessage(
      "{count, plural, one {# file} other {# files}}",
      "fr",
    );
    const cases: [string, string][] = [
      ['<x i="9"/>', "an unknown index"],
      ['<s i="0"><c i="1">x', "an element left open"],
      ["<p>x</p>", "unknown markup"],
      ["&nbsp;", "unknown entity"],
      [
        '<s i="0">text<c i="1">x</c></s>',
        "a choice with something other than branches",
      ],
      [
        '<s i="0"><c i="1"><x i="2">x</x></c></s>',
        "an argument with text inside",
      ],
      ["</t>", "elements out of order"],
    ];
    for (const [xml, message] of cases) {
      expect(() => decodeMessage(xml, encoded), xml).toThrow(message);
    }
  });
});

describe("negative control", () => {
  it("a message sent to the fake as raw ICU comes back broken, so the conformance suite can fail", async () => {
    const { fakeTranslation } = await import("./fakeDeepl");
    const english = "{count, plural, one {# file} other {# files}}";
    const { arrivalProblem } = await import("../../lib/machine");
    expect(
      arrivalProblem("fr", english, fakeTranslation(english, "FR")),
    ).toBeString();
  });
});

describe("DeepL's service", () => {
  it("names the target language as DeepL does", () => {
    const cases: [string, string][] = [
      ["fr", "FR"],
      ["fr-CA", "FR"],
      ["de-AT", "DE"],
      ["en", "EN-US"],
      ["en-GB", "EN-GB"],
      ["pt", "PT-PT"],
      ["pt-BR", "PT-BR"],
      ["zh", "ZH-HANS"],
      ["zh-Hant", "ZH-HANT"],
      ["zh-TW", "ZH-HANT"],
      ["zh-Hans-CN", "ZH-HANS"],
    ];
    for (const [tag, code] of cases)
      expect(targetLanguage(tag), tag).toBe(code);
  });

  it("picks the free endpoint for a key ending in :fx", () => {
    expect(endpointFor("abc:fx")).toBe("https://api-free.deepl.com");
    expect(endpointFor("abc")).toBe("https://api.deepl.com");
  });

  it("reads Retry-After in seconds or as a date", () => {
    expect(retryAfter("3")).toBe(3000);
    expect(retryAfter(null)).toBeUndefined();
    expect(retryAfter("soon")).toBeUndefined();
    const later = retryAfter(new Date(Date.now() + 60_000).toUTCString())!;
    expect(later).toBeGreaterThan(50_000);
  });
});

describe("deeplTranslator", () => {
  it("sends the key, the XML and the options, and gives back ICU", async () => {
    fake.seen.length = 0;
    const formal = deeplTranslator({
      apiKey: KEY,
      endpoint: `${fake.url}/`,
      formality: "prefer_more",
      glossaryId: "glossary-1",
    });
    const answer = await formal.translate(
      request("Hello, <b>{name}</b>", "de", "a greeting"),
    );
    expect(answer).toBe("DE: HELLO, <b>{name}</b>");
    expect(fake.seen).toEqual([
      {
        authorization: `DeepL-Auth-Key ${KEY}`,
        path: "/v2/translate",
        body: {
          text: ['Hello, <t i="0"><x i="1"/></t>'],
          source_lang: "EN",
          target_lang: "DE",
          tag_handling: "xml",
          context: "a greeting",
          formality: "prefer_more",
          glossary_id: "glossary-1",
        },
      },
    ]);
  });

  it("sends one request per language and note, in order, 50 texts at most", async () => {
    if (typeof deepl === "function") throw new Error("an object translator");
    fake.seen.length = 0;
    const requests = [
      request("One", "fr", "n1"),
      request("Two", "de"),
      request("Three", "fr", "n1"),
      request("Four", "fr"),
      ...Array.from({ length: 51 }, (_, at) => request(`Bulk ${at}`, "it")),
    ];
    const answers = await deepl.translateMany!(requests);
    expect(answers.slice(0, 4)).toEqual([
      "FR: ONE",
      "DE: TWO",
      "FR: THREE",
      "FR: FOUR",
    ]);
    expect(answers[4 + 50]).toBe("IT: BULK 50");
    expect(
      fake.seen.map((seen) => [
        seen.body.target_lang,
        seen.body.context ?? null,
        seen.body.text.length,
      ]),
    ).toEqual([
      ["FR", "n1", 2],
      ["DE", null, 1],
      ["FR", null, 1],
      ["IT", null, 50],
      ["IT", null, 1],
    ]);
  });

  it("fails with DeepL's status and message, never the key", async () => {
    fake.plant({ status: 403, body: { message: "Wrong key" } });
    const error = (await deepl
      .translate(request("Save"))
      .catch((caught: unknown) => caught)) as Error & { retryAfterMs?: number };
    expect(error.message).toBe(
      "deeplTranslator: DeepL answered 403: Wrong key",
    );
    expect(error.retryAfterMs).toBeUndefined();
    expect((error as Error & { retryable?: boolean }).retryable).toBe(false);
    expect(JSON.stringify({ ...error, message: error.message })).not.toContain(
      KEY,
    );

    fake.plant({ status: 456, body: { message: "Quota exceeded" } });
    await expect(deepl.translate(request("Save"))).rejects.toThrow(
      "deeplTranslator: DeepL answered 456: Quota exceeded",
    );
  });

  it("asks for another try after Retry-After on a 429", async () => {
    fake.plant({ status: 429, body: {}, headers: { "retry-after": "2" } });
    const error = (await deepl
      .translate(request("Save"))
      .catch((caught: unknown) => caught)) as Error & { retryAfterMs?: number };
    expect(error.message).toBe("deeplTranslator: DeepL answered 429");
    expect(error.retryAfterMs).toBe(2000);
    expect("retryable" in error).toBe(false);
  });

  it("makes one request for a 403, a 456 or a 400, and limits.retries more for a 429 or a 5xx", async () => {
    const C = defineMessages("retry", { pay: "Pay now" });
    const requestsFor = async (status: number): Promise<number> => {
      fake.reset();
      for (let at = 0; at < 3; at++) {
        fake.plant({
          status,
          body: { message: "No" },
          headers: { "retry-after": "0" },
        });
      }
      try {
        const i18n = createI18n({
          catalogues: [C],
          locales: ["en", "es"],
          limits: { retries: 2, cooldownMs: 60_000 },
          translate: deeplTranslator({ apiKey: KEY, endpoint: fake.url }),
        });
        await warnings(() => i18n.ready("es"));
        expect(i18n.forLocale("es").t(C.pay)).toBe("Pay now");
        i18n.close();
        return fake.seen.length;
      } finally {
        fake.reset();
      }
    };
    expect(await requestsFor(403)).toBe(1);
    expect(await requestsFor(456)).toBe(1);
    expect(await requestsFor(400)).toBe(1);
    // Negative control: what is worth another try is tried retries + 1 times.
    expect(await requestsFor(429)).toBe(3);
    expect(await requestsFor(503)).toBe(3);
  });

  it("refuses an answer of the wrong length or with its markup lost", async () => {
    fake.plant({ status: 200, body: { translations: [] } });
    await expect(deepl.translate(request("Save"))).rejects.toThrow(
      "deeplTranslator: DeepL answered 0 translations for 1 messages",
    );
    fake.plant({
      status: 200,
      body: { translations: [{ text: 'Bonjour <x i="7"/>' }] },
    });
    await expect(deepl.translate(request("Hello {name}"))).rejects.toThrow(
      "deeplTranslator: DeepL's translation of test.12 into fr lost its markup (an unknown index)",
    );
  });

  it("rejects at once when the request is aborted", async () => {
    fake.seen.length = 0;
    const controller = new AbortController();
    controller.abort(new Error("stop"));
    await expect(
      deepl.translate(request("Save", "fr", undefined, controller.signal)),
    ).rejects.toThrow("stop");
    expect(fake.seen).toHaveLength(0);
  });

  it("translates an instance's missing keys", async () => {
    const SHOP = defineMessages("shop", {
      items: "{count, plural, one {# item} other {# items}}",
    });
    const i18n = createI18n({
      catalogues: [SHOP],
      locales: ["en", "fr"],
      translate: deepl,
    });
    try {
      await i18n.ready("fr");
      expect(i18n.forLocale("fr").t(SHOP.items, { count: 2 })).toBe(
        "FR: 2 ITEMS",
      );
    } finally {
      i18n.close();
    }
  });

  it("refuses options it cannot use", () => {
    const cases: [Record<string, unknown>, string][] = [
      [{ apiKey: "" }, "deeplTranslator: apiKey must be a non-empty string"],
      [
        { apiKey: KEY, endpoint: "not a url" },
        "deeplTranslator: endpoint must be a URL",
      ],
      [
        { apiKey: KEY, formality: "polite" },
        "deeplTranslator: formality must be one of default, more, less, prefer_more, prefer_less",
      ],
      [
        { apiKey: KEY, glossaryId: "" },
        "deeplTranslator: glossaryId must be a non-empty string",
      ],
    ];
    for (const [options, message] of cases) {
      expect(
        () => deeplTranslator(options as Parameters<typeof deeplTranslator>[0]),
        message,
      ).toThrow(new TypeError(message));
    }
  });
});
