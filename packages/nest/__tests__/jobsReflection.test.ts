/**
 * The jobs entry's metadata readers: what its decorators stored comes back
 * typed, and a value of another shape under one of its keys is refused rather
 * than used as if it were the decorator's.
 */
import { ConfigError } from "@bunnery/common";
import { describe, expect, it } from "bun:test";
import { processorOf, Process } from "../lib/jobs/decorators/consumer";
import { listenersOf, OnWorkerEvent } from "../lib/jobs/decorators/events";
import { schedulesOf } from "../lib/jobs/decorators/schedule";
import {
  EVENT_LISTENERS_METADATA,
  NEST_ROUTE_ARGS_METADATA,
  PROCESSOR_METADATA,
  SCHEDULE_METADATA,
} from "../lib/jobs/metadata";
import { decoratedParams } from "../lib/jobs/pipeline";
import "reflect-metadata";

/** A method to put metadata on. */
const method = () => {};

describe("the jobs entry's metadata readers", () => {
  it("read back what the decorators stored", () => {
    class Listens {
      @OnWorkerEvent("completed")
      @OnWorkerEvent("failed")
      done(this: void) {}

      @Process("welcome")
      welcome() {}
    }
    expect(listenersOf(Listens.prototype.done)).toEqual([
      { source: "worker", event: "failed" },
      { source: "worker", event: "completed" },
    ]);
    expect(schedulesOf(Listens.prototype.done)).toEqual([]);
  });

  it("refuse a listener list of another shape, naming the key", () => {
    const listened = () => {};
    Reflect.defineMetadata(
      EVENT_LISTENERS_METADATA,
      [{ source: "worker" }],
      listened,
    );
    expect(() => listenersOf(listened)).toThrow(ConfigError);
    expect(() => listenersOf(listened)).toThrow(
      `the "${EVENT_LISTENERS_METADATA}" metadata on listened is not what its decorator writes`,
    );
  });

  it("refuse a schedule that is not a list, and a processor of another shape", () => {
    const scheduled = () => {};
    Reflect.defineMetadata(SCHEDULE_METADATA, { cron: "* * * * *" }, scheduled);
    expect(() => schedulesOf(scheduled)).toThrow(ConfigError);

    class Odd {}
    Reflect.defineMetadata(PROCESSOR_METADATA, { queue: 7 }, Odd);
    expect(() => processorOf(Odd)).toThrow(
      `the "${PROCESSOR_METADATA}" metadata on Odd is not what its decorator writes`,
    );
  });

  it("leave out what Nest's own keys hold in another shape", () => {
    class Params {
      handle() {}
    }
    Reflect.defineMetadata(
      NEST_ROUTE_ARGS_METADATA,
      { "3:0": { index: 0, pipes: [] }, junk: "x", "3:1": { index: "1" } },
      Params,
      "handle",
    );
    expect([...decoratedParams(Params, "handle")]).toEqual([0]);
    expect(decoratedParams(method, "absent").size).toBe(0);
  });
});
