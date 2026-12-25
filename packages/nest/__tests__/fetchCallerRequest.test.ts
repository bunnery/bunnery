/**
 * @bunnery/nest's adapter `fetch()` handed the caller's own `Request` leaves
 * its headers alone, as @bunnery/common's does: it serves a copy made at
 * entry, `req.request` for the whole request, whose headers the handlers
 * change in place (#1351).
 */
import type { BunRequest, BunResponse } from "@bunnery/common";
import { describe, expect, it } from "bun:test";
import { BunHttpAdapter } from "../lib/BunHttpAdapter";

describe("BunHttpAdapter.fetch(request)", () => {
  it("leaves the caller's headers as they were, and the handlers see their changes", async () => {
    const adapter = new BunHttpAdapter();
    const held: Request[] = [];
    adapter.use((req: BunRequest, _res: BunResponse, next: () => void) => {
      held.push(req.request);
      req.setHeader("x-added", "by the server");
      req.removeHeader("x-removed");
      next();
    });
    adapter.get("/x", (req: BunRequest, res: BunResponse) => {
      held.push(req.request);
      res.json({
        added: req.get("x-added"),
        removed: !req.headersObj.has("x-removed"),
        native: [
          req.request.headers.get("x-added"),
          req.request.headers.has("x-removed"),
        ],
        ip: req.ip,
      });
    });
    const request = new Request("http://localhost/x", {
      headers: { "x-removed": "kept by the caller" },
    });
    const answer = await adapter.fetch(request, { remoteAddress: "10.0.0.4" });
    expect(await answer.json()).toEqual({
      added: "by the server",
      removed: true,
      native: ["by the server", false],
      ip: "10.0.0.4",
    });
    expect([...request.headers]).toEqual([["x-removed", "kept by the caller"]]);
    expect(held).toHaveLength(2);
    expect(held[0]).toBe(held[1]!);
    expect(held[0]).not.toBe(request);
  });
});
