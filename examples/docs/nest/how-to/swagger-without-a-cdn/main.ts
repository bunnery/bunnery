import "reflect-metadata";
import { BunHttpAdapter } from "@bunnery/nest";
import { docsUi } from "@bunnery/ui/docs";
import { NestFactory } from "@nestjs/core";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import { AppModule } from "./app.module";

const adapter = new BunHttpAdapter();
const app = await NestFactory.create(AppModule, adapter, {
  logger: ["error", "warn"],
});

const config = new DocumentBuilder()
  .setTitle("Books API")
  .setVersion("1.0")
  .build();
const document = SwaggerModule.createDocument(app, config);
// The document alone, at /api-json, without Swagger UI's page.
SwaggerModule.setup("api", app, document, { ui: false });

// The viewer, served by this app: nothing from another site.
const docs = docsUi({
  document: "/api-json",
  basePath: "/docs",
  title: "Books API",
});
app.use(docs.basePath, docs.router);

await app.listen(3000);
console.log(`Docs on ${await app.getUrl()}/docs`);
