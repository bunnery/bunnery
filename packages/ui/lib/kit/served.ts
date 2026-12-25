/**
 * The options only a served UI takes, because they shape the page the UI
 * serves rather than a host's: `imageSources` (origins the page's CSP lets
 * images load from) and `stylesheet` (a host stylesheet the shell links
 * after the UI's own). A mount or an embed lives in the host's page, under
 * the host's CSP and stylesheets, so it has neither.
 */
import type { ConfigFail } from "./browser/mountPath";

/** What a path may not contain anywhere: whitespace, a control character or `\`. */
const UNSAFE = /[\s\\\p{Cc}]/u;

/**
 * Checks `imageSources`: unset is none; otherwise an array of `http(s)`
 * origins (`"https://cdn.example.com"`), each returned as its origin, in
 * order, without repeats.
 *
 * @param value The option as the host passed it.
 * @param fail Builds the UI's own error.
 */
export function resolveImageSources(
  value: unknown,
  fail: ConfigFail,
): readonly string[] {
  if (value === undefined) return Object.freeze([]);
  if (!Array.isArray(value)) {
    throw fail(
      'imageSources must be an array of origins, such as ["https://cdn.example.com"]',
      { imageSources: value },
    );
  }
  const origins: string[] = [];
  for (const [index, source] of (value as unknown[]).entries()) {
    const what = `imageSources[${index}]`;
    let url: URL | undefined;
    try {
      url = typeof source === "string" ? new URL(source) : undefined;
    } catch {
      url = undefined;
    }
    if (
      url === undefined ||
      (url.protocol !== "http:" && url.protocol !== "https:") ||
      url.username !== "" ||
      url.password !== "" ||
      url.pathname !== "/" ||
      url.search !== "" ||
      url.hash !== "" ||
      // `new URL` drops a bare trailing "?" or "#"; the origin alone is meant.
      /[?#]/.test(source as string)
    ) {
      throw fail(
        `${what} must be an http(s) origin with no path, such as "https://cdn.example.com"`,
        { [what]: source },
      );
    }
    if (!origins.includes(url.origin)) origins.push(url.origin);
  }
  return Object.freeze(origins);
}

/**
 * Checks `stylesheet`: unset is `null`; otherwise a path on this origin
 * (one leading `/`, no spaces or backslashes), which the page's CSP
 * (`style-src 'self'`) loads.
 *
 * @param value The option as the host passed it.
 * @param fail Builds the UI's own error.
 */
export function resolveStylesheet(
  value: unknown,
  fail: ConfigFail,
): string | null {
  if (value === undefined) return null;
  if (
    typeof value !== "string" ||
    !value.startsWith("/") ||
    value.startsWith("//") ||
    UNSAFE.test(value)
  ) {
    throw fail(
      'stylesheet must be a path on this origin starting with one "/", with no spaces or backslashes',
      { stylesheet: value },
    );
  }
  return value;
}
