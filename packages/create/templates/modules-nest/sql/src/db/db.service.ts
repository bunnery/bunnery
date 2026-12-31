import type { SqlDialect } from "@bunnery/sql/dialect";
import type { SchemaDefinition } from "@bunnery/sql/schema";
import type { SQL } from "bun";
import type { OnApplicationShutdown } from "@nestjs/common";
import type { Note, NoteRow } from "./db.dto";
import type { Database } from "./db.interface";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { Inject, Injectable } from "@nestjs/common";
import { openSqlClient } from "@bunnery/sql/connection";
import { detectAdapter, dialectFor } from "@bunnery/sql/dialect";
import { createSchema } from "@bunnery/sql/schema";
import { resolveSyncOptions, syncSqlSchema } from "@bunnery/sql/sync";
import { env } from "../env";
import { NoteRowsDto } from "./db.dto";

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
 * The app's database, opened (and its tables brought in step) while the app
 * starts, by `DatabaseModule`'s factory, and closed in
 * `onApplicationShutdown`, once the server has stopped. Inject it wherever
 * the app reads or writes there.
 */
export class DatabaseService implements Database, OnApplicationShutdown {
  /** Bun's SQL client: tagged templates (`` sql`SELECT …` ``) bind every value. */
  readonly sql: SQL;
  /** The engine: postgres, mysql, mariadb or sqlite. */
  readonly adapter: Database["adapter"];
  /** The engine's column types and quirks. */
  readonly dialect: SqlDialect;

  /** Wraps an open database. */
  constructor(db: Database) {
    this.sql = db.sql;
    this.adapter = db.adapter;
    this.dialect = db.dialect;
  }

  /** Opens the database {@link openDatabase} names. */
  static async open(): Promise<DatabaseService> {
    return new DatabaseService(await openDatabase());
  }

  /** Closes the connection, after the server has stopped taking requests. */
  async onApplicationShutdown(): Promise<void> {
    await this.sql.close();
  }
}

/** A row as the routes answer it. */
function toNote(note: NoteRow): Note {
  return {
    id: note.id,
    text: note.body,
    createdAt: new Date(note.created_at).toISOString(),
  };
}

/** The `notes` table: every value bound by a tagged template, never pasted into SQL text. */
@Injectable()
export class NotesService {
  constructor(@Inject(DatabaseService) private readonly db: DatabaseService) {}

  /** The newest twenty notes, newest first. */
  async latest(): Promise<Note[]> {
    const rows = NoteRowsDto.parse(
      await this.db
        .sql`SELECT id, body, created_at FROM notes ORDER BY created_at DESC, id DESC LIMIT 20`,
    );
    return rows.map(toNote);
  }

  /** Stores a note; resolves it. */
  async add(text: string): Promise<Note> {
    const row = { id: crypto.randomUUID(), body: text, created_at: Date.now() };
    await this.db
      .sql`INSERT INTO notes (id, body, created_at) VALUES (${row.id}, ${row.body}, ${row.created_at})`;
    return toNote(row);
  }
}
