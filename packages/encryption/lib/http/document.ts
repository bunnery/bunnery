/** `markEncrypted()`: an OpenAPI document's operations marked as encrypted, for `bun-client generate`. */
import { MEDIA_TYPE } from "../format";

/** The extension of an OpenAPI operation that says it takes encrypted requests. */
export const ENCRYPTION_EXTENSION = "x-bunnery-encryption";

/** The extension's value, as `encryptedRoute()` documents a route. */
export function encryptionExtension(): { mediaType: string } {
  return { mediaType: MEDIA_TYPE };
}

/** The fields of an OpenAPI 3.x path item that hold an operation. */
const METHODS = [
  "get",
  "put",
  "post",
  "delete",
  "options",
  "head",
  "patch",
  "trace",
] as const;

/** A method and a path, `"POST /sign-in/email"`. */
const WITH_METHOD = /^([a-z]+) (\/.*)$/i;

/** A plain object. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Marks the operations of an OpenAPI document as encrypted, with the
 * `x-bunnery-encryption` extension `encryptedRoute()` writes on the routes it
 * covers, so `bun-client generate` gives them `encrypted: true` in the
 * client's manifest and `encryptRoutes()` encrypts them. For a document the
 * app did not generate from its routes, such as better-auth's
 * (`auth.api.generateOpenAPISchema()`), whose routes sit behind an
 * `encryptedRoute()` all the same:
 *
 * ```ts
 * const openapi = markEncrypted(await auth.api.generateOpenAPISchema());
 * ```
 *
 * It marks every operation, or with `paths` only those named, each as the
 * document writes its path:
 *
 * - `"/sign-in/email"`: every operation of that path;
 * - `"POST /sign-in/email"`: that one operation (the method in any case).
 *
 * better-auth's paths are relative to its base path (`"/sign-in/email"`, not
 * `"/api/auth/sign-in/email"`), with parameters in braces
 * (`"/callback/{id}"`). A path or an operation the document does not have
 * is refused, since the route would then go in plain text.
 *
 * It answers a new document and leaves `document` as it was: the parts it
 * does not change are shared between the two.
 *
 * @param document An OpenAPI 3.0 or 3.1 document.
 * @param options  `paths`: which paths or operations to mark. Default: all.
 * @throws {TypeError} for a document without `paths`, an empty `paths`
 *   option, or a path or operation the document does not have.
 */
export function markEncrypted<D extends { readonly paths?: unknown }>(
  document: D,
  options: {
    /**
     * The paths (`"/sign-in/email"`, every operation of it) or operations
     * (`"POST /sign-in/email"`) to mark, as the document writes them.
     * Default: every operation of the document.
     */
    readonly paths?: readonly string[];
  } = {},
): D {
  if (!isRecord(document) || !isRecord(document.paths))
    throw new TypeError("markEncrypted() takes an OpenAPI document with paths");
  const items = document.paths;
  /** The methods to mark, by path; `undefined` for every one of the path. */
  const wanted = new Map<string, Set<string> | undefined>();
  if (options.paths === undefined) {
    for (const path of Object.keys(items)) wanted.set(path, undefined);
  } else {
    if (!Array.isArray(options.paths) || options.paths.length === 0)
      throw new TypeError(
        'paths must list the paths or operations to mark, such as "/sign-in/email" or "POST /sign-in/email"; leave it out to mark them all',
      );
    for (const entry of options.paths as readonly unknown[]) {
      if (typeof entry !== "string")
        throw new TypeError("paths must be strings");
      const match = WITH_METHOD.exec(entry);
      const path = match === null ? entry : match[2];
      const item = items[path];
      if (!isRecord(item))
        throw new TypeError(
          `paths has "${entry}", but the document has no path "${path}"`,
        );
      if (match === null) {
        wanted.set(path, undefined);
        continue;
      }
      const method = match[1].toLowerCase();
      if (
        !METHODS.includes(method as (typeof METHODS)[number]) ||
        !isRecord(item[method])
      )
        throw new TypeError(
          `paths has "${entry}", but the document has no ${match[1].toUpperCase()} operation at "${path}"`,
        );
      const methods = wanted.get(path);
      if (wanted.has(path) && methods === undefined) continue;
      wanted.set(path, new Set([...(methods ?? []), method]));
    }
  }

  const paths: Record<string, unknown> = { ...items };
  for (const [path, methods] of wanted) {
    const item = items[path];
    if (!isRecord(item)) continue;
    const marked: Record<string, unknown> = { ...item };
    for (const method of METHODS) {
      const operation = item[method];
      if (
        !isRecord(operation) ||
        (methods !== undefined && !methods.has(method))
      )
        continue;
      marked[method] = {
        ...operation,
        [ENCRYPTION_EXTENSION]: encryptionExtension(),
      };
    }
    paths[path] = marked;
  }
  return { ...document, paths };
}
