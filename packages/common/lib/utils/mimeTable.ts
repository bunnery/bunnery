/**
 * Extension ↔ media type, as the `mime` package's default instance answers
 * (`getType`, `getExtension`), with the names servers use most answered from
 * two small tables, so `res.type("json")`, `res.format({ html, json })` and
 * content negotiation never load mime's full table (about 10 MB of resident
 * memory on the JIT and 2 MB compiled, measured on Bun 1.5.0). Anything else
 * is mime's own answer, loaded on the first miss.
 *
 * This is the one table the package uses: `res.type`, `res.set` of a
 * `Content-Type` named by extension, `res.format`, and the shorthands of
 * `req.accepts`, `req.is` and a body parser's `type` (`"json"`, `"html"`) all
 * read it. Every entry here is mime's answer for the same input (checked
 * against mime for each entry by `__tests__/mimeTable.test.ts`), so the fast
 * path changes no answer. mime's default instance is frozen (`define()`
 * throws), so its answers cannot change after load either.
 */
import { loadMime } from "./lazyDeps";

/**
 * Extension (lower case, no dot) → media type, for the names applications
 * type most. Each value is `mime.getType(key)`.
 */
const COMMON_TYPES = new Map<string, string>([
  ["json", "application/json"],
  ["html", "text/html"],
  ["htm", "text/html"],
  ["txt", "text/plain"],
  ["text", "text/plain"],
  ["css", "text/css"],
  ["js", "text/javascript"],
  ["mjs", "text/javascript"],
  ["map", "application/json"],
  ["csv", "text/csv"],
  ["xml", "application/xml"],
  ["xhtml", "application/xhtml+xml"],
  ["md", "text/markdown"],
  ["yaml", "text/yaml"],
  ["yml", "text/yaml"],
  ["jsonld", "application/ld+json"],
  ["pdf", "application/pdf"],
  ["png", "image/png"],
  ["jpg", "image/jpeg"],
  ["jpeg", "image/jpeg"],
  ["gif", "image/gif"],
  ["svg", "image/svg+xml"],
  ["webp", "image/webp"],
  ["avif", "image/avif"],
  ["ico", "image/vnd.microsoft.icon"],
  ["zip", "application/zip"],
  ["gz", "application/gzip"],
  ["wasm", "application/wasm"],
  ["bin", "application/octet-stream"],
  ["mp4", "video/mp4"],
  ["webm", "video/webm"],
  ["mp3", "audio/mpeg"],
  ["wav", "audio/wav"],
  ["woff", "font/woff"],
  ["woff2", "font/woff2"],
  ["ttf", "font/ttf"],
]);

/**
 * Media type (lower case, no parameters) → extension, for the types
 * responses name most. Each value is `mime.getExtension(key)`; `null` records
 * a type mime has no extension for, so asking about it loads nothing either.
 */
const COMMON_EXTENSIONS = new Map<string, string | null>([
  ["application/json", "json"],
  ["text/html", "html"],
  ["text/plain", "txt"],
  ["text/css", "css"],
  ["text/javascript", "js"],
  ["application/javascript", "js"],
  ["text/csv", "csv"],
  ["application/xml", "xml"],
  ["text/xml", "xml"],
  ["application/xhtml+xml", "xhtml"],
  ["text/markdown", "md"],
  ["text/yaml", "yaml"],
  ["application/ld+json", "jsonld"],
  ["application/pdf", "pdf"],
  ["image/png", "png"],
  ["image/jpeg", "jpg"],
  ["image/gif", "gif"],
  ["image/svg+xml", "svg"],
  ["image/webp", "webp"],
  ["image/avif", "avif"],
  ["image/vnd.microsoft.icon", "ico"],
  ["image/x-icon", "ico"],
  ["application/zip", "zip"],
  ["application/gzip", "gz"],
  ["application/wasm", "wasm"],
  ["application/octet-stream", "bin"],
  ["video/mp4", "mp4"],
  ["video/webm", "webm"],
  ["audio/wav", "wav"],
  ["font/woff", "woff"],
  ["font/woff2", "woff2"],
  ["font/ttf", "ttf"],
  ["application/x-www-form-urlencoded", null],
  ["multipart/form-data", null],
  ["text/event-stream", null],
  ["application/problem+json", null],
  ["application/x-ndjson", null],
  ["application/vnd.api+json", null],
]);

/** Longest extension or type whose answer {@link SEEN_TYPES} and {@link SEEN_EXTENSIONS} keep. */
const SEEN_MAX_LENGTH = 128;

/** Most answers {@link SEEN_TYPES} or {@link SEEN_EXTENSIONS} hold before it is cleared. */
const SEEN_MAX_ENTRIES = 256;

/**
 * mime's answers for the extensions {@link COMMON_TYPES} lacks (`"mp4"`,
 * `"docx"`), so a repeated one costs a lookup rather than mime's two regular
 * expressions. Bounded: cleared when full.
 */
const SEEN_TYPES = new Map<string, string | null>();

/** {@link mimeExtensionOf}'s answers, kept as {@link SEEN_TYPES} keeps its. */
const SEEN_EXTENSIONS = new Map<string, string | null>();

/** Records `answer` for `input` in `seen`, within its bounds, and returns it. */
function remember(
  seen: Map<string, string | null>,
  input: string,
  answer: string | null,
): string | null {
  if (input.length <= SEEN_MAX_LENGTH) {
    if (seen.size >= SEEN_MAX_ENTRIES) {
      seen.clear();
    }
    seen.set(input, answer);
  }
  return answer;
}

/**
 * `mime.getType(path)`: the media type of a file name, path or bare
 * extension (`"json"`, `"a.json"`, `"dir/a.JSON"`), `null` when unknown.
 * mime's own steps: the name after the last `/` or `\`, its extension after
 * the last `.`, lower-cased; a path whose name has no extension answers
 * `null`.
 */
export function mimeTypeOf(path: string): string | null {
  if (typeof path !== "string") {
    return null;
  }
  // A key of the table has no `.`, `/` or `\` and is lower case, so a
  // `path` equal to one is its own extension: mime answers the same.
  const direct = COMMON_TYPES.get(path);
  if (direct !== undefined) {
    return direct;
  }
  // The same holds for the extensions mime was asked about before.
  const known = SEEN_TYPES.get(path);
  if (known !== undefined) {
    return known;
  }
  const cut = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  const last = path.slice(cut + 1).toLowerCase();
  // Lower case already, so mime's second `toLowerCase` changes nothing.
  const ext = last.slice(last.lastIndexOf(".") + 1);
  const hasPath = last.length < path.length;
  const hasDot = ext.length < last.length - 1;
  if (!hasDot && hasPath) {
    return null;
  }
  if (ext.length === 0) {
    // mime's table has no empty extension.
    return null;
  }
  const common = COMMON_TYPES.get(ext);
  if (common !== undefined) {
    return common;
  }
  // `ext` has no `.`, `/` or `\`, so mime's answer for it is its answer for
  // `path`; keyed by the extension, a new file name of a known kind
  // (`report-7.mp4`) is still one lookup.
  const seen = SEEN_TYPES.get(ext);
  return seen === undefined
    ? remember(SEEN_TYPES, ext, loadMime().getType(ext))
    : seen;
}

/**
 * `mime.getExtension(type)`: the default extension of a media type
 * (`"text/html"`, `"text/html; charset=utf-8"`), `null` when mime has none.
 */
export function mimeExtensionOf(type: string): string | null {
  if (typeof type !== "string") {
    return null;
  }
  const direct = COMMON_EXTENSIONS.get(type);
  if (direct !== undefined) {
    return direct;
  }
  const seen = SEEN_EXTENSIONS.get(type);
  return seen === undefined
    ? remember(SEEN_EXTENSIONS, type, extensionOfType(type))
    : seen;
}

/** {@link mimeExtensionOf} for an input the common table does not hold as given. */
function extensionOfType(type: string): string | null {
  const semicolon = type.indexOf(";");
  const segment = semicolon === -1 ? type : type.slice(0, semicolon);
  if (segment.length === 0) {
    // mime answers `""` here (its `(type && …) ?? null`), not `null`.
    return "";
  }
  const key = segment.trim().toLowerCase();
  if (!key.includes("/")) {
    // Every type in mime's table has a `/`.
    return null;
  }
  const common = COMMON_EXTENSIONS.get(key);
  return common === undefined ? loadMime().getExtension(type) : common;
}

/** The two tables, for the test that holds each entry to mime's answer. */
export const COMMON_MIME_TABLES: {
  /** Extension → media type. */
  readonly types: ReadonlyMap<string, string>;
  /** Media type → extension (`null`: none). */
  readonly extensions: ReadonlyMap<string, string | null>;
} = {
  types: COMMON_TYPES,
  extensions: COMMON_EXTENSIONS,
};
