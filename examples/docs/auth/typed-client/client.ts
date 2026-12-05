import { createAuthClient } from "@kingsleyweb/bun-auth/client";
import type { Routes } from "./auth.gen";
import { manifest } from "./auth.gen";

export const authClient = createAuthClient<Routes>({
  baseUrl: "http://localhost:3000/api/auth",
  manifest,
});
