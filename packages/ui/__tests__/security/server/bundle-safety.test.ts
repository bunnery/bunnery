/**
 * The security app's browser bundle carries nothing of the server: it
 * reaches @bunnery/security only through `./control/contract` (types and
 * constants), never the API, the store or `node:*`. Built for real,
 * unminified; a negative control proves the markers catch a value import of
 * the server side. The step-up page (#937) talks to its handler over HTTP
 * only: nothing of @bunnery/auth or better-auth reaches the bundle either.
 */
import { join } from "node:path";
import { describe, expect, it } from "bun:test";
import { buildAssets } from "../../../lib/kit/assets";
import { DEFAULT_ENTRY } from "../../../lib/security/assets";

/**
 * Why the control for a value import of @bunnery/auth cannot run on this
 * Bun, or `undefined`: below 1.5.0 a browser build refuses
 * `import process from "node:process"` even with `node:process` external
 * (oven-sh/bun#51904), so the build never reaches the markers the control
 * is about.
 */
const AUTH_CONTROL_SKIP =
  Bun.semver.order(Bun.version, "1.5.0") < 0
    ? `Bun ${Bun.version} refuses the build even with node:process external (oven-sh/bun#51904); 1.5.0 builds it`
    : undefined;

/** Text only server code contains. */
const SERVER_MARKERS: readonly RegExp[] = [
  /["'`](?:node|bun):[\w/]+["'`]/,
  /\bimport\.meta\.require\b/,
  /\bBun\.(?:serve|spawn|file|write|sql|redis|password)\b/,
  /\bBunRouter\b/,
  /\bConfigError\b/,
  /\bcreateSecurityApi\b/,
  /\bmemoryStore\b/,
  // A subpath of @bunnery/auth, as its server code names one in its own
  // messages: the package's bare name is also the sessions screen's advice
  // to the operator ("On @bunnery/auth, …"), which is not server code.
  /@bunnery\/auth\//,
  /\bbetter-auth\b/,
  /\bbetterAuth\b/,
  /\bsessionStepUp\b/,
];

/** The markers found in `code`. */
function serverMarkersIn(code: string): string[] {
  return SERVER_MARKERS.filter((marker) => marker.test(code)).map(
    (marker) => marker.source,
  );
}

describe("the security app's bundle", () => {
  it("has the config element's id and nothing of the server", async () => {
    const assets = await buildAssets({
      entry: DEFAULT_ENTRY,
      minify: false,
      sourcemap: "none",
    });
    const code = [...assets.files.values()]
      .filter((file) => file.name.endsWith(".js"))
      .map((file) => new TextDecoder().decode(file.body))
      .join("\n");
    expect(code.length).toBeGreaterThan(0);
    expect(code.includes("bun-security-ui-config")).toBe(true);
    // The step-up page is in the bundle: what it must not carry is checked.
    expect(code.includes("bun-security:step-up")).toBe(true);
    expect(serverMarkersIn(code)).toEqual([]);
  }, 60_000);

  it("negative control: a value import of the security API is caught", async () => {
    const result = await Bun.build({
      entrypoints: [
        join(import.meta.dir, "fixtures", "pkg", "server-import.ts"),
      ],
      target: "browser",
      throw: false,
    });
    if (!result.success) {
      expect(result.logs.length).toBeGreaterThan(0);
      return;
    }
    const code = (
      await Promise.all(result.outputs.map((output) => output.text()))
    ).join("\n");
    expect(serverMarkersIn(code).length).toBeGreaterThan(0);
  }, 60_000);

  it.skipIf(AUTH_CONTROL_SKIP !== undefined)(
    `negative control: a value import of bun-auth is caught${AUTH_CONTROL_SKIP === undefined ? "" : ` — SKIPPED: ${AUTH_CONTROL_SKIP}`}`,
    async () => {
      const result = await Bun.build({
        entrypoints: [
          join(import.meta.dir, "fixtures", "pkg", "auth-import.ts"),
        ],
        target: "browser",
        throw: false,
        // @bunnery/common's server code, which this import reaches, has
        // `import process from "node:process"`, which Bun's browser build
        // refuses (oven-sh/bun#51904); left external, the build goes on and
        // the markers are what is tested.
        external: ["node:process"],
      });
      // It builds: the markers, not a failed build, are what catch it.
      expect(result.success).toBe(true);
      const code = (
        await Promise.all(result.outputs.map((output) => output.text()))
      ).join("\n");
      expect(
        serverMarkersIn(code).filter((marker) => /auth/i.test(marker)),
      ).not.toEqual([]);
      expect(serverMarkersIn(code)).toContain("@bunnery\\/auth\\/");
    },
    60_000,
  );
});
