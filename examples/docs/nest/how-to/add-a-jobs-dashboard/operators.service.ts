import { Injectable } from "@nestjs/common";

/** Signed-in session cookies: in your app, your sign-in's store. */
const sessions = new Map([["sid-ada", "Ada"]]);

@Injectable()
export class OperatorsService {
  /** The operator a session cookie belongs to, if any. */
  operatorOf(sid: unknown) {
    return typeof sid === "string" ? sessions.get(sid) : undefined;
  }
}
