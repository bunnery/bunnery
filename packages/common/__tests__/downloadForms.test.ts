/**
 * `res.download()` takes every form Express 5's does (`lib/response.js`,
 * 5.3.0): `(path)`, `(path, fn)`, `(path, filename[, fn])`,
 * `(path, options[, fn])` and `(path, filename, options[, fn])`, and resolves
 * a relative path against the working directory when there is no `root`.
 *
 * The options form used to be refused by the types (`filename?: string` in
 * second place) and, called untyped, threw "path must be absolute or specify
 * root to res.sendFile": the options object, `root` in it, was taken for the
 * file name (bunnery/bunnery#1421). Each expected value is what Express's
 * `res.download` does with the same arguments, read from its source.
 */
import type { BunResponse } from "../lib/BunResponse";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import process from "node:process";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { BunHttpAdapter } from "../lib/BunHttpAdapter";

let root: string;

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "bun-common-download-"));
  await writeFile(join(root, "a.txt"), "hello");
});

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

interface Answer {
  status: number;
  disposition: string | null;
  body: string;
  /** Whether the callback ran. */
  called: boolean;
  extra: string | null;
}

/** Serves one `GET /` whose handler is `send`, and answers what it sent. */
async function answer(
  send: (res: BunResponse, done: () => void) => Promise<unknown>,
): Promise<Answer> {
  const app = new BunHttpAdapter();
  let called = false;
  app.get("/", async (_req, res) => {
    await send(res, () => {
      called = true;
    });
  });
  const response = await app.fetch("/");
  return {
    status: response.status,
    disposition: response.headers.get("content-disposition"),
    body: await response.text(),
    called,
    extra: response.headers.get("x-extra"),
  };
}

describe("res.download() takes Express 5's forms", () => {
  it("(path, options): the options in second place, `root` honoured", async () => {
    const got = await answer(
      async (res) => await res.download("a.txt", { root }),
    );
    expect(got).toMatchObject({
      status: 200,
      disposition: "attachment; filename=a.txt",
      body: "hello",
    });
  });

  it("(path, options, fn): the callback in third place", async () => {
    const got = await answer(
      async (res, done) => await res.download("a.txt", { root }, done),
    );
    expect(got).toMatchObject({ status: 200, body: "hello", called: true });
  });

  it("(path, options, undefined): still the options form", async () => {
    const got = await answer(
      async (res) => await res.download("a.txt", { root }, undefined),
    );
    expect(got).toMatchObject({ status: 200, body: "hello" });
  });

  it("(path, fn): the callback in second place", async () => {
    const got = await answer(
      async (res, done) => await res.download(join(root, "a.txt"), done),
    );
    expect(got).toMatchObject({
      status: 200,
      disposition: "attachment; filename=a.txt",
      called: true,
    });
  });

  it("(path, filename, fn) and (path, filename, options, fn)", async () => {
    const named = await answer(
      async (res, done) =>
        await res.download(join(root, "a.txt"), "report.txt", done),
    );
    expect(named).toMatchObject({
      status: 200,
      disposition: "attachment; filename=report.txt",
      called: true,
    });

    const both = await answer(
      async (res, done) =>
        await res.download("a.txt", "report.txt", { root }, done),
    );
    expect(both).toMatchObject({
      status: 200,
      disposition: "attachment; filename=report.txt",
      body: "hello",
      called: true,
    });
  });

  it("(path, null, options): no name, so the file's", async () => {
    const got = await answer(
      async (res) => await res.download("a.txt", null, { root }),
    );
    expect(got.disposition).toBe("attachment; filename=a.txt");
  });

  it("resolves a relative path against the working directory without `root`", async () => {
    const path = relative(process.cwd(), join(root, "a.txt"));
    expect(path.startsWith("/")).toBe(false);
    const got = await answer(async (res) => await res.download(path));
    expect(got).toMatchObject({
      status: 200,
      disposition: "attachment; filename=a.txt",
      body: "hello",
    });
  });

  it("keeps its own Content-Disposition over the options' headers, and the others", async () => {
    const got = await answer(
      async (res) =>
        await res.download("a.txt", {
          root,
          headers: { "Content-Disposition": "inline", "X-Extra": "1" },
        }),
    );
    expect(got).toMatchObject({
      disposition: "attachment; filename=a.txt",
      extra: "1",
    });
  });

  it("still refuses to leave `root`", async () => {
    const got = await answer(
      async (res) => await res.download("../a.txt", { root }),
    );
    expect(got.status).toBe(403);
  });
});
