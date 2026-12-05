import type { DriverConfig } from "@kingsleyweb/bun-jobs";

export const driver: DriverConfig = {
  type: "sql",
  url: "sqlite://jobs.db",
  syncSchema: true,
};
