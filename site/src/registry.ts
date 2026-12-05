/**
 * An npm registry on 127.0.0.1 for the run check (`src/pages.ts`): it answers
 * `@kingsleyweb/*` with this checkout's own packages, packed on first request,
 * and passes every other package through to npm. So a guide's
 * `bun add @kingsleyweb/bun-security`, run as written, installs the code the
 * guide documents, never the release on npm.
 *
 * Packing is `bun pm pack --ignore-scripts`: it resolves `workspace:` and
 * `catalog:` as a release does, without building `dts/`, which nothing run
 * needs. A tarball that still names either protocol is refused.
 */
import { mkdir, readdir } from "node:fs/promises";
import { join } from "node:path";
import {
  readPackedManifest,
  unresolvedProtocols,
} from "../../scripts/pack-guard";

/** The registry everything else comes from. */
export const UPSTREAM = "https://registry.npmjs.org";

/** A running registry. */
export interface LocalRegistry {
  /** Its address, ending in `/`, for `BUN_CONFIG_REGISTRY`. */
  url: string;
  /** The checkout's packages it has been asked for so far, by name. */
  packed: () => string[];
  /** Stops answering. The tarballs stay in the folder it was given. */
  stop: () => Promise<void>;
}

/** What {@link startRegistry} needs. */
export interface RegistryOptions {
  /** The checkout whose `packages/*` are served. */
  repo: string;
  /** An empty folder for the tarballs. */
  dir: string;
  /** Where other packages come from. Default {@link UPSTREAM}. */
  upstream?: string;
}

/** One packed package: its manifest as packed, and its tarball. */
interface Packed {
  manifest: Record<string, unknown> & { name: string; version: string };
  file: string;
  bytes: Uint8Array<ArrayBuffer>;
}

/** The checkout's packages, by name: `@kingsleyweb/bun-common` → its folder. */
async function workspacePackages(repo: string): Promise<Map<string, string>> {
  const found = new Map<string, string>();
  for (const entry of await readdir(join(repo, "packages"), {
    withFileTypes: true,
  })) {
    const folder = join(repo, "packages", entry.name);
    const manifest = Bun.file(join(folder, "package.json"));
    if (!entry.isDirectory() || !(await manifest.exists())) continue;
    const { name, private: hidden } = (await manifest.json()) as {
      name: string;
      private?: boolean;
    };
    if (!hidden) found.set(name, folder);
  }
  return found;
}

/** Packs one package into its own folder under `dir`. */
async function pack(folder: string, dir: string): Promise<Packed> {
  const into = join(dir, folder.replace(/^.*\//, ""));
  await mkdir(into, { recursive: true });
  const run = Bun.spawn(
    ["bun", "pm", "pack", "--ignore-scripts", "--quiet", "--destination", into],
    { cwd: folder, stdout: "pipe", stderr: "pipe" },
  );
  const [out, err, code] = await Promise.all([
    new Response(run.stdout).text(),
    new Response(run.stderr).text(),
    run.exited,
  ]);
  const files = (await readdir(into)).filter((name) => name.endsWith(".tgz"));
  if (code !== 0 || files.length !== 1)
    throw new Error(`bun pm pack in ${folder} failed: ${out}${err}`);
  const file = join(into, files[0]);
  const manifest = readPackedManifest(file) as Packed["manifest"];
  const unresolved = unresolvedProtocols(manifest);
  if (unresolved.length > 0)
    throw new Error(`${file} still names ${unresolved.join(", ")}`);
  return { manifest, file: files[0], bytes: await Bun.file(file).bytes() };
}

/** The registry's document for one package: the one version this checkout has. */
function metadata(packed: Packed, url: string) {
  const { manifest, bytes, file } = packed;
  const integrity = new Bun.CryptoHasher("sha512")
    .update(bytes)
    .digest("base64");
  const shasum = new Bun.CryptoHasher("sha1").update(bytes).digest("hex");
  return {
    name: manifest.name,
    "dist-tags": { latest: manifest.version },
    versions: {
      [manifest.version]: {
        ...manifest,
        _id: `${manifest.name}@${manifest.version}`,
        dist: {
          tarball: `${url}-/checkout/${encodeURIComponent(manifest.name)}/${file}`,
          integrity: `sha512-${integrity}`,
          shasum,
        },
      },
    },
  };
}

/** Starts the registry. Stop it when the runs are done. */
export async function startRegistry(
  options: RegistryOptions,
): Promise<LocalRegistry> {
  const upstream = options.upstream ?? UPSTREAM;
  const folders = await workspacePackages(options.repo);
  const packing = new Map<string, Promise<Packed>>();
  const packed = (name: string) => {
    let done = packing.get(name);
    if (!done) {
      done = pack(folders.get(name)!, options.dir);
      packing.set(name, done);
    }
    return done;
  };
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request): Promise<Response> {
      const address = new URL(request.url);
      const path = decodeURIComponent(address.pathname);
      const tarball = /^\/-\/checkout\/(@[^/]+\/[^/]+)\/([^/]+\.tgz)$/.exec(
        path,
      );
      if (tarball) {
        const [, name, file] = tarball;
        if (!folders.has(name)) return new Response(null, { status: 404 });
        const found = await packed(name);
        return found.file === file
          ? new Response(found.bytes, {
              headers: { "content-type": "application/octet-stream" },
            })
          : new Response(null, { status: 404 });
      }
      const name = path.slice(1);
      if (folders.has(name)) {
        try {
          return Response.json(
            metadata(await packed(name), `${address.origin}/`),
          );
        } catch (error) {
          return new Response(String(error), { status: 500 });
        }
      }
      // Ours are only ever this checkout's: a name it lacks is not on npm either.
      if (name.startsWith("@kingsleyweb/"))
        return new Response(null, { status: 404 });
      const answer = await fetch(
        `${upstream}${address.pathname}${address.search}`,
        {
          method: request.method,
          headers: {
            accept: request.headers.get("accept") ?? "application/json",
          },
          body:
            request.method === "GET" || request.method === "HEAD"
              ? undefined
              : await request.arrayBuffer(),
        },
      );
      // fetch has already decompressed the body, so its encoding headers are not passed on.
      return new Response(answer.body, {
        status: answer.status,
        headers: {
          "content-type":
            answer.headers.get("content-type") ?? "application/json",
        },
      });
    },
  });
  return {
    url: `http://127.0.0.1:${server.port}/`,
    packed: () =>
      [...packing.keys()].filter((name) => folders.has(name)).sort(),
    stop: () => server.stop(true),
  };
}
