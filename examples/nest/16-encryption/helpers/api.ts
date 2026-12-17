/**
 * The app that the `16-encryption` examples share, served behind the recording
 * proxy of the encryption examples. A helper, not an example: `run-all.ts`
 * skips this folder.
 *
 * Its default export documents the app without a server, which is what
 * `bun-client generate --module` reads. `api.gen.ts` beside it is committed
 * output, written by `bun run gen:client` in `examples/nest`.
 */
import type { Proxy } from "../../../encryption/shared/proxy";
import type { INestApplication } from "@nestjs/common";
import { generateOpenApi } from "@bunnery/common/lib/docs";
import { generateEncryptionKeys } from "@bunnery/encryption/server";
import { BunHttpAdapter } from "@bunnery/nest";
import { NestFactory } from "@nestjs/core";
import { startProxy } from "../../../encryption/shared/proxy";
import { AppModule } from "../modules/app/app.module";
import "reflect-metadata";

/** The key pair of this run. A real one is made once, with `bunx @bunnery/encryption keygen`. */
export const keys = generateEncryptionKeys({ id: "nest" });

/** The app, not listening yet. */
async function createApp(): Promise<{
  app: INestApplication;
  adapter: BunHttpAdapter;
}> {
  const adapter = new BunHttpAdapter(0);
  const app = await NestFactory.create(
    AppModule.forRoot(keys.privateKey),
    adapter,
    { logger: false },
  );
  return { app, adapter };
}

/** The app on a free port, and a proxy in front of it that keeps what goes past. */
export async function serveApp(): Promise<{
  /** The application, to get its providers from. */
  app: INestApplication;
  /** The proxy. A page calls `proxy.url`. */
  proxy: Proxy;
  /** Stops both. */
  close: () => Promise<void>;
}> {
  const { app, adapter } = await createApp();
  await app.listen(0);
  const proxy = startProxy(`http://127.0.0.1:${adapter.listeningPort}`);
  return {
    app,
    proxy,
    close: async () => {
      await proxy.close();
      await app.close();
    },
  };
}

/** The app's OpenAPI document, for `bun-client generate --module`. */
export default async function documents(): Promise<{ openapi: object }> {
  const { app, adapter } = await createApp();
  await app.init();
  try {
    const { document } = generateOpenApi(adapter.instance, {
      title: "Payments",
      version: "1.0.0",
    });
    return { openapi: document };
  } finally {
    await app.close();
  }
}
