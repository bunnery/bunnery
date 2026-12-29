import type { TenantRequest } from "./invoice.interface";
import { Inject, Injectable, Scope } from "@nestjs/common";
import { REQUEST } from "@nestjs/core";

let opened = 0;

/** A connection to one tenant's database: one per tenant, kept between jobs. */
@Injectable({ scope: Scope.REQUEST, durable: true })
export class TenantDatabase {
  /** Which connection this is, counting from 1. */
  readonly connection = ++opened;

  /** The tenant whose database it is. */
  readonly tenant: string;

  // In a durable tree, REQUEST is the strategy's payload, not a job.
  constructor(@Inject(REQUEST) request: TenantRequest) {
    this.tenant = request.tenant;
  }
}
