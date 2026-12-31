import type { User } from "./user.interface";
import { Injectable } from "@nestjs/common";

/** API tokens and their users: in your app, your store. */
const tokens = new Map<string, User>([
  ["token-ada", { name: "Ada", role: "admin" }],
  ["token-grace", { name: "Grace", role: "viewer" }],
]);

@Injectable()
export class UsersService {
  /** The user an `Authorization: Bearer …` header names. */
  fromHeader(header: string | null) {
    const token = header?.replace(/^Bearer /, "");
    return token ? tokens.get(token) : undefined;
  }
}
