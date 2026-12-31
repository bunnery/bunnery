import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { noopLogger } from "@bunnery/common";
import { SQL } from "bun";
import { afterEach, describe, expect, it } from "bun:test";
import { BunJobs, DriverError, SqlDriver } from "../lib/index";
import { makeTmpDir, testNamespace, waitFor } from "./helpers";

/**
 * A SQLite file that could not be opened at the first `start()` (its folder
 * did not exist yet) is opened again by a later one. Bun's SQLite client
 * keeps the failure to open its file for its lifetime, so the driver opens a
 * fresh client before the migration that follows a failed one (#1463).
 */

const cleanups: (() => Promise<void>)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) {
    await cleanup();
  }
});

/** A temporary folder, and a SQLite path inside a subfolder that does not exist yet. */
async function missingFolder(): Promise<{ folder: string; file: string }> {
  const tmp = await makeTmpDir("bun-jobs-sqlite-reopen");
  cleanups.push(tmp.cleanup);
  const folder = join(tmp.path, "data");
  return { folder, file: join(folder, "jobs.sqlite") };
}

describe("SQLite whose file cannot be opened yet", () => {
  it("BunJobs.start() rejects, then a later start() opens the file and runs jobs", async () => {
    const { folder, file } = await missingFolder();
    const jobs = new BunJobs({
      namespace: testNamespace(),
      driver: { type: "sql", url: file },
      logger: noopLogger,
    });
    cleanups.push(async () => {
      await jobs.close();
    });
    const ran: string[] = [];
    jobs.define("greet", (job) => {
      ran.push(job.id);
      return "hi";
    });

    const first = await jobs.start().catch((error: unknown) => error);
    expect(first, "the first start, with no folder").toBeInstanceOf(
      DriverError,
    );

    await mkdir(folder);
    await jobs.start();
    const job = await jobs.now("greet", {});
    await waitFor(() => ran.includes(job.id));
    expect(ran, "the job ran on the reopened file").toEqual([job.id]);
  });

  it("SqlDriver.connect() rejects, then connects once the folder exists", async () => {
    const { folder, file } = await missingFolder();
    const driver = new SqlDriver({ url: file });
    cleanups.push(async () => {
      await driver.close();
    });

    const first = await driver.connect().catch((error: unknown) => error);
    expect(first, "the first connect").toBeInstanceOf(DriverError);
    const second = await driver.connect().catch((error: unknown) => error);
    expect(second, "a retry while the folder is still missing").toBeInstanceOf(
      DriverError,
    );

    await mkdir(folder);
    await driver.connect();
    expect(await driver.ping(), "the reopened client answers").toBe(true);
    expect(await Bun.file(file).exists(), "the file was created").toBe(true);
  });

  it("a client the caller passed is never replaced or closed", async () => {
    const { folder, file } = await missingFolder();
    const sql = new SQL({ adapter: "sqlite", filename: file });
    const driver = new SqlDriver({ adapter: "sqlite", sql });

    const first = await driver.connect().catch((error: unknown) => error);
    expect(first, "the first connect").toBeInstanceOf(DriverError);
    await mkdir(folder);
    const second = await driver.connect().catch((error: unknown) => error);
    expect(
      second,
      "the caller's client still answers with its own failure",
    ).toBeInstanceOf(DriverError);
    const reason = second instanceof DriverError ? String(second.cause) : "";
    expect(reason, "not a closed client's error").toContain(
      "unable to open database file",
    );
    await driver.close();
    await sql.close();
  });
});
