import { Injectable } from "@nestjs/common";

/** What the listeners heard, for a route to show. */
@Injectable()
export class HeardService {
  readonly added: string[] = [];
  readonly sent: string[] = [];
  readonly dead: string[] = [];
}
