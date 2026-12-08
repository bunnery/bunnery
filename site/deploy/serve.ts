/**
 * Serves a built site from a server of your own: `bun deploy/serve.ts [dist] [port]`.
 * Files as they are, a real 301 for each moved page (read from the build's
 * `_redirects`), a 301 from `/a/b` to `/a/b/`, and `404.html` with a 404.
 * It needs only Bun and the `dist/` folder, so copy the two to the server.
 */
import { join, resolve } from "node:path";

/** Starts the server. `port` 0 picks a free one. */
export async function serveSite(
  dist: string,
  port = 3000,
): Promise<Bun.Server<undefined>> {
  const root = resolve(dist);
  const moved = new Map<string, string>();
  const rules = Bun.file(join(root, "_redirects"));
  if (await rules.exists())
    for (const line of (await rules.text()).split("\n")) {
      const [from, to] = line.trim().split(/\s+/);
      if (from?.startsWith("/") && to !== undefined) moved.set(from, to);
    }
  const go = (location: string) =>
    new Response(null, { status: 301, headers: { location } });
  return Bun.serve({
    port,
    async fetch(request) {
      const path = decodeURIComponent(new URL(request.url).pathname);
      const to = moved.get(path);
      if (to !== undefined) return go(to);
      const file = resolve(
        root,
        `.${path}`,
        path.endsWith("/") ? "index.html" : "",
      );
      if (file.startsWith(`${root}/`)) {
        if (await Bun.file(file).exists()) return new Response(Bun.file(file));
        if (
          !path.endsWith("/") &&
          (await Bun.file(join(file, "index.html")).exists())
        )
          return go(`${path}/`);
      }
      return new Response(Bun.file(join(root, "404.html")), {
        status: 404,
        headers: { "content-type": "text/html;charset=utf-8" },
      });
    },
  });
}

if (import.meta.main) {
  const server = await serveSite(
    Bun.argv[2] ?? join(import.meta.dir, "../dist"),
    Number(Bun.argv[3] ?? 3000),
  );
  console.log(`The site is at ${server.url}`);
}
