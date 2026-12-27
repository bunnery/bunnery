/**
 * Bun.serve: a Response rebuilt from a string-backed Response's body, or a
 * string-backed Response whose `body` was read, is written as
 * `application/octet-stream` instead of the string's `text/plain`.
 *
 *   bun docs/bun-bugs/rebuilt-response-loses-body-type.ts
 *
 * Prints the served Content-Type of each variant. Exits 1 while the bug is
 * present, 0 once every variant keeps the string's type.
 */
import process from "node:process";

const variants: Record<string, () => Response> = {
  "new Response(string) (control)": () => new Response("hi"),
  "rebuilt from its body": () => {
    const source = new Response("hi");
    return new Response(source.body, { headers: source.headers });
  },
  "its body read, sent itself": () => {
    const source = new Response("hi");
    void source.body;
    return source;
  },
  "clone() (the workaround)": () => new Response("hi").clone(),
};

const names = Object.keys(variants);
const server = Bun.serve({
  port: 0,
  fetch: (request) =>
    variants[names[Number(new URL(request.url).pathname.slice(1))]!]!(),
});
let broken = false;
for (const [index, name] of names.entries()) {
  const response = await fetch(new URL(`/${index}`, server.url));
  const type = response.headers.get("content-type");
  await response.text();
  const ok = type === "text/plain;charset=utf-8";
  if (!ok) broken = true;
  console.log(`${ok ? "ok  " : "LOST"}  ${name.padEnd(32)} ${type}`);
}
server.stop(true);
console.log(`Bun ${Bun.version}: ${broken ? "present" : "fixed"}`);
process.exit(broken ? 1 : 0);
