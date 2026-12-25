/**
 * Compile-time checks of `authorize`'s one type across the UIs, read by
 * `bun run check` (`bun test` never reads a `*.type-test.ts`):
 * `JobsUiAuthorize`, `SecurityUiAuthorize` and `DocsUiAuthorize` are the
 * kit's `UiAuthorize`, each with its context, answering `UiAuthorizeResult`.
 * Each `@ts-expect-error` is a negative control: if the types stopped
 * refusing that line, the directive would be unused and the check would fail
 * (TS2578). The security UI's answer was `unknown` before, so its refusal
 * below failed the check then.
 */
import type { BunRequest } from "@bunnery/common";
import type { JobsApiAuthorizeResult } from "@bunnery/jobs";
import type { UiAuthorizeResult as RootResult } from "../../../lib/index";
import type {
  DocsUiAuthorize,
  DocsUiAuthorizeContext,
  DocsUiAuthorizeResult,
  UiAuthorize as DocsEntryAuthorize,
  UiAuthorizeResult as DocsEntryResult,
} from "../../../lib/docs/index";
import type {
  JobsUiAuthorize,
  JobsUiAuthorizeContext,
  JobsUiAuthorizeResult,
  UiAuthorize,
  UiAuthorizeResult,
} from "../../../lib/jobs/index";
import type {
  SecurityUiAuthorize,
  SecurityUiAuthorizeContext,
  UiAuthorize as SecurityEntryAuthorize,
  UiAuthorizeResult as SecurityEntryResult,
} from "../../../lib/security/index";

/** `true` when `A` and `B` are the same type. */
type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;

/** Accepts `true` only. */
function assert<T extends true>(): T | void {}

// One type, exported by name from the root and every server entry.
assert<Equal<RootResult, UiAuthorizeResult>>();
assert<Equal<DocsEntryResult, UiAuthorizeResult>>();
assert<Equal<SecurityEntryResult, UiAuthorizeResult>>();
assert<Equal<DocsEntryAuthorize, UiAuthorize>>();
assert<Equal<SecurityEntryAuthorize, UiAuthorize>>();

// Each UI's authorize is the kit's, with its own context.
assert<Equal<JobsUiAuthorize, UiAuthorize<JobsUiAuthorizeContext>>>();
assert<Equal<DocsUiAuthorize, UiAuthorize<DocsUiAuthorizeContext>>>();
assert<Equal<SecurityUiAuthorize, UiAuthorize<SecurityUiAuthorizeContext>>>();
assert<Equal<JobsUiAuthorizeResult, UiAuthorizeResult>>();
assert<Equal<DocsUiAuthorizeResult, UiAuthorizeResult>>();
// Negative control for Equal: two different types are not equal.
// @ts-expect-error UiAuthorizeResult is not boolean alone
assert<Equal<UiAuthorizeResult, boolean>>();

// The @bunnery/jobs API's answer is one of the UI's: a check written for
// the API can guard the UI.
declare const apiAnswer: JobsApiAuthorizeResult;
export const fromApi: UiAuthorizeResult = apiAnswer;

// What every UI's authorize may answer.
export const allows: SecurityUiAuthorize = () => true;
export const denies: SecurityUiAuthorize = () => ({
  allow: false,
  status: 401,
  reason: "Sign in first",
});
export const later: SecurityUiAuthorize = async (req: BunRequest, context) =>
  context.asset || req.get("cookie") !== undefined;
export const jobs: JobsUiAuthorize = (_req, context) =>
  context.path.startsWith("/jobs") ? { allow: true } : false;
export const docs: DocsUiAuthorize = () => ({ allow: false });

// The security UI's answer is typed now: a string is refused.
// @ts-expect-error a string is not a UiAuthorizeResult
export const wrongSecurity: SecurityUiAuthorize = () => "yes";
export const wrongStatus: JobsUiAuthorize = () => ({
  allow: false,
  // @ts-expect-error a status other than 401 or 403 is refused
  status: 429,
});
