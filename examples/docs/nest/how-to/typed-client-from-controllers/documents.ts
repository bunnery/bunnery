import "reflect-metadata";
import { generateOpenApi } from "@bunnery/common/lib/docs";
import { BunHttpAdapter } from "@bunnery/nest";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module";

/** The app's OpenAPI document, read with no server left running. */
export default async function documents() {
  const adapter = new BunHttpAdapter();
  const app = await NestFactory.create(AppModule, adapter, {
    logger: false,
  });
  await app.init();
  try {
    const info = { title: "Users", version: "1.0.0" };
    return generateOpenApi(adapter.instance, info);
  } finally {
    await app.close();
  }
}
