/**
 * Problems by code: a UI's `describe` (`DescribeProblem`), built over its
 * catalogue of the API's error codes. The APIs answer in English with stable
 * codes, and each UI owns the words: in a language the UI is translated
 * into, a problem's heading is the UI's message for its code, and its
 * detail the UI's message over the problem's values where it has one; the
 * server's title and detail stay, marked as English, wherever the UI has no
 * words of its own (a code newer than the UI, or the English, which the
 * server's words already are). Nothing runs at load.
 */
import { useMemo } from "react";
import type {
  ApiProblemLike,
  DescribedProblem,
  DescribeProblem,
  ProblemText,
} from "./components/apiProblem";
import { serverDescription } from "./components/apiProblem";
import type { Translator } from "@bunnery/i18n/lib/core/formatter";
import { useI18n } from "./i18n/context";

/** A key a catalogue may hold: a code that is not one is never looked up. */
const KEY = /^[a-z]\w*$/i;

/** How a UI words its problems: what {@link describeProblems} reads. */
export interface ProblemWords {
  /** The namespace of the UI's catalogue of codes (`"jobs.problems"`): one key per code, its message the heading. */
  readonly namespace: string;
  /**
   * The key a code is worded under when it is not its own (`INTERNAL` for
   * every library code the API answers as a 500, `HTTP` for an
   * `HTTP_<status>` the catalogue does not name). Default: none.
   */
  readonly alias?: (problem: ApiProblemLike) => string | undefined;
  /**
   * The detail the UI words itself from a problem's values, in the locale
   * shown, or `undefined` to keep the server's: what a UI whose API carries
   * a detail's values in the problem gives. Default: none.
   */
  readonly detail?: (
    problem: ApiProblemLike,
    translator: Translator,
  ) => string | undefined;
}

/** The translation of `key` under `namespace`, or `undefined` when the locale shown has none. */
function translated(
  translator: Translator,
  namespace: string,
  key: string | undefined,
): string | undefined {
  if (key === undefined || !KEY.test(key)) return undefined;
  // With no English given, a key no layer translates comes back empty.
  const text = translator.text(`${namespace}.${key}`, "");
  return text === "" ? undefined : text;
}

/**
 * A UI's `describe` over `translator`: each problem's heading is the
 * translation of its code (or of the code's alias), else the server's
 * title; its detail the UI's own where `words` words it, else the
 * server's; its issues the server's. What is the
 * server's is marked as English. Without a translator (outside a provider)
 * every piece is the server's.
 */
export function describeProblems(
  translator: Translator | undefined,
  words: ProblemWords,
): DescribeProblem {
  if (translator === undefined) return serverDescription;
  return (problem) => {
    const server = serverDescription(problem);
    const heading =
      translated(translator, words.namespace, problem.code) ??
      translated(translator, words.namespace, words.alias?.(problem));
    const own = words.detail?.(problem, translator);
    const detail: ProblemText | undefined =
      own === undefined ? server.detail : { text: own };
    const described: DescribedProblem = {
      title: heading === undefined ? server.title : { text: heading },
      ...(detail === undefined ? {} : { detail }),
      issues: server.issues,
    };
    return described;
  };
}

/** {@link describeProblems} over the locale shown, made again when it changes. */
export function useDescribeProblems(words: ProblemWords): DescribeProblem {
  const i18n = useI18n();
  const translator = i18n?.translator;
  return useMemo(
    () => describeProblems(translator, words),
    [translator, words],
  );
}
