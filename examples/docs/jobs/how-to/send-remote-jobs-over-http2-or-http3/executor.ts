import process from "node:process";
import { createRemoteExecutor } from "@bunnery/jobs/remote";
import type { RemoteJob } from "@bunnery/jobs/remote";
import { serveHttp } from "@bunnery/jobs/remote/serve";

const secret =
  process.env.EXECUTOR_SECRET ?? "replace-me-with-32-random-characters";

// The data each resize job carries.
type Photo = RemoteJob<{ file: string }>;

const executor = createRemoteExecutor({
  secret,
  handlers: {
    resize: (job: Photo) => `${job.data.file} resized`,
  },
});

// HTTP/2 and HTTP/3 are always encrypted: both need tls.
const tls = {
  cert: await Bun.file("cert.pem").text(),
  key: await Bun.file("key.pem").text(),
};
const server = serveHttp(executor, {
  hostname: "127.0.0.1",
  port: 4000,
  tls,
  http2: true, // HTTP/2 beside HTTP/1.1, on the TCP port
  http3: true, // HTTP/3 on the same port number, over UDP
});
console.log(`Executor on ${server.url}`);

process.on("SIGTERM", () => void server.stop());
