import process from "node:process";
import { BunHttpAdapter } from "@bunnery/common";
import {
  clientCertificate,
  forwardedClientCertificate,
} from "@bunnery/common/mtls";
import { createRemoteExecutor } from "@bunnery/jobs/remote";

const secret =
  process.env.EXECUTOR_SECRET ?? "replace-me-with-32-random-characters";
const executor = createRemoteExecutor({
  secret,
  handlers: {
    resize: async (job) => `${job.id} resized`,
  },
});

// The body reaches the executor byte for byte.
const app = new BunHttpAdapter(3000, { request: { parseBody: false } });

// The platform ended TLS and forwards the certificate in a
// header: believed only from the platform's own address.
app.use(
  forwardedClientCertificate({
    from: "rfc9440",
    proxies: ["loopback"], // the platform's addresses, in production
    verify: { ca: await Bun.file("ca.crt").text() },
  }),
);
app.use(async (req, res) => {
  const cert = clientCertificate(req);
  if (!cert?.subject?.includes("CN=jobs-worker")) {
    res.status(403).json({ code: "not-a-worker" });
    return;
  }
  res.send(await executor(req.request));
});

await app.listen(3000);
console.log("Executor on http://localhost:3000/");
