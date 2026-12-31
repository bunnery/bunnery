/**
 * An npm registry on 127.0.0.1 for the checks that install the packages as
 * a user would: the site's run check (`site/src/pages.ts`) and the scaffold
 * matrix (`packages/create/scripts/matrix.ts`). It answers `@bunnery/*`
 * and bunnery's unscoped names ({@link OWN_NAMES}) with this checkout's own
 * packages, packed on first request, and passes every other package through
 * to npm. So a guide's `bun add @bunnery/security`, or `bun create bunnery`,
 * run as written, installs the code of this checkout, never the release on
 * npm.
 *
 * Packing is `bun pm pack --ignore-scripts`: it resolves `workspace:` and
 * `catalog:` as a release does, without building `dts/`, which nothing run
 * needs. A tarball that still names either protocol is refused. A package
 * that ships a built `dist/` (@bunnery/ui's prebuilt dashboards) is built first
 * with its `build` script, as its `prepack` would, because its code reads
 * `dist/` at run time; a `dist/` the build made is removed after packing, so
 * the checkout is left as it was. With `declarations`, the same goes for
 * `dts/`, for a check that type-checks an app against the packages.
 */
import { mkdir, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import process from "node:process";
import { readPackedManifest, unresolvedProtocols } from "../pack-guard";

/**
 * The unscoped names bunnery publishes. Like `@bunnery/*`, they are only
 * ever this checkout's: one it does not have yet answers 404, never npm's.
 */
export const OWN_NAMES: readonly string[] = ["create-bunnery"];

/** Whether `name` is one of bunnery's, served only from the checkout. */
export function isOwnName(name: string): boolean {
  return name.startsWith("@bunnery/") || OWN_NAMES.includes(name);
}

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
  /**
   * Build each package's `dts/` before packing, as its `prepack` would
   * ({@link shipsDeclarations}). Default false: nothing run needs them, but
   * an app's type check does. Without them its checker reads the packages'
   * `lib/` sources under the app's own options, which a release never
   * asks it to.
   */
  declarations?: boolean;
}

/** One packed package: its manifest as packed, and its tarball. */
interface Packed {
  manifest: Record<string, unknown> & { name: string; version: string };
  file: string;
  bytes: Uint8Array<ArrayBuffer>;
}

/** The checkout's packages, by name: `@bunnery/common` → its folder. */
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

/** Whether a package ships a `dts/` its `build:types` script makes. */
export function shipsDeclarations(manifest: {
  scripts?: Record<string, string>;
  files?: string[];
}): boolean {
  return (
    manifest.scripts?.["build:types"] !== undefined &&
    (manifest.files ?? []).some((entry) => entry.replace(/\/$/, "") === "dts")
  );
}

/** Runs `bun run <script>` in `folder` when `wanted`, and removes `output` afterwards if the run made it. */
async function withBuilt<T>(
  folder: string,
  script: string,
  output: string,
  wanted: boolean,
  then: () => Promise<T>,
): Promise<T> {
  // Only an output this call makes is removed afterwards. Two runs packing
  // the same package of one checkout at once can race here; run them apart.
  const made =
    wanted &&
    !(await readdir(output).then(
      () => true,
      () => false,
    ));
  try {
    if (wanted) {
      const built = await run([process.execPath, "run", script], folder);
      if (built.code !== 0)
        throw new Error(
          `bun run ${script} in ${folder} failed: ${built.out}${built.err}`,
        );
    }
    return await then();
  } finally {
    if (made) await rm(output, { recursive: true, force: true });
  }
}

/**
 * A package folder's own name, the last segment of its path, with `/` or `\`
 * before it: the path is the system's (`D:\a\bunnery\packages\common` on
 * Windows), and a `/`-only split kept the whole of a Windows path.
 */
export function folderName(folder: string): string {
  return folder.replace(/^.*[\\/]/, "");
}

/**
 * Packs one package into its own folder under `dir`, building its `dist/`
 * first when it ships one ({@link buildsDist}), and with `declarations` its
 * `dts/` ({@link shipsDeclarations}); `build: false` skips the `dist/`, for
 * the test's negative control.
 */
export async function pack(
  folder: string,
  dir: string,
  {
    build = true,
    declarations = false,
  }: { build?: boolean; declarations?: boolean } = {},
): Promise<Packed> {
  const into = join(dir, folderName(folder));
  await mkdir(into, { recursive: true });
  const source = (await Bun.file(join(folder, "package.json")).json()) as {
    scripts?: Record<string, string>;
    files?: string[];
  };
  return withBuilt(
    folder,
    "build",
    join(folder, "dist"),
    build && buildsDist(source),
    () =>
      withBuilt(
        folder,
        "build:types",
        join(folder, "dts"),
        declarations && shipsDeclarations(source),
        () => packBuilt(folder, into),
      ),
  );
}

/** `bun pm pack` of a package whose files are ready. */
async function packBuilt(folder: string, into: string): Promise<Packed> {
  const { out, err, code } = await run(
    [
      process.execPath,
      "pm",
      "pack",
      "--ignore-scripts",
      "--quiet",
      "--destination",
      into,
    ],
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
      done = pack(folders.get(name)!, options.dir, {
        declarations: options.declarations ?? false,
      });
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
      const tarball =
        /^\/-\/checkout\/((?:@[^/]+\/)?[^/@][^/]*)\/([^/]+\.tgz)$/.exec(path);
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
      if (isOwnName(name)) return new Response(null, { status: 404 });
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
