/**
 * `BunHttpAdapter.set()`: the settings it applies take their own value
 * types; any other name takes any value (it only warns). Checked by
 * `bun run check`.
 */
import { BunHttpAdapter } from "../lib";

const adapter = new BunHttpAdapter();

// The applied settings, with their value types.
adapter.set("trust proxy", true);
adapter.set("trust proxy", 1);
adapter.set("trust proxy", "loopback, 10.0.0.0/8");
adapter.set("trust proxy", ["loopback"]);
adapter.set("trust proxy", (_addr: string, hop: number) => hop < 1);
adapter.set("views", "./views");
adapter.set("views", ["./views", "./shared"]);
adapter.set("view engine", "ejs");
adapter.set("view cache", false);
adapter.set("view options", { delimiter: "?" });

// Any other setting takes any value.
adapter.set("x-powered-by", false);
adapter.set("json spaces", 2);
adapter.set("custom", new Date());
adapter.enable("case sensitive routing");
adapter.disable("etag");

// A setting this adapter applies refuses a value of the wrong type.
// @ts-expect-error `view cache` is a boolean
adapter.set("view cache", "yes");
// @ts-expect-error `views` is a path or a list of paths
adapter.set("views", 42);
// @ts-expect-error `trust proxy` is a TrustProxyOption
adapter.set("trust proxy", { hops: 1 });
// @ts-expect-error `view engine` is an extension
adapter.set("view engine", true);
