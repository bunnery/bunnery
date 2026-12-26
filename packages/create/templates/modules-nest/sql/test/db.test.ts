import { describe, expect, it } from "bun:test";
import { createApp } from "../src/app";
import { DatabaseService } from "../src/db/db.service";

/** Adds a note through the app. */
function add(app: Awaited<ReturnType<typeof createApp>>, text: unknown) {
  return app.fetch("/notes", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text }),
  });
}

describe("the database", () => {
  // test/setup.ts points DATABASE_URL at an in-memory SQLite database, so
  // each app starts with an empty one.
  it("stores notes and lists them, newest first", async () => {
    const app = await createApp();
    try {
      expect(await (await app.fetch("/notes")).json()).toEqual({ notes: [] });
      const first = await add(app, "Buy milk");
      expect(first.status).toBe(201);
      await Bun.sleep(2);
      await add(app, "  Call Ada  ");
      const { notes } = (await (await app.fetch("/notes")).json()) as {
        notes: { text: string }[];
      };
      expect(notes.map((note) => note.text)).toEqual(["Call Ada", "Buy milk"]);
    } finally {
      await app.close();
    }
  });

  it("closes the database when the app closes", async () => {
    const app = await createApp();
    const db = app.nest.get(DatabaseService);
    const rows: unknown[] = await db.sql`SELECT 1 AS one`;
    expect(rows).toEqual([{ one: 1 }]);
    await app.close();
    await expect(Promise.resolve(db.sql`SELECT 1 AS one`)).rejects.toThrow();
  });

  it("refuses an empty note", async () => {
    const app = await createApp();
    try {
      expect((await add(app, "   ")).status).toBe(400);
    } finally {
      await app.close();
    }
  });
});
