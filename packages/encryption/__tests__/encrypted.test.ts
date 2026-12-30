/** `encrypted()`: decrypt, then validate, wherever a Standard Schema goes. */
import type { Encrypted } from "../lib/index";
import type { EncryptedFields } from "../lib/server";
import type { StandardSchemaV1 } from "../lib/standardSchema";
import { BunHttpAdapter, createTestLogger, validate } from "@bunnery/common";
import { type } from "arktype";
import { describe, expect, it, spyOn } from "bun:test";
import * as v from "valibot";
import * as yup from "yup";
import { z } from "zod";
import { createEncryptor } from "../lib/index";
import { createDecryptor, encrypted } from "../lib/server";
import { pair } from "./helpers";

const keys = pair();
const encryptor = createEncryptor({ publicKeys: keys.publicKey });
const decryptor = createDecryptor({ keys: keys.privateKey });

/** Runs a schema. */
async function check<S extends StandardSchemaV1>(schema: S, value: unknown) {
  return schema["~standard"].validate(value);
}

const Profile = z.object({
  name: z.string(),
  card: z.string().min(12),
  pin: z.string().nullish(),
  address: z.object({ city: z.string(), street: z.string() }).optional(),
});
const schema = encrypted(decryptor, Profile, {
  fields: { card: "card", pin: "pin", "address.street": "street" },
});

describe("a whole value", () => {
  const Card = encrypted(decryptor, z.coerce.number().int(), {
    purpose: "count",
  });

  it("is decrypted, then validated and converted", async () => {
    const message = await encryptor.encrypt("42", { purpose: "count" });
    expect(await check(Card, message)).toEqual({ value: 42 });
    const bad = await encryptor.encrypt("x", { purpose: "count" });
    expect((await check(Card, bad)).issues).toHaveLength(1);
  });

  it("that does not decrypt is an issue", async () => {
    const message = await encryptor.encrypt("42", { purpose: "other" });
    expect(await check(Card, message)).toEqual({
      issues: [{ message: "The message was encrypted for another purpose" }],
    });
    expect(await check(Card, "42")).toEqual({
      issues: [{ message: "The value is not an encrypted message" }],
    });
  });
});

describe("fields", () => {
  it("are decrypted in place, and the caller's object is left alone", async () => {
    const value = {
      name: "Ada",
      card: await encryptor.encrypt("4242424242424242", { purpose: "card" }),
      address: {
        city: "Lagos",
        street: await encryptor.encrypt("1 Marina", { purpose: "street" }),
      },
    };
    const before = structuredClone(value);
    expect(await check(schema, value)).toEqual({
      value: {
        name: "Ada",
        card: "4242424242424242",
        address: { city: "Lagos", street: "1 Marina" },
      },
    });
    expect(value).toEqual(before);
  });

  it("sharing a parent are all decrypted", async () => {
    const both = encrypted(
      decryptor,
      z.object({ a: z.object({ b: z.string(), c: z.string() }) }),
      {
        fields: { "a.b": "b", "a.c": "c" },
      },
    );
    const a = {
      b: await encryptor.encrypt("B", { purpose: "b" }),
      c: await encryptor.encrypt("C", { purpose: "c" }),
    };
    expect(await check(both, { a })).toEqual({
      value: { a: { b: "B", c: "C" } },
    });
  });

  it("sent in plain text are refused, each at its path", async () => {
    expect(
      await check(schema, {
        name: "Ada",
        card: "4242424242424242",
        address: { city: "Lagos", street: "1 Marina" },
      }),
    ).toEqual({
      issues: [
        { message: "The value is not an encrypted message", path: ["card"] },
        {
          message: "The value is not an encrypted message",
          path: ["address", "street"],
        },
      ],
    });
  });

  it("absent or null are the inner schema's to judge", async () => {
    const card = await encryptor.encrypt("4242424242424242", {
      purpose: "card",
    });
    expect(await check(schema, { name: "Ada", card, pin: null })).toEqual({
      value: { name: "Ada", card: "4242424242424242", pin: null },
    });
    const missing = await check(schema, { name: "Ada" });
    expect(missing.issues!.map((issue) => issue.path)).toEqual([["card"]]);
    for (const value of [null, "x", [1]])
      expect((await check(schema, value)).issues).toHaveLength(1);
  });

  it("cannot be swapped for one another", async () => {
    const pin = await encryptor.encrypt("4242424242424242", { purpose: "pin" });
    const result = await check(schema, { name: "Ada", card: pin });
    expect(result.issues![0].message).toBe(
      "The message was encrypted for another purpose",
    );
  });

  it("work with valibot", async () => {
    const card = await encryptor.encrypt("4242", { purpose: "card" });
    const inner = v.object({ card: v.string() });
    const outer = encrypted(decryptor, inner, { fields: { card: "card" } });
    expect(await check(outer, { card })).toMatchObject({
      value: { card: "4242" },
    });
  });
});

describe("a shape the encrypted field cannot be found in", () => {
  const Card = z.object({ card: z.string() });

  it("is refused, not passed on with its plain text", async () => {
    const list = encrypted(decryptor, z.union([Card, z.array(Card)]), {
      fields: { card: "card" },
    });
    expect((await check(list, [{ card: "4242" }])).issues).toEqual([
      { message: expect.stringContaining("must be an object") },
    ]);
    const nested = encrypted(
      decryptor,
      yup.object({ address: yup.object({ street: yup.string() }).json() }),
      { fields: { "address.street": "street" } },
    );
    const address = JSON.stringify({ street: "1 Marina" });
    expect((await check(nested, { address })).issues).toEqual([
      {
        message: expect.stringContaining("must be an object"),
        path: ["address"],
      },
    ]);
  });
});

/** What a route with `schema` logs and answers, as in production, for a `body` it refuses. */
async function refused(body: StandardSchemaV1, value: unknown) {
  const { logger, events } = createTestLogger();
  const app = new BunHttpAdapter();
  app.setLogger(logger);
  app.post("/", validate({ body }), (_req, res) => res.end());
  const before = Bun.env.NODE_ENV;
  // Under "test", errors are not logged.
  Bun.env.NODE_ENV = "production";
  try {
    const response = await app.fetch("/", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(value),
    });
    expect(response.status).toBe(400);
    const answer = await response.text();
    return { answer, log: Bun.inspect(events, { depth: 20 }) };
  } finally {
    Bun.env.NODE_ENV = before;
  }
}

describe("a decrypted value the schema refuses", () => {
  const MARKER = "MARKER-4242-4242";
  const libraries = {
    zod: z.object({ name: z.string(), card: z.string().regex(/^\d+$/) }),
    "zod, with a message that quotes it": z
      .object({ name: z.string(), card: z.string() })
      .refine(() => false, { error: (issue) => JSON.stringify(issue.input) }),
    valibot: v.object({
      name: v.string(),
      card: v.pipe(v.string(), v.regex(/^\d+$/)),
    }),
    arktype: type({ name: "string", card: "string.digits" }),
    yup: yup.object({
      name: yup.string().required(),
      card: yup.number().required(),
    }),
  };

  it.each(Object.entries(libraries))(
    "is in no log, answer or error: %s",
    async (name, inner) => {
      const card = await encryptor.encrypt(MARKER, { purpose: "card" });
      const outer = encrypted(decryptor, inner as typeof libraries.zod, {
        fields: { card: "card" },
      });
      const result = await check(outer, { name: "Ada", card });
      expect(result.issues).toHaveLength(1);
      expect(Bun.inspect(result, { depth: 20 })).not.toContain(MARKER);
      if (!name.includes("quotes"))
        expect(result.issues![0].path).toEqual(["card"]);

      const seen = await refused(outer, { name: "Ada", card });
      expect(seen.log).toContain("Request validation failed");
      expect(seen.log).not.toContain(MARKER);
      expect(seen.answer).not.toContain(MARKER);
    },
  );

  it("negative control: decrypting in the schema by hand, the log has it", async () => {
    const naive: StandardSchemaV1 = {
      "~standard": {
        version: 1,
        vendor: "naive",
        validate: async (value) => {
          const { name, card } = value as { name: string; card: string };
          const plain = await decryptor.decrypt(card, { purpose: "card" });
          return libraries.arktype["~standard"].validate({ name, card: plain });
        },
      },
    };
    const card = await encryptor.encrypt(MARKER, { purpose: "card" });
    const seen = await refused(naive, { name: "Ada", card });
    expect(seen.log).toContain(MARKER);
  });

  it("negative control: the libraries alone do quote it", async () => {
    const quoting: string[] = [];
    for (const [name, inner] of Object.entries(libraries)) {
      const result = await check(inner, { name: "Ada", card: MARKER });
      if (Bun.inspect(result, { depth: 20 }).includes(MARKER))
        quoting.push(name);
    }
    expect(quoting).toContain("arktype");
    expect(quoting.length).toBeGreaterThanOrEqual(3);
  });

  it("is left out of a whole value's issues too", async () => {
    const outer = encrypted(decryptor, type("string.digits"), {
      purpose: "card",
    });
    const card = await encryptor.encrypt(MARKER, { purpose: "card" });
    const result = await check(outer, card);
    expect(result.issues).toHaveLength(1);
    expect(Bun.inspect(result, { depth: 20 })).not.toContain(MARKER);
  });

  /** Schemas that take the value somewhere else before they refuse it. */
  const moving = {
    "arktype, renamed": type({ card: "string" }).pipe(
      (o) => ({ number: o.card }),
      type({ number: "string.digits" }),
    ),
    "valibot, renamed": v.pipe(
      v.object({ card: v.string() }),
      v.transform((o) => ({ number: o.card })),
      v.object({ number: v.pipe(v.string(), v.digits()) }),
    ),
    "yup, compared with another field": yup.object({
      card: yup.number().required(),
      spend: yup.number().max(yup.ref("card")),
    }),
    "zod, quoted at another field": z
      .object({ card: z.string(), spend: z.string() })
      .superRefine((o, context) => {
        const message = `must equal ${o.card}`;
        context.addIssue({ code: "custom", path: ["spend"], message });
      }),
    "zod, used as a key": z.object({
      card: z
        .string()
        .transform((card) => ({ [card]: "x" }))
        .pipe(z.record(z.string(), z.literal("y"))),
    }),
    "a path its library splits": yup.object({ "ca[r]d": yup.number() }),
  };

  it.each(Object.entries(moving))(
    "is in no issue when the schema moves it: %s",
    async (name, inner) => {
      const field = name.includes("splits") ? "ca[r]d" : "card";
      const outer = encrypted(decryptor, inner as StandardSchemaV1, {
        fields: { [field]: "card" },
      });
      // The comparison is of numbers.
      const [secret, spend] = name.includes("compared")
        ? ["774242", "9999999"]
        : [MARKER, "1"];
      const card = await encryptor.encrypt(secret, { purpose: "card" });
      const result = await check(outer, { [field]: card, spend });
      expect(result.issues).toHaveLength(1);
      const text = Bun.inspect(result, { depth: 20 });
      expect(text).not.toContain(secret);
      // Nor the encrypted string, which would only fill the log.
      expect(text).not.toContain(card);
      // Negative control: given the plain value, the schema does say it.
      const bare = await check(inner as StandardSchemaV1, {
        [field]: secret,
        spend,
      });
      expect(Bun.inspect(bare, { depth: 20 })).toContain(secret);
    },
  );

  it("is not in what the schema throws, whose place is kept", async () => {
    const inner = z.object({
      card: z.string().transform((text) => new URL(text)),
    });
    const outer = encrypted(decryptor, inner, { fields: { card: "card" } });
    const card = await encryptor.encrypt(MARKER, { purpose: "card" });
    const caught = (error: unknown) => error as Error;
    const error = await check(outer, { card }).then(() => undefined, caught);
    expect(error?.message).toContain("The schema threw while checking");
    expect(error?.cause).toBeUndefined();
    expect(error?.stack).toContain("encrypted.test.ts");
    expect(Bun.inspect(error)).not.toContain(MARKER);
    const bare = await check(inner, { card: MARKER }).catch(caught);
    expect(Bun.inspect(bare)).toContain(MARKER);
  });

  it("is not in a stack somebody added a cause to", async () => {
    const inner = z.object({
      card: z.string().transform((text) => {
        const error = new Error("wrapped");
        error.stack += `\nCaused by: Error: no such card ${text}`;
        throw error;
      }),
    });
    const outer = encrypted(decryptor, inner, { fields: { card: "card" } });
    const card = await encryptor.encrypt(MARKER, { purpose: "card" });
    const error = (await check(outer, { card }).catch(
      (thrown: unknown) => thrown,
    )) as Error;
    expect(error.stack).toContain("encrypted.test.ts");
    expect(error.stack).not.toContain(MARKER);
  });

  it("does not reach the sent value through a schema that writes into it", async () => {
    interface Body {
      /** The encrypted field. */
      card: string;
      /** What the schema fills in. */
      billing: { ref?: string };
      /** What it adds to. */
      list: string[];
    }
    const inner: StandardSchemaV1<Body> = {
      "~standard": {
        version: 1,
        vendor: "writing",
        validate: (value) => {
          const body = value as Body;
          body.billing.ref ??= body.card;
          body.list.push(body.card);
          const path = ["billing", "ref"];
          return { issues: [{ message: `no ${body.billing.ref}`, path }] };
        },
      },
    };
    const outer = encrypted(decryptor, inner, { fields: { card: "card" } });
    const card = await encryptor.encrypt(MARKER, { purpose: "card" });
    const sent = { card, billing: {}, list: [] };
    const result = await check(outer, sent);
    expect(Bun.inspect(result, { depth: 20 })).not.toContain(MARKER);
    expect(sent).toEqual({ card, billing: {}, list: [] });
  });

  it("runs the schema again only for an issue that could be kept", async () => {
    let runs = 0;
    const inner = z
      .object({ name: z.string(), card: z.string().max(3) })
      .catchall(z.unknown().refine(() => ++runs > 0));
    const outer = encrypted(decryptor, inner, { fields: { card: "card" } });
    const card = await encryptor.encrypt(MARKER, { purpose: "card" });
    await check(outer, { name: "Ada", card, more: 1 });
    expect(runs).toBe(1);
    await check(outer, { name: 1, card, more: 1 });
    expect(runs).toBe(3);
  });

  it("takes a value nested deeper than the stack, or that holds itself", async () => {
    const card = await encryptor.encrypt("4242", { purpose: "card" });
    const outer = encrypted(decryptor, z.object({ card: z.string() }), {
      fields: { card: "card" },
    });
    let deep: unknown[] = [];
    for (let i = 0; i < 200_000; i++) deep = [deep];
    const body: Record<string, unknown> = { card, deep };
    body.self = body;
    expect(await check(outer, body)).toEqual({ value: { card: "4242" } });
  });

  it("does not cost the other fields their messages", async () => {
    const card = await encryptor.encrypt("4242", { purpose: "card" });
    const outer = encrypted(decryptor, libraries.zod, {
      fields: { card: "card" },
    });
    const result = await check(outer, { name: 1, card });
    expect(result.issues).toEqual([
      { message: expect.stringContaining("expected string"), path: ["name"] },
    ]);
    // Also beside a refused encrypted one, and for a field that is missing.
    const bad = await encryptor.encrypt(MARKER, { purpose: "card" });
    expect((await check(outer, { card: bad })).issues).toEqual([
      { message: expect.stringContaining("expected string"), path: ["name"] },
      {
        message: expect.stringContaining("reason is left out"),
        path: ["card"],
      },
    ]);
  });
});

describe("its types", () => {
  it("name the encrypted fields on the way in and the plain ones on the way out", () => {
    type In = StandardSchemaV1.InferInput<typeof schema>;
    type Out = StandardSchemaV1.InferOutput<typeof schema>;
    const card = "" as Encrypted<string>;
    const sent: In = {
      name: "Ada",
      card,
      pin: null,
      address: { city: "Lagos", street: card },
    };
    // @ts-expect-error a plain card does not compile
    const plain: In = { name: "Ada", card: "4242" };
    // @ts-expect-error nor does a plain street
    const street: In = { name: "", card, address: { city: "", street: "" } };
    const out: Out = { name: "Ada", card: "4242" };
    expect([sent, plain, street, out]).toHaveLength(4);
  });

  it("refuse a path the schema does not have", () => {
    // Named first, so each refused call fits on the line its directive
    // covers: TypeScript 6 reports a refused call at the call, 7 at the
    // argument.
    const Cards = z.object({ cards: z.array(z.string()) });
    const Dotted = z.object({ "a.b": z.string() });
    const made = [
      // @ts-expect-error misspelt
      encrypted(decryptor, Profile, { fields: { crad: "card" } }),
      // @ts-expect-error misspelt, inside an object
      encrypted(decryptor, Profile, { fields: { "address.stret": "s" } }),
      // @ts-expect-error into a list
      encrypted(decryptor, Cards, { fields: { "cards.0": "card" } }),
      // A schema whose input is unknown takes any path.
      encrypted(decryptor, z.any(), { fields: { card: "card" } }),
      encrypted(
        decryptor,
        z.union([z.object({ a: z.string() }), z.object({ b: z.string() })]),
        { fields: { a: "a", b: "b" } },
      ),
      // @ts-expect-error a key with a dot in its own name has no path
      encrypted(decryptor, Dotted, { fields: { "a.b": "x" } }),
    ];
    expect(made).toHaveLength(6);
  });

  it("take paths known only at run time, for any of the fields", async () => {
    const fields: EncryptedFields = { card: "card" };
    const wrap = <S extends StandardSchemaV1<{ card: string }>>(inner: S) =>
      encrypted(decryptor, inner, { fields });
    const outer = wrap(z.object({ card: z.string() }));
    const card = await encryptor.encrypt("4242", { purpose: "card" });
    const sent: StandardSchemaV1.InferInput<typeof outer> = { card };
    expect(await check(outer, sent)).toEqual({ value: { card: "4242" } });
  });
});

describe("its JSON Schema", () => {
  const target = { target: "draft-2020-12" } as const;

  it("describes what is sent on the way in, and the plain data on the way out", () => {
    const converter = schema["~standard"].jsonSchema!;
    const input = converter.input(target) as {
      properties: Record<string, Record<string, unknown>>;
    };
    expect(input.properties.card).toEqual({
      type: "string",
      contentEncoding: "base64url",
      description: "A value encrypted with the server's public key",
    });
    expect(input.properties.address.properties).toMatchObject({
      street: input.properties.card,
    });
    expect(input.properties.name).toEqual({ type: "string" });
    expect(converter.output(target)).toMatchObject({
      properties: { card: { type: "string", minLength: 12 } },
    });
  });

  it("keeps null, and follows references and alternatives", () => {
    const Address = z.object({ street: z.string() }).meta({ id: "Address" });
    const inner = z.object({
      pin: z.string().nullable(),
      home: Address,
      work: Address,
      other: z.object({ street: z.string() }).nullable(),
    });
    const outer = encrypted(decryptor, inner, {
      fields: { pin: "pin", "home.street": "s", "other.street": "s" },
    });
    const input = outer["~standard"].jsonSchema!.input(target) as {
      properties: Record<string, Record<string, unknown>>;
      $defs: Record<string, unknown>;
    };
    const text = { type: "string", contentEncoding: "base64url" };
    const { pin, home, work, other } = input.properties;
    expect(pin).toMatchObject({ anyOf: [text, { type: "null" }] });
    expect(home).toMatchObject({ properties: { street: text } });
    expect(other).toMatchObject({
      anyOf: [{ properties: { street: text } }, { type: "null" }],
    });
    // The one that is not encrypted still refers to the shared definition.
    expect(work).toHaveProperty("$ref");
    expect(JSON.stringify(input.$defs)).not.toContain("base64url");
  });

  it("ends for a schema that refers to itself", () => {
    const Person = z.object({
      card: z.string(),
      get parent() {
        return Person.optional();
      },
    });
    const outer = encrypted(decryptor, Person, { fields: { card: "card" } });
    const inputOf = outer["~standard"].jsonSchema!.input;
    expect(JSON.stringify(inputOf(target))).toContain("base64url");
    const loop = { anyOf: [{ $ref: "#" }, { properties: { card: {} } }] };
    const inner = {
      "~standard": {
        ...Person["~standard"],
        jsonSchema: { input: () => loop, output: () => loop },
      },
    };
    const looping = encrypted(decryptor, inner, { fields: { card: "card" } });
    expect(
      JSON.stringify(looping["~standard"].jsonSchema!.input(target)),
    ).toContain("base64url");
  });

  it("is absent when the inner schema has none", () => {
    const inner = v.object({ card: v.string() });
    const outer = encrypted(decryptor, inner, { purpose: "x" });
    expect("jsonSchema" in outer["~standard"]).toBe(
      "jsonSchema" in inner["~standard"],
    );
  });
});

describe("what it refuses", () => {
  it.each([
    [{}, "either purpose or fields"],
    [{ purpose: "x", fields: { a: "x" } }, "either purpose or fields"],
    [{ fields: {} }, "no fields"],
    [{ fields: { a: "" } }, "purpose must be"],
    [{ fields: { "a..b": "x" } }, "is not a field's name"],
    [{ fields: { address: "a", "address.street": "s" } }, "encrypted whole"],
    [{ fields: { "__proto__.b": "x" } }, "is not a field's name"],
  ])("%p", (options, message) => {
    expect(() =>
      encrypted(decryptor, Profile, options as { purpose: string }),
    ).toThrow(message);
  });

  it("so is one that fails with nothing to say", async () => {
    let answer = (): Promise<string> => Promise.resolve(keys.privateKey);
    const ring = createDecryptor({ keys: () => answer() });
    const inner = z.object({ card: z.string() });
    const outer = encrypted(ring, inner, { fields: { card: "card" } });
    const send = async (publicKeys: string) => {
      const purpose = { purpose: "card" };
      const card = await createEncryptor({ publicKeys }).encrypt("1", purpose);
      return check(outer, { card });
    };
    await send(keys.publicKey);
    // eslint-disable-next-line prefer-promise-reject-errors -- what a careless source does
    answer = () => Promise.reject();
    const later = performance.now() + 10_000;
    const clock = spyOn(performance, "now").mockImplementation(() => later);
    try {
      const other = pair("new").publicKey;
      const outcomeOf = await send(other).then(
        () => "an issue",
        () => "thrown",
      );
      expect(outcomeOf).toBe("thrown");
    } finally {
      clock.mockRestore();
    }
  });

  it("so is one that is down when a new key is first seen", async () => {
    let now = 1_000_000;
    const clock = spyOn(performance, "now").mockImplementation(() => now);
    try {
      let down = false;
      const ring = createDecryptor({
        keys: () => {
          if (down) throw new Error("the vault is down");
          return keys.privateKey;
        },
      });
      const inner = z.object({ card: z.string() });
      const outer = encrypted(ring, inner, { fields: { card: "card" } });
      const seal = (publicKeys: string) =>
        createEncryptor({ publicKeys }).encrypt("4242", { purpose: "card" });
      await check(outer, { card: await seal(keys.publicKey) });
      const card = await seal(pair("new").publicKey);
      // An unknown key, with the source up, is the sender's error.
      now += 10_000;
      expect((await check(outer, { card })).issues).toHaveLength(1);
      down = true;
      now += 10_000;
      // Twice: the second is inside the pause, and says the same.
      for (let i = 0; i < 2; i++)
        await expect(check(outer, { card })).rejects.toThrow(
          "the vault is down",
        );
    } finally {
      clock.mockRestore();
    }
  });

  it("a key source that is down is thrown, not a validation issue", async () => {
    const down = createDecryptor({
      keys: () => Promise.reject(new Error("the vault is down")),
    });
    const card = await encryptor.encrypt("4242", { purpose: "card" });
    await expect(
      check(encrypted(down, Profile, { fields: { card: "card" } }), { card }),
    ).rejects.toThrow("the vault is down");
  });
});

describe("in a @bunnery/common route", () => {
  it("gives the handler the plain body, typed", async () => {
    const app = new BunHttpAdapter();
    app.post("/profile", validate({ body: schema }), (req, res) => {
      const card: string = req.body.card;
      res.json({ last4: card.slice(-4) });
    });
    const post = (body: unknown): Promise<Response> =>
      app.fetch("/profile", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    const card = await encryptor.encrypt("4242424242421234", {
      purpose: "card",
    });
    const ok = await post({ name: "Ada", card });
    expect(await ok.json()).toEqual({ last4: "1234" });
    const refused = await post({ name: "Ada", card: "4242424242421234" });
    expect(refused.status).toBe(400);
  });
});
