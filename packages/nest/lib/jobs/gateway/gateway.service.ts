import type { HttpAdapterHost } from "@nestjs/core";
import { BunHttpAdapter } from "../../BunHttpAdapter";

/**
 * Whether `value` is this package's HTTP adapter. `instanceof` is the first
 * test and a capability probe the second: a package shipping raw `.ts` can
 * be loaded twice under some resolutions, and two copies of one class fail
 * `instanceof` while being the same adapter.
 */
function isBunAdapter(value: unknown): value is BunHttpAdapter {
  if (value instanceof BunHttpAdapter) {
    return true;
  }
  return (
    typeof value === "object" &&
    value !== null &&
    "use" in value &&
    typeof value.use === "function" &&
    "getInstance" in value &&
    typeof value.getInstance === "function" &&
    // The mark of this package's adapter: the `BunWebSocket` the gateway
    // attaches to. An Express or Fastify adapter has nothing of the sort.
    "webSocketAdapter" in value &&
    value.webSocketAdapter !== undefined
  );
}

/** The application's adapter, which must be this package's, or a `TypeError` saying how to make it so. */
export function requireGatewayAdapter(
  host: HttpAdapterHost | undefined,
): BunHttpAdapter {
  const adapter = host?.httpAdapter;
  if (isBunAdapter(adapter)) {
    return adapter;
  }
  const got =
    adapter === undefined
      ? "no HTTP adapter (the application was not created with one)"
      : adapter.constructor.name;
  throw new TypeError(
    `BunJobsGatewayModule requires @bunnery/nest's BunHttpAdapter: expected BunHttpAdapter, got ${got}. Create the application with \`NestFactory.create(AppModule, new BunHttpAdapter())\`.`,
  );
}
