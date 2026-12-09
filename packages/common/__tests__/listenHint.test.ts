import type { LogEvent } from "../lib/logging";
import { existsSync } from "node:fs";
import { afterEach, describe, expect, it } from "bun:test";
import { BunHttpAdapter } from "../lib/BunHttpAdapter";
import { setContainerCheckForTests } from "../lib/listenHint";
import { createTestLogger } from "../lib/logging";

/**
 * `listen()` given no hostname binds 127.0.0.1, which nothing outside a
 * container can reach; in a process that looks containerised it says so,
 * once per process, and never when a hostname was passed (#1083).
 */

/** The hint for a server bound at 127.0.0.1:`port`, word for word. */
const hintFor = (port: number): string =>
  `Listening on 127.0.0.1:${port}, which only this container can reach: listen() binds 127.0.0.1 when given no hostname. To accept connections from outside the container, pass one: listen(${port}, "0.0.0.0").`;

const adapters: BunHttpAdapter[] = [];
let restore: (() => void) | undefined;

afterEach(async () => {
  restore?.();
  restore = undefined;
  await Promise.all(adapters.splice(0).map((adapter) => adapter.close()));
});

/** An adapter whose log records land in the returned `events`. */
function adapterWithLog(): { adapter: BunHttpAdapter; events: LogEvent[] } {
  const { logger, events } = createTestLogger();
  const adapter = new BunHttpAdapter(0, { logger });
  adapters.push(adapter);
  return { adapter, events };
}

/** The hint records among `events`. */
const hints = (events: readonly LogEvent[]): LogEvent[] =>
  events.filter((event) => event.message.includes("only this container"));

describe("listen() in a container (#1083)", () => {
  it("logs one info line with the bound address when given no hostname", async () => {
    restore = setContainerCheckForTests(() => true);
    const { adapter, events } = adapterWithLog();
    const server = await adapter.listen(0);
    const port = Number(server.port);
    const found = hints(events);
    expect(found).toHaveLength(1);
    expect(found[0].level).toBe("info");
    expect(found[0].message).toBe(hintFor(port));
    expect(found[0].fields).toMatchObject({ hostname: "127.0.0.1", port });
  });

  it("logs it once per process, across adapters and calls", async () => {
    restore = setContainerCheckForTests(() => true);
    const first = adapterWithLog();
    const second = adapterWithLog();
    await first.adapter.listen(0);
    await first.adapter.listen(0);
    await second.adapter.listen(0);
    expect(hints(first.events)).toHaveLength(1);
    expect(hints(second.events)).toEqual([]);
  });

  it("never logs it when a hostname was passed, and the passed one does not use it up", async () => {
    restore = setContainerCheckForTests(() => true);
    const explicit = adapterWithLog();
    await explicit.adapter.listen(0, "127.0.0.1");
    await explicit.adapter.listen(0, "localhost");
    expect(hints(explicit.events)).toEqual([]);
    const implicit = adapterWithLog();
    await implicit.adapter.listen(0);
    expect(hints(implicit.events)).toHaveLength(1);
  });

  it("covers setListenOptions(): no hostname logs it, a hostname does not", async () => {
    restore = setContainerCheckForTests(() => true);
    const explicit = adapterWithLog();
    await explicit.adapter.setListenOptions({ port: 0, hostname: "127.0.0.1" });
    expect(hints(explicit.events)).toEqual([]);
    const implicit = adapterWithLog();
    const server = await implicit.adapter.setListenOptions({ port: 0 });
    expect(server?.hostname).toBe("127.0.0.1");
    expect(hints(implicit.events)).toHaveLength(1);
  });

  it("logs nothing outside a container (negative control)", async () => {
    restore = setContainerCheckForTests(() => false);
    const { adapter, events } = adapterWithLog();
    await adapter.listen(0);
    expect(hints(events)).toEqual([]);
  });

  it("the real check reads KUBERNETES_SERVICE_HOST", async () => {
    const before = process.env.KUBERNETES_SERVICE_HOST;
    try {
      process.env.KUBERNETES_SERVICE_HOST = "10.96.0.1";
      restore = setContainerCheckForTests();
      const inPod = adapterWithLog();
      await inPod.adapter.listen(0);
      expect(hints(inPod.events)).toHaveLength(1);

      delete process.env.KUBERNETES_SERVICE_HOST;
      restore();
      restore = setContainerCheckForTests();
      const plain = adapterWithLog();
      await plain.adapter.listen(0);
      // A host that is itself a container has a marker file: there the
      // hint is right too.
      const markers = ["/.dockerenv", "/run/.containerenv"].some((path) =>
        existsSync(path),
      );
      expect(hints(plain.events)).toHaveLength(markers ? 1 : 0);
    } finally {
      if (before === undefined) {
        delete process.env.KUBERNETES_SERVICE_HOST;
      } else {
        process.env.KUBERNETES_SERVICE_HOST = before;
      }
    }
  });
});
