import { Database } from "bun:sqlite";

// Somebody with access to the database rewrites who
// made the first change.
const db = new Database("security.sqlite");
db.run(
  `UPDATE bun_security_audit
   SET entry = replace(entry, '"ada"', '"eve"')
   WHERE n = 1`,
);
db.close();
console.log("Entry 1 now says eve");
