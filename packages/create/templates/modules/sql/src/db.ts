import type { BunHttpAdapter } from "@bunnery/common";
import type { SqlAdapter, SqlDialect } from "@bunnery/sql/dialect";
import type { SchemaDefinition } from "@bunnery/sql/schema";
import type { SQL } from "bun";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { validate } from "@bunnery/common";
import { openSqlClient } from "@bunnery/sql/connection";
import { detectAdapter, dialectFor } from "@bunnery/sql/dialect";
import { createSchema } from "@bunnery/sql/schema";
import { resolveSyncOptions, syncSqlSchema } from "@bunnery/sql/sync";
import { z } from "zod";
import { env } from "./env";
import { onClose } from "./lifecycle";
import { Invalid } from "./schemas";

/** The app's database: its client, and the engine it runs on. */
export interface Database {
  /** Bun's SQL client: tagged templates (`` sql`SELECT …` ``) bind every value. */
  readonly sql: SQL;
  /** The engine: postgres, mysql, mariadb or sqlite. */
  readonly adapter: SqlAdapter;
  /** The engine's column types and quirks. */
  readonly dialect: SqlDialect;
}

/** The app's tables, as data: created on the first start, and kept in step on every start after. */
export function schema(dialect: SqlDialect): SchemaDefinition {
  return {
    tables: [
      {
        name: "notes",
        primaryKey: ["id"],
        columns: [
          { name: "id", type: dialect.idType, suffix: "NOT NULL" },
          { name: "body", type: dialect.nameType, suffix: "NOT NULL" },
          { name: "created_at", type: dialect.timeType, suffix: "NOT NULL" },
        ],
      },
    ],
    indexes: [
      { name: "ix_notes_created", table: "notes", columns: ["created_at"] },
    ],
  };
}

/** A note, as the routes answer it. */
const Note = z.object({
  id: z.string(),
  text: z.string(),
  createdAt: z.string(),
});

/** A row of `notes`; the engines hand a BIGINT back as a number or a string. */
const NoteRow = z.object({
  id: z.string(),
  body: z.string(),
  created_at: z.coerce.number(),
});

/** A row as the routes answer it. */
function toNote(note: z.infer<typeof NoteRow>): z.infer<typeof Note> {
  return {
    id: note.id,
    text: note.body,
    createdAt: new Date(note.created_at).toISOString(),
  };
}

/**
 * Opens the database `DATABASE_URL` names (a SQLite file by default, its
 * folder made when missing), then creates the tables it lacks and brings
 * the others in step with {@link schema}: missing columns and indexes are
 * added, and nothing that blocks the tables (a column's type changed) is
 * done without asking.
 */
export async function openDatabase(
  url: string = env.DATABASE_URL,
): Promise<Database> {
  const adapter = detectAdapter(url);
  // The file, as Bun's SQLite client reads it: after sqlite:, file: and their //.
  const file = url.replace(/^(?:sqlite|file):(?:\/\/)?/, "");
  if (adapter === "sqlite" && file !== ":memory:") {
    mkdirSync(dirname(file), { recursive: true });
  }
  const sql = openSqlClient(adapter, { url }, "The app's database");
  const dialect = dialectFor(adapter);
  const definition = schema(dialect);
  for (const statement of createSchema(definition, dialect)) {
    try {
      await sql.unsafe(statement);
    } catch (error) {
      // MySQL and MariaDB have no CREATE INDEX IF NOT EXISTS.
      if (!dialect.isDuplicateIndex(error)) throw error;
    }
  }
  await syncSqlSchema(
    {
      all: async <T>(text: string, params: unknown[]) =>
        await sql.unsafe<T[]>(text, params),
      run: (text: string) => sql.unsafe(text),
    },
    dialect,
    definition,
    resolveSyncOptions({}),
  );
  return { sql, adapter, dialect };
}

/**
 * Puts the database on the app, closed when the app is (`closeApp`), and
 * two routes over its `notes` table. It opens the database `DATABASE_URL`
 * names, unless `opened` is one opened already (by `createApp()`, for
 * something installed before these routes). Returns it, for anything else
 * that reads or writes there.
 */
export async function installDatabase(
  app: BunHttpAdapter,
  opened?: Database,
): Promise<Database> {
  const db = opened ?? (await openDatabase());
  onClose(app, () => db.sql.close());
  const { sql } = db;

  app.get(
    "/notes",
    validate({}, { responses: { 200: z.object({ notes: z.array(Note) }) } }),
    async (_req, res) => {
      const rows = z
        .array(NoteRow)
        .parse(
          await sql`SELECT id, body, created_at FROM notes ORDER BY created_at DESC, id DESC LIMIT 20`,
        );
      res.json({ notes: rows.map(toNote) });
    },
  );

  app.post(
    "/notes",
    validate(
      { body: z.object({ text: z.string().trim().min(1).max(500) }) },
      { onFailure: "respond", responses: { 201: Note, 400: Invalid } },
    ),
    async (req, res) => {
      const row = {
        id: crypto.randomUUID(),
        body: req.body.text,
        created_at: Date.now(),
      };
      await sql`INSERT INTO notes (id, body, created_at) VALUES (${row.id}, ${row.body}, ${row.created_at})`;
      res.status(201).json(toNote(row));
    },
  );

  return db;
}
