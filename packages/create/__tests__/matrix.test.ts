/**
 * The scaffold matrix's machine-dependent parts: the fresh home it gives
 * each app, on both systems' names, and the graceful stop it cannot check
 * on Windows, which has no SIGTERM.
 */
import { join } from "node:path";
import { describe, expect, it } from "bun:test";
import { freshEnv, gracefulStopSkipped } from "../scripts/matrix";

describe("the scaffold matrix", () => {
  it("gives an app a home and a temporary folder of its own under every system's names", () => {
    const home = join("matrix-home", "set");
    const env = freshEnv(home, "http://127.0.0.1:1/");
    expect(env.HOME).toBe(home);
    expect(env.USERPROFILE).toBe(home);
    for (const key of ["TMPDIR", "TEMP", "TMP"])
      expect(env[key], key).toBe(join(home, "tmp"));
    expect(env.BUN_CONFIG_REGISTRY).toBe("http://127.0.0.1:1/");
  });

  it("skips the graceful stop on Windows alone, saying why", () => {
    expect(gracefulStopSkipped("win32")).toBe(
      "SIGTERM does not exist on Windows",
    );
    expect(gracefulStopSkipped("linux")).toBeUndefined();
    expect(gracefulStopSkipped("darwin")).toBeUndefined();
    expect(gracefulStopSkipped()).toBe(
      process.platform === "win32"
        ? "SIGTERM does not exist on Windows"
        : undefined,
    );
  });
});
