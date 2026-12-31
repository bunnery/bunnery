import type { IdParamsDto, RenameDto, UserDto } from "./users.dto";
import {
  Describe,
  Invalidates,
  ValidBody,
  ValidParams,
  Validate,
} from "@bunnery/nest";
import { Controller, Get, Patch } from "@nestjs/common";
import { idParams, rename, user } from "./users.dto";
import { UsersService } from "./users.service";

@Controller("users")
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get(":id")
  // The client files this answer under the tag user:<id>.
  @Describe({ cache: { tags: ["user:{id}"] } })
  @Validate({ params: idParams, responses: { 200: user } })
  find(@ValidParams() params: IdParamsDto): UserDto {
    return this.users.find(params.id);
  }

  @Patch(":id")
  @Validate({ params: idParams, body: rename, responses: { 200: user } })
  // Once the handler succeeds, every client holding user:<id> refetches it.
  @Invalidates("user:{id}")
  update(
    @ValidParams() params: IdParamsDto,
    @ValidBody() body: RenameDto,
  ): UserDto {
    return this.users.rename(params.id, body.name);
  }
}
