/** Collects form fields' reported problems (moved from the jobs app to the kit with the range picker, PR-U2). */
import type { ReactNode } from "react";
import type {
  DescribedIssue,
  DescribedProblem,
} from "../components/apiProblem";
import { createElement, useCallback, useState } from "react";
import { problemTextProps } from "../components/apiProblem";

/** What {@link useFieldProblems} returns. */
export interface FieldProblems<K extends string> {
  /** The current problem of each field that has one. */
  problems: Partial<Record<K, string>>;
  /** A field's `onProblem`: records or clears its problem. */
  report: (field: K, problem: string | undefined) => void;
  /** Whether any field has a problem: the form must not be sent. */
  blocked: boolean;
}

/**
 * Collects the problems fields report as they change (`DateTimeInput`'s
 * `onProblem`), for a form to show on each field and to disable its submit
 * button while any remains.
 */
export function useFieldProblems<K extends string>(): FieldProblems<K> {
  const [problems, setProblems] = useState<Partial<Record<K, string>>>({});
  const report = useCallback(
    (field: K, problem: string | undefined) =>
      setProblems((current) => {
        if (current[field] === problem) {
          return current;
        }
        const next = { ...current };
        if (problem === undefined) {
          delete next[field];
        } else {
          next[field] = problem;
        }
        return next;
      }),
    [],
  );
  return { problems, report, blocked: Object.keys(problems).length > 0 };
}

/** A refused request's issues as {@link fieldProblemsFrom} places them. */
export interface ServerFieldProblems<K extends string> {
  /** Each field's problem, as the UI's `describe` worded it: the text, or for the server's own words an element marking their language. */
  fields: Partial<Record<K, ReactNode>>;
  /** The issues no field shows, for the form's banner. */
  unplaced: readonly DescribedIssue[];
}

/**
 * A refused request's issues on the fields they name, for a form that
 * shows them beside the problems its fields report ({@link useFieldProblems}):
 * each issue `fieldOf` places becomes that field's problem, in the words the
 * UI's `describe` gave it (the first issue of a field wins). Show a field's
 * own problem first, since it is about what is typed now.
 */
export function fieldProblemsFrom<K extends string>(
  problem: DescribedProblem | null | undefined,
  fieldOf: (issue: DescribedIssue) => K | undefined,
): ServerFieldProblems<K> {
  const fields: Partial<Record<K, ReactNode>> = {};
  const unplaced: DescribedIssue[] = [];
  for (const issue of problem?.issues ?? []) {
    const field = fieldOf(issue);
    if (field === undefined) {
      unplaced.push(issue);
    } else {
      fields[field] ??=
        issue.message.lang === undefined
          ? issue.message.text
          : createElement(
              "span",
              problemTextProps(issue.message),
              issue.message.text,
            );
    }
  }
  return { fields, unplaced };
}
