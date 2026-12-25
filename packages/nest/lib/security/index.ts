/**
 * `@bunnery/nest/security`: @bunnery/security on a Nest application.
 * Needs `@bunnery/security` (an optional peer of
 * @bunnery/nest, needed by this subpath only).
 *
 * ```ts
 * @Module({ imports: [SecurityModule.forRoot({ policy, identify })] })
 * export class AppModule {}
 *
 * @Post("login") @SecurityProfile("login") login() {}
 * @Post("signup") @RequireCaptcha() signup() {}
 *
 * // Partner calls, with SecurityModule.forRoot({ policy, partners }):
 * @Controller("partner") @UseGuards(PartnerGuard)
 * class Orders { @Get("orders") list(@Partner() partner: VerifiedPartner) {} }
 * ```
 */
export {
  BUN_PARTNERS,
  BUN_SECURITY,
  BUN_SECURITY_OPTIONS,
  PARTNER_ROUTE_METADATA,
  REQUIRE_CAPTCHA_METADATA,
  SECURITY_PROFILE_METADATA,
  SKIP_SECURITY_METADATA,
} from "./security.constants";
export {
  InjectSecurity,
  RequireCaptcha,
  SecurityProfile,
  SkipSecurity,
} from "./security.decorator";
export { InjectPartners, Partner, PartnerRoute } from "./partner.decorator";
export { PartnerGuard } from "./partner.guard";
export type { PartnerRouteMetadata } from "./partner.interface";
export { SecurityChallengeException } from "./security.challenge";
export {
  SecurityCaptchaException,
  SecurityRefusalException,
} from "./security.exception";
export { SecurityGuard } from "./security.guard";
export type {
  SecurityModuleAsyncOptions,
  SecurityModuleOptions,
  SecurityModuleSettings,
  SecurityProfileMetadata,
  SecuritySource,
} from "./security.interface";
export { SecurityModule } from "./security.module";
export { SECURITY_SELF_TEST_PATH, SecurityService } from "./security.service";
