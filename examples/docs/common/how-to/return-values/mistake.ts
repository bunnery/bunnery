import { reply, returns } from "@bunnery/common";
import { z } from "zod";

const Book = z.object({ id: z.string(), title: z.string() });
const Problem = z.object({ error: z.string() });

export const getBook = returns(
  { 200: Book, 404: Problem },
  // @ts-expect-error: the 404 declares "error", not "message"
  () => reply(404, { message: "No such book" }),
);
