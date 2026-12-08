/**
 * An npm registry on 127.0.0.1 for the run check (`src/pages.ts`): it answers
 * `@kingsleyweb/*` with this checkout's own packages, packed on first request,
 * and passes every other package through to npm. So a guide's
 * `bun add @kingsleyweb/bun-security`, run as written, installs the code the
 * guide documents, never the release on npm.
 *
 * Packing is `bun pm pack --ignore-scripts`: it resolves `workspace:` and
 * `catalog:` as a release does, without building `dts/`, which nothing run
 * needs. A tarball that still names either protocol is refused. A package
 * that ships a built `dist/` (bun-ui's prebuilt dashboards) is built first
 * with its `build` script, as its `prepack` would, because its code reads
 * `dist/` at run time; a `dist/` the build made is removed after packing, so
 * the checkout is left as it was.
 */
import { mkdir, readdir, rm } from "node:fs/promises";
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

/** Runs a command in `cwd`, and its output and exit status. */
async function run(command: string[], cwd: string) {
  const child = Bun.spawn(command, { cwd, stdout: "pipe", stderr: "pipe" });
  const [out, err, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  return { out, err, code };
}

/** Whether a package ships a `dist/` its `build` script makes. */
export function buildsDist(manifest: {
  scripts?: Record<string, string>;
  files?: string[];
}): boolean {
  return (
    manifest.scripts?.build !== undefined &&
    (manifest.files ?? []).some((entry) => entry.replace(/\/$/, "") === "dist")
  );
}

/**
 * Packs one package into its own folder under `dir`, building its `dist/`
 * first when it ships one ({@link buildsDist}); `build: false` skips that,
 * for the test's negative control.
 */
export async function pack(
  folder: string,
  dir: string,
  { build = true }: { build?: boolean } = {},
): Promise<Packed> {
  const into = join(dir, folder.replace(/^.*\//, ""));
  await mkdir(into, { recursive: true });
  const source = (await Bun.file(join(folder, "package.json")).json()) as {
    scripts?: Record<string, string>;
    files?: string[];
  };
  const dist = join(folder, "dist");
  const building = build && buildsDist(source);
  // Only a dist/ this call makes is removed afterwards. Two runs packing the
  // same package of one checkout at once can race here; run them apart.
  const made =
    building &&
    !(await readdir(dist).then(
      () => true,
      () => false,
    ));
  try {
    if (building) {
      const built = await run(["bun", "run", "build"], folder);
      if (built.code !== 0)
        throw new Error(
          `bun run build in ${folder} failed: ${built.out}${built.err}`,
        );
    }
    return await packBuilt(folder, into);
  } finally {
    if (made) await rm(dist, { recursive: true, force: true });
  }
}

/** `bun pm pack` of a package whose files are ready. */
async function packBuilt(folder: string, into: string): Promise<Packed> {
  const { out, err, code } = await run(
    ["bun", "pm", "pack", "--ignore-scripts", "--quiet", "--destination", into],
    folder,
  );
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
