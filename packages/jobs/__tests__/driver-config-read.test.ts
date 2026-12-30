import type { DriverConfig } from "../lib/drivers/index";
import { describe, expect, it } from "bun:test";
import { parseJson } from "@bunnery/common/contract";
import { readDriverConfig } from "../lib/drivers/driver-config";

/** A config as a spawned child receives it: through JSON text. */
const across = (config: DriverConfig): DriverConfig =>
  readDriverConfig(parseJson(JSON.stringify(config)));

describe("readDriverConfig", () => {
  it("reads every variant back as it was written", () => {
    const configs: DriverConfig[] = [
      { type: "memory" },
      { type: "memory", metrics: { resolution: "minute", workers: false } },
      { type: "file", root: "/srv/jobs", pollInterval: 25 },
      {
        type: "redis",
        url: "redis://127.0.0.1:6379/0",
        keyPrefix: "app:",
        cluster: false,
        maxRetries: 3,
      },
      {
        type: "redis",
        connection: {
          host: "127.0.0.1",
          port: 6379,
          tls: true,
          params: { family: 4, name: "jobs", lazy: true },
          hosts: [
            { host: "a.example.com" },
            { host: "b.example.com", port: 7000 },
          ],
        },
      },
      {
        type: "sql",
        url: "sqlite://:memory:",
        adapter: "sqlite",
        tablePrefix: "app_",
        tables: { jobs: "work", kv: "state" },
        syncSchema: { alterColumns: true },
        notify: false,
      },
      { type: "sql", connection: { database: 3 }, syncSchema: true },
      {
        type: "mongodb",
        url: "mongodb://127.0.0.1:27017/jobs",
        collections: { jobLogs: "logs" },
        clientOptions: { maxPoolSize: 5 },
        syncSchema: false,
      },
    ];
    for (const config of configs) {
      expect(across(config)).toEqual(config);
    }
  });

  it("refuses a variant with a field of the wrong kind, naming the variant", () => {
    const wrong: [string, DriverConfig["type"]][] = [
      ['{"type":"file"}', "file"],
      ['{"type":"file","root":7}', "file"],
      ['{"type":"redis","url":1}', "redis"],
      ['{"type":"redis","connection":{"hosts":[{"port":1}]}}', "redis"],
      ['{"type":"redis","connection":{"params":{"x":[1]}}}', "redis"],
      ['{"type":"sql","adapter":"oracle"}', "sql"],
      ['{"type":"sql","tables":{"jobs":1}}', "sql"],
      ['{"type":"sql","syncSchema":"yes"}', "sql"],
      ['{"type":"mongodb","clientOptions":[]}', "mongodb"],
      ['{"type":"memory","metrics":{"resolution":"hour"}}', "memory"],
    ];
    for (const [text, type] of wrong) {
      expect(() => readDriverConfig(parseJson(text)), text).toThrow(
        `the driver config is not a valid ${type} driver config`,
      );
    }
  });

  it("refuses a value that names no driver type, or is not an object", () => {
    expect(() => readDriverConfig(parseJson('{"type":"s3"}'))).toThrow(
      "the driver config names no driver type: expected memory, file, redis, sql or mongodb",
    );
    expect(() => readDriverConfig(parseJson("{}"))).toThrow(
      "names no driver type",
    );
    expect(() => readDriverConfig(null, "RACER_DRIVER")).toThrow(
      "RACER_DRIVER is not an object",
    );
    expect(() => readDriverConfig([])).toThrow(
      "the driver config is not an object",
    );
  });
});
