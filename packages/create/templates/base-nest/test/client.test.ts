import { describe, expect, it } from "bun:test";
import { createApp } from "../src/app";
import { createApi } from "../src/client";

describe("the typed client", () => {
  it("calls the app's routes, typed from the generated map", async () => {
    const app = await createApp();
    try {
      const api = createApi("http://localhost", (request) =>
        app.fetch(request),
      );

      const hello = await api.get("/hello/:name", { params: { name: "Ada" } });
      expect(hello.ok).toBe(true);
      if (hello.ok) expect(hello.data.message).toBe("Hello, Ada!");

      const bad = await api.get("/hello/:name", {
        params: { name: "Ada" },
        // @ts-expect-error -- the map knows `shout` takes only "true" or "false"
        query: { shout: "loudly" },
      });
      expect(bad.status).toBe(400);
    } finally {
      await app.close();
    }
  });
});
