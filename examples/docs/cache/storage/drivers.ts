import {
  fileDriver,
  memoryDriver,
  mysqlDriver,
  postgresDriver,
  redisDriver,
  sqliteDriver,
} from "@kingsleyweb/bun-cache";

const url = Bun.env.CACHE_URL ?? "";

export const choices = {
  // One program. Gone when it stops.
  memory: () => memoryDriver(),
  // Programs on one computer.
  file: () => fileDriver({ root: "./cache-data" }),
  sqlite: () => sqliteDriver({ path: "cache.db" }),
  // Programs on any number of servers.
  postgres: () => postgresDriver({ url }), // postgres://…
  mysql: () => mysqlDriver({ url }), // mysql://…
  redis: () => redisDriver({ url }), // redis://…
};
