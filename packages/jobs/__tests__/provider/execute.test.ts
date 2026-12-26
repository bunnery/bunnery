import type {
  ExecuteFacet,
  TransportCapabilities,
} from "../../lib/provider/index";
import { describe, expect, it } from "bun:test";
import {
  executeReadiness,
  providerSecrets,
  registeredProvider,
} from "../../lib/provider/configure";
import {
  ConfigError,
  defineComputeProvider,
  exchangeTransport,
  toStandardSchema,
} from "../../lib/provider/index";

/**
 * The execute facet's definition side: the registration check, the
 * exchange helper, and how a configured provider builds the facet, sync and
 * async.
 */

/** A complete exchange capability set. */
const CAPABILITIES: TransportCapabilities = {
  binding: "acme",
  shape: "exchange",
  direction: "forward",
  streaming: false,
  duplex: false,
  ordered: true,
  reliable: true,
  flowControl: true,
  maxFrameBytes: 1_000,
  maxMessageBytes: 1_000,
  encoding: "text",
  confidential: true,
  resumable: false,
  maxDurationMs: 60_000,
};

/** A send that never runs in these tests. */
const send = async (): Promise<Response> => new Response(null);

/** Configures a provider whose execute facet is `facet`. */
function configure(facet: unknown) {
  return defineComputeProvider({
    name: "@acme/execute-test",
    version: "1.0.0",
    kind: "acme",
    apiVersion: { core: "0.1", execute: "0.1" },
    execute: () => facet as ExecuteFacet,
  })();
}

describe("exchangeTransport", () => {
  it("fills the exchange's shared fields", () => {
    const facet = exchangeTransport({
      binding: "acme-invoke",
      maxDurationMs: 900_000,
      maxMessageBytes: 6_000_000,
      maxConcurrency: 10,
      send,
    });
    expect(facet.capabilities).toEqual({
      binding: "acme-invoke",
      shape: "exchange",
      direction: "forward",
      streaming: false,
      duplex: false,
      ordered: true,
      reliable: true,
      flowControl: true,
      maxFrameBytes: 6_000_000,
      maxMessageBytes: 6_000_000,
      encoding: "text",
      confidential: false,
      resumable: false,
      maxDurationMs: 900_000,
      maxConcurrency: 10,
    });
    expect(facet.send).toBe(send);
    expect(Object.isFrozen(facet)).toBe(true);
    expect(Object.isFrozen(facet.capabilities)).toBe(true);
  });

  it("refuses a bad binding or limit", () => {
    expect(() =>
      exchangeTransport({
        binding: "Acme Invoke",
        maxDurationMs: 1,
        maxMessageBytes: 1,
        send,
      }),
    ).toThrow(/needs a binding of 1-32 lowercase letters/);
    expect(() =>
      exchangeTransport({
        binding: "acme",
        maxDurationMs: 0,
        maxMessageBytes: 1,
        send,
      }),
    ).toThrow(/needs maxDurationMs, a positive whole number/);
    expect(() =>
      exchangeTransport({
        binding: "acme",
        maxDurationMs: 1,
        maxMessageBytes: 1,
        maxConcurrency: 1.5,
        send,
      }),
    ).toThrow(/maxConcurrency that is not a positive whole number/);
  });
});

describe("the registration check", () => {
  it("accepts a whole exchange facet, and builds it at configure", () => {
    const configured = configure({ capabilities: CAPABILITIES, send });
    expect(configured.execute?.capabilities.binding).toBe("acme");
    expect(configured.summon).toBeUndefined();
    expect(registeredProvider(configured)?.identity.name).toBe(
      "@acme/execute-test",
    );
  });

  it("refuses an exchange without send, or with a session member", () => {
    expect(() => configure({ capabilities: CAPABILITIES })).toThrow(
      /execute facet has shape "exchange" and needs a send function/,
    );
    expect(() =>
      configure({ capabilities: CAPABILITIES, send, open: () => {} }),
    ).toThrow(/must not have open, a session member/);
    expect(() =>
      configure({ capabilities: CAPABILITIES, send, listen: () => {} }),
    ).toThrow(/must not have listen/);
  });

  it("takes the session shape with open, forward or brokered", () => {
    const open = async () => {
      throw new Error("not called");
    };
    const session = { ...CAPABILITIES, shape: "session", duplex: true };
    for (const direction of ["forward", "brokered"]) {
      const configured = configure({
        capabilities: { ...session, direction },
        open,
        probe: async () => ({ ok: true }),
      });
      expect(configured.execute?.capabilities.shape).toBe("session");
    }
  });

  it("refuses a session without open, with send, half duplex or dialling in", () => {
    const open = async () => {
      throw new Error("not called");
    };
    const session = { ...CAPABILITIES, shape: "session", duplex: true };
    expect(() => configure({ capabilities: session })).toThrow(
      /has shape "session" and needs an open function/,
    );
    expect(() => configure({ capabilities: session, open, send })).toThrow(
      /must not have send, an exchange member/,
    );
    expect(() =>
      configure({ capabilities: { ...session, duplex: false }, open }),
    ).toThrow(/which is duplex: true/);
    const reverse = { ...session, direction: "reverse" };
    expect(() => configure({ capabilities: reverse, open })).toThrow(
      /direction "reverse" \(the executors dial in\) and needs a listen function/,
    );
    expect(() =>
      configure({ capabilities: reverse, open, listen: () => {} }),
    ).toThrow(/direction "reverse" and must not have open/);
    expect(() =>
      configure({ capabilities: session, open, listen: () => {} }),
    ).toThrow(/direction "forward" and must not have listen/);
    expect(
      configure({ capabilities: reverse, listen: () => {} }).execute
        ?.capabilities.direction,
      "a reverse session with listen is accepted",
    ).toBe("reverse");
    expect(() =>
      configure({ capabilities: CAPABILITIES, send, probe: "x" }),
    ).toThrow(/probe that is not a function/);
  });

  it("refuses each malformed capability, naming it", () => {
    const cases: [
      Partial<Record<keyof TransportCapabilities, unknown>>,
      RegExp,
    ][] = [
      [{ shape: "stream" }, /needs a shape of "exchange" or "session"/],
      [{ direction: "reverse" }, /direction must be "forward"/],
      [{ streaming: "no" }, /needs streaming, a boolean/],
      [{ confidential: undefined }, /needs confidential, a boolean/],
      [{ encoding: "utf8" }, /needs an encoding/],
      [{ maxFrameBytes: -1 }, /needs maxFrameBytes/],
      [{ maxMessageBytes: 1.5 }, /needs maxMessageBytes/],
      [{ idleTimeoutMs: 0 }, /idleTimeoutMs that is not a positive/],
    ];
    for (const [change, message] of cases) {
      expect(() =>
        configure({ capabilities: { ...CAPABILITIES, ...change }, send }),
      ).toThrow(message);
    }
    expect(() => configure({ send })).toThrow(/needs capabilities/);
    expect(() =>
      configure({ capabilities: CAPABILITIES, send, locate: "x" }),
    ).toThrow(/locate that is not a function/);
    expect(() => configure(null)).toThrow(ConfigError);
  });
});

describe("an execute facet under an asynchronous config", () => {
  /** A provider whose config validates when `release` is called. */
  function pending(valid = true) {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const provider = defineComputeProvider<{ token: string }>({
      name: "@acme/execute-async",
      version: "1.0.0",
      kind: "acme",
      apiVersion: { core: "0.1", execute: "0.1" },
      secrets: ["token"],
      config: toStandardSchema<{ token: string }, { token: string }>(
        async (input) => {
          await gate;
          return valid
            ? { value: input as { token: string } }
            : { issues: [{ message: "bad", path: ["token"] }] };
        },
      ),
      execute: () =>
        exchangeTransport({
          binding: "acme",
          maxDurationMs: 1_000,
          maxMessageBytes: 1_000,
          send,
          locate: async () => ({ url: "https://acme.invalid/" }),
        }),
    });
    return {
      configured: provider({ token: "a-token-long-enough-to-redact" }),
      release,
    };
  }

  it("is a stand-in until the config is known, then the real facet", async () => {
    const { configured, release } = pending();
    const facet = configured.execute;
    expect(() => facet.capabilities).toThrow(/still being validated/);
    const readiness = executeReadiness(facet);
    expect(readiness.settled()).toBeUndefined();
    // Spreads and the stand-in itself lead back to the instance.
    expect(registeredProvider({ execute: facet })).toBe(
      registeredProvider(configured),
    );
    expect(providerSecrets({ ...configured })).toEqual([
      "a-token-long-enough-to-redact",
    ]);
    const located = facet.locate!({} as never);
    release();
    const real = await readiness.settle();
    expect(real.capabilities.binding).toBe("acme");
    expect(readiness.settled()).toBe(real);
    expect(facet.capabilities).toBe(real.capabilities);
    expect(await located).toEqual({ url: "https://acme.invalid/" });
  });

  it("rejects its settle when the config is refused", async () => {
    const { configured, release } = pending(false);
    release();
    await expect(executeReadiness(configured.execute).settle()).rejects.toThrow(
      /Invalid config/,
    );
  });

  it("answers a facet it did not build as already settled", async () => {
    const facet = exchangeTransport({
      binding: "acme",
      maxDurationMs: 1,
      maxMessageBytes: 1,
      send,
    });
    expect(executeReadiness(facet).settled()).toBe(facet);
    expect(await executeReadiness(facet).settle()).toBe(facet);
  });
});
