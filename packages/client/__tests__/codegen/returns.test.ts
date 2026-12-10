/**
 * `returns(table, handler)` tables, round trip: the fixture registry's
 * OpenAPI document generates the committed golden (`fixtures/returns.gen.ts`),
 * and the generated `Routes` and `manifest` drive a client through the
 * registry's own router (`router.fetch()`, no socket), so each status a
 * table declares is one the client accepts, and one it does not declare is
 * refused. The types the golden holds are compared with `RoutesOf`'s in
 * `returnsParity.type-test.ts`.
 *
 * Regenerate the golden from the package directory:
 *
 * ```bash
 * bun lib/codegen/cli.ts generate --module __tests__/codegen/fixtures/returns.ts --out __tests__/codegen/fixtures/returns.gen.ts
 * ```
 */
import { join } from "node:path";
import { describe, expect, it } from "bun:test";
import type { Routes } from "./fixtures/returns.gen";
import { generateRoutes, loadDocuments } from "../../lib/codegen/index";
import { createClient, UnexpectedStatusError } from "../../lib/index";
import { buildRouter } from "./fixtures/returns";
import { manifest } from "./fixtures/returns.gen";

const FIXTURES = join(import.meta.dir, "fixtures");

type Equal<X, Y> =
  (<T>() => T extends X ? 1 : 2) extends <T>() => T extends Y ? 1 : 2
    ? true
    : false;

const router = buildRouter();
const api = createClient<Routes>({
  baseUrl: "http://app.test",
  fetch: (request) => router.fetch(request),
  manifest,
  retry: false,
});

describe("returns() tables: the generated golden", () => {
  it("is what the registry's document generates", async () => {
    const loaded = await loadDocuments({
      module: join(FIXTURES, "returns.ts"),
    });
    const result = generateRoutes(loaded.openapi, {
      ...(loaded.asyncapi === undefined ? {} : { asyncapi: loaded.asyncapi }),
      documentWarnings: loaded.warnings,
    });
    expect(result.code).toBe(
      await Bun.file(join(FIXTURES, "returns.gen.ts")).text(),
    );
    expect(result.routes).toBe(10);
  });

  it("lists each table's statuses in the manifest", () => {
    expect(manifest["GET /r/items/:id"].statuses).toEqual([200, 404, 410]);
    expect(manifest["POST /r/items"].statuses).toEqual([201, 409]);
    expect(manifest["GET /r/joined"].statuses).toEqual([200, 400]);
    // Control: a table-less returns() documents no status.
    expect("statuses" in manifest["GET /r/untabled/:id"]).toBe(false);
  });
});

describe("returns() tables: the generated map drives the client", () => {
  it("reads the 200 a plain value sends", async () => {
    const r = await api.get("/r/items/:id", { params: { id: "7" } });
    if (!r.ok || r.status !== 200) throw new Error(`got ${r.status}`);
    const _data: Equal<
      typeof r.data,
      { id: string; name: string; tags: string[] }
    > = true;
    void _data;
    expect(r.data).toEqual({ id: "7", name: "Ada", tags: ["x"] });
  });

  it("narrows a reply()'s declared error status to its body", async () => {
    const r = await api.get("/r/items/:id", { params: { id: "missing" } });
    if (r.ok || r.status !== 404) throw new Error(`got ${r.status}`);
    const _error: Equal<typeof r.error, { code: "NOT_FOUND" }> = true;
    void _error;
    expect(r.error).toEqual({ code: "NOT_FOUND" });
  });

  it("accepts a bodiless status the table declares", async () => {
    const r = await api.get("/r/items/:id", { params: { id: "gone" } });
    expect(r.status).toBe(410);
    expect(r.response.status).toBe(410);
  });

  it("reads a reply()'s 201 and its 409", async () => {
    const made = await api.post("/r/items", { body: { name: "Ada" } });
    if (!made.ok || made.status !== 201) throw new Error(`got ${made.status}`);
    expect(made.data.id).toBe("2");
    const taken = await api.post("/r/items", { body: { name: "taken" } });
    if (taken.ok || taken.status !== 409)
      throw new Error(`got ${taken.status}`);
    expect(taken.error).toEqual({ code: "CONFLICT", existing: "1" });
  });

  it("reads a text table's body as text", async () => {
    const r = await api.get("/r/greeting");
    if (!r.ok) throw new Error(`got ${r.status}`);
    const _data: Equal<typeof r.data, string> = true;
    void _data;
    expect(r.data).toBe("hello");
  });

  it("refuses a status the manifest does not list (negative control)", async () => {
    const strict = createClient<Routes>({
      baseUrl: "http://app.test",
      fetch: (request) => router.fetch(request),
      // The 410 left out of the route's statuses.
      manifest: {
        ...manifest,
        "GET /r/items/:id": { operationId: "getItem", statuses: [200, 404] },
      },
      retry: false,
    });
    await expect(
      strict.get("/r/items/:id", { params: { id: "gone" } }),
    ).rejects.toBeInstanceOf(UnexpectedStatusError);
  });
});
