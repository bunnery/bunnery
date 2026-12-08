import { dialectFor } from "@kingsleyweb/bun-sql/dialect";
import { createSchema } from "@kingsleyweb/bun-sql/schema";
import { SchemaError } from "./errors";

// Every bun-sql function that can refuse takes the same option.
const configError = (message: string, details?: Record<string, unknown>) =>
  new SchemaError(message, details);

const dialect = dialectFor("sqlite", { configError });

try {
  createSchema(
    {
      tables: [
        {
          name: "notes",
          primaryKey: ["id"],
          columns: [{ name: "id", type: dialect.idType, suffix: "NOT NULL" }],
        },
      ],
      // A typo: the table is "notes", not "note".
      indexes: [{ name: "ix_note_id", table: "note", columns: ["id"] }],
    },
    dialect,
    { configError },
  );
} catch (error) {
  if (error instanceof SchemaError) {
    console.log(`${error.name}: ${error.message}`);
    console.log("Details:", JSON.stringify(error.details));
  } else {
    throw error;
  }
}
