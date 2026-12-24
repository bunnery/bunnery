/**
 * The audit log's request id is the request's `req.id`: `requestId()`'s when
 * the app uses it, so an incoming `x-request-id` is recorded only from a
 * trusted proxy, and never the raw header a client sent.
 */
import { describe, expect, it } from "bun:test";
import { BunHttpAdapter, requestId } from "@bunnery/common";
import { testApi } from "./helpers";

/** The `entry.requestId` of the first audit item. */
async function firstRequestId(
  call: ReturnType<typeof testApi>["call"],
): Promise<string> {
  const page = (await call("GET", "/audit?direction=asc&limit=5")).body as {
    items: { entry: { requestId: string } }[];
  };
  return page.items[0].entry.requestId;
}

const UUID_V7 =
  /^[\da-f]{8}-[\da-f]{4}-7[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/;

describe("the audit context's request id", () => {
  it("does not record a client's x-request-id when the app has no requestId()", async () => {
    const { call } = testApi();
    await call("POST", "/groups", { id: "g", name: "G" }, "alice", {
      "x-request-id": "forged-by-the-client",
    });
    const recorded = await firstRequestId(call);
    expect(recorded).not.toBe("forged-by-the-client");
    expect(recorded).toMatch(UUID_V7);
  });

  it("records requestId()'s id: a trusted proxy's, echoed on the response", async () => {
    const test = testApi();
    const app = new BunHttpAdapter(0, {
      logger: () => {},
      trustProxy: "loopback",
    });
    app.use(requestId());
    app.use(test.api.basePath, test.api.router);
    const send = (remoteAddress: string, id: string) =>
      app.fetch(`${test.api.basePath}/groups`, {
        method: "POST",
        remoteAddress,
        headers: {
          "content-type": "application/json",
          "x-bun-security-csrf": "1",
          "x-op": "alice",
          "x-request-id": id,
        },
        body: JSON.stringify({ id: `g-${id}`, name: "G" }),
      });
    const trusted = await send("127.0.0.1", "edge-req-1");
    expect(trusted.status).toBe(201);
    expect(trusted.headers.get("x-request-id")).toBe("edge-req-1");
    const untrusted = await send("203.0.113.9", "edge-req-2");
    expect(untrusted.status).toBe(201);
    const echoed = untrusted.headers.get("x-request-id")!;
    expect(echoed).toMatch(UUID_V7);

    const page = (await test.call("GET", "/audit?direction=asc&limit=20"))
      .body as {
      items: {
        action: string;
        phase: string;
        entry: { requestId: string; target: { id: string } };
      }[];
    };
    const ids = page.items
      .filter((item) => item.action === "group.put" && item.phase === "intent")
      .map((item) => `${item.entry.target.id} ${item.entry.requestId}`);
    expect(ids).toContain("g-edge-req-1 edge-req-1");
    expect(ids).toContain(`g-edge-req-2 ${echoed}`);
    expect(ids.join(" ")).not.toContain(" edge-req-2");
  });
});
