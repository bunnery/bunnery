// #1494: a mounted router failed to register on Windows, where `node:path`'s
// `join` put `\` between a mount and its routes.
import { describe, expect, it } from "bun:test";
import { posix, win32 } from "node:path";
import { fileURLToPath } from "node:url";
import { BunRouter } from "../lib/BunRouter";
import { compileRoutePath, PathSyntaxError } from "../lib/utils/expressPath";
import { joinMountPath } from "../lib/utils/mountPath";

/**
 * What the join answered on Linux and macOS before it was pinned to POSIX,
 * where `node:path`'s `join` already was POSIX's: [mount, sub, joined].
 */
const JOINED: readonly (readonly [string, string, string])[] = [
  ["/auth", "/", "/auth/"],
  ["/auth", "", "/auth"],
  ["/auth", "/sign-up", "/auth/sign-up"],
  ["/auth/", "/x", "/auth/x"],
  ["/auth/", "/", "/auth/"],
  ["/auth//", "x", "/auth/x"],
  ["//a//b", "//c//", "/a/b/c/"],
  ["/a", "../b", "/b"],
  ["/a/b", "../../..", "/"],
  ["/a", "./b/.", "/a/b"],
  ["/a", ".", "/a"],
  ["/a", "..", "/"],
  ["/", "/", "/"],
  ["/", "", "/"],
  ["/a", "/x/", "/a/x/"],
  ["/a", "/x//", "/a/x/"],
  ["/a", "*", "/a/*"],
  ["/a", "/:id", "/a/:id"],
  ["/a", "/:id?", "/a/:id?"],
  ["/a", "/(.*)", "/a/(.*)"],
  ["/a", "/:id(\\d+)", "/a/:id(\\d+)"],
  ["/a/:org", "/users/:id", "/a/:org/users/:id"],
  ["auth", "x", "auth/x"],
];

/** Mounts `/auth` in a fresh process with the mount join swapped (see the fixture). */
async function mountWith(join: "posix" | "win32"): Promise<string> {
  const fixture = fileURLToPath(
    new URL("./fixtures/mount-path/system-join.ts", import.meta.url),
  );
  const proc = Bun.spawn([process.execPath, fixture, join], {
    stdout: "pipe",
    stderr: "inherit",
  });
  const out = (await new Response(proc.stdout).text()).trim();
  await proc.exited;
  return out;
}

/** The join as it was: the system's `join`, here Windows'. */
function joinedOnWindowsBefore(mount: string, sub: string): string {
  if (sub.startsWith("{")) {
    return mount.replace(/\/+$/, "") + sub;
  }
  return win32.join(mount, sub);
}

describe("joinMountPath", () => {
  it("joins as it did on POSIX systems: slashes collapse, . and .. resolve, a trailing slash stays", () => {
    for (const [mount, sub, joined] of JOINED) {
      expect(joinMountPath(mount, sub), `${mount} + ${sub}`).toBe(joined);
      expect(joinMountPath(mount, sub), `${mount} + ${sub}`).toBe(
        posix.join(mount, sub),
      );
    }
  });

  it("appends a path that starts with { as it is", () => {
    expect(joinMountPath("/api", "{/*rest}")).toBe("/api{/*rest}");
    expect(joinMountPath("/api//", "{/*rest}")).toBe("/api{/*rest}");
    expect(joinMountPath("/api", "{/:id}")).toBe("/api{/:id}");
  });

  it("puts / between segments on every system, where Windows' join put \\", () => {
    // The negative control: the system's join, on Windows, as it was.
    expect(joinedOnWindowsBefore("/auth", "/")).toBe("\\auth\\");
    expect(joinedOnWindowsBefore("/a", "/:id(\\d+)")).toBe("\\a\\:id(\\d+)");
    expect(() => compileRoutePath("\\auth\\", { end: true })).toThrow(
      PathSyntaxError,
    );
    for (const [mount, sub, joined] of JOINED) {
      const windows = joinedOnWindowsBefore(mount, sub);
      if (windows !== joined) {
        expect(joinMountPath(mount, sub), `${mount} + ${sub}`).not.toBe(
          windows,
        );
      }
      if (!sub.includes("\\")) {
        expect(joinMountPath(mount, sub)).not.toContain("\\");
      }
    }
    expect(
      compileRoutePath(joinMountPath("/auth", "/"), { end: true }),
    ).toBeDefined();
  });

  it("is what a mounted router's routes answer at", async () => {
    const auth = new BunRouter();
    auth.get("/", (_req, res) => res.send("root"));
    auth.get("/sign-up", (_req, res) => res.send("sign-up"));
    auth.get("/:id(\\d+)", (req, res) => res.send(`id ${req.params.id}`));
    const app = new BunRouter();
    app.use("/auth", auth);

    expect(await (await app.fetch("/auth/")).text()).toBe("root");
    expect(await (await app.fetch("/auth/sign-up")).text()).toBe("sign-up");
    expect(await (await app.fetch("/auth/42")).text()).toBe("id 42");
    expect((await app.fetch("/auth/abc")).status).toBe(404);
  });

  it("is the join BunRouter mounts with: Windows' join there fails as it did on Windows", async () => {
    // The negative control: with the module swapped for the system join on
    // Windows, use() throws the error Windows gave; swapped for POSIX's, it
    // mounts. Both only hold while BunRouter joins through the module.
    expect(await mountWith("win32")).toStartWith(
      "threw Unexpected end after \\ at index 6: \\auth\\",
    );
    expect(await mountWith("posix")).toBe("mounted 200");
  });
});
