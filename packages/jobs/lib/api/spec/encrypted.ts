/**
 * The `encrypted` option of a management API: which operations of its own
 * OpenAPI document are marked `x-bunnery-encryption`, the mark
 * `encryptedRoute()` writes on the routes it covers. It changes only the
 * document: the decryption stays the app's `encryptedRoute()`.
 *
 * @bunnery/security reads the option the same way (`lib/control/encrypted.ts`,
 * which also marks a document generated from its router). Neither depends on
 * @bunnery/encryption; each package's tests hold the mark to
 * @bunnery/encryption's `markEncrypted()`.
 */

/** The extension of an OpenAPI operation that says it takes encrypted requests. */
export const ENCRYPTION_EXTENSION = "x-bunnery-encryption";

/** The media type of an encrypted request, as @bunnery/encryption writes it. */
export const ENCRYPTION_MEDIA_TYPE = "application/vnd.bunnery.encrypted";

/** The extension's value, as `encryptedRoute()` documents a route. */
export function encryptionExtension(): { mediaType: string } {
  return { mediaType: ENCRYPTION_MEDIA_TYPE };
}

/**
 * The `encrypted` option: `true` marks every operation of the API's
 * document; `paths` only those it names.
 */
export type EncryptedOption =
  | true
  | {
      /**
       * The paths (`"/queues"`, every operation of it) or operations
       * (`"POST /queues/{queue}/pause"`, the method in any case) to mark, relative to
       * `basePath` and as the document writes them, with parameters in
       * braces (`"/queues/{queue}"`).
       */
      readonly paths: readonly string[];
    };

/** The methods an OpenAPI path item holds an operation under. */
const METHODS: ReadonlySet<string> = new Set([
  "get",
  "put",
  "post",
  "delete",
  "options",
  "head",
  "patch",
  "trace",
]);

/** A method and a path, `"POST /queues/{queue}/pause"`. */
const WITH_METHOD = /^([a-z]+) (\/.*)$/i;

/** Builds the error a refused option throws: the API's own configuration error. */
export type EncryptedFail = (
  message: string,
  details: Readonly<Record<string, string>>,
) => Error;

/** One entry of `paths`, read. */
interface Entry {
  /** The entry as given, for the messages. */
  readonly entry: string;
  /** Its path, as the document writes it. */
  readonly path: string;
  /** Its method in lower case, or `undefined` for every operation of the path. */
  readonly method: string | undefined;
}

/**
 * Which operations the `encrypted` option marks: asked once per operation as
 * the document is built ({@link marks}), then {@link check}ed, so a path or an
 * operation the document does not have is refused.
 */
export class EncryptedOperations {
  /** Whether every operation is marked (`encrypted: true`). */
  readonly #all: boolean;
  /** The entries of `paths`; empty with `encrypted: true`. */
  readonly #entries: readonly Entry[];
  /** The paths the document has, as {@link marks} saw them. */
  readonly #paths = new Set<string>();
  /** The operations the document has, `"get /queues"`, as {@link marks} saw them. */
  readonly #operations = new Set<string>();
  /** The API's mount, for the hint when an entry names it. */
  readonly #basePath: string;

  /**
   * @param all      Whether every operation is marked.
   * @param entries  The entries of `paths`.
   * @param basePath The API's mount.
   */
  private constructor(
    all: boolean,
    entries: readonly Entry[],
    basePath: string,
  ) {
    this.#all = all;
    this.#entries = entries;
    this.#basePath = basePath;
  }

  /**
   * Reads the option, refusing a malformed one with `fail`; `undefined` when
   * it is not set.
   *
   * @param option   The `encrypted` option as given.
   * @param basePath The API's mount, normalised.
   * @param what     The option's name in the messages (`"createJobsApi(): encrypted"`).
   * @param fail     Builds the error a refusal throws.
   */
  static parse(
    option: EncryptedOption | undefined,
    basePath: string,
    what: string,
    fail: EncryptedFail,
  ): EncryptedOperations | undefined {
    if (option === undefined) return undefined;
    if (option === true) return new EncryptedOperations(true, [], basePath);
    // From JavaScript, anything: the checks below are for those callers.
    if (typeof option !== "object" || option === null)
      throw fail(`${what} must be true or { paths: [...] }`, {});
    const { paths } = option;
    if (!Array.isArray(paths) || paths.length === 0)
      throw fail(
        `${what}.paths must list the paths or operations to mark, such as "/queues" or "POST /queues/{queue}/pause"; use encrypted: true to mark them all`,
        {},
      );
    const entries: Entry[] = [];
    for (const entry of paths) {
      if (typeof entry !== "string")
        throw fail(`${what}.paths must be strings`, {});
      const match = WITH_METHOD.exec(entry);
      const path = match === null ? entry : match[2];
      if (!path.startsWith("/"))
        throw fail(
          `${what}.paths has "${entry}": a path starts with "/", as "/queues" or "POST /queues/{queue}/pause" do`,
          { entry },
        );
      const method = match === null ? undefined : match[1].toLowerCase();
      if (method !== undefined && !METHODS.has(method))
        throw fail(
          `${what}.paths has "${entry}": ${match?.[1] ?? method} is not an HTTP method an OpenAPI operation takes`,
          { entry },
        );
      entries.push({ entry, path, method });
    }
    return new EncryptedOperations(false, entries, basePath);
  }

  /** Whether only the operations `paths` names are marked, which {@link check} holds to the document. */
  get named(): boolean {
    return !this.#all;
  }

  /**
   * Whether the operation is marked, recording that the document has it.
   *
   * @param method The operation's method, in any case.
   * @param path   Its path, as the document writes it.
   */
  marks(method: string, path: string): boolean {
    const lower = method.toLowerCase();
    this.#paths.add(path);
    this.#operations.add(`${lower} ${path}`);
    if (this.#all) return true;
    return this.#entries.some(
      (entry) =>
        entry.path === path &&
        (entry.method === undefined || entry.method === lower),
    );
  }

  /**
   * Refuses, with `fail`, an entry the document has no path or operation
   * for, since its requests would be documented as plain. Called once every
   * operation has been through {@link marks}.
   *
   * @param what The option's name in the messages.
   * @param fail Builds the error a refusal throws.
   */
  check(what: string, fail: EncryptedFail): void {
    for (const { entry, path, method } of this.#entries) {
      if (!this.#paths.has(path)) {
        const under = `${this.#basePath}/`;
        const hint = path.startsWith(under)
          ? `; paths are relative to basePath: write "${path.slice(this.#basePath.length)}"`
          : "";
        throw fail(
          `${what}.paths has "${entry}", but the API's document has no path "${path}"${hint}`,
          { entry },
        );
      }
      if (method !== undefined && !this.#operations.has(`${method} ${path}`))
        throw fail(
          `${what}.paths has "${entry}", but the API's document has no ${method.toUpperCase()} operation at "${path}"`,
          { entry },
        );
    }
  }
}
