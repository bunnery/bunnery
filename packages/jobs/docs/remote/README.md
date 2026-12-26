# Remote workers and executors

A **remote worker** takes jobs from a @bunnery/jobs queue and has each
attempt run somewhere else: on a **remote executor**, a process that may run
on another machine, in another platform's functions, or in another
language. The worker keeps the queue, the lock and the retries; the
executor runs the job's code and answers with its outcome. Every message
between them is signed, so neither the network nor a proxy on the way can
change an outcome.

| You want to | Read |
|---|---|
| Run a queue's jobs on an executor | the package README's [A remote executor per attempt](../../README.md#a-remote-executor-per-attempt-remoteworker) |
| Run an executor | [The executor guide](executor-guide.md) |
| Run it on Cloudflare Workers, AWS Lambda or another platform | the package README's [runtime adapters](../../README.md#on-a-serverless-platform-runtime-adapters) |
| Test an executor, in any language | [The executor guide](executor-guide.md#4-testing-it), and `bunnery-jobs conform` |
| Choose how the two talk | [Choosing a binding](transports.md), then [`http`](transports/http.md), [`http-stream`](transports/http-stream.md), [`ws`](transports/websocket.md), [`tcp`](transports/tcp.md), [`sse`](transports/sse.md) or, experimental, [`udp`](transports/udp.md) |
| Know whether the executor is well | [Health](health.md) |
| Run a runner's runs on an executor | the package README's [Runs on a remote executor](../../README.md#runs-on-a-remote-executor-remoterunner) |
| Carry the requests through a platform's API | [Writing a compute provider](../providers/author-guide.md#14-an-execute-facet) |
| Run an executor written in another language | [The reference executors](https://github.com/bunnery/bunnery/tree/develop/executors#readme): C#, C++, Go, Java, Kotlin, Node.js, PHP, Python, Ruby, Rust and Swift, each one file or a few, no dependency |
| Write an executor or a worker in another language | [The protocol](PROTOCOL.md), with [its OpenAPI document](openapi.json) |
| Know what it does not do | [Limitations](LIMITATIONS.md) |

The shortest working pair, on one machine:

```ts
import { BunJobs } from "@bunnery/jobs";
import { createRemoteExecutor } from "@bunnery/jobs/remote";
import { serveHttp } from "@bunnery/jobs/remote/serve";

const secret = process.env.BUN_JOBS_SECRET!; // at least 32 bytes

// The executor: runs "resize" jobs.
const server = serveHttp(
  createRemoteExecutor({
    secret,
    handlers: { resize: async (job) => ({ resized: job.id }) },
  }),
  { port: 0 },
);

// The worker: takes the "media" queue's jobs and sends them there.
const jobs = new BunJobs({ namespace: "app" });
jobs.remoteWorker("media", { url: server.url.href, secret });

const job = await jobs.queue("media").add("resize", { src: "a.png" });
```
