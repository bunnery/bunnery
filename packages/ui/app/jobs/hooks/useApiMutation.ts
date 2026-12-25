import type {
  QueryKey,
  UseMutationOptions,
  UseMutationResult,
} from "@tanstack/react-query";
import type { ReactNode } from "react";
import type { ProblemIssueDto } from "../api/types";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";
import type { DescribeProblem } from "../../kit/components/apiProblem";
import type { ApiError } from "../api/errors";
import { isApiError } from "../api/errors";
import { useToast } from "../../kit/components/toast";
import { fieldProblemsFrom } from "../../kit/hooks/useFieldProblems";
import { useDescribeJobsProblems } from "../problemWords";

/**
 * Field errors of a failed form submit: issue path (target stripped) →
 * first message, in the words the UI's `describe` gave it (the API's own
 * words marked as English on a page in another language).
 */
export type FieldErrors = Partial<Record<string, ReactNode>>;

/** An issue's field key: its path within its target, or the target for the target itself. */
function fieldKey(issue: { target: string; path: string }): string {
  return issue.path === "" ? issue.target : issue.path;
}

/**
 * A failure's issues as a field → message map, each in the words `describe`
 * gave it (`fieldProblemsFrom`). The key is the issue's path within its
 * target, so `body.opts.delay` is `"opts.delay"` and a root-level `body`
 * issue (empty path) is `"body"`; only the issues `accept` takes are
 * placed. The first issue per key wins.
 */
export function issuesToFieldErrors(
  error: ApiError,
  describe: DescribeProblem,
  accept: (issue: { target: string }) => boolean = () => true,
): FieldErrors {
  return fieldProblemsFrom(describe(error), (issue) =>
    accept(issue) ? fieldKey(issue) : undefined,
  ).fields;
}

/**
 * Whether an issue can be shown beside a form input: it is about the
 * request body, which every form's fields are sent in. Issues on `params`,
 * `query`, `headers`, `cookies` or `signedCookies` name nothing a form edits
 * (the one mutation with a query, `expectedSeq`, is not a field), so they are
 * {@link UseApiMutationResult.unplacedIssues} instead.
 */
function isFieldIssue(issue: { target: string }): boolean {
  return issue.target === "body";
}

/** A `VALIDATION` problem's issues, or `[]` for any other error. */
function validationIssues(error: unknown): readonly ProblemIssueDto[] {
  return isApiError(error) && error.code === "VALIDATION" ? error.issues : [];
}

/** Whether an error is a `VALIDATION` problem whose issues are all shown as field errors (so it is not toasted). */
function isFieldValidation(error: unknown): boolean {
  const issues = validationIssues(error);
  return issues.length > 0 && issues.every(isFieldIssue);
}

/** An issue as one line of text, as the problem banner shows it: `cookies.session Required`. */
function issueText(issue: ProblemIssueDto): string {
  return `${issue.target}${issue.path ? `.${issue.path}` : ""} ${issue.message}`;
}

/** Options of {@link useApiMutation}. */
export interface UseApiMutationOptions<
  TData,
  TVariables,
  TOnMutateResult = unknown,
> extends Omit<
  UseMutationOptions<TData, Error, TVariables, TOnMutateResult>,
  "mutationFn" | "onSuccess" | "onError"
> {
  /** The request, usually an `ApiClient` call; it rejects with an `ApiError`. */
  mutationFn: (variables: TVariables) => Promise<TData>;
  /** A success toast: a fixed message, or one built from the result (return `null` for none). No toast when omitted. */
  successMessage?:
    | string
    | ((data: TData, variables: TVariables) => string | null | undefined);
  /** Query keys to invalidate on success (prefix match, as TanStack does), or a function choosing them from the result. */
  invalidate?:
    | readonly QueryKey[]
    | ((data: TData, variables: TVariables) => readonly QueryKey[]);
  /** The error toast's headline, e.g. "Could not pause queue". Defaults to the problem's title. */
  errorTitle?: string;
  /** Toast failures (other than field validation). Defaults to `true`; turn off when the screen shows the error itself. */
  toastErrors?: boolean;
  /** Runs after a success, after invalidation has started. */
  onSuccess?: (data: TData, variables: TVariables) => unknown;
  /** Runs after a failure (including a validation failure). */
  onError?: (error: Error, variables: TVariables) => unknown;
}

/** What {@link useApiMutation} returns: TanStack's mutation, plus the field errors. */
export type UseApiMutationResult<
  TData,
  TVariables,
  TOnMutateResult = unknown,
> = UseMutationResult<TData, Error, TVariables, TOnMutateResult> & {
  /** From the last failure's `VALIDATION` issues on the body (see {@link issuesToFieldErrors}); `{}` otherwise. Cleared by the next `mutate` or `reset`. */
  fieldErrors: FieldErrors;
  /**
   * The last failure's `VALIDATION` issues that no form field shows: those
   * not on the body, e.g. a host's own cookie check in front of the API.
   * `[]` otherwise. A screen that hides its banner while there are field
   * errors still shows it when this is non-empty, or they are shown nowhere.
   */
  unplacedIssues: readonly ProblemIssueDto[];
};

/**
 * TanStack's `useMutation` with the app's conventions: on success it toasts
 * `successMessage` and invalidates `invalidate`; on failure it toasts the
 * problem's title and detail, except a `VALIDATION` problem whose issues
 * are all on the body, which becomes `fieldErrors` for the form to show
 * beside its inputs. Issues on anything else are `unplacedIssues`, and are
 * listed in the toast.
 */
export function useApiMutation<
  TData,
  TVariables = void,
  TOnMutateResult = unknown,
>({
  mutationFn,
  successMessage,
  invalidate,
  errorTitle,
  toastErrors = true,
  onSuccess,
  onError,
  ...options
}: UseApiMutationOptions<
  TData,
  TVariables,
  TOnMutateResult
>): UseApiMutationResult<TData, TVariables, TOnMutateResult> {
  const queryClient = useQueryClient();
  const toast = useToast();
  const mutation = useMutation<TData, Error, TVariables, TOnMutateResult>({
    ...options,
    mutationFn,
    onSuccess: async (data, variables) => {
      const keys =
        typeof invalidate === "function"
          ? invalidate(data, variables)
          : (invalidate ?? []);
      const message =
        typeof successMessage === "function"
          ? successMessage(data, variables)
          : successMessage;
      if (message) {
        toast.success(message);
      }
      await onSuccess?.(data, variables);
      // Not awaited: the mutation settles now; the refetches follow.
      for (const queryKey of keys) {
        void queryClient.invalidateQueries({ queryKey });
      }
    },
    onError: async (error, variables) => {
      if (toastErrors && !isFieldValidation(error)) {
        if (isApiError(error)) {
          const title = errorTitle ?? error.title;
          const detail =
            error.detail && error.detail !== title ? error.detail : undefined;
          const unplaced = validationIssues(error)
            .filter((issue) => !isFieldIssue(issue))
            .map(issueText)
            .join("; ");
          toast.error(title, {
            description:
              unplaced || (errorTitle && !detail ? error.title : detail),
          });
        } else {
          toast.error(errorTitle ?? "Something went wrong", {
            description: error.message || undefined,
          });
        }
      }
      await onError?.(error, variables);
    },
  });
  const { error } = mutation;
  const describe = useDescribeJobsProblems();
  const { fieldErrors, unplacedIssues } = useMemo(() => {
    const issues = validationIssues(error);
    return {
      fieldErrors:
        issues.length > 0 && isApiError(error)
          ? issuesToFieldErrors(error, describe, isFieldIssue)
          : {},
      unplacedIssues: issues.filter((issue) => !isFieldIssue(issue)),
    };
  }, [error, describe]);
  return { ...mutation, fieldErrors, unplacedIssues };
}
