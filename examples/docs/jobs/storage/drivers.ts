import type { DriverConfig } from "@kingsleyweb/bun-jobs";
import process from "node:process";

const url = process.env.DATABASE_URL ?? "";

export const choices: Record<string, DriverConfig> = {
  // One program. Gone when it stops.
  memory: { type: "memory" },
  // Programs on one computer.
  file: { type: "file", root: "./jobs-data" },
  sqlite: { type: "sql", url: "sqlite://jobs.db" },
  // Programs on any number of servers.
  postgres: { type: "sql", url }, // postgres://…
  mysql: { type: "sql", url }, // mysql://…
  redis: { type: "redis", url }, // redis://…
  mongodb: { type: "mongodb", url }, // mongodb://…
};
