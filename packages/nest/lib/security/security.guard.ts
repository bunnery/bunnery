/**
 * `SecurityGuard`: @bunnery/security's route stage as a Nest guard (plan §3.5).
 */
import type { BunRequest, BunResponse } from "@bunnery/common";
import type { CanActivate, ExecutionContext } from "@nestjs/common";
import type { CaptchaRequirement } from "@bunnery/security";
import type { SecurityProfileMetadata } from "./security.interface";
import { Inject, Injectable } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import {
  REQUIRE_CAPTCHA_METADATA,
  SECURITY_PROFILE_METADATA,
  SKIP_SECURITY_METADATA,
} from "./security.constants";
import { challengeRefusal } from "./security.challenge";
import { SecurityRefusalException } from "./security.exception";
import { SecurityService } from "./security.service";

/**
 * The route stage of @bunnery/security on a Nest application: for each HTTP
 * request that reaches a route, the route's `@SecurityProfile()` and
 * `@SkipSecurity()`, the caller from `identify(req)`, the limits and
 * counted rules keyed on the caller or the route, the lists' user and
 * API-key entries, bans of the caller, canary credentials, then the CSRF
 * check. A refusal is a `SecurityRefusalException` for Nest's exception
 * layer; a challenge, when the engine has a challenge flow, is a
 * `SecurityChallengeException` carrying the flow's page or descriptor.
 * An admitted request then meets the CAPTCHA check: the policy's CAPTCHA
 * rules, a `captcha` decision, and the route's `@RequireCaptcha()`; its
 * refusal is a `SecurityCaptchaException`, already sent.
 * Other contexts (WebSocket gateways, microservices) pass.
 *
 * `SecurityModule` provides it as `APP_GUARD` unless `globalGuard: false`. Its
 * constructor parameters are declared explicitly (`@Inject`), so injection
 * never rests on inherited or emitted metadata, which can fail a subclass on a
 * cold boot.
 */
@Injectable()
export class SecurityGuard implements CanActivate {
  constructor(
    /** The engine on the adapter, which runs the route stage. */
    @Inject(SecurityService) private readonly service: SecurityService,
    /** Reads the route's `@SecurityProfile()`, `@SkipSecurity()` and `@RequireCaptcha()`. */
    @Inject(Reflector) private readonly reflector: Reflector,
  ) {}

  /** Runs the route stage for an HTTP request; passes any other context. */
  canActivate(context: ExecutionContext): Promise<boolean> | boolean {
    if (context.getType() !== "http") return true;
    const targets = [context.getHandler(), context.getClass()];
    const profile = this.reflector.getAllAndOverride<
      SecurityProfileMetadata | undefined
    >(SECURITY_PROFILE_METADATA, targets);
    const skip = this.reflector.getAllAndOverride<
      readonly string[] | undefined
    >(SKIP_SECURITY_METADATA, targets);
    const required = this.reflector.getAllAndOverride<
      CaptchaRequirement | undefined
    >(REQUIRE_CAPTCHA_METADATA, targets);
    const http = context.switchToHttp();
    const req = http.getRequest<BunRequest>();
    const res = http.getResponse<BunResponse>();
    return this.service.routeStage(req, res, profile, skip).then(
      () => this.service.captchaStage(req, res, required),
      async (error: unknown) => {
        // A challenge is answered with the flow's page or descriptor.
        throw error instanceof SecurityRefusalException
          ? await challengeRefusal(this.service.security, req, res, error)
          : error;
      },
    );
  }
}
