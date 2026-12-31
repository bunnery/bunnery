import { Controller, Get, Version, VERSION_NEUTRAL } from "@nestjs/common";

@Controller("users")
export class UsersController {
  /** The first version: one name. */
  @Version("1")
  @Get()
  listV1() {
    return [{ name: "Ada Lovelace" }];
  }

  /** The second version: the name in two parts. */
  @Version("2")
  @Get()
  listV2() {
    return [{ first: "Ada", last: "Lovelace" }];
  }

  /** The same in every version, and with none. */
  @Version(VERSION_NEUTRAL)
  @Get("count")
  count() {
    return { count: 1 };
  }
}
