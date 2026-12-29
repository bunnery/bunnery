/**
 * The options only a served UI takes, because they shape the page the UI
 * serves rather than a host's: `imageSources` (origins the page's CSP lets
 * images load from), `stylesheet` (a host stylesheet the shell links after
 * the UI's own) and `encryption` (the public keys the page encrypts its
 * requests with: the jobs, security and docs UIs' and the sign-in pages').
 * A mount or an embed lives in the host's page, under the host's CSP and
 * stylesheets, and takes the host's own `encryptor`, so it has none of them.
 */
import { createRequire } from "node:module";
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

/** The part of `@bunnery/encryption` the `encryption` check calls. */
interface EncryptionModule {
  /** Reads the keys given as text at once, and throws on a wrong one. */
  createEncryptor: (options: {
    publicKeys: string;
    audience?: string;
  }) => unknown;
}

/**
 * Loads `@bunnery/encryption` from beside this package, or `undefined` when
 * it is not installed: an optional peer, needed only with `encryption`.
 */
export function loadEncryption(): EncryptionModule | undefined {
  try {
    const module: unknown = createRequire(import.meta.url)(
      "@bunnery/encryption",
    );
    return typeof (module as Partial<EncryptionModule> | null)
      ?.createEncryptor === "function"
      ? (module as EncryptionModule)
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Checks `encryption`: unset is `null`; otherwise `{ publicKeys, audience? }`:
 * the public key (`bxp1.…`) of the decryptor the API's `encryptedRoute()`
 * opens requests with, and the `audience` that decryptor checks, when it
 * checks one. The keys are read here with `@bunnery/encryption`'s
 * own `createEncryptor()`, so a wrong one fails at start-up, not in the
 * browser; without that package installed, setting it fails too.
 *
 * @param value The option as the host passed it.
 * @param fail Builds the UI's own error.
 * @param load Loads `@bunnery/encryption` (tests replace it). Default {@link loadEncryption}.
 */
export function resolveEncryption(
  value: unknown,
  fail: ConfigFail,
  load: () => EncryptionModule | undefined = loadEncryption,
): { publicKeys: string; audience?: string } | null {
  if (value === undefined) return null;
  const publicKeys =
    typeof value === "object" && value !== null && !Array.isArray(value)
      ? (value as { publicKeys?: unknown }).publicKeys
      : undefined;
  if (typeof publicKeys !== "string" || publicKeys.trim() === "") {
    throw fail(
      'encryption must be { publicKeys: "bxp1.…" }, the public key of the decryptor the API opens requests with',
      { encryption: value },
    );
  }
  const module = load();
  if (module === undefined) {
    throw fail(
      "encryption needs @bunnery/encryption installed: the page encrypts with its createEncryptor()",
      {},
    );
  }
  try {
    module.createEncryptor({ publicKeys });
  } catch (error) {
    throw fail(
      `encryption.publicKeys: ${error instanceof Error ? error.message : String(error)}`,
      {},
    );
  }
  const { audience } = value as { audience?: unknown };
  if (audience === undefined) return Object.freeze({ publicKeys });
  // @bunnery/encryption's own check: "audience must be a string of …".
  try {
    module.createEncryptor({ publicKeys, audience: audience as string });
  } catch (error) {
    throw fail(
      `encryption.${error instanceof Error ? error.message : String(error)}`,
      { audience },
    );
  }
  return Object.freeze({ publicKeys, audience: audience as string });
}
