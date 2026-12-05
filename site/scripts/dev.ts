/** `bun run dev`: the site on your computer. A page you save shows at once in the browser. */
import { watch } from "node:fs";
import { join } from "node:path";
import { buildSite } from "../src/build";
import { answer } from "../src/serve";

const home = join(import.meta.dir, "..");
let files = await buildSite();
let build = Date.now();
let readers: ReadableStreamDefaultController<string>[] = [];

// A browser that reconnects after a restart hears a new number, and reloads too.
const RELOAD = `<script>{let n;new EventSource("/_reload").onmessage=({data})=>{if(n&&n!==data)location.reload();n=data}}</script>`;

const server = Bun.serve({
  port: Number(Bun.env.PORT ?? 4321),
  idleTimeout: 0,
  fetch(request) {
    if (new URL(request.url).pathname === "/_reload") {
      let own: ReadableStreamDefaultController<string>;
      return new Response(
        new ReadableStream<string>({
          start(controller) {
            own = controller;
            readers.push(controller);
            controller.enqueue(`data: ${build}\n\n`);
          },
          cancel() {
            readers = readers.filter((reader) => reader !== own);
          },
        }),
        { headers: { "content-type": "text/event-stream" } },
      );
    }
    const response = answer(files, request);
    return response.headers.get("content-type")?.startsWith("text/html")
      ? new HTMLRewriter()
          .on("body", {
            element: (body) => void body.append(RELOAD, { html: true }),
          })
          .transform(response)
      : response;
  },
});
console.log(`The site is at ${server.url}`);

let timer: Timer | undefined;
const rebuild = async () => {
  try {
    const start = performance.now();
    files = await buildSite();
    build = Date.now();
    for (const reader of readers) reader.enqueue(`data: ${build}\n\n`);
    console.log(`Built again in ${Math.round(performance.now() - start)} ms`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
  }
};
// `bun --watch` restarts this program when the site's own code changes.
for (const folder of ["content", "public", "src/browser"])
  watch(join(home, folder), { recursive: true }, () => {
    clearTimeout(timer);
    timer = setTimeout(() => void rebuild(), 50);
  });
