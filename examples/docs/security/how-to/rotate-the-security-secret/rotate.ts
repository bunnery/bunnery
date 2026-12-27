import { memoryDriver } from "@bunnery/cache";
import { startApp } from "./app";

const current = Bun.env.SECURITY_SECRET!;
const previous = Bun.env.SECURITY_SECRET_PREVIOUS!;
// Stands in for your Redis or SQLite store.
const driver = memoryDriver();

type App = Awaited<ReturnType<typeof startApp>>;

async function signIn(app: App, password: string) {
  const body = new URLSearchParams({ username: "erin", password });
  const url = new URL("/login", app.url);
  const response = await fetch(url, { method: "POST", body });
  await response.body?.cancel();
  console.log(`  ${password}: ${response.status}`);
}

console.log("1. The old secret alone");
const before = await startApp(previous, driver);
await signIn(before, "guess-1");
await signIn(before, "guess-2");
await signIn(before, "correct horse");
await before.stop();

console.log("2. The new secret alone");
const forgetful = await startApp(current, driver);
await signIn(forgetful, "correct horse");
await forgetful.stop();

console.log("3. Both, the new one first");
const rotating = await startApp([current, previous], driver);
await signIn(rotating, "correct horse");
const { keying } = rotating.security.status();
console.log(`  secrets: ${keying.secrets}`);
console.log(`  old-key matches: ${keying.previousMatches.bans}`);
await rotating.stop();

console.log("4. The new secret alone, after the move");
const after = await startApp(current, driver);
await signIn(after, "correct horse");
await after.stop();
