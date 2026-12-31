/**
 * Mounts a router with the mount join swapped for the one `BunRouter` had
 * before 4.4.0, `node:path`'s `join` (here Windows', `path.win32.join`), and
 * prints what `use()` did: `mounted <status>` or `threw <message>`. The
 * negative control of `mountPath.test.ts`: `BunRouter` must join through
 * `lib/utils/mountPath.ts` for the swap to reach it.
 */
import { plugin } from "bun";

const join = process.argv[2] === "win32" ? "win32" : "posix";

plugin({
  name: "system-join",
  setup(build) {
    build.onLoad({ filter: /[\\/]utils[\\/]mountPath\.ts$/ }, () => ({
      loader: "ts",
      contents: `import { ${join} } from "node:path";
export function joinMountPath(mount: string, sub: string): string {
  if (sub.startsWith("{")) return mount.replace(/\\/+$/, "") + sub;
  return ${join}.join(mount, sub);
}`,
    }));
  },
});

const { BunRouter } = await import("../../../lib/BunRouter");
const auth = new BunRouter();
auth.get("/", (_req, res) => res.send("root"));
const app = new BunRouter();
try {
  app.use("/auth", auth);
  const res = await app.fetch("/auth/");
  process.stdout.write(`mounted ${res.status}\n`);
} catch (error) {
  process.stdout.write(
    `threw ${error instanceof Error ? error.message : String(error)}\n`,
  );
}
