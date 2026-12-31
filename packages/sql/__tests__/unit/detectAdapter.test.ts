/**
 * Which engine `detectAdapter` reads a connection string as. A SQLite path
 * is read the same on every system (#1495): a Windows drive or UNC path, or
 * one relative with `\`, was refused as a URL with the scheme "c:".
 */
import { describe, expect, it } from "bun:test";
import type { SqlAdapter } from "../../lib/index";
import { ConfigError } from "@bunnery/common";
import { detectAdapter } from "../../lib/index";

/** The error `run` throws, failing the test when it throws none. */
function thrown(run: () => unknown): ConfigError {
  try {
    run();
  } catch (error) {
    if (error instanceof ConfigError) return error;
    throw error;
  }
  throw new Error("expected a ConfigError");
}

/** What every system answered before Windows paths were read (pinned). */
const POSIX_ANSWERS: readonly (readonly [string, SqlAdapter])[] = [
  ["postgres://app@127.0.0.1:5432/app", "postgres"],
  ["postgresql://app@127.0.0.1/app", "postgres"],
  ["POSTGRES://h/db", "postgres"],
  ["mysql://root@127.0.0.1:3307/app", "mysql"],
  ["mariadb://root@127.0.0.1/app", "mariadb"],
  ["sqlite://./data/app.sqlite", "sqlite"],
  ["sqlite:app.sqlite", "sqlite"],
  ["file:app.sqlite", "sqlite"],
  ["file:///var/data/app.sqlite", "sqlite"],
  [":memory:", "sqlite"],
  ["/var/data/app.sqlite", "sqlite"],
  ["//server/share/app.sqlite", "sqlite"],
  ["./data/app.sqlite", "sqlite"],
];

/** Windows' paths, SQLite files on every system. */
const WINDOWS_PATHS: readonly string[] = [
  "C:\\Users\\ada\\AppData\\Local\\Temp\\app-owners-x\\app.sqlite",
  "c:\\app.sqlite",
  "D:/data/app.sqlite",
  "Z:\\",
  "\\\\server\\share\\app.sqlite",
  ".\\data\\app.sqlite",
  "..\\data\\app.sqlite",
];

/** Refused, with the scheme they name (`undefined`: no scheme). */
const REFUSED: readonly (readonly [string, string | undefined])[] = [
  ["oracle://h/db", "oracle:"],
  ["postgress://h/db", "postgress:"],
  // A one-letter scheme is a URL when `//` follows it, never a drive path.
  ["c://host/db", "c:"],
  ["x://h/db", "x:"],
  // A drive letter with no separator is not a path this reads.
  ["C:", "c:"],
  ["C:app.sqlite", "c:"],
  ["data/app.sqlite", undefined],
  ["app.sqlite", undefined],
  ["../data/app.sqlite", undefined],
  ["user:pw@host/db", "user:"],
];

/** detectAdapter as it was, for the negative control. */
function detectedBefore(url: string): SqlAdapter | undefined {
  const colon = url.indexOf(":");
  const scheme = colon > 0 ? url.slice(0, colon).toLowerCase() : "";
  if (["postgres", "postgresql"].includes(scheme)) return "postgres";
  if (scheme === "mysql") return "mysql";
  if (scheme === "mariadb") return "mariadb";
  if (scheme === "sqlite" || scheme === "file") return "sqlite";
  if (url === ":memory:" || url.startsWith("/") || url.startsWith("./")) {
    return "sqlite";
  }
  return undefined;
}

describe("detectAdapter", () => {
  it("answers as it always did for URLs and POSIX paths", () => {
    for (const [url, adapter] of POSIX_ANSWERS) {
      expect(detectAdapter(url), url).toBe(adapter);
      expect(detectedBefore(url), url).toBe(adapter);
    }
  });

  it("reads a Windows drive, UNC or .\\ path as a SQLite file, on every system", () => {
    for (const url of WINDOWS_PATHS) {
      expect(detectAdapter(url), url).toBe("sqlite");
    }
  });

  it("refused those paths before, as a URL with the drive letter for a scheme", () => {
    // The negative control: the code as it was refuses every one of them.
    for (const url of WINDOWS_PATHS) {
      expect(detectedBefore(url), url).toBeUndefined();
    }
  });

  it("still refuses what is neither a known URL nor a path, naming the scheme alone", () => {
    for (const [url, scheme] of REFUSED) {
      const error = thrown(() => detectAdapter(url));
      expect(error.details, url).toEqual(
        scheme === undefined ? {} : { scheme },
      );
      expect(error.message, url).toStartWith(
        scheme === undefined
          ? "Cannot tell which SQL engine the URL is for: it has no scheme."
          : `Cannot tell which SQL engine a "${scheme}" URL is for.`,
      );
      expect(detectedBefore(url), url).toBeUndefined();
    }
  });
});
