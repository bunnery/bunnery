import { Database } from "bun:sqlite";

// Somebody deletes the newest entry, with the store's own
// record of the chain's head and its signed checkpoints.
const db = new Database("security.sqlite");
db.run(`DELETE FROM bun_security_audit WHERE n = 2`);
db.run(`DELETE FROM bun_security_audit_head`);
db.run(`DELETE FROM bun_security_audit_checkpoints`);
db.close();
console.log("Entry 2 deleted");
