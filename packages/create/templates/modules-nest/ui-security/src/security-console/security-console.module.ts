import { Module } from "@nestjs/common";
import { SecurityConsoleService } from "./security-console.service";

/** The security console at `/admin/security`, over its control plane at `/admin/security-api`. */
@Module({ providers: [SecurityConsoleService] })
export class SecurityConsoleModule {}
