import { openSqlClient } from "@bunnery/sql/connection";
import { detectAdapter, dialectFor } from "@bunnery/sql/dialect";
import { statements } from "./statements";

const url = "./site.sqlite";
const adapter = detectAdapter(url);
const dialect = dialectFor(adapter);
const sql = openSqlClient(adapter, { url }, "The site database");

await sql.unsafe(`CREATE TABLE IF NOT EXISTS pages (
  path ${dialect.idType} NOT NULL PRIMARY KEY,
  title ${dialect.longTextType} NOT NULL,
  views INTEGER NOT NULL DEFAULT 0
)`);

const { save, count } = statements(dialect);
await sql.unsafe(save, ["/", "Home"]);
await sql.unsafe(save, ["/", "Welcome"]); // the same key: updated
for (let visit = 0; visit < 3; visit++) {
  await sql.unsafe(count, ["/"]);
}

const rows: { path: string; title: string; views: number }[] = await sql.unsafe(
  "SELECT path, title, views FROM pages",
);
for (const row of rows) {
  console.log(`${row.path} ${row.title}: ${row.views} views`);
}
await sql.close();
