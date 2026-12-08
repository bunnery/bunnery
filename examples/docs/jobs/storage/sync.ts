import type { DriverConfig } from "@bunnery/jobs";

export const driver: DriverConfig = {
  type: "sql",
  url: "sqlite://jobs.db",
  syncSchema: true,
};
