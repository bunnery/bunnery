import { describe, expect, it } from "bun:test";
import { createApp } from "../src/app";

describe("the app", () => {
  it("answers /health", async () => {
    const app = await createApp();
    const response = await app.fetch("/health");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
  });

  it("greets by name, and shouts when asked", async () => {
    const app = await createApp();
    expect(await (await app.fetch("/hello/Ada")).json()).toEqual({
      message: "Hello, Ada!",
    });
    expect(await (await app.fetch("/hello/Ada?shout=true")).json()).toEqual({
      message: "HELLO, ADA!",
    });
  });

  it("answers 400 to a query it does not accept", async () => {
    const app = await createApp();
    const response = await app.fetch("/hello/Ada?shout=loudly");
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      error: "Validation failed",
      issues: [{ target: "query", path: "shout" }],
    });
  });

  it("answers 404 to a path it has no route for", async () => {
    const app = await createApp();
    expect((await app.fetch("/nowhere")).status).toBe(404);
  });
});
