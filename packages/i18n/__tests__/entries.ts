/**
 * The package's public entries, in one table the guards read: where each
 * one's source is, whether it is browser-safe, and the optional peers it may
 * load. `packaging.test.ts` holds `package.json` and `consumer-check.json` to
 * it; `browserSafety.test.ts` walks each entry's run-time imports against it.
 */

/** One public entry. */
export interface Entry {
  /** The `exports` key (`"."`, `"./http"`). */
  readonly key: string;
  /** Its source, relative to the package root. */
  readonly file: string;
  /** Whether it runs in a browser: no `node:*`, `bun` or server package in its graph. */
  readonly browser: boolean;
  /** The packages outside this one it may load at run time (its optional peers). */
  readonly peers: readonly string[];
}

/** Every public entry. A new `exports` key needs a row here. */
export const ENTRIES: readonly Entry[] = [
  { key: ".", file: "lib/index.ts", browser: true, peers: [] },
  // Server middleware, written in @bunnery/common's types.
  {
    key: "./http",
    file: "lib/http/index.ts",
    browser: false,
    peers: ["@bunnery/common"],
  },
  // The translator adapters: browser-safe code over fetch, no peer.
  { key: "./deepl", file: "lib/deepl/index.ts", browser: true, peers: [] },
  { key: "./llm", file: "lib/llm/index.ts", browser: true, peers: [] },
  // The React binding: browser-safe, React an optional peer.
  {
    key: "./react",
    file: "lib/react/index.ts",
    browser: true,
    peers: ["react"],
  },
  // The pseudo-locales: browser-safe, no peer.
  { key: "./pseudo", file: "lib/pseudo/index.ts", browser: true, peers: [] },
  // The test helpers: Bun only, for `bun:test`.
  { key: "./testing", file: "lib/testing/index.ts", browser: false, peers: [] },
];
