import { describe, expect, it } from "bun:test";
import { z } from "zod";
import { createApp } from "../src/app";
import { closeApp } from "../src/lifecycle";

/** What `GET /notes` answers: the notes, newest first. */
const Notes = z.object({ notes: z.array(z.object({ text: z.string() })) });

/** Adds a note through the app. */
function add<Text>(app: Awaited<ReturnType<typeof createApp>>, text: Text) {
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
      const { notes } = Notes.parse(await (await app.fetch("/notes")).json());
      expect(notes.map((note) => note.text)).toEqual(["Call Ada", "Buy milk"]);
    } finally {
      await closeApp(app);
    }
  });

  it("refuses an empty note", async () => {
    const app = await createApp();
    try {
      expect((await add(app, "   ")).status).toBe(400);
    } finally {
      await closeApp(app);
    }
  });
});
