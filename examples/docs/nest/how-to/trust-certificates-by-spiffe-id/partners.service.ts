import { Injectable } from "@nestjs/common";
import { Registry } from "./partners.interface";

/** The registry of partner certificates. A file here; your database in an app. */
@Injectable()
export class PartnersService {
  /** The thumbprints allowed to read invoices now, read on each call. */
  async invoiceReaders(): Promise<string[]> {
    return Registry.parse(await Bun.file("partners.json").json()).invoices;
  }
}
