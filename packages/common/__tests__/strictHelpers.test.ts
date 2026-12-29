/**
 * The helpers' behaviour that their strict typing changed or pinned down:
 * hooks that take `Error`, a write that cannot be made, JSON cookies read as
 * JSON, and the run-time-loaded modules' readers.
 */
import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { jsonCookies, retry, set } from "../lib/utils/native";

describe("retry's hooks take an Error", () => {
  test("a thrown string reaches the hooks wrapped, and the caller as it was", async () => {
    const seen: Error[] = [];
    const retried: Error[] = [];
    const outcome = retry(
      () => {
        // eslint-disable-next-line @typescript-eslint/only-throw-error -- what is thrown is the point
        throw "plain";
      },
      {
        attempts: 2,
        backoff: 0,
        shouldRetry: (error) => {
          seen.push(error);
          return true;
        },
        onRetry: (error) => {
          retried.push(error);
        },
      },
    );
    expect(
      await outcome.then(
        () => "resolved",
        (error: unknown) => error,
      ),
    ).toBe("plain");
    expect(seen).toHaveLength(1);
    expect(seen[0]).toBeInstanceOf(Error);
    expect(seen[0]?.message).toBe("plain");
    expect(seen[0]?.cause).toBe("plain");
    expect(retried[0]).toBe(seen[0]);
  });

  test("an Error reaches the hooks as it is", async () => {
    const thrown = new RangeError("out");
    const seen: Error[] = [];
    await retry(
      () => {
        throw thrown;
      },
      {
        attempts: 2,
        backoff: 0,
        onRetry: (error) => {
          seen.push(error);
        },
      },
    ).catch(() => undefined);
    expect(seen).toEqual([thrown]);
    expect(seen[0]).toBe(thrown);
  });
});

describe("set", () => {
  test("a read-only property is refused as a strict-mode write is", () => {
    const frozen = Object.freeze({ a: { b: 1 } });
    // The message a strict-mode assignment throws under Bun.
    expect(() => set(frozen, "a", 2)).toThrow(
      new TypeError("Attempted to assign to readonly property."),
    );
    expect(frozen.a.b).toBe(1);
  });

  test("a writable path is still written", () => {
    const target: { a?: { b?: number } } = {};
    set(target, "a.b", 2);
    expect(target).toEqual({ a: { b: 2 } });
  });
});

describe("jsonCookies", () => {
  test("a __proto__ key stays an own key and pollutes nothing", () => {
    const cookies = jsonCookies({
      c: 'j:{"__proto__":{"polluted":true},"n":1}',
    });
    const read = cookies.c;
    expect(typeof read).toBe("object");
    expect(Object.getPrototypeOf(read)).toBe(Object.prototype);
    expect(Object.hasOwn(new Object(read), "__proto__")).toBe(true);
    expect(Reflect.get(new Object(read), "polluted")).toBeUndefined();
    expect(Reflect.get({}, "polluted")).toBeUndefined();
  });

  test("values read as JSON, and a cookie that is not JSON is left as it is", () => {
    const cookies = jsonCookies({
      a: 'j:[1,"x",null,{"y":false}]',
      b: "j:{nope",
      c: "plain",
    });
    expect(cookies.a).toEqual([1, "x", null, { y: false }]);
    expect(cookies.b).toBe("j:{nope");
    expect(cookies.c).toBe("plain");
  });
});

describe("the readers of modules loaded at run time", () => {
  test("refuse a module without a member they use", async () => {
    const fixture = join(
      import.meta.dir,
      "fixtures/lazy-deps/missing-member.ts",
    );
    const run = Bun.spawn([process.execPath, "test", fixture], {
      cwd: join(import.meta.dir, ".."),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [code, stderr] = await Promise.all([
      run.exited,
      new Response(run.stderr).text(),
    ]);
    expect(stderr).toContain("1 pass");
    expect(code).toBe(0);
  });
});
