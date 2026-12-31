/**
 * Testing helpers for apps and translator adapters: a translator that makes
 * no request, a store in memory, and the conformance suite a translator
 * adapter runs in its own tests. Bun only (the suite is `bun:test`'s);
 * nothing runs at load.
 */
import type {
  I18nStore,
  MachineTranslator,
  TranslateRequest,
} from "../machine";
import { describe, expect, it } from "bun:test";
import { readError } from "../core/read";
import { arrivalProblem } from "../machine";

/**
 * A translator that makes no request: each message's translation is what
 * `translate` returns (default: the English with `"<lang>: "` before it,
 * which keeps every argument, plural and tag). Its `translateMany` answers
 * a batch in order. For tests, and an app run without a service.
 */
export function fakeTranslator(
  translate: (request: TranslateRequest) => string | Promise<string> = (
    request,
  ) => `${request.lang}: ${request.enValue}`,
): MachineTranslator {
  const one = async (request: TranslateRequest): Promise<string> => {
    if (request.signal.aborted) throw readError(request.signal.reason);
    return translate(request);
  };
  return {
    name: "fake",
    translate: one,
    translateMany: (requests) => Promise.all(requests.map(one)),
  };
}

/** A store in memory, with each value's time to live: for tests, and for an app with one process. */
export function memoryStore(): I18nStore {
  // Each value as a store's `get` gives it back: whatever was set.
  const values = new Map<
    string,
    { value: Awaited<ReturnType<I18nStore["get"]>>; expires: number }
  >();
  return {
    get: (key) => {
      const found = values.get(key);
      if (found === undefined) return Promise.resolve(undefined);
      if (Date.now() >= found.expires) {
        values.delete(key);
        return Promise.resolve(undefined);
      }
      return Promise.resolve(structuredClone(found.value));
    },
    set: (key, value, options) => {
      const ttl = options?.ttl;
      values.set(key, {
        value: structuredClone(value),
        expires:
          typeof ttl === "number" && ttl > 0 ? Date.now() + ttl : Infinity,
      });
      return Promise.resolve(true);
    },
  };
}

/** The messages the suite asks a translator for: each kind of ICU it must hand back intact. */
const SAMPLES: readonly { key: string; enValue: string; note?: string }[] = [
  { key: "conformance.plain", enValue: "Save your changes" },
  {
    key: "conformance.argument",
    enValue: "Hello, {name}",
    note: "{name} is a person's first name",
  },
  {
    key: "conformance.plural",
    enValue: "{count, plural, one {# file} other {# files}}",
    note: "{count} is a number of files",
  },
  { key: "conformance.tag", enValue: "Read the <link>terms</link>" },
];

/** Calls `translator` for one message. */
function callOne(
  translator: MachineTranslator,
  request: TranslateRequest,
): Promise<string> {
  return typeof translator === "function"
    ? translator(request)
    : translator.translate(request);
}

/**
 * Registers the conformance suite of a translator adapter as `bun:test`
 * tests: each kind of message (plain, an argument, a plural, a tag)
 * translated into `lang` comes back as a non-empty string that keeps the
 * English's arguments, tags and the plural categories `lang` uses; a batch
 * comes back whole and in order; an aborted request rejects. Run it against
 * a recorded or fake service in a test, and against the real one only on
 * purpose, since each run is billed.
 */
export function runTranslatorConformance(
  translator: MachineTranslator,
  lang = "fr",
): void {
  const name =
    typeof translator === "function"
      ? translator.name || "translate"
      : (translator.name ?? "translate");
  describe(`the ${name} translator`, () => {
    for (const sample of SAMPLES) {
      it(`translates ${sample.key.slice("conformance.".length)} text into ${lang}, keeping its ICU`, async () => {
        const answer = await callOne(translator, {
          lang,
          message: sample.key,
          enValue: sample.enValue,
          ...(sample.note === undefined ? {} : { note: sample.note }),
          signal: new AbortController().signal,
        });
        expect(arrivalProblem(lang, sample.enValue, answer) ?? "usable").toBe(
          "usable",
        );
      });
    }

    it("answers a batch whole and in order", async () => {
      const signal = new AbortController().signal;
      const requests = SAMPLES.map((sample) => ({
        lang,
        message: sample.key,
        enValue: sample.enValue,
        signal,
      }));
      const answers =
        typeof translator !== "function" && translator.translateMany
          ? await translator.translateMany(requests)
          : await Promise.all(
              requests.map((each) => callOne(translator, each)),
            );
      expect(answers).toHaveLength(requests.length);
      for (const [at, request] of requests.entries()) {
        expect(
          arrivalProblem(lang, request.enValue, answers[at]) ?? "usable",
        ).toBe("usable");
      }
    });

    it("rejects a request whose signal is aborted", async () => {
      const controller = new AbortController();
      controller.abort(new Error("aborted by the test"));
      const outcome = await callOne(translator, {
        lang,
        message: SAMPLES[0]!.key,
        enValue: SAMPLES[0]!.enValue,
        signal: controller.signal,
      }).then(
        () => "resolved",
        () => "rejected",
      );
      expect(outcome).toBe("rejected");
    });
  });
}
