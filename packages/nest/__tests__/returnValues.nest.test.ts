/**
 * @bunnery/common's `returns()` leaves Nest alone. Nest sends a controller's
 * return value itself, through its own route callback, which is not marked,
 * so the two never both send: a value is sent once, and a `@Res()` handler
 * that returns a value and never responds still times out, as on Express. A
 * plain @bunnery/common route marked with `returns()` on the same adapter is
 * the positive control, and an unmarked one beside it the negative.
 *
 * `reflect-metadata` is imported last per the import-sort rule.
 */
import type { BunRouter, LogEvent } from "@bunnery/common";
import { createTestLogger, returns } from "@bunnery/common";
import { Controller, Get, HttpCode, Module, Res } from "@nestjs/common";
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
  @HttpCode(202)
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
  adapter.get(
    "/marked",
    returns(() => ({ marked: true })),
  );
  adapter.get("/unmarked", () => ({ unmarked: true }));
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

const warnings = () => events.filter((event) => event.level === "warn");

describe("returns() beside a Nest app", () => {
  it("Nest still sends its handlers' values, once", async () => {
    const value = await adapter.fetch("/value");
    expect(value.status).toBe(200);
    expect(await value.json()).toEqual({ hello: "world" });
    const asyncValue = await adapter.fetch("/async-value");
    expect(asyncValue.status).toBe(202);
    expect(await asyncValue.text()).toBe("text");
    expect(warnings()).toEqual([]);
  });

  it("a @Res() handler that returns a value and never responds still times out", async () => {
    expect((await adapter.fetch("/res-unsent")).status).toBe(500);
    expect(warnings()).toEqual([]);
  });

  it("a plain route marked with returns() on the same adapter sends its value (positive control)", async () => {
    const response = await adapter.fetch("/marked");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ marked: true });
  });

  it("an unmarked plain route does not (negative control)", async () => {
    expect((await adapter.fetch("/unmarked")).status).toBe(500);
  });
});
