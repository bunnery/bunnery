import { dialectFor } from "@bunnery/sql/dialect";
import { statements } from "./statements";

for (const adapter of ["postgres", "mysql"] as const) {
  const { save } = statements(dialectFor(adapter));
  console.log(`${adapter}: ${save}`);
}
