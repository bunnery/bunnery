import { connectAgent } from "@kingsleyweb/bun-security/agent";
import { handler } from "./app";
import { recorder, ring, security } from "./security";

// What control.ts and setup.ts wrote.
const secret = await Bun.file("agent-secret.txt").text();
const publicKey = await Bun.file("bundle-key.pem").text();

const agent = connectAgent({
  url: "http://127.0.0.1:4000/security-api",
  service: "my-app",
  agent: "my-app-1",
  secret,
  publicKeys: { "bundles-1": publicKey },
  security,
  stateFile: "agent-state.json",
  events: { ring, recorder },
});
await agent.sync();
const { bundle, lastError } = agent.status();
const loaded = bundle ? "Policy loaded" : "No policy";
console.log(lastError ? `${loaded}: ${lastError}` : loaded);

const server = Bun.serve({ port: 3000, fetch: handler });

console.log(`Listening on ${server.url}`);
