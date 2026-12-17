/**
 * Whether a server runs in `Bun.serve`'s development mode, where Bun's own
 * error page shows source code and file paths to whoever caused the error.
 */
import process from "node:process";

/** The options of `Bun.serve` that decide the mode, and those that follow from it. */
export interface ServerMode {
  /** Bun's development mode: `true`, or its options, when it is on. */
  development?: Bun.Serve.Development;
  /** Whether another server may listen on the same port. */
  reusePort?: boolean;
}

/**
 * The mode of a server made with `options`: the `development` they give, or
 * development under `bun --hot` and `bun --watch` unless `NODE_ENV` is
 * `production`, and production otherwise. Newer versions of Bun have the same
 * default (oven-sh/bun#50545); in older ones a server is in development
 * unless it is told otherwise.
 *
 * Those older ones also let two servers share a port in production. Where
 * `NODE_ENV` does not say `production`, that stays off unless `options` ask
 * for it, so that a port in use is an error.
 */
export function serverMode(options: ServerMode = {}): ServerMode {
  const production = process.env.NODE_ENV === "production";
  const development =
    options.development ??
    (!production &&
      process.execArgv.some((flag) => flag === "--hot" || flag === "--watch"));
  return development === false && !production && options.reusePort === undefined
    ? { development, reusePort: false }
    : { development };
}
