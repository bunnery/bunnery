/** Forms behind a CAPTCHA, chosen per route with `@RequireCaptcha()`. */
import { RequireCaptcha } from "@bunnery/nest/security";
import { Controller, Post } from "@nestjs/common";

@Controller()
export class CaptchaController {
  /** The first provider registered (the proof of work). */
  @Post("contact")
  @RequireCaptcha()
  contact(): { sent: true } {
    return { sent: true };
  }

  /** The policy's rule "signup", and its provider. */
  @Post("signup")
  @RequireCaptcha("signup")
  signup(): { created: true } {
    return { created: true };
  }

  /** A scoring provider, its action and the lowest score that passes. */
  @Post("login")
  @RequireCaptcha({ provider: "scored", action: "login", minScore: 0.5 })
  login(): { signedIn: true } {
    return { signedIn: true };
  }

  /** A provider that is not registered: a ConfigError on the first request. */
  @Post("misnamed")
  @RequireCaptcha({ provider: "nowhere" })
  misnamed(): { ok: true } {
    return { ok: true };
  }

  /** No CAPTCHA: the control. */
  @Post("open")
  open(): { ok: true } {
    return { ok: true };
  }
}
