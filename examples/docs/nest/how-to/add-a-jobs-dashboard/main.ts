import "reflect-metadata";
import { BunHttpAdapter } from "@bunnery/nest";
import { BUN_JOBS_API, guardsAuthorize } from "@bunnery/nest/jobs";
import { jobsUi } from "@bunnery/ui/jobs";
import { ModuleRef, NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module";
import { SessionGuard } from "./session.guard";

const adapter = new BunHttpAdapter();
const app = await NestFactory.create(AppModule, adapter, {
  logger: ["error", "warn"],
});

const moduleRef = app.get(ModuleRef);
const ui = jobsUi({
  api: app.get(BUN_JOBS_API),
  basePath: "/admin/jobs",
  authorize: guardsAuthorize(moduleRef, [SessionGuard]),
});
adapter.use(ui.basePath, ui.router);

await app.listen(3000);
console.log(`Dashboard at ${await app.getUrl()}/admin/jobs`);
