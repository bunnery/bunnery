import { Injectable, Scope } from "@nestjs/common";

let opened = 0;

/** A connection to one tenant's database: one per tenant, kept between jobs. */
@Injectable({ scope: Scope.REQUEST, durable: true })
export class TenantDatabase {
  /** Which connection this is, counting from 1. */
  readonly connection = ++opened;
}
