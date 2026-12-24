/**
 * The query-string parse behind `req.query` and urlencoded bodies
 * (`lib/utils/queryString.ts`): array indices at or above the limit kept as
 * object keys, qs's answers at the edges, and the flat fast path and the
 * capped parse held to picoquery's answers on fuzzed input.
 */
import type {
  ArrayIndexLimit,
  QueryParseOptions,
} from "../lib/utils/queryString";
import { describe, expect, it } from "bun:test";
import { isDeepStrictEqual } from "node:util";
import { parse as picoquery } from "picoquery";
import { BunRouter } from "../lib";
import { BunRequest } from "../lib/BunRequest";
import {
  flatFastPathApplies,
  mayHoldCappedKey,
  mayHoldLargeIndex,
  mayStartNumber,
  parseCappedQuery,
  parseDefaultNestedQuery,
  parseDefaultQueryString,
  parseFlatQuery,
  parseNestedQuery,
  QUERY_ARRAY_LIMIT,
  URLENCODED_ARRAY_LIMIT,
} from "../lib/utils/queryString";
import { testServer } from "./helpers";

/** The options `req.query` parses with by default (`DEFAULT_PARSE_QUERY_OPTS`). */
const DEFAULTS: QueryParseOptions = Object.freeze({
  nesting: true,
  nestingSyntax: "js",
  arrayRepeat: true,
  arrayRepeatSyntax: "repeat",
});

/** A value as JSON, with each array's length and own keys shown. */
function shape(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) =>
    Array.isArray(item)
      ? { array: Object.assign({}, item), length: item.length }
      : item,
  );
}

/** A router that answers the shape of `req.query` and of `req.body`. */
function shapeRouter() {
  const router = new BunRouter();
  router.get("/query", (req, res) => {
    res.send(shape(req.query));
  });
  router.post("/form", (req, res) => {
    res.send(shape(req.body));
  });
  return router;
}

/** `body` posted as a urlencoded form to {@link shapeRouter}'s `/form`. */
function postForm(router: BunRouter, body: string) {
  return router.fetch("/form", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body,
  });
}

describe("array indices above the limit are kept as object keys", () => {
  it("in req.query, through the router", async () => {
    const router = new BunRouter();
    router.get("/len", (req, res) => {
      const { a } = req.query as { a?: unknown };
      res.json({ isArray: Array.isArray(a), a });
    });
    const response = await router.fetch("/len?a[99999999]=x");
    expect(await response.json()).toEqual({
      isArray: false,
      a: { "99999999": "x" },
    });
    // Negative control: picoquery alone builds the array.
    const raw = picoquery("a[99999999]=x", DEFAULTS).a as unknown[];
    expect(Array.isArray(raw)).toBe(true);
    expect(raw.length).toBe(100_000_000);
  });

  it("in a urlencoded body, through the router", async () => {
    const router = new BunRouter();
    router.post("/form", (req, res) => {
      const { a } = req.body as { a?: unknown };
      res.json({ isArray: Array.isArray(a), a });
    });
    const response = await postForm(router, "a[99999999]=x");
    expect(await response.json()).toEqual({
      isArray: false,
      a: { "99999999": "x" },
    });
  });

  it("answers a small response for a large index", async () => {
    const router = new BunRouter();
    router.get("/echo", (req, res) => {
      res.json(req.query);
    });
    const response = await router.fetch("/echo?a[29999999]=x");
    const text = await response.text();
    expect(text).toBe('{"a":{"29999999":"x"}}');
    // Negative control: picoquery's answer serialises to 30 million slots.
    expect((picoquery("a[29999999]=x", DEFAULTS).a as unknown[]).length).toBe(
      30_000_000,
    );
  });

  it("with the encoded and suffix spellings picoquery also reads as indices", async () => {
    const router = shapeRouter();
    for (const [query, expected] of [
      ["a%5B99999999%5D=x", '{"a":{"99999999":"x"}}'],
      ["a[%39%39]=x", '{"a":{"99":"x"}}'],
      ["a[b]99999999=x", '{"a":{"b":{"99999999":"x"}}}'],
      ["a.99999999]=x", '{"a":{"99999999":"x"}}'],
      ["a[0]=x&a.50=y", '{"a":{"0":"x","50":"y"}}'],
    ] as const) {
      const response = await router.fetch(`/query?${query}`);
      expect(await response.text(), query).toBe(expected);
    }
  });

  it("with parser options of the app's own, and through req.parseQuery()", () => {
    const req = BunRequest.init(
      new Request("http://h/?a[99]=x&a.99=y&b[99]=z"),
      testServer,
      { parseBody: false, parseQuery: { nestingSyntax: "index" } },
    ) as BunRequest;
    expect(shape(req.query)).toBe('{"a":{"99":"x"},"a.99":"y","b":{"99":"z"}}');
    expect(shape(req.parseQuery({ nestingSyntax: "dot" }))).toBe(
      '{"a[99]":"x","a":{"99":"y"},"b[99]":"z"}',
    );
    expect(shape(req.parseQuery({ decodeURIComponent: true }))).toBe(
      '{"a":{"99":{"array":{"0":"x","1":"y"},"length":2}},"b":{"99":"z"}}',
    );
  });
});

/**
 * qs 6.17.2's answers (what Express 5.3's extended query parser installs),
 * and ours for the same query string.
 */
const QS_EDGES: readonly (readonly [
  query: string,
  ours: string,
  why: string,
])[] = [
  [
    "a[19]=x",
    '{"a":{"array":{"19":"x"},"length":20}}',
    "the last index under the limit",
  ],
  ["a[20]=x", '{"a":{"20":"x"}}', "the limit itself is an object key"],
  ["a[0]=x&a[20]=y", '{"a":{"0":"x","20":"y"}}', "an array becomes an object"],
  ["a[0]=x&a[50]=y", '{"a":{"0":"x","50":"y"}}', "mixed, small index first"],
  ["a[50]=y&a[0]=x", '{"a":{"0":"x","50":"y"}}', "mixed, large index first"],
  [
    "a[]=x&a[]=y",
    '{"a":{"array":{"0":"x","1":"y"},"length":2}}',
    "`[]` appends",
  ],
  [
    "a[0][b]=1",
    '{"a":{"array":{"0":{"b":"1"}},"length":1}}',
    "nested under an index",
  ],
  ["a[25][b]=1", '{"a":{"25":{"b":"1"}}}', "nested under a large index"],
  [
    "a[0][b]=1&a[99][c]=2",
    '{"a":{"0":{"b":"1"},"99":{"c":"2"}}}',
    "nested, mixed",
  ],
  ["a[01]=x", '{"a":{"01":"x"}}', "a leading zero is not an index"],
  ["a[ 1]=x", '{"a":{" 1":"x"}}', "a space is not an index"],
  ["a[1e3]=x", '{"a":{"1e3":"x"}}', "an exponent is not an index"],
  ["a[-1]=x", '{"a":{"-1":"x"}}', "a negative number is not an index"],
  ["a[0x10]=x", '{"a":{"0x10":"x"}}', "a hex number is not an index"],
  [
    "a[0]=x&a=y",
    '{"a":{"array":{"0":"x","1":"y"},"length":2}}',
    "a repeat appends",
  ],
];

describe("qs's answers at the edges", () => {
  for (const [query, ours, why] of QS_EDGES) {
    it(`${query} (${why})`, async () => {
      const response = await shapeRouter().fetch(`/query?${query}`);
      expect(await response.text()).toBe(ours);
    });
  }

  it("negative control: picoquery alone differs on every capped case", () => {
    const capped = QS_EDGES.filter(([, ours]) => !ours.includes('"array"'));
    expect(capped.length).toBeGreaterThan(8);
    for (const [query, ours] of capped) {
      expect(shape(picoquery(query, DEFAULTS)), query).not.toBe(ours);
    }
  });

  // Where we keep picoquery's answer and qs 6.17 gives another.
  it("keeps 21 or more repeated values an array (qs 6.14.1+ makes an object)", async () => {
    const query = Array.from({ length: 25 }, (_, i) => `a=${i}`).join("&");
    const appended = Array.from({ length: 25 }, (_, i) => `b[]=${i}`).join("&");
    const response = await shapeRouter().fetch(`/query?${query}&${appended}`);
    const parsed = JSON.parse(await response.text()) as Record<
      string,
      { length: number }
    >;
    expect(parsed.a?.length).toBe(25);
    expect(parsed.b?.length).toBe(25);
  });

  it("keeps a sparse array under the limit sparse (qs compacts it)", async () => {
    const response = await shapeRouter().fetch("/query?a[1]=x&a[5]=y");
    expect(await response.text()).toBe(
      '{"a":{"array":{"1":"x","5":"y"},"length":6}}',
    );
  });
});

describe("the urlencoded limit: max(100, pairs), as body-parser gives qs", () => {
  it("keeps indices under 100 in an array", async () => {
    const response = await postForm(shapeRouter(), "a[99]=x");
    expect(await response.text()).toBe(
      '{"a":{"array":{"99":"x"},"length":100}}',
    );
  });

  it("keeps index 100 of a short form as an object key", async () => {
    const response = await postForm(shapeRouter(), "a[0]=x&a[100]=y");
    expect(await response.text()).toBe('{"a":{"0":"x","100":"y"}}');
  });

  it("keeps 150 indexed rows an array", async () => {
    const body = Array.from({ length: 150 }, (_, i) => `a[${i}]=v${i}`).join(
      "&",
    );
    const response = await postForm(shapeRouter(), body);
    const parsed = JSON.parse(await response.text()) as {
      a: { length: number };
    };
    expect(parsed.a.length).toBe(150);
  });

  it("negative control: the query string's limit is lower", async () => {
    const response = await shapeRouter().fetch("/query?a[99]=x");
    expect(await response.text()).toBe('{"a":{"99":"x"}}');
  });
});

/** A seeded PRNG (an LCG), so a failure names a reproducible seed. */
function lcg(seed: number) {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff;
    return state / 0x80000000;
  };
}

/** The pieces the fuzzed strings are made of. */
const TOKENS = [
  "a",
  "b",
  "k",
  "x",
  "=",
  "&",
  "+",
  "%20",
  "%",
  "%2",
  "%E2%82%AC",
  "%C3",
  "%FF",
  "%2B",
  "%3D",
  "%26",
  ".",
  "[",
  "]",
  "[]",
  "1",
  "0",
  "9",
  "19",
  "20",
  "21",
  "99",
  "100",
  "99999999",
  "01",
  " ",
  "-",
  "1e3",
  "0x1",
  "\u00A0",
  "%C2%A0",
  "%5B",
  "%5D",
  "%5b",
  "%5d",
  "%2E",
  "%2e",
  "%39",
  "%31%30",
  "%00",
  "%ED%A0%80",
  "%F0%9F%98%80",
  "%F4%90%80%80",
  "%C0%80",
  "é",
  "\u{1F600}",
  "__proto__",
  "constructor",
  "",
  ";",
];

/** `count` fuzzed query strings for `seed`. */
function generate(count: number, seed: number): string[] {
  const random = lcg(seed);
  const strings: string[] = [];
  for (let n = 0; n < count; n++) {
    const length = Math.floor(random() * 14);
    let text = "";
    for (let i = 0; i < length; i++) {
      text += TOKENS[Math.floor(random() * TOKENS.length)];
    }
    strings.push(text);
  }
  return strings;
}

/** Whether two parse results are the same: values, holes, keys and prototypes. */
function same(a: unknown, b: unknown): boolean {
  return (
    isDeepStrictEqual(a, b) &&
    Object.getPrototypeOf(a) === Object.getPrototypeOf(b)
  );
}

/** The inputs on which two parsers disagree. */
function differences(
  inputs: readonly string[],
  want: (input: string) => unknown,
  got: (input: string) => unknown,
): string[] {
  const out: string[] = [];
  for (const input of inputs) {
    if (!same(want(input), got(input))) {
      out.push(input);
    }
  }
  return out;
}

/** Whether picoquery reads a key as a number (and so builds an array for it). */
function isNumericKey(key: string): boolean {
  return Number(key) * 0 === 0 && !key.includes(".");
}

/** Whether a key is a plain index below `limit`. */
function isPlainIndex(key: string, limit: number): boolean {
  return /^(?:0|[1-9]\d*)$/.test(key) && Number(key) < limit;
}

/**
 * Whether some array in `value` holds a key the limit keeps out of arrays: a
 * numeric key that is not a plain index below `limit`.
 */
function holdsCappedKey(
  value: unknown,
  limit: number,
  seen = new Set<unknown>(),
): boolean {
  if (typeof value !== "object" || value === null || seen.has(value)) {
    return false;
  }
  seen.add(value);
  const keys = Object.keys(value);
  if (
    Array.isArray(value) &&
    keys.some((key) => isNumericKey(key) && !isPlainIndex(key, limit))
  ) {
    return true;
  }
  return keys.some((key) =>
    holdsCappedKey((value as Record<string, unknown>)[key], limit, seen),
  );
}

/** picoquery's own `numberKeyDeserializer` (not exported from its entry). */
function numberKeyDeserializer(key: string): PropertyKey {
  const asNumber = Number(key);
  return Number.isNaN(asNumber) ? key : asNumber;
}

/**
 * Whether picoquery, parsing `input`, reads any key the limit changes: a
 * numeric key that is not a plain index below `limit`. Where it reads none,
 * the capped parse must answer exactly as picoquery does.
 */
function readsCappedKey(
  input: string,
  options: QueryParseOptions,
  limit: number,
): boolean {
  const deserialize = options.keyDeserializer ?? ((key: string) => key);
  let capped = false;
  picoquery(input, {
    ...options,
    keyDeserializer: (key) => {
      const out = deserialize(key);
      const text = typeof out === "number" ? String(out) : out;
      if (
        typeof text === "string" &&
        isNumericKey(text) &&
        !isPlainIndex(text, limit)
      ) {
        capped = true;
      }
      return out;
    },
  });
  return capped;
}

/** The option sets the capped parse is checked under. */
const OPTION_SETS: readonly (readonly [
  name: string,
  options: QueryParseOptions,
])[] = [
  ["defaults", DEFAULTS],
  ["dot syntax", { ...DEFAULTS, nestingSyntax: "dot" }],
  ["index syntax", { ...DEFAULTS, nestingSyntax: "index" }],
  ["bracket repeats", { ...DEFAULTS, arrayRepeatSyntax: "bracket" }],
  ["no repeats", { ...DEFAULTS, arrayRepeat: false }],
  ["`;` delimiter", { ...DEFAULTS, delimiter: ";" }],
  ["number keys", { ...DEFAULTS, keyDeserializer: numberKeyDeserializer }],
  ["picoquery's own defaults", {}],
];

/** A fixed seed and one that changes from run to run (`QUERY_FUZZ_SEED` pins it). */
const SEEDS = [
  1,
  Number(process.env.QUERY_FUZZ_SEED ?? Math.floor(Math.random() * 0x7fffffff)),
];
const COUNT = Number(process.env.QUERY_FUZZ_COUNT ?? 15_000);
/** About 0.1-0.7 s a test alone; room for a loaded machine and `--parallel`. */
const FUZZ_TIMEOUT = 30_000;

describe("against picoquery, on fuzzed strings", () => {
  for (const seed of SEEDS) {
    const inputs = generate(COUNT, seed);

    it(
      `the flat fast path answers as picoquery does (seed ${seed})`,
      () => {
        let taken = 0;
        const bad: string[] = [];
        for (const input of inputs) {
          const flat = parseFlatQuery(input);
          if (flat === undefined) {
            continue;
          }
          taken++;
          if (!same(picoquery(input, DEFAULTS), flat)) {
            bad.push(input);
          }
        }
        expect(bad.slice(0, 5), `seed ${seed}`).toEqual([]);
        expect(taken).toBeGreaterThan(COUNT / 4);
      },
      FUZZ_TIMEOUT,
    );

    for (const [name, options] of OPTION_SETS) {
      it(
        `the capped parse answers as picoquery does where nothing is capped (${name}, seed ${seed})`,
        () => {
          const limit = QUERY_ARRAY_LIMIT.base;
          const uncapped = inputs.filter(
            (input) => !readsCappedKey(input, options, limit),
          );
          const bad = differences(
            uncapped,
            (input) => picoquery(input, options),
            (input) => parseCappedQuery(input, options, limit),
          );
          expect(bad.slice(0, 5), `seed ${seed}`).toEqual([]);
          const viaScan = differences(
            uncapped,
            (input) => picoquery(input, options),
            (input) => parseNestedQuery(input, options, QUERY_ARRAY_LIMIT),
          );
          expect(viaScan.slice(0, 5), `seed ${seed}`).toEqual([]);
          expect(uncapped.length).toBeLessThan(COUNT);
        },
        FUZZ_TIMEOUT,
      );

      it(
        `no array ever holds a capped key (${name}, seed ${seed})`,
        () => {
          for (const limit of [
            QUERY_ARRAY_LIMIT,
            URLENCODED_ARRAY_LIMIT,
          ] satisfies ArrayIndexLimit[]) {
            const bad = inputs.filter((input) =>
              holdsCappedKey(
                parseNestedQuery(input, options, limit),
                limit.base,
              ),
            );
            expect(bad.slice(0, 5), `seed ${seed}`).toEqual([]);
          }
          // Negative control: picoquery alone does build such arrays here.
          expect(
            inputs.some((input) =>
              holdsCappedKey(picoquery(input, options), QUERY_ARRAY_LIMIT.base),
            ),
          ).toBe(true);
        },
        FUZZ_TIMEOUT,
      );
    }
  }

  for (const seed of SEEDS) {
    const inputs = generate(COUNT, seed);
    for (const [syntax, bracket] of [
      ["repeat", false],
      ["bracket", true],
    ] as const) {
      it(
        `the default-options nested parse answers as the capped parse does (${syntax} repeats, seed ${seed})`,
        () => {
          const options: QueryParseOptions = {
            ...DEFAULTS,
            arrayRepeatSyntax: syntax,
          };
          for (const limit of [
            QUERY_ARRAY_LIMIT,
            URLENCODED_ARRAY_LIMIT,
          ] satisfies ArrayIndexLimit[]) {
            const max = (input: string) =>
              limit.perPair
                ? Math.max(limit.base, input.split("&").length)
                : limit.base;
            // Every input, capped keys included.
            const bad = differences(
              inputs,
              (input) => parseCappedQuery(input, options, max(input)),
              (input) => parseDefaultNestedQuery(input, bracket, limit, false),
            );
            expect(bad.slice(0, 5), `seed ${seed}`).toEqual([]);
            // Stopping at an encoded bracket, and only there.
            const stops: string[] = [];
            for (const input of inputs) {
              const stopped = parseDefaultNestedQuery(
                input,
                bracket,
                limit,
                true,
              );
              const encoded = /%5[bd]/i.test(input);
              if (
                encoded
                  ? stopped !== undefined
                  : !same(
                      stopped,
                      parseDefaultNestedQuery(input, bracket, limit, false),
                    )
              ) {
                stops.push(input);
              }
            }
            expect(stops.slice(0, 5), `seed ${seed}`).toEqual([]);
          }
        },
        FUZZ_TIMEOUT,
      );
    }
  }

  for (const seed of SEEDS) {
    const inputs = generate(COUNT, seed);

    it(
      `the flat fast path applies only where it answers as picoquery does, under each option set (seed ${seed})`,
      () => {
        for (const [name, options] of OPTION_SETS) {
          if (!flatFastPathApplies(options)) {
            continue;
          }
          const bad = inputs.filter((input) => {
            const flat = parseFlatQuery(input);
            return flat !== undefined && !same(picoquery(input, options), flat);
          });
          expect(bad.slice(0, 5), `${name}, seed ${seed}`).toEqual([]);
        }
        // The `bracket` syntax reads `[]` inside a value, so it stays out.
        expect(
          flatFastPathApplies({ ...DEFAULTS, arrayRepeatSyntax: "bracket" }),
        ).toBe(false);
      },
      FUZZ_TIMEOUT,
    );

    it(
      `the flat path hands over to the nested parse where it stops (seed ${seed})`,
      () => {
        let handedOver = 0;
        for (const limit of [
          QUERY_ARRAY_LIMIT,
          URLENCODED_ARRAY_LIMIT,
        ] satisfies ArrayIndexLimit[]) {
          const bad: string[] = [];
          // Each string alone, and after two flat pairs.
          for (const input of inputs.flatMap((one) => [
            one,
            `p=1&q=2&${one}`,
          ])) {
            const got = parseDefaultQueryString(input, limit);
            if (/%5[bd]/i.test(input)) {
              if (got !== undefined) {
                bad.push(input);
              }
              continue;
            }
            const firstPair = input.split("&")[0] ?? "";
            if (
              parseFlatQuery(input) === undefined &&
              parseFlatQuery(firstPair) !== undefined
            ) {
              handedOver++;
            }
            if (!same(parseNestedQuery(input, DEFAULTS, limit), got)) {
              bad.push(input);
            }
          }
          expect(bad.slice(0, 5), `seed ${seed}`).toEqual([]);
        }
        // Not vacuous: many strings stop after a flat pair or more.
        expect(handedOver).toBeGreaterThan(COUNT / 4);
      },
      FUZZ_TIMEOUT,
    );
  }

  it(
    "negative control: the nested-parse comparison catches a parser that ignores the limit",
    () => {
      const inputs = generate(COUNT, 1);
      expect(
        differences(
          inputs,
          (input) => parseCappedQuery(input, DEFAULTS, 20),
          (input) =>
            parseDefaultNestedQuery(
              input,
              false,
              { base: 1e9, perPair: false },
              false,
            ),
        ).length,
      ).toBeGreaterThan(100);
    },
    FUZZ_TIMEOUT,
  );

  it(
    "negative control: the comparison catches a parser that is off by one rule",
    () => {
      const inputs = generate(COUNT, 1).filter(
        (input) => parseFlatQuery(input) !== undefined,
      );
      // `+` left as it is, instead of read as a space.
      const wrong = (input: string) =>
        parseFlatQuery(input.replace(/\+/g, "%2B")) ??
        picoquery(input, DEFAULTS);
      expect(
        differences(inputs, (input) => picoquery(input, DEFAULTS), wrong)
          .length,
      ).toBeGreaterThan(100);
    },
    FUZZ_TIMEOUT,
  );

  for (const limit of [20, 100]) {
    it(
      `the regular-expression scan answers true wherever the loop does (limit ${limit})`,
      () => {
        const inputs = SEEDS.flatMap((seed) => generate(COUNT, seed));
        let flagged = 0;
        let cleared = 0;
        const missed: string[] = [];
        for (const input of inputs) {
          const quick = mayHoldCappedKey(input, 38, limit);
          if (mayHoldLargeIndex(input, 38, limit)) {
            flagged++;
            if (!quick) {
              missed.push(input);
            }
          }
          if (!quick) {
            cleared++;
          }
        }
        expect(missed.slice(0, 5)).toEqual([]);
        // Not vacuous: the loop flags some inputs, and the expression clears others.
        expect(flagged).toBeGreaterThan(COUNT / 20);
        expect(cleared).toBeGreaterThan(COUNT / 20);
      },
      FUZZ_TIMEOUT,
    );
  }

  it("the regular-expression scan at each limit's edge", () => {
    const at = (input: string, limit: number) => [
      mayHoldCappedKey(input, 38, limit),
      mayHoldLargeIndex(input, 38, limit),
    ];
    for (const [input, limit, expected] of [
      ["a[19]=x", 20, false],
      ["a[20]=x", 20, true],
      ["a[1][b]=x&c=1.5", 20, false],
      ["a[01]=x", 20, true],
      ["a[1x]=x", 20, true],
      ["a[ 1]=x", 20, true],
      ["a[-1]=x", 20, true],
      ["a.%31=x", 20, true],
      ["a[99]=x", 100, false],
      ["a[100]=x", 100, true],
      ["a[20]=x", 100, false],
    ] as const) {
      expect(at(input, limit), `${input} at ${limit}`).toEqual([
        expected,
        expected,
      ]);
    }
  });

  it("the scans know every character `Number()` reads past before a digit", () => {
    const missed: string[] = [];
    let numeric = 0;
    for (let c = 0; c <= 0xffff; c++) {
      if (c >= 0x30 && c <= 0x39) {
        continue;
      }
      const char = String.fromCharCode(c);
      // A key starting with this character that picoquery reads as a number.
      if (Number(`${char}1`) * 0 === 0 || Number(char) * 0 === 0) {
        numeric++;
        if (!mayStartNumber(c) || !mayHoldCappedKey(`a[${char}1]=x`, 38, 20)) {
          missed.push(c.toString(16));
        }
      }
    }
    expect(missed).toEqual([]);
    // Not vacuous: whitespace, `+`, `-` and `.` are among them.
    expect(numeric).toBeGreaterThan(20);
  });
});
