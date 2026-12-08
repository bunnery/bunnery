import { dialectFor } from "@kingsleyweb/bun-sql/dialect";
import { createSchema } from "@kingsleyweb/bun-sql/schema";
import { notesSchema } from "./schema";

// The same tables, written for another database.
const dialect = dialectFor("postgres");
for (const statement of createSchema(notesSchema(dialect), dialect)) {
  console.log(`${statement};`);
}
