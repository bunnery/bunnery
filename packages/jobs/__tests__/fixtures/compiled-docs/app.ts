/**
 * A small app for `api/compiled.test.ts`, built with `bun build --compile`
 * and run away from any `node_modules`: it serves the management API's
 * OpenAPI and AsyncAPI documents, whose default `info.version` is read from
 * the package's `package.json`, and prints both versions as one JSON line.
 */
import process from "node:process";
import { BunJobs, createJobsApi, MemoryDriver } from "../../../lib/index";

const jobs = new BunJobs({ namespace: "compiled", driver: new MemoryDriver() });
const api = createJobsApi({
  jobs,
  basePath: "/jobs",
  authorize: () => true,
  logger: () => undefined,
});
const versions: unknown[] = [];
for (const path of ["/openapi.json", "/asyncapi.json"]) {
  const response = await api.router.fetch(path);
  const doc = (await response.json()) as { info?: { version?: string } };
  versions.push([response.status, doc.info?.version]);
}
console.log(JSON.stringify(versions));
process.exit(0);
