/**
 * Each UI's words for its API's error codes (`app/<ui>/problems.ts`): typed
 * against the contract by `satisfies` (a missing code fails the
 * typecheck), and here held to the contracts at run time too, both ways:
 * every code has words, and no word is left for a code the API dropped.
 * The jobs UI's English equals the API's own titles, which is what makes
 * showing the API's title in English the same as the UI's. The catalogues
 * are read by the message tooling but never bundled. The sign-in UI's
 * errors are held to better-auth's codes: each is worded, by its own
 * message or one it shares.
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

describe("the sign-in UI's error words", () => {
  it("word every better-auth base code: its own message, or one it shares", () => {
    const generic: string[] = [];
    for (const code of Object.keys(
      BASE_ERROR_CODES,
    ) as (keyof typeof BaseErrorCodes)[]) {
      const { key } = problemOf({ status: 400, error: { code } });
      if (key === "unknown") generic.push(code);
    }
    expect(
      generic,
      'better-auth codes the pages answer with "Something went wrong"',
    ).toEqual([]);
  });
});
