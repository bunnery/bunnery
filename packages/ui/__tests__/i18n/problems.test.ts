/**
 * Each UI's words for its API's error codes (`app/<ui>/problems.ts`): typed
 * against the contract by `satisfies` (a missing code fails the
 * typecheck), and here held to the contracts at run time too, both ways:
 * every code has words, and no word is left for a code the API dropped.
 * The jobs UI's English equals the API's own titles, which is what makes
 * showing the API's title in English the same as the UI's. The catalogues
 * are read by the message tooling but never bundled. The sign-in UI's
 * errors are held to better-auth's codes: each is worded, or listed here as
 * deliberately generic.
 */
import type { BASE_ERROR_CODES as BaseErrorCodes } from "@better-auth/core/error";
import { BASE_ERROR_CODES } from "@better-auth/core/error";
import {
  API_ERROR_STATUS,
  API_INTERNAL_ERROR_CODES,
} from "@bunnery/jobs/api/contract";
import { problemTitle } from "@bunnery/jobs/lib/api/errors";
import { SECURITY_API_ERROR_CODES } from "@bunnery/security/control/contract";
import { join } from "node:path";
import { describe, expect, it } from "bun:test";
import { problemOf } from "../../app/auth/errors";
import { DOCS_PROBLEMS } from "../../app/docs/problems";
import { JOBS_PROBLEMS } from "../../app/jobs/problems";
import { SECURITY_PROBLEMS } from "../../app/security/problems";
import { PACKAGE_DIR, reachable, uiMessages } from "../../scripts/i18n";

/** The codes the jobs UI's own client raises, and the generic `HTTP`. */
const JOBS_CLIENT_CODES = [
  "NETWORK_ERROR",
  "INVALID_RESPONSE",
  "UNEXPECTED_RESPONSE",
  "HTTP",
];

/** A foreign error's conventional codes and their statuses (the contract's `ApiForeignErrorCode`). */
const JOBS_FOREIGN: Readonly<Record<string, number>> = {
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  PAYLOAD_TOO_LARGE: 413,
  RATE_LIMITED: 429,
};

describe("the jobs UI's problem words", () => {
  const keys = Object.keys(JOBS_PROBLEMS.messages).toSorted();

  it("word every code of the contract but the library codes answered as a 500, and nothing else", () => {
    const expected = [
      ...new Set([
        ...Object.keys(API_ERROR_STATUS),
        ...Object.keys(JOBS_FOREIGN),
        ...JOBS_CLIENT_CODES,
      ]),
    ].toSorted();
    expect(keys).toEqual(expected);
    for (const code of API_INTERNAL_ERROR_CODES) {
      expect(keys).not.toContain(code);
    }
  });

  it("are, in English, the titles the API gives each code", () => {
    const status: Readonly<Record<string, number>> = {
      ...JOBS_FOREIGN,
      ...API_ERROR_STATUS,
    };
    for (const code of keys) {
      if (JOBS_CLIENT_CODES.includes(code)) continue;
      const english = (
        JOBS_PROBLEMS.messages as Readonly<Record<string, string>>
      )[code];
      expect(english, code).toBe(problemTitle(code, status[code]));
    }
    // Every library code the API answers as a 500 is titled as INTERNAL is.
    for (const code of API_INTERNAL_ERROR_CODES) {
      expect(problemTitle(code, 500)).toBe(JOBS_PROBLEMS.messages.INTERNAL);
    }
  });
});

describe("the security UI's problem words", () => {
  it("word every problem code of the contract, the client's NETWORK_ERROR and HTTP, and nothing else", () => {
    expect(Object.keys(SECURITY_PROBLEMS.messages).toSorted()).toEqual(
      [...SECURITY_API_ERROR_CODES, "NETWORK_ERROR", "HTTP"].toSorted(),
    );
  });
});

describe("the docs viewer's problem words", () => {
  it("word the codes its client raises", () => {
    expect(Object.keys(DOCS_PROBLEMS.messages).toSorted()).toEqual([
      "HTTP",
      "INVALID_RESPONSE",
      "NETWORK_ERROR",
    ]);
  });
});

describe("the problem catalogues", () => {
  for (const ui of ["jobs", "security", "docs"]) {
    it(`reach the ${ui} UI's messages but not its bundles`, () => {
      const messages = uiMessages(ui);
      expect(messages.has(`${ui}.problems.HTTP`)).toBe(true);
      const bundled = reachable(
        ["main.tsx", "mount.tsx"].map((name) =>
          join(PACKAGE_DIR, "app", ui, name),
        ),
      );
      expect(bundled).not.toContain(
        join(PACKAGE_DIR, "app", ui, "problems.ts"),
      );
      // The negative control: the describe binding is bundled.
      expect(bundled).toContain(
        join(PACKAGE_DIR, "app", ui, "problemWords.ts"),
      );
    });
  }
});

/** A better-auth code's place in the sign-in UI: its own words, or the generic "Something went wrong". */
type Worded = "worded" | "generic";

/**
 * Every better-auth base code: a code better-auth adds fails the typecheck
 * here until it is placed. The generic ones are failures of the server, of
 * its configuration or of a request the pages never make, which the reader
 * cannot act on.
 */
const BETTER_AUTH_CODES = {
  USER_NOT_FOUND: "generic",
  FAILED_TO_CREATE_USER: "worded",
  FAILED_TO_CREATE_SESSION: "worded",
  FAILED_TO_UPDATE_USER: "generic",
  FAILED_TO_GET_SESSION: "generic",
  INVALID_PASSWORD: "worded",
  INVALID_EMAIL: "worded",
  INVALID_EMAIL_OR_PASSWORD: "worded",
  INVALID_USER: "generic",
  SOCIAL_ACCOUNT_ALREADY_LINKED: "worded",
  PROVIDER_NOT_FOUND: "generic",
  INVALID_TOKEN: "worded",
  TOKEN_EXPIRED: "worded",
  ID_TOKEN_NOT_SUPPORTED: "generic",
  FAILED_TO_GET_USER_INFO: "generic",
  USER_EMAIL_NOT_FOUND: "generic",
  EMAIL_NOT_VERIFIED: "worded",
  PASSWORD_TOO_SHORT: "worded",
  PASSWORD_TOO_LONG: "worded",
  USER_ALREADY_EXISTS: "worded",
  USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL: "worded",
  EMAIL_CAN_NOT_BE_UPDATED: "worded",
  CHANGE_EMAIL_DISABLED: "generic",
  CREDENTIAL_ACCOUNT_NOT_FOUND: "worded",
  ACCOUNT_NOT_FOUND: "generic",
  SESSION_EXPIRED: "worded",
  FAILED_TO_UNLINK_LAST_ACCOUNT: "worded",
  USER_ALREADY_HAS_PASSWORD: "generic",
  CROSS_SITE_NAVIGATION_LOGIN_BLOCKED: "worded",
  VERIFICATION_EMAIL_NOT_ENABLED: "worded",
  EMAIL_ALREADY_VERIFIED: "worded",
  EMAIL_MISMATCH: "generic",
  SESSION_NOT_FRESH: "worded",
  LINKED_ACCOUNT_ALREADY_EXISTS: "worded",
  INVALID_ORIGIN: "worded",
  INVALID_CALLBACK_URL: "worded",
  INVALID_REDIRECT_URL: "worded",
  INVALID_ERROR_CALLBACK_URL: "worded",
  INVALID_NEW_USER_CALLBACK_URL: "worded",
  MISSING_OR_NULL_ORIGIN: "worded",
  CALLBACK_URL_REQUIRED: "generic",
  FAILED_TO_CREATE_VERIFICATION: "generic",
  FIELD_NOT_ALLOWED: "generic",
  ASYNC_VALIDATION_NOT_SUPPORTED: "generic",
  VALIDATION_ERROR: "generic",
  MISSING_FIELD: "generic",
  METHOD_NOT_ALLOWED_DEFER_SESSION_REQUIRED: "generic",
  BODY_MUST_BE_AN_OBJECT: "generic",
  PASSWORD_ALREADY_SET: "generic",
} as const satisfies Record<keyof typeof BaseErrorCodes, Worded>;

describe("the sign-in UI's error words", () => {
  it("place every better-auth base code: worded, or deliberately generic", () => {
    expect(Object.keys(BETTER_AUTH_CODES).toSorted()).toEqual(
      Object.keys(BASE_ERROR_CODES).toSorted(),
    );
    for (const [code, place] of Object.entries(BETTER_AUTH_CODES)) {
      const { key } = problemOf({ status: 400, error: { code } });
      expect(key === "unknown" ? "generic" : "worded", code).toBe(place);
    }
  });
});
