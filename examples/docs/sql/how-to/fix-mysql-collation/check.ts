import {
  collationDrift,
  collationDriftWarning,
  createCollationGuard,
  readColumns,
} from "@bunnery/sql/sync";
import { backend, dialect, schema, sql } from "./db";

// Warn once per process for each set of tables, however
// many times this runs (on every connection, say).
const guard = createCollationGuard("my-app/collation");

const names = schema.tables.map((table) => table.name);
for (let connect = 0; connect < 3; connect++) {
  const columns = await readColumns(backend, dialect, names);
  const drift = collationDrift(dialect, schema.tables, columns);
  if (drift.length > 0 && guard.claim(names.join(","))) {
    for (const entry of drift) {
      console.log(`${entry.table}.${entry.column}: ${entry.found}`);
    }
    console.log(collationDriftWarning(drift, "orders table").message);
  }
}
await sql.close();
