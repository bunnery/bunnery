/**
 * The kit's error views (`ErrorView`, `ProblemBanner`) say a problem's code
 * as a readable line: "Error code QUEUE_NOT_FOUND" for a code the API sent,
 * and, for a failure the API sent no code for (the client's `HTTP_<status>`),
 * "The server answered with status 503." Never the raw "HTTP_503 · HTTP 503".
 * A plain `Error` has no such line. The control is the line itself: a code
 * the API sent is still shown, so the change hides nothing it should keep.
 */
import type { JsonObject } from "@bunnery/contract";
import type {
  ApiProblemLike,
  ProblemIssueLike,
} from "../../../app/kit/components/apiProblem";
import { afterEach, describe, expect, it } from "bun:test";
import { cleanup, render, setupDom } from "./dom";

setupDom();

/** Loaded after the DOM exists. */
const { ErrorView } = await import("../../../app/kit/components/ErrorView");
const { ProblemBanner } =
  await import("../../../app/kit/components/ProblemBanner");
const { ProblemCode } = await import("../../../app/kit/components/ProblemCode");

afterEach(() => {
  cleanup();
});

/** A failed request, as a UI's `ApiError` carries it. */
class FakeApiError extends Error implements ApiProblemLike {
  readonly code: string;
  readonly status: number;
  readonly title: string;
  readonly context: JsonObject = {};
  readonly detail: string | undefined = undefined;
  readonly issues: readonly ProblemIssueLike[] = [];
  constructor(code: string, status: number, title: string) {
    super(title);
    this.code = code;
    this.status = status;
    this.title = title;
  }
}

/** The UI's `isApiError`, for the fake. */
const isApiError = (error: unknown): error is FakeApiError =>
  error instanceof FakeApiError;

/** The text of every element matching `selector` in a fresh render. */
function lineOf(
  view: "error" | "banner",
  error: Error,
  selector = view === "error" ? ".error-view-meta" : ".problem-banner-code",
): string | null {
  const { container } = render(
    view === "error" ? (
      <ErrorView
        error={error}
        isApiError={isApiError}
      />
    ) : (
      <ProblemBanner
        error={error}
        isApiError={isApiError}
      />
    ),
  );
  const found = container.querySelector(selector);
  const text = found?.textContent ?? null;
  cleanup();
  return text;
}

describe("the error views' code line", () => {
  for (const view of ["error", "banner"] as const) {
    it(`${view}: a failure without a code reads as its status`, () => {
      const line = lineOf(
        view,
        new FakeApiError("HTTP_503", 503, "Service Unavailable"),
      );
      expect(line).toBe("The server answered with status 503.");
      expect(line).not.toContain("HTTP_503");
    });

    it(`${view}: the API's code is named, without a raw status`, () => {
      const line = lineOf(
        view,
        new FakeApiError("QUEUE_NOT_FOUND", 404, "No such queue"),
      );
      expect(line).toBe("Error code QUEUE_NOT_FOUND");
    });

    it(`${view}: a plain Error has no code line`, () => {
      expect(lineOf(view, new Error("boom"))).toBeNull();
    });
  }

  it("names a client code, and says nothing for a status of 0", () => {
    const line = (code: string, status: number) => {
      const { container } = render(
        <div>
          <ProblemCode
            code={code}
            status={status}
            className="line"
          />
        </div>,
      );
      const text = container.querySelector(".line")?.textContent ?? null;
      cleanup();
      return text;
    };
    expect(line("HTTP_502", 502)).toBe("The server answered with status 502.");
    expect(line("HTTP_0", 0)).toBeNull();
    expect(line("NETWORK_ERROR", 0)).toBe("Error code NETWORK_ERROR");
  });
});
