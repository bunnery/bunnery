import { createClient } from "@bunnery/client";
import { queries } from "@bunnery/client/query";
import { createApiHooks } from "@bunnery/client/react";
import { manifest } from "./api.gen";
import type { Routes } from "./api.gen";

const api = createClient<Routes>({
  baseUrl: "http://localhost:3000",
  manifest,
});
export const q = queries(api, { manifest });
export const { useApi, useApiSuspense, useApiMutation } = createApiHooks(q);
