import type { SecurityPolicy } from "@kingsleyweb/bun-security";

export const policy: SecurityPolicy = {
  requestRules: {
    managed: { mode: "enforce" },
  },
};
