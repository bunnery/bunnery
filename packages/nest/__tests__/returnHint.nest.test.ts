/**
 * @bunnery/common's return-value hint never fires for a Nest route. Nest
 * handlers return values by design, and Nest sends them through its own
 * route callback, which @bunnery/common sees resolve to `undefined`, so the
 * hint stays silent even for a `@Res()` handler that returns a value and
 * never responds, a request that times out. A plain @bunnery/common route
 * on the same adapter is the positive control.
 *
 * `reflect-metadata` is imported last per the import-sort rule.
 */
import type { BunRouter, LogEvent } from "@bunnery/common";
import { createTestLogger } from "@bunnery/common";
import { Controller, Get, Module, Res } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "bun:test";
import { BunHttpAdapter } from "../lib";
import "reflect-metadata";

@Controller()
class ReturnsController {
  @Get("value")
  value() {
    return { hello: "world" };
  }

  @Get("async-value")
  async asyncValue() {
    return Promise.resolve("text");
  }

  @Get("res-unsent")
  unsent(@Res() _res: unknown) {
    // With @Res(), Nest leaves the answer to the handler: this one never
    // sends, so the request times out.
    return { ignored: true };
  }
}

@Module({ controllers: [ReturnsController] })
class ReturnsModule {}

let adapter: BunHttpAdapter;
let close: () => Promise<void>;
let events: LogEvent[];

beforeAll(async () => {
  adapter = new BunHttpAdapter(100);
  const test = createTestLogger();
  events = test.events;
  (adapter.getInstance() as BunRouter).setLogger(test.logger);
  const app = await NestFactory.create(ReturnsModule, adapter, {
    logger: false,
  });
  await app.init();
  // The positive control: a plain route on the same router.
  adapter.get("/plain", () => ({ plain: true }));
  close = () => app.close();
});

afterAll(async () => {
  await close();
});

// Each test reads only its own warnings: a control's warning logged by an
// earlier test (under --randomize) must not reach a later "silent" check.
beforeEach(() => {
  events.length = 0;
});

const hints = () =>
  events.filter(
    (event) =>
      event.level === "warn" &&
      event.message.includes("ignores a handler's return value"),
  );

describe("the return-value hint on a Nest app", () => {
  it("is silent for Nest handlers that return values", async () => {
    const value = await adapter.fetch("/value");
    expect(await value.json()).toEqual({ hello: "world" });
    expect(await (await adapter.fetch("/async-value")).text()).toBe("text");
    expect(hints()).toEqual([]);
  });

  it("is silent for a @Res() handler that returns a value and times out", async () => {
    const response = await adapter.fetch("/res-unsent");
    expect(response.status).toBe(500);
    expect(hints()).toEqual([]);
  });

  it("still fires for a plain route on the same adapter (positive control)", async () => {
    expect((await adapter.fetch("/plain")).status).toBe(500);
    expect(hints().map((event) => event.fields)).toEqual([
      { method: "GET", path: "/plain" },
    ]);
  });
});
