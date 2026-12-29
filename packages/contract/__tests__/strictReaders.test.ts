/**
 * The readers the core walks a contract with instead of trusting its type:
 * `readError` for whatever a hook throws, `getContract` refusing what is not
 * a contract, `describeContract` and the guards refusing a declaration that
 * is not one, and `variants()` read by shape. Each refusal has a control
 * that passes.
 */
import { describe, expect, it } from "bun:test";
import { z } from "zod";
import { readError } from "../lib/readError";
import { createReceiver, createSender } from "../lib/guard";
import { describeContract } from "../lib/describe";
import { CONTRACT, isContract, variantsOf, VARIANTS } from "../lib/model";
import { stripProtoKeys } from "../lib/protoKeys";
import {
  attachContract,
  defineTransport,
  forwardContract,
  getContract,
  makeContract,
} from "../lib/transport";
import { createTestLogger } from "./testLogger";
import "reflect-metadata";

const jobs = defineTransport({
  name: "jobs",
  inbound: { parts: ["data"] },
  outbound: { key: "status", parts: ["result"] },
});

describe("readError", () => {
  it("returns an Error as it is", () => {
    const error = new TypeError("broke");
    expect(readError(error)).toBe(error);
  });

  it("wraps anything else, the value as its message and its cause", () => {
    for (const value of ["broke", 42, { code: "E" }, undefined, null]) {
      const error = readError(value);
      expect(error).toBeInstanceOf(Error);
      expect(error.message).toBe(String(value));
      expect(error.cause).toBe(value);
    }
  });

  it("wraps a value whose conversion to a string throws, with its typeof", () => {
    const bare: object = Object.create(null);
    const hostile = {
      toString(): string {
        throw new Error("no");
      },
    };
    expect(readError(bare).message).toBe("object");
    expect(readError(bare).cause).toBe(bare);
    expect(readError(hostile).message).toBe("object");
    expect(readError(Symbol("s")).message).toBe("Symbol(s)");
  });

  it("hands a failing onIssues hook's non-Error to the logger wrapped", () => {
    const { logger, events } = createTestLogger();
    const receive = createReceiver(
      jobs.contract({ inbound: { data: z.string() } }),
      "inbound",
      {
        policy: "warn",
        logger,
        onIssues: () => {
          // A hook that throws a string, which the log record gets wrapped.
          // eslint-disable-next-line @typescript-eslint/only-throw-error -- the case under test
          throw "hook broke";
        },
      },
    );
    receive({ data: 1 });
    const failed = events.find(
      (e) => e.message === "contract onIssues hook failed",
    );
    expect(failed?.error).toBeInstanceOf(Error);
    expect(failed?.error?.message).toBe("hook broke");
    expect(failed?.error?.cause).toBe("hook broke");
  });
});

describe("getContract reads what a carrier holds", () => {
  const contract = jobs.contract({ inbound: { data: z.string() } });

  it("returns a carried contract, by property and by metadata", () => {
    const handler = attachContract(() => {}, contract);
    expect(getContract(handler)).toBe(contract);
    const plain = {};
    Reflect.defineMetadata(CONTRACT, contract, plain);
    expect(getContract(plain)).toBe(contract);
  });

  it("returns undefined for a value under CONTRACT that is not a contract", () => {
    for (const stored of [
      "a string",
      { transport: { name: "x" } },
      { transport: { name: "x" }, def: {}, meta: {} },
    ]) {
      const carrier = {};
      Object.defineProperty(carrier, CONTRACT, { value: stored });
      expect(getContract(carrier)).toBeUndefined();
      const viaMetadata = {};
      Reflect.defineMetadata(CONTRACT, stored, viaMetadata);
      expect(getContract(viaMetadata)).toBeUndefined();
    }
  });

  it("forwards only a contract", () => {
    const fake = {};
    Object.defineProperty(fake, CONTRACT, { value: { not: "one" } });
    expect(getContract(forwardContract(() => {}, fake))).toBeUndefined();
    const real = attachContract(() => {}, contract);
    expect(getContract(forwardContract(() => {}, real))).toBe(contract);
  });

  it("isContract checks the transport, the declaration and the meta", () => {
    expect(isContract(contract)).toBe(true);
    const wrongWire = makeContract(
      { name: "x", wire: "yaml" as "json" },
      {},
      {},
    );
    expect(isContract(wrongWire)).toBe(false);
    expect(
      isContract(makeContract({ name: "x" }, {}, { name: 1 as never })),
    ).toBe(false);
  });
});

describe("a declaration that is not one is refused where it is read", () => {
  it("describeContract throws a TypeError naming the transport and side", () => {
    const broken = makeContract(jobs.spec, { inbound: { data: 5 } }, {});
    expect(() => describeContract(broken)).toThrow(
      'jobs inbound: "data" must be a Standard Schema or null',
    );
    const keyed = makeContract(jobs.spec, { outbound: { 200: "x" } }, {});
    expect(() => describeContract(keyed)).toThrow(
      'jobs outbound["200"]: expected an object of parts',
    );
  });

  it("the guards throw the same when compiled", () => {
    const broken = makeContract(jobs.spec, { inbound: { data: 5 } }, {});
    expect(() => createReceiver(broken, "inbound")).toThrow(
      'jobs inbound: "data" must be a Standard Schema or null',
    );
    expect(() => createSender(broken, "inbound")).toThrow(
      'jobs inbound: "data" must be a Standard Schema or null',
    );
  });

  it("control: a declaration made by contract() describes and compiles", () => {
    const fine = jobs.contract({
      inbound: { data: z.string() },
      outbound: { 200: { result: z.number() } },
    });
    expect(describeContract(fine).entries).toHaveLength(2);
    expect(createReceiver(fine, "inbound").checks).toBe(true);
  });
});

describe("variantsOf reads the declaration by shape", () => {
  const good = {
    variants: [{ name: "a", parts: {}, conditional: false }],
  };

  it("returns a well-formed declaration", () => {
    expect(variantsOf({ [VARIANTS]: good })).toBe(good);
  });

  it("ignores a malformed one", () => {
    for (const bad of [
      "x",
      { variants: "x" },
      { variants: [{ name: 1, parts: {}, conditional: false }] },
      { variants: [{ name: "a", parts: {}, conditional: "no" }] },
      { ...good, by: { part: "body", name: "kind", values: { a: 3 } } },
    ]) {
      expect(variantsOf({ [VARIANTS]: bad })).toBeUndefined();
    }
  });
});

describe("stripProtoKeys walks any value", () => {
  it("strips in an array's items and an object's members", () => {
    const value = JSON.parse(
      '[{"__proto__":{"x":1},"a":{"constructor":{"prototype":{}}}}]',
    );
    stripProtoKeys(value);
    expect(Object.hasOwn(value[0], "__proto__")).toBe(false);
    expect(Object.hasOwn(value[0].a, "constructor")).toBe(false);
  });

  it("control: leaves primitives and clean objects alone", () => {
    const clean = { a: [1, "b", { c: true }] };
    stripProtoKeys(clean);
    stripProtoKeys("text");
    stripProtoKeys(null);
    expect(clean).toEqual({ a: [1, "b", { c: true }] });
  });
});
