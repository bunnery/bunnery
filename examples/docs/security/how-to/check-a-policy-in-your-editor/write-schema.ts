import { SECURITY_POLICY_JSON_SCHEMA } from "@bunnery/security";

// The policy format's JSON Schema, for your editor.
const text = JSON.stringify(SECURITY_POLICY_JSON_SCHEMA, null, 2);
await Bun.write("security-policy.schema.json", text);
console.log("Wrote security-policy.schema.json");
