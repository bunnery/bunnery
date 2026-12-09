import "reflect-metadata";
import { BunHttpAdapter, useClassDtos, validate } from "@bunnery/common";
import { plainToInstance } from "class-transformer";
import {
  IsInt,
  IsString,
  Max,
  Min,
  MinLength,
  validate as check,
} from "class-validator";

// Once, before any route that uses a class.
useClassDtos({ plainToInstance, validate: check });

class NewTodo {
  @IsString()
  @MinLength(1)
  title!: string;

  @IsInt()
  @Min(1)
  @Max(5)
  priority!: number;
}

const app = new BunHttpAdapter();
const respond = { onFailure: "respond" } as const;

app.post("/todos", validate({ body: NewTodo }, respond), (req, res) => {
  // req.body is a NewTodo
  res.status(201).json(req.body);
});

const tries = [{ title: "Buy bread", priority: 2 }, { title: "" }];
for (const body of tries) {
  const response = await app.fetch("/todos", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  console.log(response.status, await response.text());
}
