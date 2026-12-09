/**
 * @bunnery/nest's `listen()` gives @bunnery/common's container hint (#1083):
 * given no hostname in a process that looks containerised, one line through
 * the adapter's Nest logger, once per process; never with a hostname or a
 * unix socket. Nest's `app.listen(port)` reaches it the same way.
 *
 * `reflect-metadata` is imported last per the import-sort rule.
 */
import { setContainerCheckForTests } from "@bunnery/common/lib/listenHint";
import { Controller, Get, Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, spyOn } from "bun:test";
import { BunHttpAdapter } from "../lib";
import "reflect-metadata";

@Controller()
class PingController {
  @Get("ping")
  ping() {
    return { ok: true };
  }
}

@Module({ controllers: [PingController] })
class PingModule {}

/** The hint for a server bound at 127.0.0.1:`port`, word for word. */
const hintFor = (port: number): string =>
  `Listening on 127.0.0.1:${port}, which only this container can reach: listen() binds 127.0.0.1 when given no hostname. To accept connections from outside the container, pass one: listen(${port}, "0.0.0.0").`;

const closers: (() => Promise<unknown>)[] = [];
let restore: (() => void) | undefined;

afterEach(async () => {
  restore?.();
  restore = undefined;
  await Promise.all(closers.splice(0).map((close) => close()));
});

/** An adapter whose `log` calls are recorded, silently. */
function recordedAdapter() {
  const adapter = new BunHttpAdapter();
  const log = spyOn(adapter.logger, "log").mockImplementation(() => {});
  closers.push(() => adapter.close());
  /** The hint lines logged so far. */
  const hints = () =>
    log.mock.calls
      .map(([message]) => message as unknown)
      .filter(
        (message): message is string =>
          typeof message === "string" &&
          message.includes("only this container"),
      );
  return { adapter, hints };
}

describe("@bunnery/nest listen() in a container (#1083)", () => {
  it("logs the hint once, with the bound address, when given no hostname", async () => {
    restore = setContainerCheckForTests(() => true);
    const first = recordedAdapter();
    const server = await first.adapter.listen(0);
    expect(first.hints()).toEqual([hintFor(Number(server!.port))]);
    const second = recordedAdapter();
    await second.adapter.listen(0);
    expect(second.hints()).toEqual([]);
  });

  it("never logs it for a hostname or a unix socket", async () => {
    restore = setContainerCheckForTests(() => true);
    const named = recordedAdapter();
    await named.adapter.listen(0, "127.0.0.1");
    await named.adapter.setListenOptions({ port: 0, hostname: "localhost" });
    const socket = recordedAdapter();
    await socket.adapter.listen(
      join(tmpdir(), `bunnery-hint-${process.pid}-${Date.now()}.sock`),
    );
    expect(named.hints()).toEqual([]);
    expect(socket.hints()).toEqual([]);
  });

  it("logs nothing outside a container (negative control)", async () => {
    restore = setContainerCheckForTests(() => false);
    const { adapter, hints } = recordedAdapter();
    await adapter.listen(0);
    expect(hints()).toEqual([]);
  });

  it("reaches Nest's app.listen(port), and not app.listen(port, host)", async () => {
    restore = setContainerCheckForTests(() => true);
    const withHost = recordedAdapter();
    const named = await NestFactory.create(PingModule, withHost.adapter, {
      logger: false,
    });
    closers.push(() => named.close());
    await named.listen(0, "127.0.0.1");
    expect(withHost.hints()).toEqual([]);

    const bare = recordedAdapter();
    const app = await NestFactory.create(PingModule, bare.adapter, {
      logger: false,
    });
    closers.push(() => app.close());
    await app.listen(0);
    const port = Number(new URL(await app.getUrl()).port);
    expect(bare.hints()).toEqual([hintFor(port)]);
    const response = await fetch(`http://127.0.0.1:${port}/ping`);
    expect(await response.json()).toEqual({ ok: true });
  });
});
