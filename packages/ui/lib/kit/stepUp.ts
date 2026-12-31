/**
 * The `stepUp: { endpoint }` option every UI with a step-up page takes (the
 * security UI's `/step-up`, the sign-in pages' `/confirm`), checked one way:
 * the step-up handler's base path on the UI's own origin, with no query or
 * fragment, not under the UI's own base path (whose catch-all would answer
 * its `GET /state`), nor under the API's.
 */
import type { ConfigFail } from "./options";
import { isWithinPath } from "./apiTarget";
import { normalizeMountPath } from "./options";

/** The API the endpoint may not sit under, and how its errors name it. */
export interface StepUpApiPath {
  /** The API's base path on the same origin. */
  readonly path: string;
  /** How an error names it: `"the API's basePath"`, `"better-auth's base path"`. */
  readonly name: string;
  /** The key an error's context gives the path under. */
  readonly contextKey: string;
}

/** The `stepUp` option as the UIs declare it. */
interface StepUpOption {
  /** The step-up handler's base path, on the UI's own origin. */
  readonly endpoint: string;
}

/** The checked endpoint, or `null` without the option. */
export function resolveStepUpEndpoint(
  value: StepUpOption | undefined,
  basePath: string,
  api: StepUpApiPath | undefined,
  fail: ConfigFail,
): string | null {
  if (value === undefined) {
    return null;
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw fail("stepUp must be an object: { endpoint }", { stepUp: value });
  }
  const unknown = Object.keys(value).filter((key) => key !== "endpoint");
  if (unknown.length > 0) {
    throw fail(
      `stepUp has no option ${unknown.map((key) => `"${key}"`).join(", ")}`,
      {
        stepUp: value,
      },
    );
  }
  const { endpoint } = value;
  if (
    typeof endpoint === "string" &&
    (endpoint.startsWith("//") || /^[a-z][a-z\d+.-]*:/i.test(endpoint))
  ) {
    throw fail(
      'stepUp.endpoint must be on the UI\'s own origin: an absolute path such as "/api/auth-step-up", not a URL',
      { endpoint },
    );
  }
  if (typeof endpoint === "string" && /[?#]/.test(endpoint)) {
    throw fail("stepUp.endpoint may not carry a query or a fragment", {
      endpoint,
    });
  }
  const path = normalizeMountPath(endpoint, "stepUp.endpoint", "handler", fail);
  if (isWithinPath(path, basePath)) {
    throw fail(
      `stepUp.endpoint ${path} may not equal or sit under the UI's basePath ${basePath}: the UI would answer its requests`,
      { endpoint: path, basePath },
    );
  }
  if (api !== undefined && isWithinPath(path, api.path)) {
    throw fail(
      `stepUp.endpoint ${path} may not equal or sit under ${api.name} ${api.path}`,
      { endpoint: path, [api.contextKey]: api.path },
    );
  }
  return path;
}
