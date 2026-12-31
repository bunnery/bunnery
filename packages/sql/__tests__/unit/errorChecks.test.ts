/**
 * The checks that read a thrown value without a server: the `cause` chain they
 * walk (outermost first, at most five links, stopping at a link that is not an
 * object), what each dialect recognises in it, the retry that gives up after
 * its last attempt, the affected-row readers, the JSON encoders, the cursor
 * reader's refusals, and a collation guard's slot.
 */
import { SQL } from "bun";
import { afterAll, describe, expect, it } from "bun:test";
import { Buffer } from "node:buffer";
import { errorChain } from "../../lib/errorChain";
import {
  createCollationGuard,
  decodePageCursor,
  dialectFor,
  encodePageCursor,
  isPublicKeyRetrievalRefusal,
  isTransientLockError,
  withLockRetry,
} from "../../lib/index";

/** `inner` wrapped `depth` times, as Bun's client wraps the server's error. */
function wrapped(inner: object, depth = 1): Error {
  let at: object = inner;
  for (let i = 0; i < depth; i++) {
    at = new Error("sql driver failed during run", { cause: at });
  }
  return at instanceof Error ? at : new Error("unreachable");
}

describe("errorChain", () => {
  it("has no links for a value that is not an object", () => {
    expect(errorChain("deadlock")).toEqual([]);
    expect(errorChain(null)).toEqual([]);
    expect(errorChain(undefined)).toEqual([]);
    expect(errorChain(1213)).toEqual([]);
  });

  it("reads each link outermost first, keeping only scalar fields", () => {
    const inner = {
      errno: 1213,
      code: "ER_LOCK_DEADLOCK",
      sqlState: "40001",
      message: "Deadlock found",
    };
    const links = errorChain(wrapped(inner));
    expect(links).toHaveLength(2);
    expect(links[0]).toEqual({
      errno: undefined,
      code: undefined,
      sqlState: undefined,
      message: "sql driver failed during run",
    });
    expect(links[1]).toEqual(inner);
    expect(
      errorChain({ errno: { n: 1 }, code: [1], sqlState: 40001, message: 7 }),
    ).toEqual([
      {
        errno: undefined,
        code: undefined,
        sqlState: undefined,
        message: undefined,
      },
    ]);
  });

  it("stops at five links, and at a cause that is not an object", () => {
    expect(errorChain(wrapped({ code: "x" }, 9))).toHaveLength(5);
    expect(errorChain(new Error("top", { cause: "a string" }))).toHaveLength(1);
  });
});

describe("transient and refusal checks", () => {
  it("finds a deadlock, a busy SQLite and a lock wording anywhere in the first five links", () => {
    expect(isTransientLockError(wrapped({ errno: 1213 }, 2))).toBe(true);
    expect(isTransientLockError(wrapped({ errno: "40P01" }))).toBe(true);
    expect(isTransientLockError(wrapped({ code: "40001" }))).toBe(true);
    expect(isTransientLockError(wrapped({ sqlState: "40001" }))).toBe(true);
    expect(
      isTransientLockError(wrapped({ code: "SQLITE_BUSY_SNAPSHOT" })),
    ).toBe(true);
    expect(
      isTransientLockError(wrapped({ message: "database is locked" })),
    ).toBe(true);
  });

  it("finds nothing past the fifth link, in a thrown string, or in another error", () => {
    expect(isTransientLockError(wrapped({ errno: 1213 }, 5))).toBe(false);
    expect(isTransientLockError("deadlock")).toBe(false);
    expect(
      isTransientLockError(
        wrapped({ errno: 1062, message: "Duplicate entry" }),
      ),
    ).toBe(false);
  });

  it("finds MySQL's public-key refusal through the chain", () => {
    expect(
      isPublicKeyRetrievalRefusal(
        wrapped({ code: "ERR_MYSQL_PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED" }, 2),
      ),
    ).toBe(true);
    expect(isPublicKeyRetrievalRefusal(wrapped({ code: "ECONNREFUSED" }))).toBe(
      false,
    );
  });
});

describe("withLockRetry", () => {
  it("rethrows an error that is not transient at once", async () => {
    let calls = 0;
    const refused = new Error("syntax error");
    const failing = withLockRetry(async () => {
      calls++;
      throw refused;
    });
    await expect(failing).rejects.toBe(refused);
    expect(calls).toBe(1);
  });

  it("tries twelve times, then throws the last attempt's error", async () => {
    let calls = 0;
    const errors: Error[] = [];
    const failing = withLockRetry(async () => {
      calls++;
      const error = wrapped({ errno: 1213, message: `deadlock ${calls}` });
      errors.push(error);
      throw error;
    });
    const thrown = await failing.catch((error: unknown) => error);
    expect(thrown).toBe(errors.at(-1));
    expect(errors).toHaveLength(12);
    expect(calls).toBe(12);
  });

  it("answers the first attempt that works", async () => {
    let calls = 0;
    const value = await withLockRetry(async () => {
      calls++;
      if (calls < 3) {
        throw wrapped({ code: "SQLITE_BUSY" });
      }
      return "done";
    });
    expect(value).toBe("done");
    expect(calls).toBe(3);
  });
});

describe("each dialect's error checks read the chain", () => {
  it("a unique violation, by code or by message, under the client's wrapper", () => {
    expect(
      dialectFor("postgres").isUniqueViolation(wrapped({ errno: "23505" })),
    ).toBe(true);
    expect(
      dialectFor("mysql").isUniqueViolation(wrapped({ code: "ER_DUP_ENTRY" })),
    ).toBe(true);
    expect(
      dialectFor("mariadb").isUniqueViolation(wrapped({ errno: 1062 })),
    ).toBe(true);
    expect(
      dialectFor("sqlite").isUniqueViolation(
        wrapped({ code: "SQLITE_CONSTRAINT_PRIMARYKEY" }),
      ),
    ).toBe(true);
    expect(
      dialectFor("sqlite").isUniqueViolation(
        wrapped({ message: "UNIQUE constraint failed: t.id" }),
      ),
    ).toBe(true);
    expect(
      dialectFor("postgres").isUniqueViolation(wrapped({ errno: "42P07" })),
    ).toBe(false);
    expect(dialectFor("postgres").isUniqueViolation("duplicate key")).toBe(
      false,
    );
  });

  it("a duplicate index, a concurrent create and a missing hinted index", () => {
    expect(
      dialectFor("postgres").isDuplicateIndex(wrapped({ errno: "42P07" })),
    ).toBe(true);
    expect(
      dialectFor("mysql").isDuplicateIndex(wrapped({ code: "ER_DUP_KEYNAME" })),
    ).toBe(true);
    expect(
      dialectFor("postgres").isConcurrentCreate(wrapped({ code: "42710" })),
    ).toBe(true);
    expect(
      dialectFor("mysql").isConcurrentCreate(wrapped({ code: "42710" })),
    ).toBe(false);
    expect(
      dialectFor("mariadb").isMissingHintedIndex(wrapped({ errno: 1176 })),
    ).toBe(true);
    expect(
      dialectFor("postgres").isMissingHintedIndex(wrapped({ errno: 1176 })),
    ).toBe(false);
  });

  it("SQLite's duplicate index is read from its message, on the error or a cause", () => {
    const sqlite = dialectFor("sqlite");
    const message = "index ix_t_a already exists";
    expect(sqlite.isDuplicateIndex(new Error(message))).toBe(true);
    expect(sqlite.isDuplicateIndex(wrapped({ message }))).toBe(true);
    expect(sqlite.isDuplicateIndex(new Error("no such table: t"))).toBe(false);
    expect(sqlite.isDuplicateIndex(message)).toBe(false);
  });
});

describe("affected rows and JSON encoders", () => {
  /** A client the readers are handed; they never query it. */
  const connection = new SQL({ adapter: "sqlite", filename: ":memory:" });
  afterAll(async () => {
    await connection.close();
  });

  it("Postgres and SQLite read `count`, and a result without one is 0", async () => {
    const postgres = dialectFor("postgres");
    const sqlite = dialectFor("sqlite");
    expect(
      await postgres.affectedRows(Object.assign([], { count: 3 }), connection),
    ).toBe(3);
    expect(await sqlite.affectedRows({ count: 1 }, connection)).toBe(1);
    expect(await postgres.affectedRows({ count: "3" }, connection)).toBe(0);
    expect(await postgres.affectedRows(null, connection)).toBe(0);
  });

  it("MySQL reads `affectedRows`, a number or a bigint, and refuses a result without it", async () => {
    const mysql = dialectFor("mysql");
    expect(await mysql.affectedRows({ affectedRows: 2 }, connection)).toBe(2);
    expect(await mysql.affectedRows({ affectedRows: 5n }, connection)).toBe(5);
    await expect(mysql.affectedRows({}, connection)).rejects.toThrow(
      "the MySQL client reported no affectedRows for a write; Bun >= 1.4.2 is required",
    );
    await expect(mysql.affectedRows(null, connection)).rejects.toThrow(
      TypeError,
    );
  });

  it("jsonIn writes JSON text and jsonEmbed wraps only a string, on Postgres", () => {
    const postgres = dialectFor("postgres");
    const sqlite = dialectFor("sqlite");
    expect(postgres.jsonIn({ a: 1 })).toBe('{"a":1}');
    expect(postgres.jsonIn(undefined)).toBe("null");
    expect(postgres.jsonEmbed("warm")).toBe('"warm"');
    expect(postgres.jsonEmbed({ a: 1 })).toEqual({ a: 1 });
    expect(postgres.jsonEmbed(undefined)).toBeNull();
    expect(sqlite.jsonEmbed("warm")).toBe("warm");
  });
});

describe("decodePageCursor's reader", () => {
  /** A cursor holding `envelope` as its JSON, under `"t1."`. */
  const forged = (envelope: object): string =>
    `t1.${Buffer.from(JSON.stringify(envelope)).toString("base64url")}`;

  it("decodes a cursor it minted", () => {
    const cursor = encodePageCursor("t1.", "notes", ["tenant"], [42, "n1"]);
    expect(
      decodePageCursor(
        cursor,
        "t1.",
        "notes",
        ["tenant"],
        ["number", "string"],
      ),
    ).toEqual([42, "n1"]);
  });

  it("names a walk part that is not a scalar as another walk, echoed as null", () => {
    const cursor = forged({ v: 1, k: "notes", w: [{ tenant: 1 }], p: [42] });
    expect(() =>
      decodePageCursor(cursor, "t1.", "notes", ["tenant"], ["number"]),
    ).toThrow("this cursor belongs to another walk");
    try {
      decodePageCursor(cursor, "t1.", "notes", ["tenant"], ["number"]);
    } catch (error) {
      expect(error).toHaveProperty("details", {
        cursor,
        walk: ["tenant"],
        cursorWalk: [null],
      });
    }
  });

  it("refuses a key part of the wrong type, a non-finite number and a missing part", () => {
    const refuse = (
      p: (string | number | null | object)[],
      keyTypes: ("string" | "number")[],
    ) =>
      expect(() =>
        decodePageCursor(
          forged({ v: 1, k: "notes", w: [], p }),
          "t1.",
          "notes",
          [],
          keyTypes,
        ),
      ).toThrow("cursor is not one this walk issued");
    refuse(["42"], ["number"]);
    refuse([42], ["string"]);
    refuse([null], ["number"]);
    refuse([{ n: 1 }], ["string"]);
    refuse([42], ["number", "string"]);
  });

  it("refuses an envelope of another version, kind or shape", () => {
    for (const envelope of [
      { v: 2, k: "notes", w: [], p: [] },
      { v: 1, k: "other", w: [], p: [] },
      { v: 1, k: "notes", w: {}, p: [] },
      { v: 1, k: "notes", w: [] },
      [1, "notes"],
    ]) {
      expect(() =>
        decodePageCursor(forged(envelope), "t1.", "notes", [], []),
      ).toThrow("cursor is not one this walk issued");
    }
  });
});

describe("a collation guard's slot", () => {
  it("replaces anything in its slot that is not a set of strings", () => {
    const name = `bunnery-sql-test-${crypto.randomUUID()}`;
    Reflect.set(globalThis, Symbol.for(name), new Set([1, 2]));
    const guard = createCollationGuard(name);
    expect(guard.claim("a")).toBe(true);
    expect(guard.claim("a")).toBe(false);
    expect(createCollationGuard(name).claim("a")).toBe(false);
    Reflect.deleteProperty(globalThis, Symbol.for(name));
  });
});
