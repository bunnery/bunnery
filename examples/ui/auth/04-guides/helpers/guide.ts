/**
 * Runs one of the documentation site's guides from its own files, as a
 * reader would: the guide's folder under `examples/docs/` copied whole, the
 * port `3000` it names replaced by a free one (as the site's page check
 * does), any bundle step it asks for made, and its `server.ts` (or
 * `main.ts`) started in a process of its own. Nothing else is changed, so
 * what the browser examples check is what the guide's reader runs.
 *
 * The copy lives under `examples/ui/node_modules/guide-runs/`, which no
 * linter, formatter or page check reads, and the packages resolve from the
 * repository's root `node_modules` as they do for the guide itself.
 */
import { cp, readdir, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import process from "node:process";
import { getPort } from "@bunnery/common";

/** `examples/docs/`, where the guides' files live. */
const DOCS = join(import.meta.dir, "..", "..", "..", "..", "docs");

/** Where the copies run, one folder per guide and process. */
const RUNS = join(
  import.meta.dir,
  "..",
  "..",
  "..",
  "node_modules",
  "guide-runs",
);

/** How a guide is run. */
export interface GuideOptions {
  /** The file the guide starts. Default `server.ts`. */
  entry?: string;
  /** A file the guide bundles for the browser into `public/` first, as `bun build <file> --outdir=public --minify` does. */
  bundle?: string;
  /** The guide's `tsconfig.json`, when its folder keeps the reader's copy under another name (`tsconfig.reader.json`). */
  tsconfig?: string;
}

/** A guide's server, running. */
export interface RunningGuide {
  /** The address the server listens on, `http://localhost:<port>`. */
  origin: string;
  /** The folder the copy runs in, where the guide's own files write (`last-link.txt`). */
  dir: string;
  /** The address the server printed on its `Open …` line. */
  opened: string;
  /** Everything the server has printed so far. */
  output: () => string;
  /** Stops the server and removes the copy; safe to call more than once. */
  stop: () => Promise<void>;
}

/** Starts the guide in `examples/docs/<path>`; throws, with its output, when it never says it is listening. */
export async function startGuide(
  path: string,
  options: GuideOptions = {},
): Promise<RunningGuide> {
  const port = await getPort();
  const dir = join(RUNS, `${path.replaceAll("/", "-")}-${process.pid}`);
  await rm(dir, { recursive: true, force: true });
  await cp(join(DOCS, path), dir, { recursive: true });
  if (options.tsconfig !== undefined) {
    await rename(join(dir, options.tsconfig), join(dir, "tsconfig.json"));
  }
  const files = await readdir(dir, { recursive: true });
  for (const file of files) {
    if (!/\.(?:tsx?|html)$/.test(file)) continue;
    const text = await Bun.file(join(dir, file)).text();
    await Bun.write(join(dir, file), text.replaceAll("3000", String(port)));
  }
  if (options.bundle !== undefined) {
    const built = await Bun.build({
      entrypoints: [join(dir, options.bundle)],
      outdir: join(dir, "public"),
      target: "browser",
      minify: true,
    });
    if (!built.success) {
      throw new AggregateError(built.logs, `${path}: the bundle failed`);
    }
  }

  const child = Bun.spawn(["bun", options.entry ?? "server.ts"], {
    cwd: dir,
    stdout: "pipe",
    stderr: "pipe",
  });
  let printed = "";
  const decoder = new TextDecoder();
  const read = async (stream: ReadableStream<Uint8Array>) => {
    for await (const chunk of stream) printed += decoder.decode(chunk);
  };
  void read(child.stdout);
  void read(child.stderr);

  let stopped = false;
  const stop = async () => {
    if (stopped) return;
    stopped = true;
    child.kill();
    await child.exited;
    await rm(dir, { recursive: true, force: true });
  };

  const deadline = Date.now() + 30_000;
  let opened: string | undefined;
  while (opened === undefined) {
    opened = /^Open (\S+)$/m.exec(printed)?.[1];
    if (opened !== undefined) break;
    if (child.exitCode !== null || Date.now() > deadline) {
      await stop();
      throw new Error(
        `${path}: the server never said it was listening:\n${printed}`,
      );
    }
    await Bun.sleep(25);
  }
  return {
    origin: `http://localhost:${port}`,
    dir,
    opened,
    output: () => printed,
    stop,
  };
}
