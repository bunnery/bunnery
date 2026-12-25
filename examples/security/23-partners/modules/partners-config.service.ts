/**
 * Where the async module reads its partner verification from: a provider
 * of the app's own, standing in for one that loads clients from a
 * database or a config service.
 */
import type { PartnerVerification } from "@bunnery/security/partners";
import { Injectable } from "@nestjs/common";
import { PARTNERS } from "./partners.service";

@Injectable()
export class PartnersConfigService {
  /** The verification `SecurityModule.forRootAsync()`'s factory returns as `partners`. */
  readonly partners: PartnerVerification = PARTNERS;
}
