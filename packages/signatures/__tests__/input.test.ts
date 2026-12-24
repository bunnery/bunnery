/**
 * `Signature-Input`: reading (a strict RFC 8941 subset), writing, and a
 * seeded fuzz of both. The seed is printed; `SIGNATURES_FUZZ_SEED=<n>`
 * reproduces a run.
 */
import { describe, expect, it } from "bun:test";
import { parseSignatureInput, serializeSignatureInput } from "../lib";
import { parseDictionary } from "../lib/structured";

describe("parseSignatureInput", () => {
  it("reads each signature, by label, in order", () => {
    const inputs = parseSignatureInput(
      'sig1=("@method" "@target-uri");created=1700000000;expires=1700000060;nonce="n-1";keyid="k1";tag="partner", other=();alg="ed25519"',
    );
    expect([...inputs!.keys()]).toEqual(["sig1", "other"]);
    expect(inputs!.get("sig1")).toEqual({
      components: ["@method", "@target-uri"],
      params: {
        created: 1700000000,
        expires: 1700000060,
        nonce: "n-1",
        keyid: "k1",
        tag: "partner",
      },
      value:
        '("@method" "@target-uri");created=1700000000;expires=1700000060;nonce="n-1";keyid="k1";tag="partner"',
    });
    expect(inputs!.get("other")!.params).toEqual({ alg: "ed25519" });
  });

  it("keeps an unknown parameter in the value, and leaves it out of params", () => {
    const input = parseSignatureInput("s=();x-extra=?1;created=5")!.get("s")!;
    expect(input.params).toEqual({ created: 5 });
    expect(input.value).toBe("();x-extra;created=5");
  });

  it("serialises the value canonically, whatever spaces were sent", () => {
    expect(
      parseSignatureInput('s=(  "@method"   "@path" );created=1 ,  t=()')!.get(
        "s",
      )!.value,
    ).toBe('("@method" "@path");created=1');
  });

  const refused: [string, string][] = [
    [
      "an unclosed string (RFC 9421 erratum 8103)",
      'sig1=("@method" "@path);created=1',
    ],
    ["a line feed", 'sig1=("@method"\n"@path");created=1'],
    ["a carriage return in a string", 'sig1=("@me\rthod");created=1'],
    ["an integer of 16 digits", "sig1=();created=1234567890123456"],
    ["a decimal", "sig1=();created=1.5"],
    ["a non-ASCII string", 'sig1=();keyid="k\u00E9y"'],
    ["a trailing comma", "sig1=(),"],
    ["a label twice", "sig1=(), sig1=()"],
    ["a parameter twice", "sig1=();created=1;created=2"],
    ["five signatures", "a=(), b=(), c=(), d=(), e=()"],
    ["a token component", "sig1=(@method)"],
    ["an item, not a list", 'sig1="@method"'],
    ["a boolean member", "sig1"],
    ["created as a string", 'sig1=();created="1"'],
    ["keyid as an integer", "sig1=();keyid=1"],
    ["a component with parameters", 'sig1=("content-type";sf)'],
    ["an empty field", ""],
    ["an upper-case label", "Sig1=()"],
    ["a list not closed", 'sig1=("@method"'],
    ["text after the list", 'sig1=("@method")x'],
    ["a bad escape", 'sig1=("a\\b")'],
  ];
  for (const [what, field] of refused) {
    it(`refuses ${what}`, () => {
      expect(parseSignatureInput(field)).toBeUndefined();
    });
  }

  it("refuses a field over 8192 characters, and takes one at the limit", () => {
    const at = (length: number) =>
      `s=();nonce="${"n".repeat(length - 'z=();nonce=""'.length)}"`;
    expect(at(8192)).toHaveLength(8192);
    expect(parseSignatureInput(at(8192))).toBeDefined();
    expect(parseSignatureInput(at(8193))).toBeUndefined();
  });

  it("takes four signatures", () => {
    expect(parseSignatureInput("a=(), b=(), c=(), d=()")?.size).toBe(4);
  });

  it("negative control: RFC 8941 itself keeps the last of a repeated key, which this reader refuses", () => {
    // Where a generic reader would answer one member, this one answers none.
    expect(parseDictionary("a=1, a=2")).toBeUndefined();
    expect(parseDictionary("a=1, b=2")?.size).toBe(2);
  });
});

describe("serializeSignatureInput", () => {
  it("writes the member value, parameters in the order given", () => {
    expect(
      serializeSignatureInput({
        components: ["@method", "@target-uri", "content-digest"],
        params: {
          created: 1700000000,
          expires: 1700000300,
          nonce: "abc",
          keyid: "k1",
          tag: "partner",
        },
      }),
    ).toBe(
      '("@method" "@target-uri" "content-digest");created=1700000000;expires=1700000300;nonce="abc";keyid="k1";tag="partner"',
    );
    expect(
      serializeSignatureInput({ components: [], params: { keyid: 'a"b\\c' } }),
    ).toBe('();keyid="a\\"b\\\\c"');
  });

  const refused: [
    string,
    Parameters<typeof serializeSignatureInput>[0],
    string,
  ][] = [
    [
      "an upper-case component",
      { components: ["Content-Type"], params: {} },
      "is not a component name",
    ],
    [
      "a component twice",
      { components: ["@path", "@path"], params: {} },
      'the component "@path" is listed twice',
    ],
    [
      "@signature-params",
      { components: ["@signature-params"], params: {} },
      "may not be listed as a component",
    ],
    [
      "a negative time",
      { components: [], params: { created: -1 } },
      "the parameter created must be a whole number of seconds",
    ],
    [
      "a fractional time",
      { components: [], params: { expires: 1.5 } },
      "the parameter expires must be a whole number of seconds",
    ],
    [
      "a non-ASCII key id",
      { components: [], params: { keyid: "k\u00E9" } },
      "only printable ASCII",
    ],
    [
      "a key id that is not a string",
      { components: [], params: { keyid: 1 as unknown as string } },
      "the parameter keyid must be a string",
    ],
  ];
  for (const [what, input, message] of refused) {
    it(`refuses ${what}`, () => {
      expect(() => serializeSignatureInput(input)).toThrow(message);
    });
  }
});

describe("fuzz", () => {
  const seed = Number(
    process.env.SIGNATURES_FUZZ_SEED ?? Math.floor(Math.random() * 2 ** 31),
  );
  // eslint-disable-next-line no-console -- the seed is the reproduction of a failure
  console.log(
    `input.test.ts fuzz seed: ${seed} (SIGNATURES_FUZZ_SEED=${seed} reproduces it)`,
  );
  /** mulberry32: a small seeded generator. */
  let state = seed >>> 0;
  const random = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const pick = <T>(items: readonly T[]): T =>
    items[Math.floor(random() * items.length)];
  const NAMES = [
    "@method",
    "@target-uri",
    "@authority",
    "@path",
    "@query",
    "content-digest",
    "content-type",
    "authorization",
    "x-a.b_c",
  ];
  const PRINTABLE = Array.from({ length: 95 }, (_, i) =>
    String.fromCharCode(0x20 + i),
  );
  const text = (max: number) =>
    Array.from({ length: Math.floor(random() * max) }, () =>
      pick(PRINTABLE),
    ).join("");

  it("writes any valid input so that reading it gives it back", () => {
    for (let round = 0; round < 2000; round++) {
      const components = [
        ...new Set(
          Array.from({ length: Math.floor(random() * 6) }, () => pick(NAMES)),
        ),
      ];
      const params: Record<string, string | number> = {};
      if (random() < 0.8) params.created = Math.floor(random() * 2e9);
      if (random() < 0.6) params.expires = Math.floor(random() * 2e9);
      for (const key of ["nonce", "keyid", "alg", "tag"])
        if (random() < 0.5) params[key] = text(40);
      const value = serializeSignatureInput({ components, params });
      const read = parseSignatureInput(`sig${round % 7}=${value}`);
      expect(read?.get(`sig${round % 7}`)).toEqual({
        components,
        params,
        value,
      });
    }
  });

  it("answers a value or undefined for any damaged field, and never throws", () => {
    const valid =
      '("@method" "@target-uri" "content-digest");created=1700000000;expires=1700000300;nonce="abc";keyid="k1"';
    const noise = [
      ...PRINTABLE,
      "\n",
      "\r",
      "\t",
      "\u00E9",
      "\u0000",
      '"',
      "(",
      ")",
      ";",
      ",",
      "=",
      ":",
    ];
    for (let round = 0; round < 5000; round++) {
      let field = `sig1=${valid}`;
      for (let edits = 1 + Math.floor(random() * 3); edits > 0; edits--) {
        const at = Math.floor(random() * (field.length + 1));
        const roll = random();
        if (roll < 0.4)
          field = field.slice(0, at) + pick(noise) + field.slice(at);
        else if (roll < 0.8) field = field.slice(0, at) + field.slice(at + 1);
        else
          field =
            field.slice(0, at) +
            "9".repeat(Math.floor(random() * 20)) +
            field.slice(at);
      }
      let read: ReturnType<typeof parseSignatureInput>;
      expect(() => (read = parseSignatureInput(field))).not.toThrow();
      // Whatever it read writes back to a field that reads the same.
      for (const [label, input] of read ?? []) {
        expect(
          parseSignatureInput(`${label}=${input.value}`)?.get(label),
        ).toEqual(input);
      }
    }
  });
});
