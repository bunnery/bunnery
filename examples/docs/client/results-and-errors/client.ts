import {
  createClient,
  HttpError,
  NetworkError,
  TimeoutError,
} from "@kingsleyweb/bun-client";
import { manifest } from "./api.gen";
import type { Routes } from "./api.gen";

const api = createClient<Routes>({
  baseUrl: "http://localhost:3000",
  manifest,
  // Leave out the notes on each retry.
  logger: { warn: console.warn, error: console.error, debug() {} },
});

// 1. A declared error status is an answer, not an exception.
const missing = await api.get("/todos/:id", { params: { id: 9 } });
if (!missing.ok) console.log(missing.status, missing.error.error);

// 2. throwOnError: true gives the data, or throws HttpError.
try {
  const options = { params: { id: 9 }, throwOnError: true } as const;
  await api.get("/todos/:id", options);
} catch (error) {
  if (error instanceof HttpError) console.log("HttpError", error.status);
}

// 3. A 503 is tried again, twice by default.
const report = await api.get("/report");
if (report.ok) console.log(report.data.title);

// 4. A call that takes too long.
try {
  await api.get("/slow", { timeout: 500 });
} catch (error) {
  if (error instanceof TimeoutError) console.log(error.message);
}

// 5. No server at that address.
const nowhere = createClient<Routes>({
  baseUrl: "http://localhost:1",
  manifest,
  retry: false,
});
try {
  await nowhere.get("/report");
} catch (error) {
  if (error instanceof NetworkError) console.log(error.message);
}
