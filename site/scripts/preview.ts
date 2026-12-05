/** `bun run preview`: serves `dist/` as any plain web server would. */
import { join } from "node:path";
import { answer, readFiles } from "../src/serve";

const files = await readFiles(join(import.meta.dir, "../dist"));
const server = Bun.serve({
  port: Number(Bun.env.PORT ?? 4321),
  fetch: (request) => answer(files, request),
});
console.log(`The built site is at ${server.url}`);
