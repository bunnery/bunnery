import { api } from "./control";
import { inFrench, readProblem } from "./words";

const headers = {
  Authorization: "Bearer ada-token",
  "Content-Type": "application/json",
  "X-Bun-Security-Csrf": "1",
};

// Calls the API as Ada, and prints a refusal both ways.
async function call(method: string, path: string, body?: object) {
  const init = { method, headers, body: JSON.stringify(body) };
  const response = await api.router.fetch(path, init);
  console.log(`${method} ${path}: ${response.status}`);
  if (response.ok) return;
  const problem = readProblem(await response.json());
  if (problem === undefined) return;
  console.log(`  params:  ${JSON.stringify(problem.params)}`);
  console.log(`  English: ${problem.detail}`);
  console.log(`  French:  ${inFrench(problem)}`);
}

await call("GET", "/services/billing");
await call("POST", "/groups", { id: "edge", name: "Edge" });
await call("POST", "/groups", { id: "edge", name: "Edge" });
await call("PUT", "/groups/edge", { name: "Edge servers", revision: 7 });
