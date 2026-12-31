import { dialectFor } from "@bunnery/sql/dialect";
import { createSchema } from "@bunnery/sql/schema";
import { accountsSchema } from "./schema";

for (const adapter of ["postgres", "mysql"] as const) {
  const dialect = dialectFor(adapter);
  const [, index] = createSchema(accountsSchema(dialect), dialect, {
    quoteIdentifiers: true,
  });
  console.log(`${adapter}: ${index}`);
}
