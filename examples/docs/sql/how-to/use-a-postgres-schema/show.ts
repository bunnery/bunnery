import { dialectFor } from "@bunnery/sql/dialect";
import { createSchema, qualifiedTable } from "@bunnery/sql/schema";
import { billingSchema } from "./schema";

const dialect = dialectFor("postgres");
const statements = createSchema(billingSchema(dialect), dialect);
// The first line of each statement is enough to see the names.
for (const statement of statements) {
  console.log(statement.split("\n")[0]);
}
console.log(qualifiedTable(dialect, "billing", "invoices"));
