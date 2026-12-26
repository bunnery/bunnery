import process from "node:process";
import type { DriverConfig } from "@bunnery/jobs";

// The same database as separate fields, as a secrets
// manager or a platform's settings hand them over.
export const driver: DriverConfig = {
  type: "sql",
  adapter: "mysql", // or "mariadb"
  connection: {
    host: process.env.DB_HOST ?? "127.0.0.1",
    port: 3306,
    user: process.env.DB_USER ?? "user",
    password: process.env.DB_PASSWORD ?? "password",
    database: "app",
    tls: true,
  },
  tablePrefix: "jobs_",
};
