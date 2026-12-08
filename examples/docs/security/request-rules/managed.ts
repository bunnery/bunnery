import type { SecurityPolicy } from "@bunnery/security";

export const policy: SecurityPolicy = {
  requestRules: {
    managed: { mode: "enforce" },
  },
};
