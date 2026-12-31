/**
 * What the kit's error views (`ErrorView`, `ProblemBanner`, `ConfirmDialog`)
 * read from a failed request, and how they recognise one. Each UI has its own
 * `ApiError` class (`app/<ui>/api/errors.ts`) and passes its own `isApiError`
 * through a one-line binding (`app/<ui>/components/ErrorView.tsx`, …), so a
 * view recognises exactly the errors that UI raises, as before the kit.
 */
import type { JsonObject } from "@bunnery/contract";

/** One validation issue inside a problem. */
export interface ProblemIssueLike {
  /** Which part of the request failed. */
  readonly target: string;
  /** Dotted path within the target, or `""` for the target itself. */
  readonly path: string;
  /** Human-readable description. */
  readonly message: string;
}

/** The fields of a UI's `ApiError` the kit's views read. */
export interface ApiProblemLike {
  /** The HTTP status, or `0` when no response arrived. */
  readonly status: number;
  /** The problem's code (`VALIDATION`, `HTTP_502`, `NETWORK_ERROR`, …). */
  readonly code: string;
  /** Short, human-readable summary. */
  readonly title: string;
  /** Human-readable explanation of this occurrence, when there is one. */
  readonly detail: string | undefined;
  /** Validation issues, empty when there are none. */
  readonly issues: readonly ProblemIssueLike[];
  /** Safe, whitelisted context values, empty when there are none. */
  readonly context: Readonly<JsonObject>;
}

/** A UI's `isApiError`: whether a value is that UI's own `ApiError`. */
export type IsApiError = (value: unknown) => value is ApiProblemLike;

/**
 * One piece of a problem's text as a view shows it. `lang` is set when the
 * text is the server's own words (the API answers in English) rather than
 * the UI's message for the problem's code: the view marks the element with
 * it, so a screen reader reads it in that language and a reader sees it is
 * the server's.
 */
export interface ProblemText {
  /** The text. */
  readonly text: string;
  /** The text's language when it is the server's (`"en"`); absent when it is the UI's, in the language shown. */
  readonly lang?: string;
}

/** One validation issue, described. */
export interface DescribedIssue {
  /** Which part of the request failed. */
  readonly target: string;
  /** Dotted path within the target, or `""` for the target itself. */
  readonly path: string;
  /** What is wrong with it. */
  readonly message: ProblemText;
}

/** A problem in the words a view shows: what {@link DescribeProblem} returns. */
export interface DescribedProblem {
  /** The heading: the UI's message for the code, else the server's title. */
  readonly title: ProblemText;
  /** The explanation: the UI's, from the problem's values, else the server's detail; absent when there is none. */
  readonly detail?: ProblemText;
  /** The validation issues. */
  readonly issues: readonly DescribedIssue[];
}

/**
 * A UI's `describe`: a problem's heading, detail and issues in the language
 * shown, by its code. Each UI builds one over its own catalogue (the kit
 * never imports a domain package) and its binding passes it to the kit's
 * views.
 */
export type DescribeProblem = (problem: ApiProblemLike) => DescribedProblem;

// An issue's message is the validator's English: an issue carries no rule a
// UI could word itself (bunnery/bunnery#1295).
/** The text the server sent, marked as English (the APIs answer in English). */
function serverText(text: string): ProblemText {
  return { text, lang: "en" };
}

/**
 * A problem as the server worded it, every piece marked as the server's:
 * the view's description when its UI gave none.
 */
export function serverDescription(problem: ApiProblemLike): DescribedProblem {
  return {
    title: serverText(problem.title),
    ...(problem.detail ? { detail: serverText(problem.detail) } : {}),
    issues: problem.issues.map((issue) => ({
      target: issue.target,
      path: issue.path,
      message: serverText(issue.message),
    })),
  };
}

/**
 * The attributes that mark a piece of a problem's text the UI did not word
 * in the language shown: its `lang`, and `data-untranslated`, which a
 * stylesheet or a test can find it by.
 */
export function problemTextProps(text: ProblemText): {
  lang?: string;
  "data-untranslated"?: "";
} {
  return text.lang === undefined
    ? {}
    : { lang: text.lang, "data-untranslated": "" };
}
