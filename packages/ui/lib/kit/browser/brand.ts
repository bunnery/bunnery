/**
 * The `brand` option every UI takes (`jobsUi()`, `securityUi()`, `docsUi()`,
 * their mounts and embeds, the idle timeout): the app's name and logo,
 * checked by one function, so every UI refuses the same mistakes with the
 * same words. Types and pure functions, no runtime import: the apps bundle
 * this file for the browser.
 */
import type { UiBrand } from "./shared";
import type { ConfigFail } from "./mountPath";

/**
 * Builds the error a refused `brand` throws: the server functions' own
 * `ConfigError`, a mount's `TypeError`.
 */
export type BrandFail = ConfigFail;

/** A brand as a UI's config carries it: checked, every key present, `null` for one not given. */
export interface ResolvedUiBrand {
  /** The app's name. */
  name: string;
  /** The logo, or `null` for the name alone. */
  logo: string | null;
  /** The logo on a dark background, or `null` for `logo`. */
  logoDark: string | null;
  /** Where the logo and name link (an `http(s)` URL normalised), or `null` for no link. */
  homeUrl: string | null;
}

/** The keys `brand` takes, in the order its messages list them. */
const BRAND_KEYS: readonly string[] = ["name", "logo", "logoDark", "homeUrl"];

/** What a path may not contain anywhere: whitespace, a control character or `\`. */
const UNSAFE = /[\s\\\p{Cc}]/u;

/** A logo given inline: an SVG `data:` URL, which the pages' CSP allows. */
const SVG_DATA_URL = /^data:image\/svg\+xml[;,]/i;

/** Whether `value` is a path on this origin: one leading `/`, never `//`, nothing unsafe. */
function isLocalPath(value: string): boolean {
  // Checked at run time too: a caller without types may pass anything.
  return (
    typeof value === "string" &&
    value.startsWith("/") &&
    !value.startsWith("//") &&
    !UNSAFE.test(value)
  );
}

/** The origin of an absolute `http(s)` URL with no credentials, or `undefined`. */
function originOf(value: string): string | undefined {
  try {
    const url = new URL(value);
    return (url.protocol === "http:" || url.protocol === "https:") &&
      url.username === "" &&
      url.password === ""
      ? url.origin
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Checks a logo: a path on this origin, a `data:image/svg+xml` URL, or a
 * URL on one of `imageSources` (a served UI's, which its CSP allows).
 */
function resolveLogo(
  value: string | undefined,
  what: string,
  fail: BrandFail,
  imageSources: readonly string[],
): string | null {
  if (value === undefined) return null;
  if (
    isLocalPath(value) ||
    (typeof value === "string" && SVG_DATA_URL.test(value))
  ) {
    return value;
  }
  if (imageSources.length > 0) {
    const origin = typeof value === "string" ? originOf(value) : undefined;
    if (origin !== undefined && imageSources.includes(origin)) {
      return new URL(value).href;
    }
    throw fail(
      `${what} must be a path on this origin, a data:image/svg+xml URL, or a URL on one of imageSources (${imageSources.join(", ")}): the page's CSP allows images from nowhere else`,
      { [what]: value },
    );
  }
  throw fail(
    `${what} must be a path on this origin or a data:image/svg+xml URL (the pages' CSP allows images from nowhere else)`,
    { [what]: value },
  );
}

/** Checks `homeUrl`: a path on this origin, or an absolute `http(s)` URL without credentials (returned normalised). */
function resolveHomeUrl(
  value: string | undefined,
  fail: BrandFail,
): string | null {
  const what = "brand.homeUrl";
  if (value === undefined) return null;
  if (typeof value !== "string" || value.startsWith("/")) {
    if (isLocalPath(value)) return value;
    throw fail(
      `${what} must be a path on this origin starting with one "/", with no spaces or backslashes`,
      { [what]: value },
    );
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw fail(`${what} must be a path or an http(s) URL`, { [what]: value });
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw fail(`${what} must use http: or https:`, { [what]: value });
  }
  if (url.username !== "" || url.password !== "") {
    throw fail(`${what} may not carry a user name or password`, {
      [what]: value,
    });
  }
  return url.href;
}

/**
 * Validates `brand`: unset is `null`; otherwise `{ name, logo?, logoDark?,
 * homeUrl? }`, `name` a non-empty string, `logo` and `logoDark` a path on
 * this origin or a `data:image/svg+xml` URL, `homeUrl` a path or an
 * absolute `http(s)` URL. Returns a frozen {@link ResolvedUiBrand}.
 *
 * @param value The option as the host passed it.
 * @param fail Builds the caller's own error.
 * @param imageSources A served UI's checked `imageSources`: a logo may also
 *   be a URL on one of them. Default: none.
 */
export function resolveBrand(
  value: UiBrand | null | undefined,
  fail: BrandFail,
  imageSources: readonly string[] = [],
): ResolvedUiBrand | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "object" || Array.isArray(value)) {
    throw fail("brand must be { name, logo?, logoDark?, homeUrl? }", {
      brand: value,
    });
  }
  const brand = value;
  for (const key of Object.keys(brand)) {
    if (!BRAND_KEYS.includes(key)) {
      throw fail(
        `brand.${key} is not an option: use name, logo, logoDark or homeUrl`,
        { key },
      );
    }
  }
  if (typeof brand.name !== "string" || brand.name.trim() === "") {
    throw fail("brand.name must be a non-empty string", { name: brand.name });
  }
  return Object.freeze({
    name: brand.name,
    logo: resolveLogo(brand.logo, "brand.logo", fail, imageSources),
    logoDark: resolveLogo(brand.logoDark, "brand.logoDark", fail, imageSources),
    homeUrl: resolveHomeUrl(brand.homeUrl, fail),
  });
}

/** A mount's or embed's `brand`: {@link resolveBrand} with a `TypeError` naming `fn`. */
export function resolveMountBrand(
  value: UiBrand | null | undefined,
  fn: string,
): ResolvedUiBrand | null {
  return resolveBrand(value, (message) => new TypeError(`${fn}: ${message}`));
}

/**
 * Whether a value read back from a page's config is a resolved brand (or
 * `null`): enough that a stale or hand-edited shell fails with a message
 * instead of drawing nothing. The server checked the values.
 */
export function isResolvedUiBrandOrNull(
  value: unknown,
): value is ResolvedUiBrand | null {
  if (value === null) return true;
  if (typeof value !== "object" || Array.isArray(value)) return false;
  return (
    "name" in value &&
    typeof value.name === "string" &&
    "logo" in value &&
    (value.logo === null || typeof value.logo === "string") &&
    "logoDark" in value &&
    (value.logoDark === null || typeof value.logoDark === "string") &&
    "homeUrl" in value &&
    (value.homeUrl === null || typeof value.homeUrl === "string")
  );
}

/** The page's `<title>`: the UI's title, then the brand's name when there is one (`"Jobs · Acme"`). */
export function brandedTitle(
  title: string,
  brand: ResolvedUiBrand | null | undefined,
): string {
  return brand ? `${title} · ${brand.name}` : title;
}
