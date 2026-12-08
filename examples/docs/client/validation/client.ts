import { createClient, ValidationError } from "@kingsleyweb/bun-client";
import { manifest } from "./api.gen";
import type { Routes } from "./api.gen";

const api = createClient<Routes>({
  baseUrl: "http://localhost:3000",
  manifest,
  // The rules, loaded the first time a call needs them.
  schemas: () => import("./api.zod.gen"),
});

try {
  await api.post("/todos", { body: { title: "" } });
} catch (error) {
  if (!(error instanceof ValidationError)) throw error;
  for (const issue of error.issues) {
    console.log("Not sent:", issue.path, "-", issue.message);
  }
}

// The server checks too: here the client's checks are off.
const unchecked = await api.post("/todos", {
  body: { title: "" },
  validate: false,
});
if (unchecked.status === 400) {
  console.log("Server:", unchecked.error.issues[0]?.message);
}
