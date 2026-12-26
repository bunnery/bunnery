/** The option checks `flyMachines` makes. */

/** One validation issue, the shape `toStandardSchema` takes. */
export interface Issue {
  /** What is wrong. */
  message: string;
  /** The option it is about. */
  path: string[];
}

/** Checks a required non-empty string option, recording an issue when it is not one. */
export function requiredString(
  given: Record<string, unknown>,
  name: string,
  issues: Issue[],
  pattern?: RegExp,
  shape?: string,
): string {
  const value = given[name];
  if (typeof value !== "string" || value.length === 0) {
    issues.push({ message: `${name} is required`, path: [name] });
    return "";
  }
  if (pattern !== undefined && !pattern.test(value)) {
    issues.push({
      message: `${name} must be ${shape ?? "valid"}`,
      path: [name],
    });
  }
  return value;
}

/** Checks an optional duration in ms within `[min, max]`. */
export function optionalMs(
  given: Record<string, unknown>,
  name: string,
  fallback: number,
  min: number,
  max: number,
  issues: Issue[],
): number {
  const value = given[name];
  if (value === undefined) return fallback;
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value < min ||
    value > max
  ) {
    issues.push({
      message: `${name} must be a whole number of ms from ${min} to ${max}`,
      path: [name],
    });
    return fallback;
  }
  return value;
}

/** Checks the optional `endpoint`: an absolute http(s) URL, without its trailing slash. */
export function endpointOption(
  given: Record<string, unknown>,
  fallback: string,
  issues: Issue[],
): string {
  const value = given.endpoint;
  if (value === undefined) return fallback;
  const url = typeof value === "string" ? URL.parse(value) : null;
  if (url === null || (url.protocol !== "https:" && url.protocol !== "http:")) {
    issues.push({
      message: "endpoint must be an http(s) URL",
      path: ["endpoint"],
    });
    return fallback;
  }
  return url.href.replace(/\/+$/, "");
}
