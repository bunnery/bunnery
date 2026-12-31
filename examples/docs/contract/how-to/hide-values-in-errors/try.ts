import type { GuardOptions } from "@bunnery/contract";
import { ContractError, createReceiver } from "@bunnery/contract";
import { invite } from "./contract";

// A guest's email as a key, and a field nobody asked for.
const bad = {
  body: {
    event: "launch",
    seats: { "ada@example.com": 0 },
    note: "call 555-0100",
  },
};

async function show(label: string, options: GuardOptions) {
  const side = "inbound";
  const receive = createReceiver(invite, side, options);
  const result = await receive(bad);
  if (result instanceof ContractError) {
    console.log(label);
    for (const issue of result.issues) {
      const path = issue.path || "-";
      console.log(`  ${path}: ${issue.message}`);
    }
  }
}

await show("default", {});
await show("redactPaths", { redactPaths: true });
await show("both", {
  redactPaths: true,
  messages: "generic",
});
