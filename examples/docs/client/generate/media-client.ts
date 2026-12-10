import { createClient } from "@bunnery/client";
import { shop } from "./media";
import { manifest } from "./media.gen";
import type { Routes } from "./media.gen";

const api = createClient<Routes>({
  baseUrl: "http://localhost",
  manifest,
  schemas: () => import("./media.zod.gen"),
  // Calls the app in this process, with no server to start.
  fetch: (request) => shop.fetch(request),
});

// accept picks the media type, and with it the body's type.
const csv = await api.get("/counts", { accept: "text/csv" });
if (csv.ok) console.log(csv.data.split("\n")[0]);
const json = await api.get("/counts", {
  accept: "application/json",
});
if (json.ok) console.log(json.data.books + json.data.films);

// kind tells TypeScript which body arrived.
for (const id of ["1", "2"]) {
  const item = await api.get("/items/:id", { params: { id } });
  if (!item.ok) continue;
  if (item.data.kind === "book") console.log(item.data.title);
  else console.log(item.data.minutes, "minutes");
}
