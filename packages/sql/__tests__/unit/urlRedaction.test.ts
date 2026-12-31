/**
 * A connection URL a refusal repeats reaches whatever logs the error, so
 * `detectAdapter` names a URL's scheme and never the rest, where a password
 * lives (#1048).
 */
import { describe, expect, it } from "bun:test";
import { ConfigError } from "@bunnery/common";
import { detectAdapter } from "../../lib/index";

const SECRET = "s3cret-password";

/** What a logger could print of an error: its message, details and inspection. */
function printed(error: unknown): string {
  const details = (error as { details?: unknown }).details;
  return [
    String((error as Error).message),
    JSON.stringify(details ?? null),
    Bun.inspect(error),
  ].join("\n");
}

/** The error a call throws. */
function thrown(run: () => unknown): Error {
  try {
    run();
  } catch (error) {
    return error as Error;
  }
  throw new Error("expected a throw");
}

describe("detectAdapter's refusal of a URL it does not recognise", () => {
  it("names the scheme alone, in the message and the details", () => {
    const error = thrown(() =>
      detectAdapter(`postgress://app:${SECRET}@db.example.com:5432/app`),
    );
    expect(error).toBeInstanceOf(ConfigError);
    expect(error.message).toStartWith(
      'Cannot tell which SQL engine a "postgress:" URL is for.',
    );
    expect(error.message).toContain("postgres:, postgresql:, mysql:");
    expect((error as ConfigError).details).toEqual({ scheme: "postgress:" });
    expect(printed(error)).not.toContain(SECRET);
    expect(printed(error)).not.toContain("db.example.com");
  });

  it("names no scheme when the URL has none, or when what precedes the colon is not one", () => {
    for (const url of [
      // The colon after the scheme left out: the first colon is the password's.
      `postgres//app:${SECRET}@db.example.com/app`,
      `${SECRET}@db.example.com`,
      `:${SECRET}@db.example.com`,
    ]) {
      const error = thrown(() => detectAdapter(url));
      expect(error.message).toStartWith(
        "Cannot tell which SQL engine the URL is for: it has no scheme.",
      );
      expect((error as ConfigError).details).toEqual({});
      expect(printed(error)).not.toContain(SECRET);
    }
  });

  it("tells a relative SQLite path without ./ how to write it", () => {
    for (const url of ["data/jobs.sqlite", "postgress://h/db"]) {
      const error = thrown(() => detectAdapter(url));
      expect(error.message, url).toContain(
        'a SQLite path that starts with / or ./ ("./data/jobs.sqlite"), or :memory:',
      );
    }
    expect(detectAdapter("./data/jobs.sqlite")).toBe("sqlite");
  });

  it("still recognises every scheme and SQLite path it did", () => {
    expect(detectAdapter("postgres://u:p@h/db")).toBe("postgres");
    expect(detectAdapter("POSTGRESQL://h/db")).toBe("postgres");
    expect(detectAdapter("mysql://h/db")).toBe("mysql");
    expect(detectAdapter("mariadb://h/db")).toBe("mariadb");
    expect(detectAdapter("sqlite://x.db")).toBe("sqlite");
    expect(detectAdapter("file:x.db")).toBe("sqlite");
    expect(detectAdapter(":memory:")).toBe("sqlite");
    expect(detectAdapter("/var/db/x.sqlite")).toBe("sqlite");
    expect(detectAdapter("./x.sqlite")).toBe("sqlite");
  });

  it("the check fails on a refusal that repeats the URL (negative control)", () => {
    // The refusal as it was: the URL in the message and in the details.
    const url = `postgress://app:${SECRET}@db.example.com:5432/app`;
    const old = new ConfigError(`Cannot tell which SQL engine "${url}" is`, {
      url,
    });
    expect(printed(old)).toContain(SECRET);
    // And one leaking through the details alone.
    const viaDetails = new ConfigError("Cannot tell which SQL engine", { url });
    expect(printed(viaDetails)).toContain(SECRET);
  });
});
