/**
 * The links of a thrown value's `cause` chain, as the error checks read them.
 *
 * Bun's SQL client wraps what the server said in an error of its own (a
 * `DriverError` whose message is only "sql driver failed during run"), so the
 * engine's code, SQLSTATE and message are one or more `cause` links down. Every
 * check that recognises a database condition walks the chain the same way:
 * outermost first, at most five links, stopping at the first link that is not
 * an object.
 */

/** How many links of a `cause` chain a check looks at. */
const MAX_DEPTH = 5;

/** What one link of a `cause` chain says about itself. */
export interface ErrorLink {
  /** The server's error number (MySQL, MariaDB, SQLite) or SQLSTATE (Postgres), when it is a string or a number. */
  readonly errno: string | number | undefined;
  /** The client's or server's code, when it is a string or a number. */
  readonly code: string | number | undefined;
  /** The SQLSTATE, when the link carries one as a string. */
  readonly sqlState: string | undefined;
  /** The link's message, when it is a string. */
  readonly message: string | undefined;
}

/** `value` when it is an object (not `null`, not a function), else `undefined`. */
function objectOf<TValue>(value: TValue): (TValue & object) | undefined {
  return typeof value === "object" && value !== null ? value : undefined;
}

/** `value` when it is a string or a number, else `undefined`. */
function scalarOf<TValue>(value: TValue): string | number | undefined {
  return typeof value === "string" || typeof value === "number"
    ? value
    : undefined;
}

/** `value` when it is a string, else `undefined`. */
function stringOf<TValue>(value: TValue): string | undefined {
  return typeof value === "string" ? value : undefined;
}

/**
 * The links of `error`'s `cause` chain, outermost first: at most five, ending
 * at the first link that is not an object. A value that is not an object has
 * no links.
 */
export function errorChain<TError>(error: TError): ErrorLink[] {
  const links: ErrorLink[] = [];
  for (
    let at: object | undefined = objectOf(error);
    at !== undefined && links.length < MAX_DEPTH;
    at = "cause" in at ? objectOf(at.cause) : undefined
  ) {
    links.push({
      errno: "errno" in at ? scalarOf(at.errno) : undefined,
      code: "code" in at ? scalarOf(at.code) : undefined,
      sqlState: "sqlState" in at ? stringOf(at.sqlState) : undefined,
      message: "message" in at ? stringOf(at.message) : undefined,
    });
  }
  return links;
}

/**
 * Whether `error`, or a link of its `cause` chain, carries one of `codes` as
 * its `errno` or its `code`.
 */
export function hasErrorCode<TError>(
  error: TError,
  codes: readonly (string | number)[],
): boolean {
  return errorChain(error).some((link) =>
    codes.some((wanted) => link.errno === wanted || link.code === wanted),
  );
}
