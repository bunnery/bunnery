import { openSqlClient } from "@kingsleyweb/bun-sql/connection";
import {
  decodePageCursor,
  encodePageCursor,
  keysetAfter,
} from "@kingsleyweb/bun-sql/cursor";
import { detectAdapter, dialectFor } from "@kingsleyweb/bun-sql/dialect";
import { createSchema } from "@kingsleyweb/bun-sql/schema";
import { notesSchema } from "./schema";

const url = ":memory:";
const adapter = detectAdapter(url);
const dialect = dialectFor(adapter);
const sql = openSqlClient(adapter, { url }, "The notes database");
for (const statement of createSchema(notesSchema(dialect), dialect)) {
  await sql.unsafe(statement);
}

// Five notes, a minute apart.
const save = dialect.upsert(
  "notes",
  ["id", "title", "updated_at"],
  ["id"],
  ["title", "updated_at"],
);
const titles = ["Bread", "Bank", "Boiler", "Books", "Bins"];
for (const [i, title] of titles.entries()) {
  await sql.unsafe(save, [`n${i + 1}`, title, 1_700_000_000_000 + i * 60_000]);
}

interface Note {
  id: string;
  title: string;
  updated_at: number;
}

/** One page of notes, oldest first, and the cursor for the next one. */
async function listNotes(cursor?: string) {
  const params: unknown[] = [];
  const bind = (value: unknown) => {
    params.push(value);
    return dialect.placeholder(params.length);
  };
  let where = "";
  if (cursor) {
    // Refuses a cursor that is malformed, or made for another list. The
    // parts come back as the types asked for: a number, then a string.
    const [at, id] = decodePageCursor(
      cursor,
      "nt1.",
      "notes",
      [],
      ["number", "string"],
    ) as [number, string];
    where = `WHERE ${keysetAfter(dialect, bind, {
      columns: ["updated_at"],
      values: [at],
      idColumn: "id",
      id,
      direction: "asc",
    })}`;
  }
  const rows: Note[] = await sql.unsafe(
    `SELECT id, title, updated_at FROM notes ${where}
     ORDER BY updated_at, id LIMIT 2`,
    params,
  );
  const last = rows.at(-1);
  const next =
    rows.length === 2 && last
      ? encodePageCursor("nt1.", "notes", [], [last.updated_at, last.id])
      : undefined;
  return { rows, next };
}

let page = await listNotes();
let number = 1;
for (;;) {
  console.log(`Page ${number}:`, page.rows.map((row) => row.title).join(", "));
  if (!page.next) break;
  page = await listNotes(page.next);
  number += 1;
}

try {
  await listNotes("nt1.not-a-real-cursor");
} catch (error) {
  console.log("Refused:", (error as Error).message);
}
await sql.close();
