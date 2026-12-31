/**
 * Reading a failed answer (`app/auth/errors.ts`): each better-auth code to
 * its own words or an alias's, a limit's wait from either header, a field
 * rule's own message, an unknown code logged once by code (never its body),
 * and no answer at all.
 */
import { afterEach, describe, expect, it, spyOn } from "bun:test";
import {
  codeOf,
  problemFromThrown,
  problemOf,
  problemSentence,
  retryAfterOf,
} from "../../../app/auth/errors";
import { errorText } from "../../../app/auth/text/errors";
import { getText } from "../../../app/kit/i18n/context";

const t = getText(errorText);

/** A failed result with `body` at `status`, and these headers. */
function failed(
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
) {
  return { status, error: body, headers: new Headers(headers) };
}

const warn = spyOn(console, "warn").mockImplementation(() => {});
afterEach(() => warn.mockClear());

describe("problemOf", () => {
  it("words better-auth's codes without saying whether an account exists", () => {
    const problem = problemOf(
      failed(401, {
        code: "INVALID_EMAIL_OR_PASSWORD",
        message: "Invalid email or password",
      }),
    );
    expect(problem.key).toBe("INVALID_EMAIL_OR_PASSWORD");
    expect(problemSentence(t, problem)).toBe(
      "That e-mail and password don't match. Try again or reset your password.",
    );
  });

  it.each([
    ["USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL", "USER_ALREADY_EXISTS"],
    ["INVALID_REDIRECT_URL", "INVALID_CALLBACK_URL"],
    ["MISSING_OR_NULL_ORIGIN", "originRefused"],
    ["ACCOUNT_TEMPORARILY_LOCKED", "locked"],
    ["captcha_required", "captcha"],
    ["ENCRYPTION_REQUIRED", "encryptionRequired"],
  ])("words %s as %s", (code, key) => {
    expect<string>(problemOf(failed(400, { code })).key).toBe(key);
  });

  it("words encryptedRoute()'s refusal of a plain request, and says nothing is wrong with the account", () => {
    const problem = problemOf(
      failed(415, {
        type: "urn:bunnery-encryption:error:ENCRYPTION_REQUIRED",
        code: "ENCRYPTION_REQUIRED",
        status: 415,
      }),
    );
    expect(problem.key).toBe("encryptionRequired");
    expect(problemSentence(t, problem)).toBe(
      "The sign-in service accepts encrypted requests only, and this page isn't set up to send them. Contact the app's support.",
    );
    expect(warn).not.toHaveBeenCalled();
  });

  it("reads a wait from x-retry-after or Retry-After, and counts it in the words", () => {
    const better = problemOf(
      failed(429, { message: "Too many requests" }, { "x-retry-after": "42" }),
    );
    expect(better.key).toBe("tooManyIn");
    expect(better.retryAfter).toBe(42);
    expect(problemSentence(t, better)).toBe(
      "Too many attempts. Try again in 42 seconds.",
    );
    expect(
      problemSentence(t, problemOf(failed(429, {}, { "retry-after": "1" }))),
    ).toBe("Too many attempts. Try again in 1 second.");
    // Without either header: no number to count.
    const bare = problemOf(failed(429, {}));
    expect(bare.key).toBe("tooMany");
    expect(problemSentence(t, bare)).toBe(
      "Too many attempts. Try again in a few minutes.",
    );
  });

  it("reads Retry-After as a date too", () => {
    const at = new Date(Date.now() + 30_000).toUTCString();
    const seconds = retryAfterOf(new Headers({ "retry-after": at }));
    expect(seconds).toBeGreaterThanOrEqual(28);
    expect(seconds).toBeLessThanOrEqual(31);
    expect(retryAfterOf(new Headers({ "retry-after": "soon" }))).toBeNull();
  });

  it("keeps a field rule's own message and its wrong fields", () => {
    const problem = problemOf(
      failed(400, {
        code: "VALIDATION_ERROR",
        message: "Enter a company name of at most 80 characters.",
        fields: [
          {
            name: "company",
            message: "Enter a company name of at most 80 characters.",
          },
          { name: 7, message: "dropped: no name" },
        ],
      }),
    );
    expect(problem.code).toBe("VALIDATION_ERROR");
    expect(problem.fields).toEqual([
      {
        name: "company",
        message: "Enter a company name of at most 80 characters.",
        key: null,
        params: {},
      },
    ]);
    expect(problemSentence(t, problem)).toBe(
      "Enter a company name of at most 80 characters.",
    );
    expect(warn).not.toHaveBeenCalled();
  });

  it("reads a wrong field's translation key and the rule's values, keeping only plain values", () => {
    const problem = problemOf(
      failed(400, {
        code: "VALIDATION_ERROR",
        message: "Use 80 characters or fewer.",
        fields: [
          {
            name: "company",
            message: "Use 80 characters or fewer.",
            keyword: "maxLength",
            key: "app.fields.companyTooLong",
            params: { limit: 80, nested: { no: 1 }, base: "0" },
          },
          { name: "team", message: "Too long.", key: 7, params: [1] },
        ],
      }),
    );
    expect(problem.fields).toEqual([
      {
        name: "company",
        message: "Use 80 characters or fewer.",
        key: "app.fields.companyTooLong",
        params: { limit: 80, base: "0" },
      },
      { name: "team", message: "Too long.", key: null, params: {} },
    ]);
  });

  it("words a field refusal that names no rule of the app's, and better-auth's other codes, by their code", () => {
    expect(
      problemSentence(t, problemOf(failed(400, { code: "VALIDATION_ERROR" }))),
    ).toBe(
      "Some of what you entered isn't accepted. Check the fields and try again.",
    );
    expect(
      problemSentence(
        t,
        problemOf(
          failed(400, { code: "MISSING_FIELD", message: "Field is required" }),
        ),
      ),
    ).toBe("A required detail is missing. Fill in every field and try again.");
    expect(warn).not.toHaveBeenCalled();
  });

  it("shows an unknown code as something went wrong, logged once by code and never its body", () => {
    const body = { code: "SOMETHING_NEW", message: "secret detail" };
    expect(problemSentence(t, problemOf(failed(400, body)))).toBe(
      "Something went wrong. Try again.",
    );
    problemOf(failed(400, body));
    expect(warn).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(warn.mock.calls)).toContain("SOMETHING_NEW");
    expect(JSON.stringify(warn.mock.calls)).not.toContain("secret detail");
  });

  it("names a refusal with no code, and a service that is down", () => {
    expect(problemOf(failed(403, "Forbidden")).key).toBe("blocked");
    expect(problemOf(failed(503, null)).key).toBe("unavailable");
  });
});

describe("codeOf", () => {
  it("reads the code alone, from code or error, and logs nothing for one it has no text for", () => {
    expect(codeOf({ code: "A_CODE_WITHOUT_TEXT", message: "x" })).toBe(
      "A_CODE_WITHOUT_TEXT",
    );
    expect(codeOf({ error: "invalid_request" })).toBe("invalid_request");
    expect(codeOf({ code: 42 })).toBeNull();
    expect(codeOf("not a body")).toBeNull();
    expect(codeOf(null)).toBeNull();
    expect(warn).toHaveBeenCalledTimes(0);
  });
});

describe("problemFromThrown", () => {
  it("is a network problem for a failed fetch, and nothing for an abort", () => {
    expect(problemFromThrown(new TypeError("fetch failed"))?.key).toBe(
      "network",
    );
    expect(
      problemFromThrown(new DOMException("aborted", "AbortError")),
    ).toBeNull();
  });
});
