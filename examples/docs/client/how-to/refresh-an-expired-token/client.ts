import { createClient } from "@kingsleyweb/bun-client";
import { manifest } from "./api.gen";
import type { Routes } from "./api.gen";

// The page kept an old token from yesterday.
let token = "token-0";

const api = createClient<Routes>({
  baseUrl: "http://localhost:3000",
  manifest,
  auth: {
    token: () => token,
    // Runs once, however many calls failed with 401 at the same time.
    refresh: async () => {
      const renewed = await api.post("/refresh");
      if (!renewed.ok) return null;
      token = renewed.data.token;
      return token;
    },
  },
});

// Three calls at once, all with the expired token.
const answers = await Promise.all([
  api.get("/me"),
  api.get("/me"),
  api.get("/me"),
]);
for (const answer of answers) {
  console.log(answer.status, answer.ok ? answer.data.name : "");
}

const count = await api.get("/refreshes");
if (count.ok) console.log("Refreshed", count.data, "time");
