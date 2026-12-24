/**
 * Differential tests: the built-in negotiation (`lib/utils/accepts.ts`) and
 * type matching (`lib/utils/typeIs.ts`) against the packages they replace,
 * `accepts` 2.0.0 (over `negotiator` 1.1.0, as Express 5 installs it) and
 * `type-is` 2.1.0, both devDependencies kept for this file alone.
 *
 * The seed is random per run and printed; `DIFF_SEED=<n>` replays one.
 */
import { describe, expect, it } from "bun:test";
import acceptsPackage from "accepts";
import { createRequire } from "node:module";
import typeIsPackage from "type-is";
import { accepts, typeIs } from "../lib/index";
import { mimeTypeOf } from "../lib/utils/mimeTable";

/** The mime-types accepts 2.0 itself looks shorthands up with (3.x, not the root's copy). */
const mimeTypes = createRequire(require.resolve("accepts"))("mime-types") as {
  types: Record<string, string>;
  lookup: (ext: string) => string | false;
};

/** Cases per fuzz: 50,000 by default, `DIFF_CASES=200000` for the full run. */
const CASES = Number(process.env.DIFF_CASES ?? 50_000);

const SEED = Number(
  process.env.DIFF_SEED ?? Math.floor(Math.random() * 2 ** 31),
);
// eslint-disable-next-line no-console -- the seed is the reproduction of a failure
console.log(
  `negotiation differential seed: ${SEED} (DIFF_SEED=${SEED} replays it)`,
);

/** A seeded generator. */
function random(seed: number): () => number {
  let state = seed;
  return () => (state = (state * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
}

const MEDIA = [
  "text/html",
  "application/json",
  "*/*",
  "text/*",
  "application/*",
  "image/webp",
  "application/xml",
  "TEXT/HTML",
  "text/plain",
  "application/vnd.api+json",
  "text/html;level=1",
  "text/html; charset=UTF-8",
  "application/json;charset=utf-8",
  "*/*;q=0",
  "foo",
  "",
  " ",
  "text/html;q=abc",
  'a/b;x="y,z"',
  "text/plain;format=flowed",
  "image/*;q=0.5",
  "application/json;q=0.001",
  "text/html;Q=0.2",
  "*/html",
  'text/html;a="q\\"x"',
  "text/html;a",
  "text/html;=x",
  "\ttext/plain\t",
  "text/html;level=1;level=2",
  "text /html",
  "İ/x",
  "text/html;LEVEL=1",
  "a/b;x=*",
];
const Q = [
  "",
  ";q=0.9",
  ";q=0.1",
  ";q=0",
  ";q=1",
  ";q=0.8",
  ";q=1.0",
  ";level=2;q=0.4",
  ";q=0.5;x=1",
  ";q=0.5;q=0.1",
  ";q=",
  ";q=Infinity",
  ";q=-1",
  ";q=1e-3",
  " ; q = 0.7 ",
  ';q="0.3"',
  ";Q=0.2",
];
const SEPARATORS = [",", ", ", " ,", ",,", " , "];
const OFFERS = [
  "json",
  "html",
  "text",
  "xml",
  "png",
  "application/json",
  "text/html",
  "text/plain",
  "application/*",
  "image/webp",
  "bogus",
  "text/html;level=1",
  "application/vnd.api+json",
  "+json",
  "TEXT/HTML",
  "text/plain;charset=utf-8",
  "text/html;LEVEL=1",
  "a/b;x=y",
  "*/*",
  "text/html;q=0.1",
  "",
  "csv",
  "a.json",
];
const REAL_ACCEPT = [
  "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
  "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8,application/signed-exchange;v=b3;q=0.7",
  "application/json",
  "*/*",
  "application/json, text/plain, */*",
  "text/html",
  undefined,
  "",
  "application/signed-exchange;v=b3;q=0.7,*/*;q=0.8",
  "image/avif,image/webp,*/*",
  "text/event-stream",
];

const CHARSETS = [
  "utf-8",
  "UTF-8",
  "iso-8859-1",
  "*",
  "",
  "utf-16",
  "Shift_JIS",
  "unicode-1-1",
  "a;b",
];
const ENCODINGS = [
  "gzip",
  "deflate",
  "br",
  "zstd",
  "identity",
  "*",
  "",
  "GZIP",
  "compress",
  "x-gzip",
];
const LANGUAGES = [
  "en",
  "en-US",
  "en-GB",
  "fr",
  "fr-CA",
  "*",
  "",
  "EN",
  "de-DE-1996",
  "zh-Hant-TW",
  "en-us",
  "-",
  "en-",
];
const TOKEN_Q = [
  "",
  ";q=0.9",
  ";q=0",
  ";q=1",
  ";q=0.5",
  ";q=",
  ";level=1",
  ";q=0.3;q=0.9",
  ";q=abc",
];

/** One random header built from `atoms`, each with a random parameter suffix. */
function header(
  next: () => number,
  atoms: readonly string[],
  qs: readonly string[],
): string {
  const pick = <T>(list: readonly T[]) =>
    list[Math.floor(next() * list.length)];
  const parts: string[] = [];
  const length = 1 + Math.floor(next() * 5);
  for (let i = 0; i < length; i++) {
    parts.push(pick(atoms) + pick(qs));
  }
  let text = parts.join(pick(SEPARATORS));
  if (next() < 0.05) {
    // Noise a parser has to survive: an unterminated quote, a stray `\`.
    text += pick(['"', "\\", ';"x', ",", ";", "=", '"a,b"']);
  }
  return text;
}

/** A random list of `count` picks from `atoms`. */
function offers(
  next: () => number,
  atoms: readonly string[],
  max: number,
): string[] {
  const length = 1 + Math.floor(next() * max);
  const list: string[] = [];
  for (let i = 0; i < length; i++) {
    list.push(atoms[Math.floor(next() * atoms.length)]);
  }
  return list;
}

/** The request-like object both sides read. */
function request(headers: Record<string, string | undefined>) {
  return { headers };
}

/**
 * Runs `cases` comparisons and returns the cases whose answers differ (the
 * first 10 in full, and the count).
 */
function compare<C>(
  cases: number,
  make: (next: () => number) => C,
  want: (input: C) => unknown,
  got: (input: C) => unknown,
): { count: number; first: unknown[] } {
  const next = random(SEED);
  const first: unknown[] = [];
  let count = 0;
  for (let k = 0; k < cases; k++) {
    const input = make(next);
    const expected = want(input);
    const actual = got(input);
    if (JSON.stringify(expected) !== JSON.stringify(actual)) {
      count++;
      if (first.length < 10) {
        first.push({ input, expected, actual });
      }
    }
  }
  return { count, first };
}

/**
 * Extensions mime 4 and mime-types 3 answer differently (each is an intended
 * difference of `req.accepts("<ext>")`, `req.is("<ext>")` and a body
 * parser's `type: "<ext>"` from what accepts and type-is answer).
 */
const KNOWN_TABLE_DIFFERENCES: string[] = [
  // mime answers application/octet-stream for these five, as mime-types 2
  // did; mime-types 3 has a specific type for each.
  "deb",
  "dll",
  "dmg",
  "exe",
  "iso",
  // mime-types 3.0.1 (the version accepts 2.0's lock here resolved)
  // answers application/mp4; mime, mime-types 2 and 3.0.2 answer video/mp4.
  "mp4",
  "mpg4",
  "msi",
];

/** accepts 2.0, the reference. */
const reference = (headers: Record<string, string | undefined>) =>
  acceptsPackage(request(headers) as never);

describe("accepts: the built-in negotiation answers as accepts 2.0", () => {
  it("types(list) on random Accept headers and offers", () => {
    const result = compare(
      CASES,
      (next) => ({
        accept:
          next() < 0.2
            ? REAL_ACCEPT[Math.floor(next() * REAL_ACCEPT.length)]
            : header(next, MEDIA, Q),
        offered: offers(next, OFFERS, 4),
      }),
      ({ accept, offered }) => reference({ accept }).types(offered),
      ({ accept, offered }) => accepts(request({ accept })).types(offered),
    );
    expect(result.first).toEqual([]);
    expect(result.count).toBe(0);
  }, 120_000);

  it("types() lists on random Accept headers", () => {
    const result = compare(
      CASES / 5,
      (next) => ({ accept: next() < 0.1 ? undefined : header(next, MEDIA, Q) }),
      ({ accept }) => reference({ accept }).types(),
      ({ accept }) => accepts(request({ accept })).types(),
    );
    expect(result.first).toEqual([]);
  });

  it("charsets, encodings and languages, listed and negotiated, on random headers", () => {
    const kinds = [
      ["accept-charset", CHARSETS, "charsets"],
      ["accept-encoding", ENCODINGS, "encodings"],
      ["accept-language", LANGUAGES, "languages"],
    ] as const;
    for (const [name, atoms, method] of kinds) {
      const result = compare(
        CASES / 2,
        (next) => ({
          value: next() < 0.1 ? undefined : header(next, atoms, TOKEN_Q),
          offered: next() < 0.2 ? [] : offers(next, atoms, 4),
        }),
        ({ value, offered }) => reference({ [name]: value })[method](offered),
        ({ value, offered }) =>
          accepts(request({ [name]: value }))[method](offered),
      );
      expect(result.first, method).toEqual([]);
    }
  }, 120_000);

  it("the realistic header and offer pairs", () => {
    const pairs: [string | undefined, string[]][] = [];
    for (const accept of REAL_ACCEPT) {
      for (const offered of [
        ["json"],
        ["html"],
        ["json", "html"],
        ["html", "json"],
        ["text/html", "application/json"],
        ["text", "html"],
        ["image/webp", "image/png"],
        ["xml", "json"],
        ["application/xml"],
        ["text/event-stream"],
      ]) {
        pairs.push([accept, offered]);
      }
    }
    for (const [accept, offered] of pairs) {
      expect(
        accepts(request({ accept })).types(offered),
        `${accept} ${offered.join(",")}`,
      ).toBe(reference({ accept }).types(offered));
    }
  });

  it("the harness catches a difference (negative control)", () => {
    // Our negotiation with `q` ignored must differ from accepts somewhere.
    const result = compare(
      2_000,
      (next) => ({
        accept: header(next, MEDIA, Q),
        offered: offers(next, OFFERS, 4),
      }),
      ({ accept, offered }) => reference({ accept }).types(offered),
      ({ accept, offered }) =>
        accepts(
          request({ accept: accept.replaceAll(/;\s*q\s*=/giu, ";x=") }),
        ).types(offered),
    );
    expect(result.count).toBeGreaterThan(0);
  });

  it("an extension is looked up in mime's table: the names that differ from mime-types", () => {
    // accepts and type-is look a shorthand up with mime-types; the built-in
    // ones with mime (the package's one table). These are every extension
    // the two tables answer differently, listed so a change is noticed.
    const extensions = new Set([...Object.keys(mimeTypes.types)]);
    const differ = [...extensions]
      .filter((ext) => (mimeTypeOf(ext) ?? false) !== mimeTypes.lookup(ext))
      .sort();
    expect(differ).toEqual(KNOWN_TABLE_DIFFERENCES);
  });
});

const VALUES = [
  "application/json",
  "application/json; charset=utf-8",
  "Application/JSON",
  " text/html ;q=1",
  "multipart/form-data; boundary=abc",
  "application/x-www-form-urlencoded",
  "application/vnd.api+json",
  "text/plain",
  "image/svg+xml",
  "garbage",
  "a/b/c",
  "text/",
  "/json",
  "application/ld+json;profile=x",
  "\ttext/xml\t",
  "application/json,text/html",
  'text/html; charset="utf;8"',
  `${"x".repeat(200)}/y`,
  "application/problem+json",
  "application/octet-stream",
  "text/plain+",
  "a/b+",
  "TEXT/PLAIN; CHARSET=UTF-8",
];
const TYPES = [
  "json",
  "html",
  "+json",
  "urlencoded",
  "multipart",
  "text/*",
  "*/*",
  "application/*",
  "application/json",
  "*/json",
  "xml",
  "svg",
  "bogus",
  "*/*+json",
  "image/*",
  "text/plain",
  "TEXT/plain",
  "application/*+json",
  "*/*+",
  "+",
  "*",
  "a.json",
  "text/plain+",
  "*+json",
];

describe("typeIs: the built-in matching answers as type-is 2.1", () => {
  /** type-is's answer, or `"throws"`. */
  const want = (run: () => unknown) => {
    try {
      return run();
    } catch {
      return "throws";
    }
  };

  it("is(value, types) on random values and expectations", () => {
    const result = compare(
      CASES,
      (next) => ({
        value: next() < 0.05 ? "" : VALUES[Math.floor(next() * VALUES.length)],
        types: offers(next, TYPES, 4).slice(0, Math.floor(next() * 4)),
      }),
      ({ value, types }) => want(() => typeIsPackage.is(value, types)),
      ({ value, types }) => typeIs.is(value, types),
    );
    expect(result.first).toEqual([]);
  }, 120_000);

  it("the request form, normalize and match", () => {
    for (const value of [...VALUES, undefined]) {
      for (const length of [undefined, "0", "12", "x"]) {
        const req = request({
          "content-type": value,
          "content-length": length,
        });
        for (const types of [
          [],
          ["json"],
          ["text/*", "json"],
          ["+json"],
          ["bogus"],
        ]) {
          expect(
            typeIs(req, types),
            `${value} ${length} ${types.join(",")}`,
          ).toBe(
            want(() => typeIsPackage(req as never, types)) as
              string | false | null,
          );
        }
      }
    }
    for (const type of TYPES) {
      expect(typeIs.normalize(type)).toBe(typeIsPackage.normalize(type));
      for (const actual of [
        "application/json",
        "text/plain",
        "application/vnd.api+json",
        "image/svg+xml",
        "a/b/c",
        "text",
        "a/+json",
      ]) {
        expect(
          typeIs.match(typeIs.normalize(type), actual),
          `${type} ${actual}`,
        ).toBe(typeIsPackage.match(typeIsPackage.normalize(type), actual));
      }
    }
  });

  it("answers false where type-is throws: a Content-Type whose media type is empty", () => {
    for (const value of ["; charset=utf-8", " ", "\t;x"]) {
      expect(want(() => typeIsPackage.is(value, ["json"]))).toBe("throws");
      expect(typeIs.is(value, ["json"])).toBe(false);
    }
  });
});
