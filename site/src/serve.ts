/** Serves a built site as any plain web server would: files, and a 404 page. */
import { join } from "node:path";
import type { Files } from "./build";

/** Reads a built site back from its folder. */
export async function readFiles(folder: string): Promise<Files> {
  const files: Files = new Map();
  for await (const name of new Bun.Glob("**/*").scan({
    cwd: folder,
    dot: true,
  })) {
    const bytes = await Bun.file(join(folder, name)).bytes();
    const text = /\.(?:html|md|txt|xml|css|js|svg)$|^_/.test(name);
    files.set(name, text ? new TextDecoder().decode(bytes) : bytes);
  }
  return files;
}

/** The answer to one request. `/security` goes to `/security/`, as on every static host. */
export function answer(files: Files, request: Request): Response {
  const { pathname } = new URL(request.url);
  const path = decodeURIComponent(pathname).slice(1);
  const name = path === "" || path.endsWith("/") ? `${path}index.html` : path;
  const body = files.get(name);
  if (body === undefined && files.has(`${name}/index.html`))
    return new Response(null, {
      status: 301,
      headers: { location: `/${name}/` },
    });
  const found = body !== undefined;
  const type = Bun.file(found ? name : "404.html").type;
  return new Response((body ?? files.get("404.html")) as BodyInit, {
    status: found ? 200 : 404,
    headers: { "content-type": type },
  });
}
