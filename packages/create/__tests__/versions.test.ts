/**
 * The versions a new app names: every `@bunnery/*` at this package's own
 * version, and each third party at a range the bunnery packages' peer
 * ranges accept.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "bun:test";
import { z } from "zod";
import { compose } from "../lib/compose";
import { resolveSelection } from "../lib/selection";
import { THIRD_PARTY } from "../lib/versions";
import { OPTION_SETS } from "../scripts/sets";

const PACKAGES = resolve(import.meta.dir, "../..");
const own = z
  .object({ version: z.string() })
  .parse(
    JSON.parse(readFileSync(join(PACKAGES, "create/package.json"), "utf8")),
  );

/** The parts of a bunnery package's manifest read here. */
const PeerManifest = z.object({
  name: z.string(),
  peerDependencies: z.record(z.string(), z.string()).optional(),
});

/** Every bunnery package's peer ranges, by peer name. */
const peerRanges = new Map<string, { from: string; range: string }[]>();
for (const dir of readdirSync(PACKAGES)) {
  const path = join(PACKAGES, dir, "package.json");
  if (!existsSync(path)) continue;
  const manifest = PeerManifest.parse(JSON.parse(readFileSync(path, "utf8")));
  for (const [peer, range] of Object.entries(manifest.peerDependencies ?? {})) {
    if (range.startsWith("workspace:")) continue;
    peerRanges.set(peer, [
      ...(peerRanges.get(peer) ?? []),
      { from: manifest.name, range },
    ]);
  }
}

/** The lowest version `range` (`^x.y.z`) allows. */
const floorOf = (range: string) => range.replace(/^[\^~]/, "");

/** The peer ranges `range` falls outside of. */
function outside(name: string, range: string): string[] {
  return (peerRanges.get(name) ?? [])
    .filter((peer) => !Bun.semver.satisfies(floorOf(range), peer.range))
    .map((peer) => `${peer.from} wants ${name} ${peer.range}`);
}

describe("versions", () => {
  it("names every bunnery package at this package's own version, in every set", () => {
    for (const set of OPTION_SETS) {
      const { manifest } = compose(resolveSelection(set), {
        name: "app",
        version: own.version,
        agentRules: true,
        env: false,
      });
      for (const [name, range] of Object.entries({
        ...manifest.dependencies,
        ...manifest.devDependencies,
      })) {
        if (name.startsWith("@bunnery/"))
          expect({ name, range }).toEqual({ name, range: `^${own.version}` });
      }
    }
  });

  it("names each third party at a range every bunnery peer range accepts", () => {
    for (const [name, range] of Object.entries(THIRD_PARTY)) {
      expect({ name, problems: outside(name, range) }).toEqual({
        name,
        problems: [],
      });
    }
  });

  it("negative control: a range below a peer's is caught", () => {
    expect(outside("zod", "^3.23.0")).not.toEqual([]);
  });
});
