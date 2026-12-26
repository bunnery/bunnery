/** Every installer, by the part of the app it adds. */
import type { Installer } from "../installer";
import type { BaseName, CoreName, ModuleName } from "../modules";
import { authModule } from "./auth";
import { cacheModule } from "./cache";
import { commonBase } from "./common";
import { encryptionModule } from "./encryption";
import { jobsModule } from "./jobs";
import { nestBase } from "./nest";
import { sqlModule } from "./sql";
import { securityCore } from "./security";
import { uiModule } from "./ui";

/** The installer of each base; a base without one cannot be scaffolded by this version yet. */
export const BASE_INSTALLERS: Readonly<Partial<Record<BaseName, Installer>>> = {
  common: commonBase,
  nest: nestBase,
};

/** The installer of each part of the core. */
export const CORE_INSTALLERS: Readonly<Record<CoreName, Installer>> = {
  security: securityCore,
};

/** The installer of each module; a module without one cannot be scaffolded by this version yet. */
export const MODULE_INSTALLERS: Readonly<
  Partial<Record<ModuleName, Installer>>
> = {
  jobs: jobsModule,
  cache: cacheModule,
  sql: sqlModule,
  auth: authModule,
  ui: uiModule,
  encryption: encryptionModule,
};
