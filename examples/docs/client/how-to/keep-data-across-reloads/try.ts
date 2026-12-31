import { IDBFactory } from "fake-indexeddb";
import { app, served } from "./api";
import { loadPage } from "./persist";

// One IndexedDB for every "load", as a browser keeps one.
const indexedDB = new IDBFactory();
const fetch = (request: Request) => app.fetch(request);

async function visit(label: string, typesHash: string, idb = indexedDB) {
  const before = served.count;
  const page = await loadPage({ fetch, typesHash, indexedDB: idb });
  const cached = page.recipes.getSnapshot().data !== undefined;
  // Subscribing fetches only what is missing or stale.
  let leave = () => {};
  await new Promise<void>((shown) => {
    leave = page.recipes.subscribe(() => {
      if (page.recipes.getSnapshot().data) shown();
    });
    if (cached) shown();
  });
  const names = page.recipes.getSnapshot().data?.map((r) => r.name);
  const asked = served.count - before;
  console.log(`${label}: cached ${cached}, requests ${asked}`);
  console.log(`  shows: ${names?.join(", ")}`);
  await Bun.sleep(50); // the save is throttled
  leave();
  page.stop();
  page.queryClient.clear();
}

await visit("first visit", "types-v1");
await visit("reload", "types-v1");
await visit("after a deploy", "types-v2");
// The control: a browser with nothing saved asks again.
await visit("empty browser", "types-v2", new IDBFactory());
