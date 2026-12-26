import { SchemaDto } from "@bunnery/nest";
import { z } from "zod";

const login = z.object({ password: z.string() });

/** What a caller sends to sign in. */
export class LoginDto extends SchemaDto(login) {}
