import type {
  ContractLogSink,
  IssueContext,
  ValidationIssue,
} from "@bunnery/contract";
import { ContractError, createReceiver } from "@bunnery/contract";
import { shop } from "./contract";

type Issues = readonly ValidationIssue[];

// Failures counted by message type.
const failures = new Map<string, number>();

function track(issues: Issues, context: IssueContext) {
  const type = context.key ?? "unknown";
  failures.set(type, (failures.get(type) ?? 0) + 1);
  // Send it to your error tracker here.
  const fields = issues.map((i) => `${i.target}.${i.path}`);
  const where = fields.join(", ");
  console.log(`report: ${type} failed at ${where}`);
}

// Where the guard's own log lines go.
const logger: ContractLogSink = (event) =>
  console.log(`log ${event.level}: ${event.message}`);

const receive = createReceiver(shop, "inbound", {
  onIssues: track,
  logger,
});

const rye = { item: "rye", quantity: 2 };
await receive({ type: "signup", data: { email: "ada" } });
await receive({ type: "order", data: { quantity: 0 } });
await receive({ type: "signup", data: { email: "x" } });
await receive({ type: "order", data: rye });
const counts = Object.fromEntries(failures);
console.log("failures:", JSON.stringify(counts));

// A tracker that throws never breaks the check.
const fragile = createReceiver(shop, "inbound", {
  onIssues: () => {
    throw new Error("tracker is down");
  },
  logger,
});
const answer = await fragile({ type: "order", data: {} });
console.log("refused:", answer instanceof ContractError);
