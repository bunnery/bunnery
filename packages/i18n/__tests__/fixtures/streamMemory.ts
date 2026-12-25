/**
 * Run by `streamMemory.test.ts` in a process of its own: translates an
 * NDJSON file of English with a fake translator through a source's bulk
 * helper, sampling the process's memory as it goes, and prints one JSON
 * line: the peak resident memory above the start, and the translations'
 * count. `--buffered` reads the whole file into entries first, the shape
 * the stream exists to avoid: the negative control. `--result` only builds
 * the translations' object, line by line, with no instance: what holding
 * the translations alone costs, the yardstick.
 *
 *   bun __tests__/fixtures/streamMemory.ts <file> [--buffered | --result]
 */
import process from "node:process";
import { createI18n } from "../../lib/index";

const [file, mode] = process.argv.slice(2);
const buffered = mode === "--buffered";

Bun.gc(true);
const start = process.memoryUsage.rss();
let peak = start;
let batches = 0;
const sample = (): void => {
  const rss = process.memoryUsage.rss();
  if (rss > peak) peak = rss;
};

let count = 0;
if (mode === "--result") {
  const out: Record<string, string> = {};
  let pending = "";
  const decoder = new TextDecoder();
  for await (const chunk of Bun.file(file!).stream()) {
    pending += decoder.decode(chunk, { stream: true });
    let at = pending.indexOf("\n");
    while (at !== -1) {
      const entry = JSON.parse(pending.slice(0, at)) as {
        key: string;
        message: string;
      };
      out[entry.key] = `fr: ${entry.message}`;
      if (++count % 100_000 === 0) sample();
      pending = pending.slice(at + 1);
      at = pending.indexOf("\n");
    }
  }
  sample();
  console.log(JSON.stringify({ peak: peak - start, count }));
  process.exit(0);
}
const i18n = createI18n({
  messages: {
    fr: async (lang, { translate }) => {
      const english = buffered
        ? (await Bun.file(file!).text())
            .split("\n")
            .filter((line) => line !== "")
            .map((line) => JSON.parse(line) as { key: string; message: string })
        : Bun.file(file!).stream();
      sample();
      const out = await translate(english, lang);
      count = Object.keys(out).length;
      return out;
    },
  },
  translate: {
    name: "fake",
    translate: async (request) => `fr: ${request.enValue}`,
    translateMany: async (requests) => {
      if (++batches % 500 === 0) sample();
      return requests.map((request) => `fr: ${request.enValue}`);
    },
  },
  limits: { batchSize: 200, batchCharacters: 100_000, concurrency: 4 },
  cache: { timeoutMs: 600_000 },
});
await i18n.refresh("fr");
sample();
console.log(JSON.stringify({ peak: peak - start, count }));
i18n.close();
