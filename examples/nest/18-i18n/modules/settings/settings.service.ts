/** Where the app's settings come from: here, a fixed cookie name. */
import { Injectable } from "@nestjs/common";

@Injectable()
export class SettingsService {
  /** The cookie that holds the reader's language. */
  readonly languageCookie = "site-lang";
}
