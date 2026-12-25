import type { DescribeProblem } from "../../../../app/kit/components/apiProblem";
import type {
  FieldErrors,
  UseApiMutationResult,
} from "../../../../app/jobs/hooks/useApiMutation";
import { isValidElement } from "react";
import { QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it, spyOn } from "bun:test";
import { ApiError } from "../../../../app/jobs/api/errors";
import { ToastProvider } from "../../../../app/kit/components/ToastProvider";
import {
  issuesToFieldErrors,
  useApiMutation,
} from "../../../../app/jobs/hooks/useApiMutation";
import { createQueryClient } from "../../../../app/jobs/queryClient";
import { act, render, setupDom, waitFor } from "../dom";

setupDom();

/** Variables of the test mutation. */
interface PauseVars {
  /** The queue. */
  queue: string;
}

/** Renders a mutation under the app's providers and hands back its latest result. */
function renderMutation(
  mutationFn: (vars: PauseVars) => Promise<{ paused: boolean }>,
  options: { errorTitle?: string } = {},
) {
  const queryClient = createQueryClient({ retry: false });
  const invalidate = spyOn(queryClient, "invalidateQueries");
  const holder: {
    current: UseApiMutationResult<{ paused: boolean }, PauseVars> | null;
  } = { current: null };
  function Probe() {
    holder.current = useApiMutation({
      mutationFn,
      successMessage: (data, vars) =>
        data.paused ? `Paused ${vars.queue}` : null,
      invalidate: (_data, vars) => [["queues"], ["queue", vars.queue]],
      errorTitle: options.errorTitle,
    });
    return null;
  }
  render(
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <Probe />
      </ToastProvider>
    </QueryClientProvider>,
  );
  return { holder, invalidate };
}

/** TanStack batches observer notifications on a timer; this lets them land inside `act`. */
function settleNotifications(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 10));
}

/** Text of the polite and assertive toast regions. */
function toastText() {
  return {
    polite: document.querySelector('[aria-live="polite"]')!.textContent ?? "",
    assertive:
      document.querySelector('[aria-live="assertive"]')!.textContent ?? "",
  };
}

describe("useApiMutation", () => {
  it("toasts success and invalidates the given keys", async () => {
    const { holder, invalidate } = renderMutation(async () => ({
      paused: true,
    }));
    await act(async () => {
      await holder.current!.mutateAsync({ queue: "emails" });
      await settleNotifications();
    });
    expect(toastText().polite).toContain("Paused emails");
    expect(invalidate.mock.calls.map(([filters]) => filters)).toEqual([
      { queryKey: ["queues"] },
      { queryKey: ["queue", "emails"] },
    ]);
    expect(holder.current!.fieldErrors).toEqual({});
  });

  it("maps VALIDATION issues to fieldErrors without a toast", async () => {
    const { holder, invalidate } = renderMutation(async () => {
      throw new ApiError({
        kind: "problem",
        status: 400,
        code: "VALIDATION",
        title: "Request validation failed",
        issues: [
          { target: "body", path: "opts.delay", message: "Must be >= 0" },
          { target: "body", path: "opts.delay", message: "Second message" },
          { target: "body", path: "", message: "Body required" },
        ],
      });
    });
    await act(async () => {
      holder.current!.mutate({ queue: "emails" });
    });
    await waitFor(() => expect(holder.current!.isError).toBe(true));
    // The API's words, marked as its English.
    expect(shown(holder.current!.fieldErrors)).toEqual({
      "opts.delay": "en: Must be >= 0",
      body: "en: Body required",
    });
    expect(holder.current!.unplacedIssues).toEqual([]);
    expect(toastText()).toEqual({ polite: "", assertive: "" });
    expect(invalidate).not.toHaveBeenCalled();
    // reset() clears them.
    await act(async () => {
      holder.current!.reset();
      await settleNotifications();
    });
    expect(holder.current!.fieldErrors).toEqual({});
  });

  it("toasts and lists the issues no field shows, keeping the body ones as fieldErrors", async () => {
    // A host's own check in front of the API (headers here; cookies and
    // signedCookies alike) names nothing a form edits.
    const headers = {
      target: "headers",
      path: "x-tenant",
      message: "Required",
    } as const;
    const params = {
      target: "params",
      path: "",
      message: "Bad params",
    } as const;
    const query = {
      target: "query",
      path: "expectedSeq",
      message: "Must be an integer",
    } as const;
    const { holder } = renderMutation(async () => {
      throw new ApiError({
        kind: "problem",
        status: 400,
        code: "VALIDATION",
        title: "Request validation failed",
        issues: [
          { target: "body", path: "opts.delay", message: "Must be >= 0" },
          headers,
          params,
          query,
        ],
      });
    });
    await act(async () => {
      holder.current!.mutate({ queue: "emails" });
    });
    await waitFor(() => expect(holder.current!.isError).toBe(true));
    expect(shown(holder.current!.fieldErrors)).toEqual({
      "opts.delay": "en: Must be >= 0",
    });
    expect(holder.current!.unplacedIssues).toEqual([headers, params, query]);
    const { assertive } = toastText();
    expect(assertive).toContain("Request validation failed");
    expect(assertive).toContain(
      "headers.x-tenant Required; params Bad params; query.expectedSeq Must be an integer",
    );
    expect(assertive).not.toContain("opts.delay");
  });

  it("toasts a VALIDATION problem whose only issue no field shows, with no fieldErrors", async () => {
    const { holder } = renderMutation(async () => {
      throw new ApiError({
        kind: "problem",
        status: 400,
        code: "VALIDATION",
        title: "Request validation failed",
        issues: [{ target: "headers", path: "x-tenant", message: "Required" }],
      });
    });
    await act(async () => {
      holder.current!.mutate({ queue: "emails" });
    });
    await waitFor(() => expect(holder.current!.isError).toBe(true));
    expect(holder.current!.fieldErrors).toEqual({});
    expect(holder.current!.unplacedIssues).toHaveLength(1);
    expect(toastText().assertive).toContain("headers.x-tenant Required");
  });

  it("toasts any other ApiError's title and detail, assertively", async () => {
    const { holder } = renderMutation(async () => {
      throw new ApiError({
        kind: "problem",
        status: 404,
        code: "QUEUE_NOT_FOUND",
        title: "Queue not found",
        detail: "No queue named emails.",
      });
    });
    await act(async () => {
      holder.current!.mutate({ queue: "emails" });
    });
    await waitFor(() => expect(holder.current!.isError).toBe(true));
    const { polite, assertive } = toastText();
    expect(polite).toBe("");
    expect(assertive).toContain("Queue not found");
    expect(assertive).toContain("No queue named emails.");
    expect(holder.current!.fieldErrors).toEqual({});
    expect(holder.current!.unplacedIssues).toEqual([]);
  });

  it("prefers errorTitle as the headline, and handles non-API errors", async () => {
    const { holder } = renderMutation(
      async () => {
        throw new Error("socket hang up");
      },
      { errorTitle: "Could not pause queue" },
    );
    await act(async () => {
      holder.current!.mutate({ queue: "emails" });
    });
    await waitFor(() => expect(holder.current!.isError).toBe(true));
    const { assertive } = toastText();
    expect(assertive).toContain("Could not pause queue");
    expect(assertive).toContain("socket hang up");
  });
});

/** Each field error as `<lang>: <text>`, the language its element marks (`-` for plain text). */
function shown(errors: FieldErrors): Record<string, string> {
  return Object.fromEntries(
    Object.entries(errors).map(([key, value]) => {
      if (!isValidElement(value)) return [key, `-: ${String(value)}`];
      const props = value.props as { lang?: string; children?: unknown };
      return [key, `${props.lang ?? "-"}: ${String(props.children)}`];
    }),
  );
}

/** A `describe` that words each issue as the server did, unmarked: plain strings to compare. */
const plainWords: DescribeProblem = (problem) => ({
  title: { text: problem.title },
  issues: problem.issues.map((issue) => ({
    target: issue.target,
    path: issue.path,
    message: { text: issue.message },
  })),
});

describe("issuesToFieldErrors", () => {
  const failure = new ApiError({
    kind: "problem",
    status: 400,
    code: "VALIDATION",
    title: "Validation failed",
    issues: [
      { target: "body", path: "data.to", message: "Required" },
      { target: "body", path: "data.to", message: "Second" },
      { target: "params", path: "", message: "Bad params" },
    ],
  });

  it("strips the target and keeps the first message per path, in describe's words", () => {
    expect(issuesToFieldErrors(failure, plainWords)).toEqual({
      "data.to": "Required",
      params: "Bad params",
    });
  });

  it("places only the issues accept takes", () => {
    expect(
      issuesToFieldErrors(
        failure,
        plainWords,
        (issue) => issue.target === "body",
      ),
    ).toEqual({ "data.to": "Required" });
  });
});
