import { rmSync } from "node:fs";
import { createCache, sqliteDriver } from "@bunnery/cache";
import { cacheThrottleStore } from "@bunnery/cache/throttle";
import { makeApp } from "./server";

const visitor = { remoteAddress: "203.0.113.7" };
const app = makeApp();

type Init = RequestInit;
async function statuses(path: string, times: number, init: Init = {}) {
  const seen = [];
  for (let n = 0; n < times; n++) {
    const answer = await app.fetch(path, { ...init, ...visitor });
    seen.push(answer.status);
  }
  return seen.join(" ");
}

const post = (password: string) => ({
  method: "POST",
  headers: { "x-password": password },
});
const signIn = (times: number, password: string) =>
  statuses("/sign-in", times, post(password));
console.log("good sign-ins", await signIn(4, "right"));
console.log("bad sign-ins ", await signIn(3, "wrong"));
console.log("then good    ", await signIn(1, "right"));

const ada = { headers: { "x-api-key": "ada" } };
console.log("ada reports  ", await statuses("/reports", 4, ada));
const last = await app.fetch("/reports", { ...ada, ...visitor });
const policy = last.headers.get("ratelimit-policy");
console.log("policy       ", policy);
console.log("search       ", await statuses("/search", 6));
console.log("health       ", await statuses("/health", 6));

// Two copies of the app, one store: they count together.
const path = "./limits.db";
const cache = createCache({ driver: sqliteDriver({ path }) });
const store = cacheThrottleStore(cache);
const [first, second] = [makeApp(store), makeApp(store)];
const both = [];
for (const copy of [first, second, first, second]) {
  const init = { headers: { "x-api-key": "grace" }, ...visitor };
  both.push((await copy.fetch("/reports", init)).status);
}
console.log("shared store ", both.join(" "));

await cache.close();
rmSync(path, { force: true });
