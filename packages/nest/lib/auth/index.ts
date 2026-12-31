/**
 * `@bunnery/nest/auth`: better-auth on a Nest application.
 * Needs `@bunnery/auth` (an optional peer of @bunnery/nest,
 * needed by this subpath only) and the app's own `better-auth`.
 *
 * ```ts
 * @Module({ imports: [AuthModule.forRoot({ auth })] })
 * export class AppModule {}
 *
 * @Get("me") @UseGuards(AuthGuard) me(@CurrentUser() user: AuthSession<typeof auth>["user"]) {}
 * ```
 */
export { AUTH } from "./auth.constants";
export type { ParamDecoratorOptions } from "../paramDecorator";
export {
  AllowAnonymous,
  CurrentUser,
  InjectAuth,
  RequireRoles,
  Session,
} from "./auth.decorator";
export { AuthGuard } from "./auth.guard";
export type {
  AuthModuleAsyncOptions,
  AuthModuleOptions,
} from "./auth.interface";
export { AuthModule } from "./auth.module";
