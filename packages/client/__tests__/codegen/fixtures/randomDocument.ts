/**
 * The format test's random documents (`../format.test.ts`): from one seed, an
 * OpenAPI document whose schemas nest the constructs the generator writes in
 * ways the fixed sweeps do not (an array with lengths around an enum around a
 * tuple, a checked array inside another, a lazy reference in a tuple), with
 * names and literals of every length, some of them quoted, accented or wide.
 * The same seed always gives the same document.
 */

/** Text a name or a literal sometimes holds: what must be quoted, escaped or measured. */
const ODD = ["'", '"', "é", "漢字", "🎉", " ", "-", "\\", "/", "$", "́"];

/** A component name longer than most lines leave room for. */
const LONG = "TheNameOfThisComponentIsLongerThanMostComponentsAreEver";

/** A small seeded generator of numbers in `[0, 1)` (mulberry32). */
function randomFrom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

/** The document `seed` gives. */
export function randomDocument(seed: number): object {
  const random = randomFrom(seed);
  const int = (min: number, max: number): number =>
    min + Math.floor(random() * (max - min + 1));
  const pick = <T>(items: readonly T[]): T => items[int(0, items.length - 1)];
  const list = <T>(min: number, max: number, make: () => T): T[] =>
    Array.from({ length: int(min, max) }, make);
  const maybe = (chance: number, keywords: object): object =>
    random() < chance ? keywords : {};
  const ref = (name: string): object => ({
    $ref: `#/components/schemas/${name}`,
  });
  const word = (max: number): string => {
    const letters = list(1, max, () => pick([..."abcdefghijklmnop"])).join("");
    const at = int(0, letters.length);
    return random() < 0.15
      ? letters.slice(0, at) + pick(ODD) + letters.slice(at)
      : letters;
  };
  const longOrShort = (): string => word(pick([4, 14, 30, 60]));
  const enumeration = (): object => ({
    type: "string",
    enum: list(1, 7, longOrShort),
  });

  const leaves: (() => object)[] = [
    () => ({
      type: "string",
      ...maybe(0.4, { minLength: int(1, 5) }),
      ...maybe(0.4, { maxLength: int(5, 5000) }),
      ...maybe(0.4, { pattern: `^${"[a-z]".repeat(int(1, 18))}$` }),
    }),
    () => ({
      type: "string",
      format: pick(["email", "uuid", "date-time", "date", "uri"]),
      ...maybe(0.4, { maxLength: 200 }),
    }),
    () => ({
      type: pick(["integer", "number"]),
      ...maybe(0.4, { minimum: int(0, 1e6) }),
      ...maybe(0.4, { maximum: int(1e6, 1e9) }),
    }),
    enumeration,
    () => ({ const: pick([word(90), 1, true, null]) }),
    () => ({ enum: [1, word(20), null, int(2, 9999)] }),
    () => ref(pick(["Base", "Node", "Tree", LONG])),
    () => ({}),
  ];
  const schema = (depth: number): object => {
    const child = (): object => schema(depth - 1);
    const array = (): object => ({
      type: "array",
      items: child(),
      ...maybe(0.5, { minItems: int(1, 3) }),
      ...maybe(0.4, { maxItems: int(3, 1e5) }),
    });
    const branches: (() => object)[] = [
      array,
      array,
      array,
      () => {
        const properties = Object.fromEntries(
          list(0, 4, () => [longOrShort(), child()] as const),
        );
        const required = Object.keys(properties).filter(() => random() < 0.5);
        return { type: "object", properties, required };
      },
      () => ({ type: "object", additionalProperties: child() }),
      () => ({ anyOf: list(2, 4, child) }),
      () => ({ allOf: list(2, 3, child) }),
      () => ({ anyOf: [child(), { type: "null" }] }),
      () => ({
        type: "array",
        prefixItems: list(1, 3, child),
        items: random() < 0.5 ? false : child(),
        ...maybe(0.5, { minItems: 1 }),
      }),
    ];
    return {
      ...pick(depth <= 0 || random() < 0.3 ? leaves : branches)(),
      ...maybe(0.08, { nullable: true }),
      ...maybe(0.08, { default: null }),
    };
  };

  const json = (value: object): object => ({
    "application/json": { schema: value },
  });
  return {
    openapi: "3.1.0",
    info: { title: "random", version: "1" },
    paths: Object.fromEntries(
      list(3, 3, () => `/${"segment".repeat(int(1, 7))}`).map((path, index) => [
        `${path}/${index}`,
        {
          post: {
            parameters: [{ name: word(40), in: "query", schema: schema(1) }],
            requestBody: { content: json(schema(3)) },
            responses: {
              "200": { description: "ok", content: json(schema(3)) },
            },
          },
        },
      ]),
    ),
    components: {
      schemas: {
        Base: { type: "object", properties: { id: { type: "string" } } },
        Node: {
          type: "object",
          properties: {
            self: ref("Node"),
            children: {
              type: "array",
              minItems: 1,
              items: { anyOf: [ref(LONG), enumeration()] },
            },
          },
        },
        [LONG]: {
          type: "object",
          properties: { node: ref("Node"), value: schema(1) },
        },
        // A component in a tuple of itself: a lazy reference beside other arguments.
        Tree: {
          type: "array",
          prefixItems: [enumeration()],
          items: ref("Tree"),
          minItems: 1,
        },
        ...Object.fromEntries(
          list(5, 5, () => schema(3)).map((value, index) => [
            `Schema${index}${"x".repeat(int(0, 40))}`,
            value,
          ]),
        ),
      },
    },
  };
}
