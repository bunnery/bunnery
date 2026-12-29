import process from "node:process";
import { securityPolicySchema } from "@bunnery/security";

// Checks each policy file named on the command line, as
// a server would before using it.
let failed = false;
for (const file of Bun.argv.slice(2)) {
  const policy: unknown = await Bun.file(file).json();
  const schema = securityPolicySchema["~standard"];
  const result = await schema.validate(policy);
  if (!result.issues) {
    console.log(`${file}: ok`);
    continue;
  }
  failed = true;
  console.log(`${file}:`);
  for (const issue of result.issues) {
    const path = (issue.path ?? []).map((part) =>
      typeof part === "object" ? String(part.key) : String(part),
    );
    console.log(`  ${path.join(".")}: ${issue.message}`);
  }
}
if (failed) process.exitCode = 1;
