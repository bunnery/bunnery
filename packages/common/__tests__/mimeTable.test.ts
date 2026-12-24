import { describe, expect, it } from "bun:test";
import mime from "mime";
import {
  COMMON_MIME_TABLES,
  mimeExtensionOf,
  mimeTypeOf,
} from "../lib/utils/mimeTable";

/** mime's full tables, as its own tests read them. */
const state = (
  mime as unknown as {
    _getTestState: () => {
      types: Map<string, string>;
      extensions: Map<string, string>;
    };
  }
)._getTestState();

/** The entries of `table` whose value is not what `answer` gives for the key. */
function disagreements<V>(
  table: ReadonlyMap<string, V>,
  answer: (key: string) => V,
): string[] {
  return [...table]
    .filter(([key, value]) => answer(key) !== value)
    .map(([key]) => key);
}

/** Every spelling of an extension a caller may pass. */
function extensionInputs(ext: string): string[] {
  const upper = ext.toUpperCase();
  return [
    ext,
    upper,
    `.${ext}`,
    `a.${ext}`,
    `A.${upper}`,
    `dir/a.${ext}`,
    `dir\\a.${ext}`,
    `dir/${ext}`,
    `dir/.${ext}`,
    `${ext}.`,
    `a.b.${ext}`,
    `/${ext}`,
    ` ${ext}`,
  ];
}

/** Every spelling of a media type a caller may pass. */
function typeInputs(type: string): string[] {
  return [
    type,
    type.toUpperCase(),
    `${type}; charset=utf-8`,
    ` ${type} `,
    `${type};`,
    type.split("/")[1],
  ];
}

/** A seeded generator, so a failure can be replayed. */
function random(seed: number): () => number {
  let state = seed;
  return () => (state = (state * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
}

describe("the shared mime table", () => {
  it("each common entry is mime's own answer", () => {
    expect(
      disagreements(COMMON_MIME_TABLES.types, (key) => mime.getType(key)),
    ).toEqual([]);
    expect(
      disagreements(COMMON_MIME_TABLES.extensions, (key) =>
        mime.getExtension(key),
      ),
    ).toEqual([]);
    // The negative control: a wrong entry is caught.
    const planted = new Map(COMMON_MIME_TABLES.types).set("json", "text/json");
    expect(disagreements(planted, (key) => mime.getType(key))).toEqual([
      "json",
    ]);
  });

  it("answers as mime.getType for every extension mime knows, in every spelling", () => {
    let checked = 0;
    const wrong: string[] = [];
    for (const ext of state.types.keys()) {
      for (const input of extensionInputs(ext)) {
        checked++;
        if (mimeTypeOf(input) !== mime.getType(input)) {
          wrong.push(input);
        }
      }
    }
    expect(wrong).toEqual([]);
    expect(checked).toBeGreaterThan(10_000);
  });

  it("answers as mime.getExtension for every type mime knows, in every spelling", () => {
    const wrong: string[] = [];
    for (const type of state.extensions.keys()) {
      for (const input of typeInputs(type)) {
        if (mimeExtensionOf(input) !== mime.getExtension(input)) {
          wrong.push(input);
        }
      }
    }
    expect(wrong).toEqual([]);
  });

  it("answers as mime on random strings and the edge cases", () => {
    const edges = [
      "",
      ".",
      "..",
      "/",
      "\\",
      ";",
      " ",
      "a/",
      "a\\",
      "a.",
      ".a",
      "İ",
      "İ.json",
      "x/İ.JSON",
      "text/",
      "/html",
      "a;b/c",
      "\n.json",
    ];
    const next = random(Number(process.env.SEED ?? 7));
    const alphabet = "aj.s/\\;on Hx-+*Tİ";
    const inputs = [...edges];
    for (let i = 0; i < 20_000; i++) {
      let s = "";
      const length = Math.floor(next() * 9);
      for (let j = 0; j < length; j++) {
        s += alphabet[Math.floor(next() * alphabet.length)];
      }
      inputs.push(s);
    }
    const wrong = inputs.filter(
      (input) =>
        mimeTypeOf(input) !== mime.getType(input) ||
        mimeExtensionOf(input) !== mime.getExtension(input),
    );
    expect(wrong).toEqual([]);
  });

  it("answers the common names without loading mime, and loads it on a miss", async () => {
    const table = new URL("../lib/utils/mimeTable.ts", import.meta.url)
      .pathname;
    const general = new URL("../lib/utils/general.ts", import.meta.url)
      .pathname;
    const loaded = async (calls: string) => {
      const proc = Bun.spawn(
        [
          process.execPath,
          "-e",
          `const t = await import(${JSON.stringify(table)}); const g = await import(${JSON.stringify(general)}); ${calls}; console.log(Object.keys(require.cache).some((p) => p.includes("/node_modules/mime/")));`,
        ],
        { stdout: "pipe", stderr: "inherit" },
      );
      const out = (await new Response(proc.stdout).text()).trim();
      await proc.exited;
      return out;
    };
    expect(
      await loaded(
        `t.mimeTypeOf("json"); t.mimeTypeOf("a.HTML"); t.mimeTypeOf("unknown/x"); t.mimeExtensionOf("text/html; charset=utf-8"); t.mimeExtensionOf("json"); g.getMimeFromStr("json"); g.getMimeFromStr("text/plain"); g.isMime("application/x-www-form-urlencoded")`,
      ),
    ).toBe("false");
    // The control: a name outside the table loads mime's.
    expect(await loaded(`t.mimeTypeOf("docx")`)).toBe("true");
  });

  it("answers a repeated or uncommon input as mime does, past the remembered answers' bounds", () => {
    // Every extension mime knows, in several spellings, then types with
    // parameters: more distinct inputs than the remembered answers hold, two
    // passes, each input asked twice in a row, so both the first answer and
    // the remembered one are compared, as are inputs too long to be
    // remembered.
    const long = `${"x".repeat(200)}.mp4`;
    const types = [...state.types.keys()].flatMap((ext) => [
      ...extensionInputs(ext),
      `dir/${ext.toUpperCase()}`,
    ]);
    const extensions = [...state.extensions.keys()].flatMap((type) => [
      type,
      `${type}; charset=utf-8`,
      ` ${type.toUpperCase()} `,
    ]);
    expect(types.length + extensions.length).toBeGreaterThan(2_000);
    for (let pass = 0; pass < 2; pass++) {
      const wrongTypes = [...types, long, "", "a.", "a/b"].filter(
        (input) =>
          mimeTypeOf(input) !== mime.getType(input) ||
          mimeTypeOf(input) !== mime.getType(input),
      );
      const wrongExtensions = [...extensions, "", ";", "text"].filter(
        (input) =>
          mimeExtensionOf(input) !== mime.getExtension(input) ||
          mimeExtensionOf(input) !== mime.getExtension(input),
      );
      expect({ pass, wrongTypes, wrongExtensions }).toEqual({
        pass,
        wrongTypes: [],
        wrongExtensions: [],
      });
    }
  });
});
