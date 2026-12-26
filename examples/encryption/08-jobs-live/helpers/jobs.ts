/**
 * The jobs API of the `08-jobs-live` examples: a context that publishes its
 * events, a worker, and `createJobsApi()` with its live-events socket,
 * behind the recording proxy. A helper, not an example.
 */
import type { ProxyOptions } from "../../shared/proxy";
import type { JobsApiConfig } from "@bunnery/jobs";
import type {
  JobsLive,
  JobsLiveOptions,
  JobsLiveSnapshot,
} from "@bunnery/jobs/api/contract";
import { noopLogger } from "@bunnery/common";
import { BunJobs, createJobsApi } from "@bunnery/jobs";
import { connectJobsLive } from "@bunnery/jobs/api/contract";
import { createApp } from "../../shared/app";
import { waitFor } from "../../shared/console";
import { startProxy } from "../../shared/proxy";

/** What {@link serveJobs} takes. */
export interface ServeJobsOptions {
  /** The API's own `basePath`. Default: `"/admin/jobs"`. */
  basePath?: string;
  /** The socket's options: `encryption` among them. Default: plain. */
  websocket?: Exclude<JobsApiConfig["websocket"], true | undefined>;
  /** The API's `authorize`. Default: everything is allowed. */
  authorize?: JobsApiConfig["authorize"];
  /** The proxy's options: a `rewrite` of the path. */
  proxy?: ProxyOptions;
}

/** Serves a jobs API with its socket, behind a recording proxy. */
export async function serveJobs(options: ServeJobsOptions = {}) {
  const basePath = options.basePath ?? "/admin/jobs";
  const jobs = new BunJobs({
    namespace: "encrypted-live",
    publishEvents: true,
    logger: noopLogger,
  });
  const worker = jobs.worker<{ to: string }, { sent: true }>(
    "mail",
    async (job) => {
      if (job.data.to.startsWith("fail")) {
        throw new Error(`The mail server refused ${job.data.to}`);
      }
      return { sent: true };
    },
    { concurrency: 1, pollInterval: 25 },
  );
  const running = worker.run();
  /** The channels the server authorized a subscription to, in order. */
  const authorized: string[] = [];
  const allow = options.authorize ?? (() => true);
  const api = createJobsApi({
    jobs,
    basePath,
    logger: noopLogger,
    authorize: async (req, context) => {
      const allowed = await allow(req, context);
      if (
        context.action === "events.subscribe" &&
        allowed === true &&
        context.channel
      ) {
        authorized.push(context.channel);
      }
      return allowed;
    },
    websocket: {
      heartbeatMs: 500,
      coalesceProgressMs: 0,
      ...options.websocket,
    },
  });
  const app = createApp();
  // The socket first: `encryptedRoute()` in an app would refuse its upgrade.
  api.websocket!.attach(app);
  app.use(api.basePath, api.router);
  const { port } = await app.listen(0);
  const proxy = startProxy(`http://127.0.0.1:${port}`, options.proxy);
  /** The clients made by {@link connect}, closed at the end. */
  const clients: JobsLive[] = [];
  return {
    jobs,
    api,
    proxy,
    /** The socket's address through the proxy, as a page or a CLI calls it. */
    url: `${proxy.url.replace(/^http/, "ws")}${basePath}/ws`,
    /** The socket's address straight to the server, past the proxy. */
    direct: (path = `${basePath}/ws`) => `ws://127.0.0.1:${port}${path}`,
    /**
     * Waits until the server has let a client subscribe to `channel`, so an
     * event made after it reaches the client. (A subscription is held a
     * moment after it is authorized; an event made before that is not sent.)
     */
    held: async (channel: string, times = 1): Promise<void> => {
      await waitFor(
        `the subscription to ${channel}`,
        () => authorized.filter((one) => one === channel).length >= times,
      );
      await Bun.sleep(20);
    },
    /** Connects a client that is closed with the rest. */
    connect: (live: JobsLiveOptions): JobsLive => {
      const client = connectJobsLive({
        reconnect: { initialMs: 50, maxMs: 200 },
        ...live,
      });
      clients.push(client);
      return client;
    },
    /** Stops everything. */
    close: async () => {
      for (const client of clients) client.close();
      await api.close();
      await proxy.close();
      await app.close();
      await worker.close();
      await running;
      await jobs.close();
    },
  };
}

/** Waits until `live`'s snapshot passes `test`, and returns it. */
export async function until(
  live: JobsLive,
  label: string,
  test: (snapshot: JobsLiveSnapshot) => boolean,
): Promise<JobsLiveSnapshot> {
  await waitFor(label, () => test(live.snapshot()));
  return live.snapshot();
}
