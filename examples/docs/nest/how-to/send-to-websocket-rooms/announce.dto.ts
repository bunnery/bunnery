import { SchemaDto } from "@bunnery/nest";
import { z } from "zod";

const announcement = z.object({
  room: z.string().min(1),
  text: z.string().min(1).max(200),
});

/** What a caller sends to speak to a whole room. */
export class AnnounceDto extends SchemaDto(announcement) {}
