/**
 * `secureAdmin` (README §3.6): the admin listener binds loopback or an
 * internal address and serves the API there; a public or wildcard bind is
 * refused unless allowed with client certificates or a trusted proxy; a UI
 * at or under the API's path is refused, the API under the UI's is served.
 */
import { describe, expect, it } from "bun:test";
import { BunRouter, ConfigError } from "@kingsleyweb/bun-common";
import { isPrivateBind, secureAdmin } from "../../lib/control/index";
import { testApi } from "./helpers";

describe("secureAdmin", () => {
  it("serves the API on loopback (port 0)", async () => {
    const { api } = testApi();
    const admin = await secureAdmin({ port: 0, api, logger: () => {} });
    try {
      expect(admin.url).toBe(`http://127.0.0.1:${admin.port}`);
      const response = await fetch(`${admin.url}${api.basePath}/meta`, {
        headers: { "x-op": "alice" },
      });
      expect(response.status).toBe(200);
      expect(
        ((await response.json()) as { signingKeyId: string }).signingKeyId,
      ).toBe("sk_test");
    } finally {
      await admin.close();
    }
  });

  it("refuses a public or wildcard bind unless allowed with client certificates or a trusted proxy", async () => {
    const { api } = testApi();
    for (const hostname of [
      "0.0.0.0",
      "::",
      "203.0.113.5",
      "admin.example.com",
    ]) {
      expect(isPrivateBind(hostname)).toBe(false);
      await expect(secureAdmin({ hostname, port: 0, api })).rejects.toThrow(
        ConfigError,
      );
    }
    await expect(
      secureAdmin({ hostname: "0.0.0.0", port: 0, api, allowPublicBind: true }),
    ).rejects.toThrow(/client certificates/);
    for (const hostname of [
      "127.0.0.1",
      "::1",
      "localhost",
      "10.1.2.3",
      "192.168.0.4",
    ]) {
      expect(isPrivateBind(hostname)).toBe(true);
    }
  });

  it("refuses a UI mounted at or under the API's path, saying why", async () => {
    const { api } = testApi();
    for (const basePath of [
      api.basePath,
      `${api.basePath}/`,
      `${api.basePath}/ui`,
    ]) {
      const refusal = secureAdmin({
        port: 0,
        api,
        ui: { basePath, router: new BunRouter() },
      });
      await expect(refusal).rejects.toThrow(ConfigError);
      await expect(refusal).rejects.toThrow(
        /may not equal or sit under the API's basePath .*the API may sit under the UI/,
      );
    }
  });

  it("serves the API under the UI's path (both packages' defaults), each side answering its own", async () => {
    const { api } = testApi();
    expect(api.basePath).toBe("/security/api");
    // kingsloob1/bun-node#1026: this layout was refused.
    // A stand-in UI that answers every path it is given, the API's too: the
    // API, mounted first, must still answer its own.
    const ui = new BunRouter();
    ui.use((req, res) => {
      res.type("html").send(`ui shell ${req.path}`);
    });
    const admin = await secureAdmin({
      port: 0,
      api,
      ui: { basePath: "/security", router: ui },
      logger: () => {},
    });
    try {
      const meta = await fetch(`${admin.url}/security/api/meta`, {
        headers: { "x-op": "alice" },
      });
      expect(meta.status).toBe(200);
      expect(
        ((await meta.json()) as { signingKeyId: string }).signingKeyId,
      ).toBe("sk_test");
      // An operator-less API call is the API's refusal, not the UI's shell.
      const refused = await fetch(`${admin.url}/security/api/meta`);
      expect(refused.status).toBe(401);
      expect(refused.headers.get("content-type")).toContain(
        "application/problem+json",
      );
      for (const path of ["/security", "/security/", "/security/approvals"]) {
        const shell = await fetch(`${admin.url}${path}`);
        expect(shell.status).toBe(200);
        expect(await shell.text()).toStartWith("ui shell");
      }
      // The live channel's socket, attached after the API's mount, opens.
      const ws = new WebSocket(
        `${admin.url.replace("http", "ws")}/security/api/live`,
        {
          headers: { "x-op": "alice" },
        },
      );
      const opened = await new Promise<boolean>((resolve) => {
        ws.onopen = () => resolve(true);
        ws.onerror = () => resolve(false);
        ws.onclose = () => resolve(false);
      });
      ws.close();
      expect(opened).toBe(true);
    } finally {
      await admin.close();
    }
  });
});
